import { useLayoutEffect, useRef, useState } from "react";

export type GlideTabItem<T extends string> = {
  id: T;
  label: string;
  dirty?: boolean;
  dirtyLabel?: string;
};

export function GlideTabs<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
}: {
  items: GlideTabItem<T>[];
  value: T;
  onChange: (id: T) => void;
  ariaLabel: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [indicator, setIndicator] = useState({ x: 0, y: 0, width: 0, height: 0, ready: false });

  useLayoutEffect(() => {
    const list = listRef.current;
    const active = tabRefs.current[value];
    if (!list || !active) return;

    const update = () => {
      setIndicator({
        x: active.offsetLeft,
        y: active.offsetTop,
        width: active.offsetWidth,
        height: active.offsetHeight,
        ready: true,
      });
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(list);
    observer.observe(active);
    return () => observer.disconnect();
  }, [value, items]);

  return (
    <div ref={listRef} className="glide-tabs" role="tablist" aria-label={ariaLabel}>
      <span
        aria-hidden="true"
        className="glide-tab-indicator"
        style={{
          transform: `translate(${indicator.x}px, ${indicator.y}px)`,
          width: indicator.width,
          height: indicator.height,
          opacity: indicator.ready ? 1 : 0,
        }}
      />
      {items.map((item) => {
        const selected = value === item.id;
        return (
          <button
            key={item.id}
            ref={(el) => {
              tabRefs.current[item.id] = el;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            className="glide-tab"
            onClick={() => onChange(item.id)}
          >
            {item.label}
            {item.dirty && (
              <span className="glide-tab-dot" aria-label={item.dirtyLabel ?? "Unsaved changes"} />
            )}
          </button>
        );
      })}
    </div>
  );
}
