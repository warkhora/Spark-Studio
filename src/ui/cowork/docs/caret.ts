/* Caret and selection helpers for the contentEditable blocks. */

import { cleanHtml } from "@/core/cowork/types";

const htmlOf = (frag: DocumentFragment) => {
  const d = document.createElement("div");
  d.appendChild(frag);
  return cleanHtml(d.innerHTML);
};

/** the block's HTML before and after the caret */
export function splitAtCaret(el: HTMLElement): { before: string; after: string } | null {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  if (!el.contains(r.startContainer)) return null;
  const a = document.createRange();
  a.selectNodeContents(el);
  a.setEnd(r.startContainer, r.startOffset);
  const b = document.createRange();
  b.selectNodeContents(el);
  b.setStart(r.endContainer, r.endOffset);
  return { before: htmlOf(a.cloneContents()), after: htmlOf(b.cloneContents()) };
}

export function caretAtStart(el: HTMLElement): boolean {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
  const r = document.createRange();
  r.selectNodeContents(el);
  r.setEnd(sel.getRangeAt(0).startContainer, sel.getRangeAt(0).startOffset);
  return r.toString().length === 0 && !r.cloneContents().querySelector("img,br");
}

export function caretAtEnd(el: HTMLElement): boolean {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
  const r = document.createRange();
  r.selectNodeContents(el);
  r.setStart(sel.getRangeAt(0).endContainer, sel.getRangeAt(0).endOffset);
  return r.toString().length === 0;
}

/** is the caret on the first (or last) visual line of the element? */
export function caretOnEdgeLine(el: HTMLElement, edge: "top" | "bottom"): boolean {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return false;
  const rects = sel.getRangeAt(0).getClientRects();
  const box = el.getBoundingClientRect();
  if (!rects.length) return true;
  const r = rects[0];
  const line = parseFloat(getComputedStyle(el).lineHeight) || 24;
  return edge === "top" ? r.top - box.top < line * 0.9 : box.bottom - r.bottom < line * 0.9;
}

/** put the caret at a character offset (or the end) */
export function placeCaret(el: HTMLElement, at: number | "end" | "start" = "end"): void {
  el.focus({ preventScroll: false });
  const sel = window.getSelection();
  if (!sel) return;
  const r = document.createRange();
  if (at === "end" || at === "start") {
    r.selectNodeContents(el);
    r.collapse(at === "start");
  } else {
    let left = at;
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let node: Node | null = walk.nextNode();
    let done = false;
    while (node) {
      const len = node.textContent?.length ?? 0;
      if (left <= len) {
        r.setStart(node, left);
        done = true;
        break;
      }
      left -= len;
      node = walk.nextNode();
    }
    if (!done) {
      r.selectNodeContents(el);
      r.collapse(false);
    } else r.collapse(true);
  }
  sel.removeAllRanges();
  sel.addRange(r);
}

/** characters before the caret, in the element's text */
export function caretOffset(el: HTMLElement): number {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return 0;
  const r = document.createRange();
  r.selectNodeContents(el);
  r.setEnd(sel.getRangeAt(0).startContainer, sel.getRangeAt(0).startOffset);
  return r.toString().length;
}

/** the text just before the caret, for "/" and markdown shortcuts */
export function textBeforeCaret(el: HTMLElement): string {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return "";
  const r = document.createRange();
  r.selectNodeContents(el);
  r.setEnd(sel.getRangeAt(0).startContainer, sel.getRangeAt(0).startOffset);
  return r.toString();
}

/** delete n characters before the caret (the typed "/query" once a command is picked) */
export function deleteBack(n: number): void {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || n <= 0) return;
  for (let i = 0; i < n; i++) sel.modify("extend", "backward", "character");
  sel.getRangeAt(0).deleteContents();
}

/** the block the selection is in */
export function selectionBlock(): { id: string; el: HTMLElement; text: string; rect: DOMRect } | null {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
  const r = sel.getRangeAt(0);
  const host = (r.commonAncestorContainer.nodeType === 1 ? (r.commonAncestorContainer as HTMLElement) : r.commonAncestorContainer.parentElement)?.closest<HTMLElement>("[data-block]");
  if (!host) return null;
  const text = sel.toString();
  if (!text.trim()) return null;
  return { id: host.dataset.block!, el: host, text, rect: r.getBoundingClientRect() };
}

/** wrap the selection in an inline tag, or take it off */
export function toggleInline(tag: "b" | "i" | "u" | "s" | "code" | "mark"): void {
  const cmd = { b: "bold", i: "italic", u: "underline", s: "strikeThrough" } as const;
  if (tag in cmd) {
    document.execCommand(cmd[tag as keyof typeof cmd]);
    return;
  }
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || sel.isCollapsed) return;
  const r = sel.getRangeAt(0);
  const inside = (r.commonAncestorContainer.nodeType === 1 ? (r.commonAncestorContainer as HTMLElement) : r.commonAncestorContainer.parentElement)?.closest(tag);
  if (inside) {
    const parent = inside.parentNode!;
    while (inside.firstChild) parent.insertBefore(inside.firstChild, inside);
    parent.removeChild(inside);
  } else {
    const w = document.createElement(tag);
    w.appendChild(r.extractContents());
    r.insertNode(w);
    sel.removeAllRanges();
    const nr = document.createRange();
    nr.selectNodeContents(w);
    sel.addRange(nr);
  }
  // let the block save what changed
  (r.commonAncestorContainer.nodeType === 1 ? (r.commonAncestorContainer as HTMLElement) : r.commonAncestorContainer.parentElement)?.closest<HTMLElement>("[contenteditable]")?.dispatchEvent(new Event("input", { bubbles: true }));
}

/** an image file → a data URL no bigger than it needs to be */
export function shrinkImage(file: File, max = 1600): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL(file.type === "image/png" && file.size < 400_000 ? "image/png" : "image/jpeg", 0.85));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That isn't an image this app can read."));
    };
    img.src = url;
  });
}
