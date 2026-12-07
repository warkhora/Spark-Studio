/* Pictures for the Marketplace: cropped to 16:10 and made small enough for a document. */

const THUMB = { w: 480, h: 300, max: 110_000 };
const COVER = { w: 1280, h: 800, max: 650_000 };

function draw(img: HTMLImageElement | ImageBitmap, w: number, h: number, max: number): string {
  const scale = Math.max(w / img.width, h / img.height);
  // never blown up
  const out = Math.min(1, 1 / scale);
  const c = document.createElement("canvas");
  c.width = Math.round(w * out);
  c.height = Math.round(h * out);
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  const s = scale * out;
  // the top matters most on a page
  g.drawImage(img, (c.width - img.width * s) / 2, Math.min(0, (c.height - img.height * s) * 0.25), img.width * s, img.height * s);
  for (let q = 0.86; q > 0.3; q -= 0.12) {
    const url = c.toDataURL("image/jpeg", q);
    if (url.length <= max) return url;
  }
  return c.toDataURL("image/jpeg", 0.3);
}

export async function pictures(source: Blob): Promise<{ thumb: string; cover: string }> {
  const img = await createImageBitmap(source).catch(() => {
    throw new Error("That picture can't be read. Use a PNG, JPG or WebP.");
  });
  const r = { thumb: draw(img, THUMB.w, THUMB.h, THUMB.max), cover: draw(img, COVER.w, COVER.h, COVER.max) };
  img.close();
  return r;
}

export function blobOf(dataUrl: string): Blob {
  const bin = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  return new Blob([Uint8Array.from(bin, (c) => c.charCodeAt(0))], { type: /^data:([^;]+)/.exec(dataUrl)?.[1] });
}
