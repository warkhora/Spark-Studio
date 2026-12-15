/* A small picture of a board for the Hub and the minimap. */

import { boundsOf } from "@/core/cowork/canvas";
import type { CanvasData } from "@/core/cowork/types";
import { penPath, shapePath } from "./svg";

export function CanvasThumb({ d }: { d: CanvasData }) {
  const b = boundsOf(d.items);
  if (!b)
    return (
      <div className="absolute inset-0 grid place-items-center text-[10px] text-faint" style={{ backgroundImage: "radial-gradient(var(--color-line-strong) 1px, transparent 1px)", backgroundSize: "10px 10px" }}>
        Empty board
      </div>
    );
  const pad = Math.max(b.w, b.h) * 0.06 + 10;
  return (
    <svg className="absolute inset-0 h-full w-full" viewBox={`${b.x - pad} ${b.y - pad} ${b.w + pad * 2} ${b.h + pad * 2}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      {d.items
        .filter((i) => i.kind === "frame")
        .map((i) => (
          <rect key={i.id} x={i.x} y={i.y} width={i.w} height={i.h} rx={12} fill={i.color ?? "#9bd0ff"} fillOpacity={0.12} stroke={i.color ?? "#9bd0ff"} strokeWidth={Math.max(2, b.w / 300)} />
        ))}
      {d.items.map((i) =>
        i.kind === "frame" ? null : i.kind === "pen" && i.points ? (
          <path key={i.id} transform={`translate(${i.x} ${i.y})`} d={penPath(i.points)} fill="none" stroke={i.color ?? "#94a3b8"} strokeWidth={(i.penW ?? 3) * 1.5} strokeOpacity={i.highlighter ? 0.35 : 1} />
        ) : i.kind === "shape" ? (
          <path key={i.id} transform={`translate(${i.x} ${i.y})`} d={shapePath(i.shape, i.w, i.h)} fill={i.color ?? "#9bd0ff"} />
        ) : i.kind === "text" ? (
          <rect key={i.id} x={i.x} y={i.y + i.h * 0.3} width={i.w * 0.7} height={i.h * 0.4} rx={4} fill="var(--color-muted)" fillOpacity={0.5} />
        ) : (
          <rect key={i.id} x={i.x} y={i.y} width={i.w} height={i.h} rx={i.kind === "card" ? 10 : 4} fill={i.kind === "card" ? "#ffffff" : (i.color ?? "#ffe066")} fillOpacity={i.kind === "image" ? 0.35 : 1} />
        )
      )}
    </svg>
  );
}
