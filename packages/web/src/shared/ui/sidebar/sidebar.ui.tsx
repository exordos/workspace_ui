import { useEffect, useRef } from "react";
import { useSidebarWidth } from "./sidebar-width.hook";
import type { SidebarWidthBounds } from "./sidebar-width.hook";
import type { HTMLAttributes, KeyboardEvent, PointerEvent, ReactNode } from "react";

export interface SidebarResize {
  /** Stable, unique local storage key for this panel. */
  name: string;
  label: string;
  side?: "left" | "right";
  /** Without an explicit default, follow the current minimum until resized. */
  defaultWidth?: number;
  getBounds?: () => SidebarWidthBounds;
  handleClassName?: string;
}

export interface SidebarProps extends HTMLAttributes<HTMLElement> {
  as?: "div" | "aside";
  resize?: SidebarResize;
  children: ReactNode;
}

function defaultBounds(): SidebarWidthBounds {
  const viewport = typeof window === "undefined" ? 1800 : window.innerWidth;
  const max = Math.max(240, Math.min(720, Math.round(viewport * 0.4)));
  const min = Math.min(max, Math.max(240, Math.round(viewport * 0.12)));
  return { min, max };
}

function ResizableSidebar({
  as: Element = "div",
  resize,
  children,
  className = "",
  style,
  ...props
}: SidebarProps & { resize: SidebarResize }) {
  const {
    side = "left",
    label,
    name,
    defaultWidth,
    getBounds = defaultBounds,
    handleClassName,
  } = resize;
  const { width, min, max, onWidthChange } = useSidebarWidth({
    storageKey: name,
    defaultWidth,
    getBounds,
  });
  const cleanup = useRef<() => void>(() => {});
  useEffect(() => () => cleanup.current(), []);
  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    cleanup.current();
    const startX = event.clientX;
    const oldCursor = document.body.style.cursor;
    const oldSelect = document.body.style.userSelect;
    const move = (next: globalThis.PointerEvent) =>
      onWidthChange(width + (next.clientX - startX) * (side === "left" ? 1 : -1));
    const stop = () => {
      cleanup.current = () => {};
      document.body.style.cursor = oldCursor;
      document.body.style.userSelect = oldSelect;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    cleanup.current = stop;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 40 : 16;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const delta = (event.key === "ArrowRight" ? step : -step) * (side === "left" ? 1 : -1);
      onWidthChange(width + delta);
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      onWidthChange(event.key === "Home" ? min : max);
    }
  };
  return (
    <Element
      {...props}
      className={`relative min-h-0 min-w-0 ${className}`}
      style={{ ...style, width }}
    >
      {children}
      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        title={label}
        aria-orientation="vertical"
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={width}
        className={`absolute top-0 z-base h-full w-2 cursor-col-resize touch-none outline-none after:absolute after:inset-y-3 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:rounded-full after:bg-accent after:opacity-0 after:transition-opacity hover:after:opacity-100 focus-visible:after:opacity-100 active:after:opacity-100 ${side === "left" ? "-right-1" : "-left-1"} ${handleClassName ?? ""}`}
        onPointerDown={start}
        onKeyDown={keyDown}
      />
    </Element>
  );
}

export function Sidebar({ resize, ...props }: SidebarProps) {
  if (resize) return <ResizableSidebar {...props} resize={resize} />;
  const { as: Element = "div", children, className = "", ...rest } = props;
  return (
    <Element {...rest} className={`relative min-h-0 min-w-0 ${className}`}>
      {children}
    </Element>
  );
}
