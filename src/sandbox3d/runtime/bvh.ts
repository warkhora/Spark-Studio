/* A bounding volume hierarchy over boxes, laid out for the path tracing shader: 16 numbers per
   node (left min + left link, left max + right link, right min, right max). A link ≥ 0 is
   another node; a link < 0 is a leaf, -(first * 8 + count). */

const BINS = 12;

export interface Bvh {
  nodes: Float32Array;
  /** which box is where, in leaf order */
  order: Uint32Array;
  root: number;
}

export function buildBvh(box: Float32Array, n: number, leaf: number): Bvh {
  const order = new Uint32Array(n);
  const mid = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    order[i] = i;
    for (let k = 0; k < 3; k++) mid[i * 3 + k] = (box[i * 6 + k] + box[i * 6 + 3 + k]) / 2;
  }
  const nodes = new Float32Array(Math.max(1, n) * 16);
  let used = 0;
  const grow = (b: Float64Array, at: number, i: number) => {
    const o = i * 6;
    for (let k = 0; k < 3; k++) {
      if (box[o + k] < b[at + k]) b[at + k] = box[o + k];
      if (box[o + 3 + k] > b[at + 3 + k]) b[at + 3 + k] = box[o + 3 + k];
    }
  };
  const clear = (b: Float64Array, at: number) => {
    b[at] = b[at + 1] = b[at + 2] = Infinity;
    b[at + 3] = b[at + 4] = b[at + 5] = -Infinity;
  };
  const area = (b: Float64Array, at: number) => {
    const x = b[at + 3] - b[at], y = b[at + 4] - b[at + 1], z = b[at + 5] - b[at + 2];
    return x < 0 ? 0 : x * y + y * z + z * x;
  };
  const bins = new Float64Array(BINS * 6), count = new Uint32Array(BINS), sum = new Float64Array(6), right = new Float64Array(BINS);

  const split = (s: number, e: number, depth: number): number => {
    if (e - s <= leaf) return -(s * 8 + (e - s));
    let at = -1;
    // deep trees fall back to halves, so the shader's stack is always big enough
    if (depth < 18) {
      let best = Infinity, axis = 0, cut = 0, low = 0, scale = 0;
      for (let k = 0; k < 3; k++) {
        let lo = Infinity, hi = -Infinity;
        for (let i = s; i < e; i++) {
          const c = mid[order[i] * 3 + k];
          if (c < lo) lo = c;
          if (c > hi) hi = c;
        }
        if (!(hi - lo > 1e-9)) continue;
        const f = (BINS * 0.9999) / (hi - lo);
        count.fill(0);
        for (let b = 0; b < BINS; b++) clear(bins, b * 6);
        for (let i = s; i < e; i++) {
          const b = ((mid[order[i] * 3 + k] - lo) * f) | 0;
          count[b]++;
          grow(bins, b * 6, order[i]);
        }
        clear(sum, 0);
        let c = 0;
        const add = (b: number) => {
          c += count[b];
          for (let j = 0; j < 3; j++) {
            sum[j] = Math.min(sum[j], bins[b * 6 + j]);
            sum[3 + j] = Math.max(sum[3 + j], bins[b * 6 + 3 + j]);
          }
        };
        for (let b = BINS - 1; b > 0; b--) {
          add(b);
          right[b] = area(sum, 0) * c;
        }
        clear(sum, 0);
        c = 0;
        for (let b = 0; b < BINS - 1; b++) {
          add(b);
          const cost = area(sum, 0) * c + right[b + 1];
          if (c && c < e - s && cost < best) {
            best = cost;
            axis = k;
            cut = b;
            low = lo;
            scale = f;
          }
        }
      }
      if (best < Infinity) {
        let i = s, j = e - 1;
        while (i <= j) {
          if ((((mid[order[i] * 3 + axis] - low) * scale) | 0) <= cut) i++;
          else {
            const x = order[i];
            order[i] = order[j];
            order[j--] = x;
          }
        }
        at = i;
      }
    }
    if (at <= s || at >= e) at = (s + e) >> 1;
    const id = used++ * 16;
    for (const [from, to, o] of [[s, at, 0], [at, e, 8]] as const) {
      const b = new Float64Array(6);
      clear(b, 0);
      for (let i = from; i < to; i++) grow(b, 0, order[i]);
      nodes.set([b[0], b[1], b[2]], id + o);
      nodes.set([b[3], b[4], b[5]], id + o + 4);
    }
    nodes[id + 3] = split(s, at, depth + 1);
    nodes[id + 7] = split(at, e, depth + 1);
    return id / 16;
  };
  const root = n ? split(0, n, 0) : 0;
  return { nodes: nodes.subarray(0, used * 16), order, root };
}
