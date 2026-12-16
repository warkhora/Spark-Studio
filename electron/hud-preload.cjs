/* The Ghosthand HUD's only door to the app: Stop, Permissions, an answer, its height. */

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("hud", {
  onState: (cb) => void ipcRenderer.on("hud:state", (_e, s) => cb(s)),
  stop: () => ipcRenderer.send("hud:stop"),
  permissions: () => ipcRenderer.send("hud:permissions"),
  decide: (id, decision) => ipcRenderer.send("hud:decide", String(id), decision === "once" ? "once" : "deny"),
  size: (h) => ipcRenderer.send("hud:size", Math.round(Number(h) || 0)),
});
