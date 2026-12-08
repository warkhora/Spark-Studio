/* The AI browser's window. It's never on screen: the page shows its picture in the Browser panel, and
   drives it over the Chrome DevTools Protocol (src/core/browser).

   • A profile of its own, in memory: none of the app's data, nobody signed in, gone when the app quits.
   • No preload, no IPC, sandboxed. Web pages only: no files, no app://, no downloads, no camera,
     microphone, location or notifications. Pop-ups open in the same window.
   • The page (ours) may only use the commands listed here. */

const { BrowserWindow, session } = require("electron");

const PARTITION = "spark-browser";
const SIZE = { width: 1280, height: 800 };
const FRAME_MS = 90;

const COMMANDS = new Set([
  ...["Page", "Runtime", "Network", "Log"].map((d) => `${d}.enable`),
  ...["getFrameTree", "createIsolatedWorld", "navigate", "reload", "getNavigationHistory", "navigateToHistoryEntry", "handleJavaScriptDialog", "getLayoutMetrics", "captureScreenshot"].map((m) => `Page.${m}`),
  "Runtime.callFunctionOn",
  ...["dispatchMouseEvent", "dispatchKeyEvent", "insertText"].map((m) => `Input.${m}`),
]);
const EVENTS = new Set([
  ...["frameStartedLoading", "frameStoppedLoading", "frameNavigated", "navigatedWithinDocument", "javascriptDialogOpening"].map((e) => `Page.${e}`),
  ...["consoleAPICalled", "exceptionThrown"].map((e) => `Runtime.${e}`),
  ...["requestWillBeSent", "responseReceived", "loadingFinished", "loadingFailed"].map((e) => `Network.${e}`),
  "Log.entryAdded",
]);

const isWeb = (url) => /^https?:/i.test(url);

/** only what the page looks at: whole responses and headers are a lot to send for every picture on a site */
function slim(method, p) {
  if (method === "Network.requestWillBeSent") return { requestId: p.requestId, loaderId: p.loaderId, frameId: p.frameId, type: p.type, request: { url: p.request.url.slice(0, 2000), method: p.request.method } };
  if (method === "Network.responseReceived") return { requestId: p.requestId, frameId: p.frameId, type: p.type, response: { status: p.response.status } };
  if (method === "Network.loadingFinished") return { requestId: p.requestId };
  return p;
}

function createBrowser({ send }) {
  let win = null;
  let ready = null;
  let watching = false;
  let timer = null;
  let latest = null;

  function profile() {
    const ses = session.fromPartition(PARTITION);
    if (ses.sparkReady) return ses;
    ses.sparkReady = true;
    // an ordinary Chrome, which is what it is: sites turn programs they don't know away
    ses.setUserAgent(ses.getUserAgent().replace(/ (spark-studio|Spark ?Studio|Electron)\/\S+/gi, ""));
    ses.setPermissionRequestHandler((_wc, _p, done) => done(false));
    ses.setPermissionCheckHandler(() => false);
    ses.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^(https?|wss?|data|blob|about|devtools|chrome-error):/i.test(d.url) }));
    ses.on("will-download", (e, item) => {
      e.preventDefault();
      send("browser:event", "Log.entryAdded", { entry: { level: "info", text: `A download was stopped: ${item.getFilename()}` } });
    });
    return ses;
  }

  function paint(image) {
    latest = image;
    if (!watching || timer) return;
    timer = setTimeout(() => {
      timer = null;
      if (!watching || !latest || latest.isEmpty()) return;
      send("browser:frame", latest.toJPEG(72), latest.getSize());
    }, FRAME_MS);
  }

  async function create() {
    profile();
    win = new BrowserWindow({
      ...SIZE,
      show: false,
      frame: false,
      skipTaskbar: true,
      title: "Spark Studio Browser",
      webPreferences: { offscreen: { deviceScaleFactor: 1 }, partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, backgroundThrottling: false, spellcheck: false },
    });
    const w = win;
    const wc = w.webContents;
    wc.setAudioMuted(true);
    wc.setFrameRate(20);
    wc.setWindowOpenHandler(({ url }) => {
      if (isWeb(url)) void wc.loadURL(url).catch(() => undefined);
      return { action: "deny" };
    });
    const only = (e, url) => {
      if (!isWeb(url) && url !== "about:blank") e.preventDefault();
    };
    wc.on("will-navigate", only);
    wc.on("will-redirect", only);
    wc.on("paint", (_e, _rect, image) => paint(image));
    wc.on("render-process-gone", () => close());
    w.on("closed", () => {
      if (win === w) win = null;
      ready = null;
      latest = null;
      send("browser:closed");
    });
    await wc.loadURL("about:blank");
    wc.debugger.attach("1.3");
    wc.debugger.on("message", (_e, method, params) => {
      if (EVENTS.has(method)) send("browser:event", method, slim(method, params));
    });
    wc.startPainting();
  }

  function open() {
    ready ??= create().catch((e) => {
      ready = null;
      throw e;
    });
    return ready;
  }

  function close() {
    win?.destroy();
  }

  return {
    open,
    close,
    async send(method, params) {
      if (!COMMANDS.has(method)) throw new Error("not allowed");
      if (method === "Page.navigate" && !isWeb(String(params?.url))) throw new Error("only web pages can be opened");
      if (!win) throw new Error("the browser is closed");
      return win.webContents.debugger.sendCommand(method, params ?? {});
    },
    async picture() {
      if (!win) return null;
      win.webContents.invalidate();
      await new Promise((r) => setTimeout(r, 120));
      const image = latest && !latest.isEmpty() ? latest : await win.webContents.capturePage();
      return image.isEmpty() ? null : `data:image/jpeg;base64,${image.toJPEG(80).toString("base64")}`;
    },
    /** show it in the panel, at the panel's shape */
    watch(on, size) {
      watching = !!on;
      if (!win || !on) return;
      const n = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v) || lo)));
      if (size) win.setContentSize(n(size.width, 480, 1920), n(size.height, 320, 1600));
      win.webContents.invalidate();
      if (latest) paint(latest);
    },
    /** forget cookies and what sites stored */
    async clear() {
      close();
      await session.fromPartition(PARTITION).clearStorageData();
    },
  };
}

module.exports = { createBrowser };
