/* Runs inside web pages, in a world of its own that the page's scripts can't see or change.
   Sent as text (String(inPage)): it must not use anything from outside the function. */

export interface PageRequest {
  do: "read" | "elements" | "extract" | "target" | "select" | "state";
  selector?: string;
  /** element number, or what it says */
  at?: string;
  value?: string;
  each?: string;
  fields?: Record<string, string>;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function inPage(req: PageRequest): any {
  const g = globalThis as any;
  const S: { n: number; els: Map<number, WeakRef<Element>>; ids: WeakMap<Element, number> } = (g.__spark ??= { n: 0, els: new Map(), ids: new WeakMap() });

  const ref = (el: Element): number => {
    let id = S.ids.get(el);
    if (!id) {
      id = ++S.n;
      S.ids.set(el, id);
      S.els.set(id, new WeakRef(el));
    }
    return id;
  };
  const squash = (t: string) => t.replace(/[\s\u00a0\u200b]+/g, " ");
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "HEAD", "LINK", "META", "CANVAS", "VIDEO", "AUDIO", "OBJECT", "MAP"]);
  const FIELD = "input:not([type=hidden]), textarea, select, [contenteditable=''], [contenteditable=true]";
  const PRESS = "button, summary, [role=button], [role=tab], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=option], [role=switch], [role=checkbox], [role=radio], [role=combobox], input[type=submit], input[type=button], input[type=reset], input[type=image], input[type=file]";
  const ROLE_FIELD = "[role=textbox], [role=searchbox]";

  const shown = (el: Element): boolean => {
    if (!el.isConnected) return false;
    if (typeof (el as any).checkVisibility === "function" && !(el as any).checkVisibility({ visibilityProperty: true })) return false;
    return true;
  };
  const isLink = (el: Element): el is HTMLAnchorElement => el.tagName === "A" && /^https?:/.test((el as HTMLAnchorElement).href) && !/^\s*(#|javascript:)/i.test(el.getAttribute("href") ?? "");
  const href = (a: HTMLAnchorElement): string => {
    try {
      const u = new URL(a.href);
      for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid|ref_src)/.test(k)) u.searchParams.delete(k);
      return u.origin === location.origin ? u.pathname + u.search + u.hash : u.href;
    } catch {
      return a.href;
    }
  };
  /** without the choices of a list that's in it */
  const textOf = (el: Element): string => [...el.childNodes].map((n) => (n instanceof Element ? (n.matches("select, textarea, option") ? "" : textOf(n)) : (n.textContent ?? ""))).join("");
  const label = (el: Element): string => {
    const h = el as HTMLInputElement;
    const by = el.getAttribute("aria-labelledby");
    const t =
      el.getAttribute("aria-label") ||
      (by && by.split(/\s+/).map((i) => document.getElementById(i)?.textContent ?? "").join(" ")) ||
      (h.labels?.length ? [...h.labels].map((l) => textOf(l)).join(" ") : "") ||
      (el.matches("input[type=submit], input[type=button], input[type=reset]") ? h.value : "") ||
      h.placeholder ||
      (el.matches("input, select, textarea") ? h.name : (el as HTMLElement).innerText || el.textContent) ||
      el.getAttribute("title") ||
      el.querySelector("img[alt]")?.getAttribute("alt") ||
      "";
    return squash(t).trim().slice(0, 80);
  };
  const secret = (el: Element): boolean => el.matches("input[type=password]") || /^(cc-|current-password|new-password|one-time-code)/.test(el.getAttribute("autocomplete") ?? "");
  const describe = (el: Element): string => {
    const i = el as HTMLInputElement;
    const role = el.getAttribute("role");
    let kind = role || (el.tagName === "A" ? "link" : el.tagName === "SELECT" ? "choice" : el.tagName === "TEXTAREA" ? "text" : el.tagName === "INPUT" ? (/^(submit|button|reset|image)$/.test(i.type) ? "button" : i.type || "text") : el.matches("[contenteditable]") ? "text" : "button");
    if (kind === "textbox" || kind === "searchbox") kind = "text";
    const bits = [`@${ref(el)} ${kind}`, JSON.stringify(label(el))];
    if (el.tagName === "SELECT") {
      const s = el as HTMLSelectElement;
      bits.push(`= ${JSON.stringify(squash(s.selectedOptions[0]?.text ?? "").trim())}`, `of ${[...s.options].slice(0, 12).map((o) => JSON.stringify(squash(o.text).trim())).join(", ")}${s.options.length > 12 ? ", …" : ""}`);
    } else if (/^(checkbox|radio)$/.test(i.type)) bits.push(i.checked ? "checked" : "unchecked");
    else if (el.matches("input, textarea") && kind !== "button" && kind !== "file") {
      if (i.value) bits.push(secret(el) ? "(filled in)" : `= ${JSON.stringify(i.value.slice(0, 100))}`);
    }
    for (const a of ["aria-expanded", "aria-selected", "aria-checked", "aria-pressed"]) if (el.getAttribute(a) === "true") bits.push(a.slice(5));
    if (i.disabled || el.getAttribute("aria-disabled") === "true") bits.push("disabled");
    return `[${bits.join(" ")}]`;
  };
  const kids = (n: Node): Node[] => {
    const el = n as Element;
    if (el.tagName === "SLOT") {
      const a = (el as HTMLSlotElement).assignedNodes();
      if (a.length) return a;
    }
    if (el.shadowRoot) return [...el.shadowRoot.childNodes];
    if (el.tagName === "IFRAME") {
      try {
        const b = (el as HTMLIFrameElement).contentDocument?.body;
        return b ? [b] : [];
      } catch {
        return [];
      }
    }
    return [...n.childNodes];
  };
  const acts = (el: Element) => el.matches(FIELD) || el.matches(PRESS) || el.matches(ROLE_FIELD) || (el.tagName === "A" && !isLink(el) && (el.hasAttribute("href") || el.hasAttribute("onclick")));

  /* ---- the page as Markdown ---- */
  const markdown = (root: Node): string => {
    const out: string[] = [];
    let size = 0;
    const put = (t: string) => {
      size += t.length;
      out.push(t);
    };
    const BLOCK = /^(P|DIV|SECTION|ARTICLE|MAIN|HEADER|FOOTER|NAV|ASIDE|UL|OL|DL|DT|DD|FIELDSET|FORM|FIGURE|FIGCAPTION|ADDRESS|DETAILS|DIALOG|BODY|HGROUP|SEARCH|LEGEND)$/;
    /** what's in an element, on one line */
    const inside = (el: Node): string => {
      const from = out.length;
      kids(el).forEach((k) => walk(k, 0));
      return squash(out.splice(from).join("")).trim();
    };
    const walk = (n: Node, depth: number): void => {
      if (size > 400_000) return;
      if (n.nodeType === 3) return put(squash(n.nodeValue ?? ""));
      if (n.nodeType !== 1) return;
      const el = n as HTMLElement;
      const tag = el.tagName.toUpperCase();
      if (SKIP.has(tag) || (el.getAttribute("aria-hidden") === "true" && !el.querySelector(FIELD)) || !shown(el)) return;
      if (el.matches(FIELD) || el.matches(PRESS) || el.matches(ROLE_FIELD)) return put(` ${describe(el)} `);
      if (tag === "A") {
        const text = inside(el) || label(el);
        if (!text) return;
        if (isLink(el)) return put(`[${text.replace(/[[\]]/g, "")}](${href(el)})`);
        return put(acts(el) ? ` ${describe(el)} ` : text);
      }
      if (/^H[1-6]$/.test(tag)) {
        const t = inside(el);
        return t ? put(`\n\n${"#".repeat(+tag[1])} ${t}\n\n`) : undefined;
      }
      if (tag === "BR") return put("\n");
      if (tag === "HR") return put("\n\n---\n\n");
      if (tag === "IMG") {
        const alt = squash(el.getAttribute("alt") ?? "").trim();
        return alt ? put(`![${alt.slice(0, 120)}]`) : undefined;
      }
      if (tag === "PRE") return put(`\n\n\`\`\`\n${el.innerText.replace(/\n+$/, "")}\n\`\`\`\n\n`);
      if (tag === "CODE" || tag === "KBD") return put(`\`${el.innerText}\``);
      if (tag === "TABLE" && el.querySelectorAll("table").length === 0 && el.getAttribute("role") !== "presentation") {
        const rows = [...(el as HTMLTableElement).rows].slice(0, 200).filter(shown);
        const cells = rows.map((r) => [...r.cells].map((c) => inside(c).replace(/\|/g, "/")));
        put("\n\n");
        cells.forEach((c, i) => {
          put(`| ${c.join(" | ")} |\n`);
          if (!i) put(`|${c.map(() => " --- ").join("|")}|\n`);
        });
        return put("\n");
      }
      if (tag === "IFRAME" && !kids(el).length) {
        const src = (el as HTMLIFrameElement).src;
        return /^https?:/.test(src) ? put(`\n[frame: ${src.slice(0, 200)}]\n`) : undefined;
      }
      if (tag === "LI") {
        put(`\n${"  ".repeat(Math.min(depth, 5))}- `);
        kids(el).forEach((k) => walk(k, depth + 1));
        return;
      }
      if (tag === "BLOCKQUOTE") put("\n\n> ");
      const block = BLOCK.test(tag) || (!/^(SPAN|B|I|EM|STRONG|SMALL|LABEL|TIME|SUP|SUB|U|S|MARK|FONT|SLOT|TD|TH)$/.test(tag) && /^(block|flex|grid|list-item|table)/.test(getComputedStyle(el).display));
      if (block) put(tag === "P" ? "\n\n" : "\n");
      kids(el).forEach((k) => walk(k, depth));
      if (block) put(tag === "P" ? "\n\n" : "\n");
    };
    walk(root, 0);
    return out
      .join("")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n[ \t]+(?![ ]*- )/g, "\n")
      .replace(/ {2,}(?!- )/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  };

  const every = (root: Node, want: (el: Element) => boolean, out: Element[] = []): Element[] => {
    for (const k of kids(root)) {
      if (k.nodeType !== 1) continue;
      const el = k as Element;
      if (SKIP.has(el.tagName.toUpperCase()) || !shown(el)) continue;
      if (want(el)) out.push(el);
      every(el, want, out);
    }
    return out;
  };

  /** "@12", "12", or what the element says */
  const find = (at: string): Element | null => {
    const m = /^@?(\d+)$/.exec(at.trim());
    if (m) {
      const el = S.els.get(+m[1])?.deref();
      return el?.isConnected ? el : null;
    }
    const t = squash(at).trim().toLowerCase().replace(/^["“]|["”]$/g, "");
    const all = every(document.documentElement, (el) => acts(el) || isLink(el));
    const said = (el: Element) => label(el).toLowerCase();
    return all.find((el) => said(el) === t) ?? all.find((el) => said(el).includes(t)) ?? null;
  };

  switch (req.do) {
    case "state":
      return { url: location.href, title: document.title, ready: document.readyState };
    case "read": {
      let root: Node | null = document.body;
      if (req.selector) {
        const found = [...document.querySelectorAll(req.selector)];
        if (!found.length) return { error: `Nothing on the page matches ${req.selector}.` };
        return { text: found.slice(0, 50).map(markdown).join("\n\n") };
      }
      if (!root) return { text: "" };
      const whole = markdown(root);
      // an article surrounded by menus: the article
      root = document.querySelector("main, [role=main]") ?? (document.querySelectorAll("article").length === 1 ? document.querySelector("article") : null);
      const main = root ? markdown(root) : "";
      return main.length > 400 && main.length > whole.length * 0.2 ? { text: main, partial: whole.length - main.length > 500 } : { text: whole };
    }
    case "elements": {
      const els = every(document.documentElement, (el) => acts(el) || isLink(el));
      const lines: string[] = [];
      const seen = new Set<string>();
      for (const el of els) {
        if (isLink(el)) {
          const t = label(el);
          const k = `${t}|${el.href}`;
          if (!t || seen.has(k)) continue;
          seen.add(k);
          lines.push(`@${ref(el)} link ${JSON.stringify(t)} → ${href(el)}`);
        } else lines.push(describe(el).slice(1, -1));
      }
      return { text: lines.join("\n") };
    }
    case "extract": {
      const pick = (from: Element, spec: string): string | null => {
        const [sel, attr] = spec.split("@");
        const el = sel.trim() ? from.querySelector(sel.trim()) : from;
        if (!el) return null;
        if (!attr) return squash((el as HTMLElement).innerText ?? el.textContent ?? "").trim();
        const v = attr === "href" || attr === "src" ? (el as any)[attr] : el.getAttribute(attr);
        return v == null ? null : String(v);
      };
      const rows = [...document.querySelectorAll(req.each || "body")].slice(0, 500).map((el) => Object.fromEntries(Object.entries(req.fields ?? {}).map(([k, spec]) => [k, pick(el, String(spec))])));
      return { rows: rows.filter((r) => Object.values(r).some((v) => v)) };
    }
    case "target": {
      const el = find(req.at ?? "") as HTMLElement | null;
      if (!el) return { error: `There's no ${/^@?\d+$/.test(req.at ?? "") ? `element ${req.at}` : `“${req.at}”`} on the page now. Read it again with browser_read.` };
      // a link that opens a tab opens here instead
      const a = el.closest("a");
      if (a?.target) a.target = "_self";
      el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" as ScrollBehavior });
      let r = el.getBoundingClientRect();
      // the box of a wrapped link isn't where its text is
      if (el.getClientRects().length > 1) r = el.getClientRects()[0] as DOMRect;
      let x = r.left + r.width / 2;
      let y = r.top + r.height / 2;
      let w: Window | null = el.ownerDocument.defaultView;
      while (w && w !== window && w.frameElement) {
        const f = w.frameElement.getBoundingClientRect();
        x += f.left;
        y += f.top;
        w = w.parent;
      }
      let top = el.ownerDocument === document ? document.elementFromPoint(x, y) : null;
      while (top?.shadowRoot) {
        const inner = top.shadowRoot.elementFromPoint(x, y);
        if (!inner || inner === top) break;
        top = inner;
      }
      const covered = top && top !== el && !el.contains(top) && !top.contains(el) && !(top.getRootNode() as any).host?.contains?.(el) && !(el as HTMLInputElement).labels?.[0]?.contains(top);
      return {
        x,
        y,
        width: r.width,
        height: r.height,
        name: label(el),
        kind: el.tagName === "INPUT" ? (el as HTMLInputElement).type : el.tagName.toLowerCase(),
        secret: secret(el),
        editable: el.matches(FIELD) || el.matches(ROLE_FIELD) || !!el.closest("[contenteditable=true]"),
        disabled: !!(el as HTMLInputElement).disabled,
        covered: covered ? label(top as Element) || (top as Element).tagName.toLowerCase() : null,
      };
    }
    case "select": {
      const el = find(req.at ?? "");
      if (!(el instanceof HTMLSelectElement)) return { error: "That isn't a choice list. Click it instead." };
      const want = squash(req.value ?? "").trim().toLowerCase();
      const o = [...el.options].find((x) => x.value.toLowerCase() === want || squash(x.text).trim().toLowerCase() === want) ?? [...el.options].find((x) => squash(x.text).toLowerCase().includes(want));
      if (!o) return { error: `No option says “${req.value}”. There are: ${[...el.options].slice(0, 40).map((x) => squash(x.text).trim()).join(", ")}` };
      el.value = o.value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return { name: label(el), chosen: squash(o.text).trim() };
    }
  }
}
