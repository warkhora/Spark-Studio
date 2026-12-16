import DOMPurify from "dompurify";
import { marked } from "marked";
import { memo, useMemo, type MouseEvent } from "react";

marked.setOptions({ gfm: true, breaks: false });

const renderer = new marked.Renderer();
renderer.code = ({ text, lang }) => {
  const safe = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const l = (lang ?? "").split(/\s/)[0].replace(/[^\w+#.-]/g, "");
  return `<pre${l ? ` data-lang="${l}"` : ""}><button class="copy-btn" type="button">Copy</button><code>${safe}</code></pre>`;
};
renderer.link = ({ href, text }) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;

DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") {
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer");
  }
});

function onClick(e: MouseEvent<HTMLDivElement>) {
  const btn = (e.target as HTMLElement).closest(".copy-btn");
  if (!btn) return;
  const code = btn.parentElement?.querySelector("code")?.textContent ?? "";
  void navigator.clipboard
    ?.writeText(code)
    .then(
      () => {
        btn.textContent = "Copied";
        setTimeout(() => (btn.textContent = "Copy"), 1200);
      },
      // the window wasn't focused, or the clipboard is blocked: nothing to undo
      () => undefined
    );
}

export const Markdown = memo(function Markdown({ text, streaming }: { text: string; streaming?: boolean }) {
  const html = useMemo(() => {
    // close an unterminated fence while streaming so layout doesn't jump
    let src = text;
    if (streaming && (src.match(/```/g)?.length ?? 0) % 2 === 1) src += "\n```";
    const raw = marked.parse(src, { renderer, async: false }) as string;
    return DOMPurify.sanitize(raw, { ADD_ATTR: ["target", "data-lang"] });
  }, [text, streaming]);
  return <div className="md text-[14px] leading-[1.65]" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />;
});
