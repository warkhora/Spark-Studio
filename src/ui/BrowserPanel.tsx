import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { desktop } from "@/core/platform";
import { closeBrowser, openBrowser, toAddress, useBrowser, visit } from "@/state/browser";
import { useCompose } from "@/state/compose";
import { IconChat, IconChevron, IconGlobe, IconLink, IconRefresh, IconX } from "./icons";
import { cx } from "./primitives";

const tool = "grid size-7 flex-none place-items-center rounded-md text-faint transition-colors hover:bg-hover hover:text-fg disabled:pointer-events-none disabled:opacity-40";

/** The AI browser, as Spark sees it. The user can use it too: what they do and what Spark does
    happens on the same page. */
export function BrowserPanel() {
  const { open, url, title, loading, error, busy } = useBrowser();
  const [typed, setTyped] = useState<string | null>(null);
  const bar = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) bar.current?.focus();
  }, [open]);

  const go = () => {
    const t = (typed ?? "").trim();
    if (!t) return;
    setTyped(null);
    bar.current?.blur();
    void visit((b) => b.goto(toAddress(t)));
  };
  const ask = () => useCompose.getState().insert(`About the page open in the browser (${url}): `);

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-11 flex-none items-center gap-0.5 border-b border-line px-2">
        <button className={tool} disabled={!url} onClick={() => void visit((b) => b.history(-1))} aria-label="Back" title="Back">
          <IconChevron size={15} className="rotate-180" />
        </button>
        <button className={tool} disabled={!url} onClick={() => void visit((b) => b.history(1))} aria-label="Forward" title="Forward">
          <IconChevron size={15} />
        </button>
        <button className={tool} disabled={!url} onClick={() => void visit((b) => b.reload())} aria-label="Reload" title="Reload">
          <IconRefresh size={13} className={cx(loading && "animate-spin")} />
        </button>
        <form
          className="mx-1 min-w-0 flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            go();
          }}
        >
          <input
            ref={bar}
            value={typed ?? url}
            onChange={(e) => setTyped(e.target.value)}
            onFocus={(e) => e.target.select()}
            onBlur={() => setTyped(null)}
            spellCheck={false}
            placeholder="Search or enter an address"
            aria-label="Address"
            className="h-7 w-full rounded-lg bg-tint/5 px-2.5 text-[12.5px] text-muted outline-none transition-colors placeholder:text-dim focus:bg-tint/8 focus:text-fg"
          />
        </form>
        {url && (
          <>
            <button className={tool} onClick={ask} aria-label="Ask Spark about this page" title="Ask Spark about this page">
              <IconChat size={14} />
            </button>
            <button className={tool} onClick={() => void desktop?.openExternal(url)} aria-label="Open in your own browser" title="Open in your own browser">
              <IconLink size={14} />
            </button>
            <button className={tool} onClick={closeBrowser} aria-label="Close the page and forget its cookies" title="Close the page and forget its cookies">
              <IconX size={14} />
            </button>
          </>
        )}
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {loading && <div className="browser-loading absolute inset-x-0 top-0 z-10 h-0.5" />}
        {url ? (
          <Screen title={title} />
        ) : (
          <div className="grid h-full place-items-center p-8 text-center">
            <div className="max-w-[300px]">
              <IconGlobe size={22} className="mx-auto mb-3 text-dim" />
              <div className="text-[13px] text-muted">A browser for Spark, and for you</div>
              <p className="mt-1 text-[12px] leading-relaxed text-faint">Ask Spark to look something up or to try out your site, or enter an address yourself. It starts signed out, and forgets everything when you quit.</p>
            </div>
          </div>
        )}
        {busy > 0 && url && <div className="pointer-events-none absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-full bg-panel px-3 py-1 text-[12px] text-muted shadow-lg">Spark is using this page</div>}
        {error && (
          <div role="alert" className="absolute inset-x-3 top-3 z-10 flex items-start gap-2 rounded-lg border border-line-strong bg-panel px-3 py-2 text-[12.5px] shadow-lg">
            <span className="min-w-0 flex-1">{error}</span>
            <button onClick={() => useBrowser.setState({ error: null })} aria-label="Dismiss" className="text-faint hover:text-fg">
              <IconX size={13} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** the page's picture, and the user's mouse and keyboard on it */
function Screen({ title }: { title: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = useRef({ width: 1280, height: 800 });
  const moved = useRef(0);

  useEffect(() => {
    const el = canvas.current!;
    const ctx = el.getContext("2d")!;
    let drawing = false;
    let gone = false;
    const off = desktop!.browser.onFrame((jpeg, s) => {
      if (drawing) return;
      drawing = true;
      createImageBitmap(new Blob([jpeg as Uint8Array<ArrayBuffer>], { type: "image/jpeg" }))
        .then((b) => {
          if (gone) return;
          size.current = s;
          if (el.width !== s.width || el.height !== s.height) Object.assign(el, s);
          ctx.drawImage(b, 0, 0, s.width, s.height);
          b.close();
        })
        .catch(() => undefined)
        .finally(() => (drawing = false));
    });
    const fit = () => {
      const r = el.parentElement!.getBoundingClientRect();
      if (r.width < 40 || r.height < 40) return;
      // a page needs some width, however narrow the panel is
      const width = Math.max(900, Math.round(r.width));
      void desktop!.browser.watch(true, { width, height: Math.round((width * r.height) / r.width) });
    };
    let timer = 0;
    const o = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(fit, 150);
    });
    o.observe(el.parentElement!);
    fit();
    return () => {
      gone = true;
      off();
      o.disconnect();
      window.clearTimeout(timer);
      void desktop!.browser.watch(false);
    };
  }, []);

  // React's own wheel listener can't keep the panel from scrolling
  useEffect(() => {
    const el = canvas.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = at(e);
      void openBrowser()?.then((b) => b.mouse("mouseWheel", p.x, p.y, { deltaX: e.deltaX, deltaY: e.deltaY })).catch(() => undefined);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  });

  const at = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * size.current.width) / r.width, y: ((e.clientY - r.top) * size.current.height) / r.height };
  };
  const mouse = (type: "mousePressed" | "mouseReleased" | "mouseMoved", e: PointerEvent, more: Record<string, unknown> = {}) => {
    const p = at(e);
    void openBrowser()?.then((b) => b.mouse(type, p.x, p.y, more)).catch(() => undefined);
  };
  const onKey = (e: KeyboardEvent) => {
    // pasting is handled by onPaste
    if (e.nativeEvent.isComposing || /^(Control|Shift|Alt|Meta|CapsLock|Dead|F\d+)$/.test(e.key) || ((e.ctrlKey || e.metaKey) && /^[vb]$/i.test(e.key))) return;
    e.preventDefault();
    e.stopPropagation();
    const char = [...e.key].length === 1;
    const mods = [e.ctrlKey && !e.altKey && "ctrl", e.altKey && !e.ctrlKey && "alt", e.metaKey && "meta", e.shiftKey && !char && "shift"].filter(Boolean);
    void openBrowser()
      ?.then((b): Promise<unknown> => (char && !mods.length && !/[a-z\d]/i.test(e.key) && e.key !== " " ? b.insert(e.key) : b.press([...mods, e.key === " " ? "space" : e.key].join("+"))))
      .catch(() => undefined);
  };

  return (
    <canvas
      ref={canvas}
      tabIndex={0}
      role="img"
      aria-label={`Web page: ${title || "loading"}`}
      className="block h-full w-full cursor-default bg-white outline-none"
      onPointerDown={(e) => {
        if (e.button) return;
        e.currentTarget.focus();
        e.currentTarget.setPointerCapture(e.pointerId);
        mouse("mousePressed", e, { buttons: 1, clickCount: Math.max(1, e.detail) });
      }}
      onPointerUp={(e) => !e.button && mouse("mouseReleased", e, { clickCount: Math.max(1, e.detail) })}
      onPointerMove={(e) => {
        if (e.timeStamp - moved.current < 40) return;
        moved.current = e.timeStamp;
        mouse("mouseMoved", e, e.buttons & 1 ? { button: "left", buttons: 1 } : {});
      }}
      onKeyDown={onKey}
      onPaste={(e) => {
        const t = e.clipboardData.getData("text");
        if (t) void openBrowser()?.then((b) => b.insert(t)).catch(() => undefined);
      }}
    />
  );
}
