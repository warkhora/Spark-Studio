/* A small GIF89a encoder: each frame gets its own 256-colour palette (the most used colours,
   at 5 bits a channel), then LZW. Good enough for flat-colour motion graphics. */

class Bytes {
  buf = new Uint8Array(1 << 20);
  n = 0;
  byte(b: number) {
    if (this.n >= this.buf.length) {
      const nb = new Uint8Array(this.buf.length * 2);
      nb.set(this.buf);
      this.buf = nb;
    }
    this.buf[this.n++] = b & 255;
  }
  word(w: number) {
    this.byte(w & 255);
    this.byte((w >> 8) & 255);
  }
  str(s: string) {
    for (let i = 0; i < s.length; i++) this.byte(s.charCodeAt(i));
  }
  bytes(b: ArrayLike<number>) {
    for (let i = 0; i < b.length; i++) this.byte(b[i]);
  }
  done() {
    return this.buf.slice(0, this.n);
  }
}

function palette(px: Uint8ClampedArray): { pal: Uint8Array; index: Uint8Array } {
  const hist = new Uint32Array(32768);
  for (let i = 0; i < px.length; i += 4) hist[((px[i] >> 3) << 10) | ((px[i + 1] >> 3) << 5) | (px[i + 2] >> 3)]++;
  const used: number[] = [];
  for (let i = 0; i < 32768; i++) if (hist[i]) used.push(i);
  used.sort((a, b) => hist[b] - hist[a]);
  const top = used.slice(0, 256);
  const pal = new Uint8Array(256 * 3);
  top.forEach((c, i) => {
    pal[i * 3] = ((c >> 10) & 31) * 8 + 4;
    pal[i * 3 + 1] = ((c >> 5) & 31) * 8 + 4;
    pal[i * 3 + 2] = (c & 31) * 8 + 4;
  });
  // every 15-bit colour to its nearest palette entry, found once
  const map = new Int16Array(32768).fill(-1);
  top.forEach((c, i) => (map[c] = i));
  const nearest = (c: number) => {
    let m = map[c];
    if (m >= 0) return m;
    const r = ((c >> 10) & 31) * 8 + 4;
    const g = ((c >> 5) & 31) * 8 + 4;
    const b = (c & 31) * 8 + 4;
    let best = 0;
    let bd = Infinity;
    for (let i = 0; i < top.length; i++) {
      const dr = pal[i * 3] - r;
      const dg = pal[i * 3 + 1] - g;
      const db = pal[i * 3 + 2] - b;
      const d = dr * dr * 2 + dg * dg * 3 + db * db;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    map[c] = best;
    m = best;
    return m;
  };
  const index = new Uint8Array(px.length / 4);
  for (let i = 0, j = 0; i < px.length; i += 4, j++) index[j] = nearest(((px[i] >> 3) << 10) | ((px[i + 1] >> 3) << 5) | (px[i + 2] >> 3));
  return { pal, index };
}

function lzw(out: Bytes, index: Uint8Array) {
  const minCode = 8;
  out.byte(minCode);
  const clear = 1 << minCode;
  const eoi = clear + 1;
  let size = minCode + 1;
  let next = eoi + 1;
  let dict = new Map<number, number>();
  let cur = 0;
  let bits = 0;
  const block: number[] = [];
  const emit = (code: number) => {
    cur |= code << bits;
    bits += size;
    while (bits >= 8) {
      block.push(cur & 255);
      cur >>>= 8;
      bits -= 8;
      if (block.length === 255) {
        out.byte(255);
        out.bytes(block);
        block.length = 0;
      }
    }
  };
  emit(clear);
  let prefix = index[0];
  for (let i = 1; i < index.length; i++) {
    const k = index[i];
    const key = (prefix << 8) | k;
    const hit = dict.get(key);
    if (hit !== undefined) {
      prefix = hit;
      continue;
    }
    emit(prefix);
    if (next < 4096) {
      dict.set(key, next++);
      if (next > 1 << size && size < 12) size++;
    } else {
      emit(clear);
      dict = new Map();
      size = minCode + 1;
      next = eoi + 1;
    }
    prefix = k;
  }
  emit(prefix);
  emit(eoi);
  if (bits > 0) block.push(cur & 255);
  if (block.length) {
    out.byte(block.length);
    out.bytes(block);
  }
  out.byte(0);
}

export class GifWriter {
  private out = new Bytes();
  constructor(
    private w: number,
    private h: number,
    loop = true
  ) {
    const o = this.out;
    o.str("GIF89a");
    o.word(w);
    o.word(h);
    o.byte(0x70); // no global palette, 8-bit colour resolution
    o.byte(0);
    o.byte(0);
    if (loop) {
      o.bytes([0x21, 0xff, 0x0b]);
      o.str("NETSCAPE2.0");
      o.bytes([3, 1, 0, 0, 0]);
    }
  }
  /** one frame of RGBA pixels; delay in ms */
  frame(px: Uint8ClampedArray, delay: number) {
    const o = this.out;
    const { pal, index } = palette(px);
    o.bytes([0x21, 0xf9, 4, 0x04]);
    o.word(Math.max(2, Math.round(delay / 10)));
    o.bytes([0, 0]);
    o.byte(0x2c);
    o.word(0);
    o.word(0);
    o.word(this.w);
    o.word(this.h);
    o.byte(0x87); // local palette of 256
    o.bytes(pal);
    lzw(o, index);
  }
  finish(): Blob {
    this.out.byte(0x3b);
    return new Blob([this.out.done()], { type: "image/gif" });
  }
}
