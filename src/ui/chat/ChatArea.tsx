import { useLayoutEffect, useRef, type ReactNode } from "react";

/** A conversation with the prompt box floating over its lower end, so that what scrolls by can be seen
    through the glass. `--dock` is how much room the prompt box takes. */
export function ChatArea({ children, dock }: { children: ReactNode; dock: ReactNode }) {
  const area = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const measure = () => area.current?.style.setProperty("--dock", `${box.current!.offsetHeight}px`);
    measure();
    const o = new ResizeObserver(measure);
    o.observe(box.current!);
    return () => o.disconnect();
  }, []);
  return (
    <div ref={area} className="relative flex min-h-0 flex-1 flex-col">
      {children}
      <div ref={box} className="chat-dock">
        {dock}
      </div>
    </div>
  );
}
