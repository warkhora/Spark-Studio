/* What tells the six apps apart at a glance: a mark and a colour each. */

import type { SVGProps } from "react";
import type { CoworkKind } from "@/core/cowork/types";

export const KIND_COLOR: Record<CoworkKind, string> = { doc: "#6b9cff", slides: "#f5a524", sheet: "#3fbf7f", motion: "#e0559b", mail: "#38bdf8", canvas: "#a78bfa" };
export const KIND_SHORT: Record<CoworkKind, string> = { doc: "Docs", slides: "Slides", sheet: "Sheets", motion: "Motion", mail: "SpeedMail", canvas: "Canvas" };

export function KindIcon({ kind, size = 16, ...rest }: { kind: CoworkKind; size?: number } & SVGProps<SVGSVGElement>) {
  const c = KIND_COLOR[kind];
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" {...rest}>
      <path d="M6 2.75h8.2L19.25 7.8V20a1.25 1.25 0 0 1-1.25 1.25H6A1.25 1.25 0 0 1 4.75 20V4A1.25 1.25 0 0 1 6 2.75z" fill={c} fillOpacity={0.16} stroke={c} strokeWidth={1.5} />
      <path d="M14 3v4.5a.5.5 0 0 0 .5.5H19" stroke={c} strokeWidth={1.5} strokeLinejoin="round" />
      {kind === "doc" && <path d="M8 11.5h8M8 14.5h8M8 17.5h5" stroke={c} strokeWidth={1.5} strokeLinecap="round" />}
      {kind === "slides" && <rect x="7.5" y="11" width="9" height="6.5" rx="1.2" stroke={c} strokeWidth={1.5} />}
      {kind === "sheet" && <path d="M7.5 11h9v7h-9zM7.5 14.5h9M12 11v7" stroke={c} strokeWidth={1.4} strokeLinejoin="round" />}
      {kind === "motion" && <path d="M9.5 10.75v7l6-3.5z" fill={c} stroke={c} strokeWidth={1.2} strokeLinejoin="round" />}
      {kind === "mail" && <path d="M7 11.25h10v6.5H7zM7.3 11.6l4.7 3.4 4.7-3.4" stroke={c} strokeWidth={1.4} strokeLinejoin="round" />}
      {kind === "canvas" && <path d="M7.5 17.5c1.2-3.2 2.6-5.8 4.4-5.6 1.6.2.4 3.4 2 3.6 1 .1 1.9-1.3 2.6-2.6" stroke={c} strokeWidth={1.5} strokeLinecap="round" />}
    </svg>
  );
}

export function timeAgo(t: number): string {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`;
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}
