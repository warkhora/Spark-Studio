/* The Marketplace: what other people made, and how yours gets there. */

import { useState } from "react";
import { cx } from "@/ui/primitives";

const SAMPLES = [
  { id: "track", name: "Test track", kind: "3D game" },
  { id: "playground", name: "Physics playground", kind: "3D game" },
  { id: "gallery", name: "Light study", kind: "3D scene" },
] as const;

export function Market() {
  const [mine, setMine] = useState<string[]>([]);
  return (
    <section id="marketplace" className="site-section">
      <div className="grid items-center gap-x-16 gap-y-12 [&>*]:min-w-0 lg:grid-cols-[1fr_1.35fr]">
        <div>
          <h2 className="site-h2 max-w-[11ch]">Start from someone else's idea</h2>
          <p className="mt-6 max-w-[44ch] text-[18px] leading-relaxed text-muted">The Marketplace is where people share the websites, games, themes and skills they made with Spark. Try one in a safe preview, then open your own copy and change whatever you like.</p>
          <p className="mt-4 max-w-[44ch] text-[18px] leading-relaxed text-muted">Looking and copying needs no account. To publish, sign in. Only you can change or remove what's yours.</p>
        </div>
        <div className="site-glass p-5 sm:p-7">
          <div className="flex items-baseline justify-between gap-4">
            <span className="text-[15px] font-semibold">Projects</span>
            <span className="text-[12.5px] text-faint">Sample</span>
          </div>
          <ul className="mt-4 grid gap-5 sm:grid-cols-2">
            {SAMPLES.map((x, i) => {
              const got = mine.includes(x.id);
              return (
                <li key={x.id} className={cx(i === 0 && "sm:col-span-2")}>
                  <img src={`/world/${x.id}.webp`} alt="" width={1280} height={720} loading="lazy" className={cx("w-full rounded-2xl border border-line object-cover", i === 0 ? "aspect-[21/9]" : "aspect-[16/10]")} />
                  <div className="mt-2.5 flex items-center gap-3">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14.5px] font-medium">{x.name}</span>
                      <span className="block truncate text-[13px] text-faint">{got ? "In a new conversation" : x.kind}</span>
                    </span>
                    <button onClick={() => setMine(got ? mine.filter((m) => m !== x.id) : [...mine, x.id])} aria-pressed={got} className={cx("h-9 flex-none rounded-full border px-4 text-[13.5px] font-medium transition-colors", got ? "border-transparent bg-tint/10 text-muted" : "border-line-strong hover:bg-tint/8")}>
                      {got ? "Opened" : "Remix"}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </section>
  );
}
