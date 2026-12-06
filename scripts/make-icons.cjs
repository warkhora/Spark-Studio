/* Renders every app / installer icon from public/icons (run: npx electron scripts/make-icons.cjs).
   The brand mark is near-white line art on transparency, so icons place it on a dark tile. */
const { app, BrowserWindow, nativeImage } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const uri = (f) => `data:image/png;base64,${fs.readFileSync(path.join(root, "public/icons", f)).toString("base64")}`;

const DRAW = `
const load = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.src = src; });
async function draw(w, h, fn) { const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; await fn(g, w, h); return c.toDataURL("image/png"); }
/* bold: redraw the mark with small offsets so its hairlines survive at 16-32px */
function mark(g, img, x, y, s, bold = 0) { const b = s * bold; const n = bold ? 12 : 1; for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; g.drawImage(img, x + Math.cos(a) * b, y + Math.sin(a) * b, s, s); } }
function tile(g, s, r) { const bg = g.createLinearGradient(0, 0, s, s); bg.addColorStop(0, "#2b2b31"); bg.addColorStop(1, "#0c0c0e"); g.fillStyle = bg; g.beginPath(); g.roundRect(0, 0, s, s, r); g.fill(); const rim = g.createLinearGradient(0, 0, s, s); rim.addColorStop(0, "rgba(255,255,255,.38)"); rim.addColorStop(.45, "rgba(255,255,255,.03)"); rim.addColorStop(1, "rgba(255,255,255,.18)"); g.strokeStyle = rim; g.lineWidth = Math.max(1, s * .012); g.beginPath(); g.roundRect(g.lineWidth / 2, g.lineWidth / 2, s - g.lineWidth, s - g.lineWidth, r); g.stroke(); }
(async () => {
  const dark = await load(DARK), light = await load(LIGHT);
  const app = (s) => draw(s, s, (g) => { tile(g, s, s * .225); const p = s <= 32 ? -.1 : -.04; mark(g, dark, s * p, s * p, s * (1 - 2 * p), s <= 24 ? .022 : s <= 48 ? .014 : s <= 64 ? .008 : 0); });
  const out = { sizes: {} };
  for (const s of [16, 20, 24, 32, 40, 48, 64, 128, 256, 512, 1024]) out.sizes[s] = await app(s);
  for (const s of [18, 36]) out["tpl" + s] = await draw(s, s, (g) => mark(g, light, 0, 0, s, .02));
  out.sidebar = await draw(164, 314, (g, w, h) => { const bg = g.createLinearGradient(0, 0, w, h); bg.addColorStop(0, "#26262b"); bg.addColorStop(1, "#08080a"); g.fillStyle = bg; g.fillRect(0, 0, w, h); mark(g, dark, 27, 70, 110, .004); g.fillStyle = "#f4f4f5"; g.font = "600 17px 'Segoe UI', sans-serif"; g.textAlign = "center"; g.fillText("Spark Studio", w / 2, 214); g.fillStyle = "#a1a1aa"; g.font = "12px 'Segoe UI', sans-serif"; g.fillText("Your AI workspace", w / 2, 234); });
  out.header = await draw(150, 57, (g, w, h) => { g.fillStyle = "#ffffff"; g.fillRect(0, 0, w, h); mark(g, light, 97, 6, 45, .008); });
  return out;
})()`;

function bmp(img) {
  const { width: w, height: h } = img.getSize();
  const src = img.toBitmap(); // BGRA
  const row = Math.ceil((w * 3) / 4) * 4;
  const b = Buffer.alloc(54 + row * h);
  b.write("BM");
  b.writeUInt32LE(b.length, 2);
  b.writeUInt32LE(54, 10);
  b.writeUInt32LE(40, 14);
  b.writeInt32LE(w, 18);
  b.writeInt32LE(h, 22);
  b.writeUInt16LE(1, 26);
  b.writeUInt16LE(24, 28);
  b.writeUInt32LE(row * h, 34);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) src.copy(b, 54 + row * (h - 1 - y) + x * 3, (y * w + x) * 4, (y * w + x) * 4 + 3);
  return b;
}
function ico(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pngs.length, 4);
  let off = head.length;
  pngs.forEach(([s, d], i) => {
    const o = 6 + 16 * i;
    head[o] = head[o + 1] = s === 256 ? 0 : s;
    head.writeUInt16LE(1, o + 4);
    head.writeUInt16LE(32, o + 6);
    head.writeUInt32LE(d.length, o + 8);
    head.writeUInt32LE(off, o + 12);
    off += d.length;
  });
  return Buffer.concat([head, ...pngs.map((p) => p[1])]);
}

app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false });
  await w.loadURL("data:text/html,<canvas>");
  const r = await w.webContents.executeJavaScript(DRAW.replace("DARK", JSON.stringify(uri("SparkStudio_DarkTheme.png"))).replace("LIGHT", JSON.stringify(uri("SparkStudio_LightTheme.png"))));
  const buf = (d) => Buffer.from(d.split(",")[1], "base64");
  const put = (f, d) => {
    const p = path.join(root, f);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, d);
  };
  put("build/icon.png", buf(r.sizes[1024]));
  put("build/icon.ico", ico([16, 20, 24, 32, 40, 48, 64, 128, 256].map((s) => [s, buf(r.sizes[s])])));
  put("build/installerSidebar.bmp", bmp(nativeImage.createFromDataURL(r.sidebar)));
  put("build/installerHeader.bmp", bmp(nativeImage.createFromDataURL(r.header)));
  put("electron/assets/icon.png", buf(r.sizes[512]));
  put("electron/assets/tray.png", buf(r.sizes[16]));
  put("electron/assets/tray@1.25x.png", buf(r.sizes[20]));
  put("electron/assets/tray@1.5x.png", buf(r.sizes[24]));
  put("electron/assets/tray@2x.png", buf(r.sizes[32]));
  put("electron/assets/trayTemplate.png", buf(r.tpl18));
  put("electron/assets/trayTemplate@2x.png", buf(r.tpl36));
  app.quit();
});
