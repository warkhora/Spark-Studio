/* The Spark Overlay's door to the app (see overlay.cjs). It can send commands to the app page
   and ask for a screenshot; everything else arrives as events. */

const { contextBridge, ipcRenderer } = require("electron");

const listen = (channel) => (cb) => {
  const on = (_e, v) => cb(v);
  ipcRenderer.on(channel, on);
  return () => void ipcRenderer.removeListener(channel, on);
};

contextBridge.exposeInMainWorld("sparkOverlay", {
  platform: process.platform,
  cmd: (c) => ipcRenderer.send("overlay:cmd", c),
  size: (h) => ipcRenderer.send("overlay:size", h),
  hide: () => ipcRenderer.send("overlay:hide"),
  reveal: () => ipcRenderer.send("overlay:reveal"),
  screenshot: () => ipcRenderer.invoke("overlay:screenshot"),
  onState: listen("overlay:state"),
  onOpen: listen("overlay:open"),
  onClose: listen("overlay:close"),
  onClosed: listen("overlay:closed"),
  onBackdrop: listen("overlay:backdrop"),
  onShare: listen("overlay:share"),
});
