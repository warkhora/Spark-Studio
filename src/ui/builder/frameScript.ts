/* Runs INSIDE the preview: highlights and describes elements, edits text in place, reports
   scrolling and page changes. It talks to the builder with postMessage only.

   `inspector` is sent as source text, so it must not use anything outside itself. */

export interface ElementInfo {
  /** where it comes from in the source (see sourceEdit.locate); null when a script created it */
  src: string | null;
  tag: string;
  id: string;
  classes: string;
  /** its text, when it holds only text */
  text: string | null;
  html: string;
  href: string | null;
  image: string | null;
  alt: string | null;
  styles: Record<string, string>;
  /** child indexes from <body> */
  path: number[];
  /** outermost first, ending with the element itself */
  crumbs: string[];
}

export type FrameMessage =
  | { type: "ready"; route: string }
  | { type: "route"; route: string }
  | { type: "scroll"; x: number; y: number }
  | { type: "select"; el: ElementInfo; jump?: boolean }
  | { type: "deselect" }
  | { type: "text"; src: string; text: string }
  | { type: "inspect"; on: boolean };

export type FrameCommand =
  | { cmd: "inspect"; on: boolean }
  | { cmd: "restore"; x: number; y: number; path: number[] | null }
  | { cmd: "crumb"; up: number }
  | { cmd: "deselect" }
  | { cmd: "style"; prop: string; value: string }
  | { cmd: "text"; value: string }
  | { cmd: "class"; value: string };

function inspector() {
  const doc = document;
  const STYLES = ["color", "background-color", "font-size", "font-weight", "line-height", "text-align", "padding", "margin", "border-radius", "width", "height", "display", "gap", "opacity"];
  const post = (m: object) => parent.postMessage({ __sparkBuilder: true, ...m }, "*");
  let on = false;
  let selected: Element | null = null;
  let hovered: Element | null = null;
  let editing: HTMLElement | null = null;

  /* ---- highlight boxes ---- */
  const host = doc.createElement("spark-inspector");
  host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483646;pointer-events:none;display:none";
  const shadow = host.attachShadow({ mode: "closed" });
  shadow.innerHTML =
    "<style>.b{position:absolute;box-sizing:border-box;border:1.5px solid #3b82f6;border-radius:2px;display:none}.h{border-style:dashed;background:rgba(59,130,246,.08)}.s{box-shadow:0 0 0 1px rgba(255,255,255,.7)}.t{position:absolute;left:-1.5px;bottom:100%;margin-bottom:2px;padding:1px 6px;border-radius:4px;background:#2563eb;color:#fff;font:500 11px/1.5 system-ui,sans-serif;white-space:nowrap}.in{bottom:auto;top:2px;left:2px;margin:0}</style><div class='b h'><span class='t'></span></div><div class='b s'><span class='t'></span></div>";
  const [hoverBox, selectBox] = Array.from(shadow.querySelectorAll<HTMLElement>(".b"));
  const name = (el: Element) => el.tagName.toLowerCase() + (el.id ? `#${el.id}` : typeof el.className === "string" && el.className.trim() ? `.${el.className.trim().split(/\s+/)[0]}` : "");
  const place = (box: HTMLElement, el: Element | null) => {
    if (!el || !el.isConnected) {
      box.style.display = "none";
      return;
    }
    const r = el.getBoundingClientRect();
    box.style.cssText = `display:block;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`;
    const t = box.firstElementChild as HTMLElement;
    t.textContent = `${name(el)}  ${Math.round(r.width)} × ${Math.round(r.height)}`;
    t.className = r.top < 20 ? "t in" : "t";
  };
  const draw = () => {
    if (!on) return;
    place(hoverBox, hovered && hovered !== selected ? hovered : null);
    place(selectBox, editing ? null : selected);
    requestAnimationFrame(draw);
  };

  /* ---- describing an element ---- */
  const kids = (el: Element) => Array.from(el.children).filter((c) => c !== host);
  const pathOf = (el: Element) => {
    const out: number[] = [];
    for (let e: Element | null = el; e && e !== doc.body && e.parentElement; e = e.parentElement) out.unshift(kids(e.parentElement).indexOf(e));
    return out;
  };
  const atPath = (path: number[]) => {
    let e: Element | null = doc.body;
    for (const i of path) e = e ? (kids(e)[i] ?? null) : null;
    return e;
  };
  const chain = (el: Element) => {
    const out: Element[] = [];
    for (let e: Element | null = el; e && e !== doc.documentElement; e = e.parentElement) out.unshift(e);
    return out;
  };
  const onlyText = (el: Element) => !el.childElementCount && !!el.textContent?.trim() && !/^(INPUT|TEXTAREA|SELECT|IFRAME|CANVAS|VIDEO|svg|path)$/i.test(el.tagName);
  const describe = (el: Element) => {
    const cs = getComputedStyle(el);
    const styles: Record<string, string> = {};
    for (const p of STYLES) styles[p] = cs.getPropertyValue(p);
    const copy = el.cloneNode(true) as Element;
    for (const x of [copy, ...Array.from(copy.querySelectorAll("*"))]) x.removeAttribute("data-spark-src");
    return {
      src: el.getAttribute("data-spark-src"),
      tag: el.tagName.toLowerCase(),
      id: el.id,
      classes: el.getAttribute("class") ?? "",
      text: onlyText(el) ? (el.textContent ?? "").trim() : null,
      html: copy.outerHTML.slice(0, 1200),
      href: el.getAttribute("href"),
      image: el.tagName === "IMG" ? el.getAttribute("src") : null,
      alt: el.getAttribute("alt"),
      styles,
      path: pathOf(el),
      crumbs: chain(el).map(name),
    };
  };
  const select = (el: Element, jump?: boolean) => {
    selected = el;
    post({ type: "select", el: describe(el), jump: !!jump });
  };
  const deselect = () => {
    selected = null;
    post({ type: "deselect" });
  };

  /* ---- editing text in place ---- */
  const startEdit = (el: HTMLElement) => {
    const src = el.getAttribute("data-spark-src");
    if (!src || !onlyText(el)) return;
    const before = el.textContent ?? "";
    editing = el;
    el.contentEditable = "plaintext-only";
    el.style.outline = "2px solid #3b82f6";
    el.focus();
    const range = doc.createRange();
    range.selectNodeContents(el);
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(range);
    const finish = (save: boolean) => {
      if (editing !== el) return;
      editing = null;
      el.removeEventListener("blur", blur);
      el.removeEventListener("keydown", key);
      el.contentEditable = "inherit";
      el.style.outline = "";
      const text = (el.textContent ?? "").trim();
      if (save && text && text !== before.trim()) post({ type: "text", src, text });
      else el.textContent = before;
    };
    const blur = () => finish(true);
    const key = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        finish(true);
      } else if (e.key === "Escape") finish(false);
    };
    el.addEventListener("blur", blur);
    el.addEventListener("keydown", key);
  };

  /* ---- events ---- */
  const target = (e: Event) => (e.composedPath()[0] instanceof Element ? (e.composedPath()[0] as Element) : null);
  const swallow = (e: Event) => {
    if (!on || (editing && editing.contains(e.target as Node))) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  for (const t of ["pointerdown", "pointerup", "mousedown", "mouseup", "touchstart", "touchend", "submit", "auxclick"]) addEventListener(t, swallow, true);
  addEventListener(
    "mousemove",
    (e) => {
      if (on && !editing) hovered = target(e);
    },
    true
  );
  doc.documentElement.addEventListener("mouseleave", () => (hovered = null));
  addEventListener(
    "click",
    (e) => {
      const el = target(e);
      if (!on) {
        // links to other sites open in the browser, not inside the preview
        const a = el?.closest?.("a[href]") as HTMLAnchorElement | null;
        if (a && /^https?:/.test(a.href) && a.origin !== location.origin) a.target = "_blank";
        return;
      }
      if (editing && editing.contains(e.target as Node)) return;
      swallow(e);
      editing?.blur();
      if (el && el !== doc.documentElement) select(el);
    },
    true
  );
  addEventListener(
    "dblclick",
    (e) => {
      if (!on || editing) return;
      swallow(e);
      const el = target(e);
      if (el instanceof HTMLElement) startEdit(el);
    },
    true
  );
  addEventListener(
    "keydown",
    (e) => {
      if (!on || editing) return;
      if (e.key === "Escape") {
        swallow(e);
        if (selected) deselect();
        else post({ type: "inspect", on: false });
      }
    },
    true
  );

  /* ---- page ---- */
  const route = () => location.pathname + location.search.replace(/[?&]__v=\d+/, "") + location.hash;
  const onRoute = () => post({ type: "route", route: route() });
  for (const k of ["pushState", "replaceState"] as const) {
    const orig = history[k];
    history[k] = function (this: History, ...a: Parameters<History["pushState"]>) {
      const r = orig.apply(this, a);
      onRoute();
      return r;
    };
  }
  addEventListener("popstate", onRoute);
  addEventListener("hashchange", onRoute);
  let scrollTimer = 0;
  addEventListener("scroll", () => {
    clearTimeout(scrollTimer);
    scrollTimer = window.setTimeout(() => post({ type: "scroll", x: scrollX, y: scrollY }), 80);
  });
  addEventListener("load", () => {
    doc.documentElement.append(host);
    post({ type: "ready", route: route() });
  });

  addEventListener("message", (e) => {
    const d = e.data;
    if (e.source !== parent || !d || !d.__sparkBuilder) return;
    if (d.cmd === "inspect") {
      const was = on;
      on = d.on;
      host.style.display = on ? "block" : "none";
      doc.documentElement.style.cursor = on ? "default" : "";
      if (on && !was) draw();
      if (!on) {
        editing?.blur();
        hovered = null;
      }
    } else if (d.cmd === "restore") {
      // apps render a moment after loading: keep trying for a little while
      const until = Date.now() + 2500;
      const attempt = () => {
        if (d.y || d.x) scrollTo({ left: d.x, top: d.y, behavior: "instant" });
        const el = d.path ? atPath(d.path) : null;
        const there = (!d.y || Math.abs(scrollY - d.y) < 4) && (!d.path || el);
        if (el && there) select(el);
        if (!there && Date.now() < until) setTimeout(attempt, 80);
        else if (d.path && !el) deselect();
      };
      attempt();
    } else if (d.cmd === "crumb" && selected) {
      const c = chain(selected);
      const el = c[c.length - 1 - d.up];
      if (el) select(el);
    } else if (d.cmd === "deselect") selected = null;
    else if (d.cmd === "style" && selected instanceof HTMLElement) selected.style.setProperty(d.prop, d.value, d.value ? "important" : "");
    else if (d.cmd === "text" && selected && onlyText(selected)) selected.textContent = d.value;
    else if (d.cmd === "class" && selected) selected.setAttribute("class", d.value);
  });
}

export const inspectorScript = () => `<script>(${inspector.toString()})()</script>`;
