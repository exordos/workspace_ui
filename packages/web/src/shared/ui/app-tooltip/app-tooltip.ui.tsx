import { cloneElement, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { positionTooltip } from "./app-tooltip-placement.lib";
import type { TooltipAlign, TooltipSide } from "./app-tooltip-placement.lib";
import type { KeyboardEvent as ReactKeyboardEvent, ReactElement, ReactNode } from "react";

interface AppTooltipProps {
  children: ReactElement<{ "aria-describedby"?: string }>;
  content: ReactNode;
  side?: TooltipSide;
  align?: TooltipAlign;
  size?: "default" | "compact";
  textTone?: "default" | "primary";
  closeDelay?: number;
  closeOnClick?: boolean;
  className?: string;
  wrapperClassName?: string;
}

const DEFAULT_CLOSE_DELAY = 120;

/** Wrap a single focusable trigger; tooltip content should not contain controls. */
export function AppTooltip({
  children,
  content,
  side = "bottom",
  align = "end",
  size = "default",
  textTone = "default",
  closeDelay = DEFAULT_CLOSE_DELAY,
  closeOnClick = false,
  className = "",
  wrapperClassName = "",
}: Readonly<AppTooltipProps>) {
  const id = useId();
  const triggerRef = useRef<HTMLSpanElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoveredRef = useRef(false);
  const focusKeepsOpenRef = useRef(false);
  const [open, setOpen] = useState(false);

  const cancelClose = () => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const show = () => {
    cancelClose();
    setOpen(true);
  };

  const dismissOnClick = () => {
    // Click focus must not pin the hint on the next hover. Keep DOM focus intact.
    focusKeepsOpenRef.current = false;
    cancelClose();
    setOpen(false);
  };

  const closeIfInactive = () => {
    if (!hoveredRef.current && !focusKeepsOpenRef.current) {
      setOpen(false);
    }
  };

  const scheduleClose = () => {
    cancelClose();
    if (closeDelay <= 0) {
      closeIfInactive();
      return;
    }
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      closeIfInactive();
    }, closeDelay);
  };

  const scrollWithKeyboard = (event: ReactKeyboardEvent<HTMLSpanElement>) => {
    const panel = panelRef.current;
    if (
      !open ||
      !event.currentTarget.contains(document.activeElement) ||
      panel?.style.visibility !== "visible" ||
      panel.scrollHeight <= panel.clientHeight ||
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;

    const maxScroll = panel.scrollHeight - panel.clientHeight;
    let nextScroll = panel.scrollTop;
    switch (event.key) {
      case "ArrowDown":
        nextScroll += 40;
        break;
      case "ArrowUp":
        nextScroll -= 40;
        break;
      case "PageDown":
        nextScroll += panel.clientHeight;
        break;
      case "PageUp":
        nextScroll -= panel.clientHeight;
        break;
      case "Home":
        nextScroll = 0;
        break;
      case "End":
        nextScroll = maxScroll;
        break;
      default:
        return;
    }
    // Read clipped content without moving focus away from the trigger.
    panel.scrollTop = Math.max(0, Math.min(nextScroll, maxScroll));
    event.preventDefault();
    event.stopPropagation();
  };

  useEffect(() => () => cancelClose(), []);

  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    if (!open || !trigger || !panel) return;

    let frame: number | null = null;
    const schedulePosition = () => {
      if (frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        positionTooltip(trigger, panel, side, align);
      });
    };
    const onScroll = (event: Event) => {
      if (!(event.target instanceof Node && panel.contains(event.target))) schedulePosition();
    };
    positionTooltip(trigger, panel, side, align);
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedulePosition);
    observer?.observe(trigger);
    if (contentRef.current) observer?.observe(contentRef.current);
    window.addEventListener("resize", schedulePosition);
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", schedulePosition);
    viewport?.addEventListener("scroll", schedulePosition);
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      cancelClose();
      setOpen(false);
    };
    document.addEventListener("keydown", dismissOnEscape);

    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", schedulePosition);
      window.removeEventListener("scroll", onScroll, true);
      viewport?.removeEventListener("resize", schedulePosition);
      viewport?.removeEventListener("scroll", schedulePosition);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, [open, side, align, size]);

  const describedBy = [children.props["aria-describedby"], open ? id : undefined]
    .filter(Boolean)
    .join(" ");

  return (
    <>
      <span
        ref={triggerRef}
        role="presentation"
        className={`inline-flex shrink-0 ${wrapperClassName}`.trim()}
        onKeyDown={scrollWithKeyboard}
        onClickCapture={closeOnClick ? dismissOnClick : undefined}
        onPointerEnter={(event) => {
          // Replacing an icon can repeat enter or lose leave. Entry from another element is real.
          if (closeOnClick && hoveredRef.current && !(event.relatedTarget instanceof Element))
            return;
          hoveredRef.current = true;
          show();
        }}
        onPointerLeave={() => {
          hoveredRef.current = false;
          scheduleClose();
        }}
        onFocus={() => {
          focusKeepsOpenRef.current = true;
          show();
        }}
        onBlur={() => {
          focusKeepsOpenRef.current = false;
          scheduleClose();
        }}
      >
        {cloneElement(children, { "aria-describedby": describedBy || undefined })}
      </span>
      {open
        ? createPortal(
            <div
              ref={panelRef}
              id={id}
              role="tooltip"
              tabIndex={-1}
              className={`fixed z-toast overflow-y-auto rounded-xl border border-border-subtle bg-bg-elevated text-sm leading-relaxed shadow-xl [overflow-wrap:anywhere] ${
                size === "compact" ? "w-max px-2 py-1" : "w-80 px-4 py-3"
              } ${textTone === "primary" ? "text-text-primary" : "text-text-secondary"} ${className}`.trim()}
              style={{ visibility: "hidden" }}
              onPointerEnter={() => {
                hoveredRef.current = true;
                cancelClose();
              }}
              onPointerLeave={() => {
                hoveredRef.current = false;
                scheduleClose();
              }}
            >
              <div ref={contentRef}>{content}</div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
