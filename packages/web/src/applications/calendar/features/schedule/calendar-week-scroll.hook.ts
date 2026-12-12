import { useCallback, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import {
  calendarDayKey,
  moveCalendarDay,
  startOfCalendarWeek,
} from "../../model/calendar-dates.lib";
import { CALENDAR_WEEK_BUFFER } from "../../model/calendar-ranges.lib";
import type { KeyboardEvent } from "react";

interface HourRange {
  firstHour: number;
  lastHour: number;
}

interface WeekScrollProps extends HourRange {
  date: Date;
  weekKey: string;
  onWeekChange: (date: Date) => void;
}

interface WeekViewport {
  viewportWidth: number;
  weekWidth: number;
  visibleWidth: number;
  left: number;
}

interface WeekPosition {
  weekKey: string;
  offset: number;
}

interface HourGeometry {
  firstHour: number;
  hourHeight: number;
  top: number;
}

const CURRENT_WEEK = CALENDAR_WEEK_BUFFER;
const LAST_WEEK = 2 * CALENDAR_WEEK_BUFFER;
const SCROLL_END_DELAY = 140;

function measureViewport(viewport: HTMLElement, surface: HTMLDivElement, week: HTMLElement | null) {
  const weekWidth = week?.getBoundingClientRect().width ?? 0;
  if (weekWidth <= 0) return null;
  const gutterWidth = surface.getBoundingClientRect().width - (LAST_WEEK + 1) * weekWidth;
  const viewportWidth = viewport.clientWidth;
  return { viewportWidth, weekWidth, visibleWidth: Math.max(0, viewportWidth - gutterWidth) };
}

function clampOffset(offset: number, { weekWidth, visibleWidth }: Omit<WeekViewport, "left">) {
  return Math.min(Math.max(0, offset), Math.max(0, weekWidth - visibleWidth));
}

export function useCalendarWeekScroll({
  date,
  weekKey,
  firstHour,
  lastHour,
  onWeekChange,
}: WeekScrollProps) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const activeWeekRef = useRef<HTMLDivElement>(null);
  const position = useRef<WeekViewport | null>(null);
  const nativeScroll = useRef(false);
  const requestedWeek = useRef<WeekPosition | null>(null);
  const hourGeometry = useRef<HourGeometry | null>(null);
  const positionedWeek = useRef<string | null>(null);
  const keepVisibleHour = useRef(false);
  const shownMask = useRef(1 << CURRENT_WEEK);
  const [visibleWeeks, setVisibleWeeks] = useState(1 << CURRENT_WEEK);
  const [frozenRange, setFrozenRange] = useState<(HourRange & { weekKey: string }) | null>(null);
  const range = frozenRange?.weekKey === weekKey ? frozenRange : { firstHour, lastHour };

  const updateVisibleWeeks = useCallback((viewport: HTMLElement, view: WeekViewport) => {
    const { left, weekWidth, visibleWidth } = view;
    const first = Math.max(0, Math.floor((left + 0.5) / weekWidth));
    const last = Math.min(LAST_WEEK, Math.floor((left + visibleWidth - 0.5) / weekWidth));
    let mask = 0;
    for (let week = first; week <= last; week++) mask |= 1 << week;
    if (mask === shownMask.current) return;

    const focusedWeek =
      viewport.ownerDocument.activeElement?.closest<HTMLElement>("[data-week-index]");
    if (
      focusedWeek &&
      viewport.contains(focusedWeek) &&
      !(mask & (1 << Number(focusedWeek.dataset.weekIndex)))
    ) {
      viewport.focus({ preventScroll: true });
    }
    shownMask.current = mask;
    setVisibleWeeks(mask);
  }, []);

  const setPosition = useCallback(
    (viewport: HTMLElement, size: Omit<WeekViewport, "left">, offset: number) => {
      // Each date-keyed week keeps its nodes when moving from an outer slot to the middle.
      viewport.scrollLeft = CURRENT_WEEK * size.weekWidth + clampOffset(offset, size);
      position.current = { ...size, left: viewport.scrollLeft };
      updateVisibleWeeks(viewport, position.current);
    },
    [updateVisibleWeeks],
  );

  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    const viewport = surface?.parentElement;
    if (!surface || !viewport) return;
    const size = measureViewport(viewport, surface, activeWeekRef.current);
    if (!size) return;

    if (positionedWeek.current !== null && positionedWeek.current !== weekKey) {
      keepVisibleHour.current = true;
    }
    positionedWeek.current = weekKey;
    const requested = requestedWeek.current;
    requestedWeek.current = null;
    nativeScroll.current = false;
    setPosition(viewport, size, requested?.weekKey === weekKey ? requested.offset : 0);
  }, [setPosition, weekKey]);

  useLayoutEffect(() => {
    const viewport = surfaceRef.current?.parentElement;
    const body = bodyRef.current;
    if (!viewport || !body) return;

    const hourHeight = body.getBoundingClientRect().height / (range.lastHour - range.firstHour);
    if (hourHeight <= 0) return;
    const previous = hourGeometry.current;
    if (previous && keepVisibleHour.current && !nativeScroll.current) {
      // Initial data shows the complete range from its first hour. Once users browse, preserve their position.
      const hour = previous.firstHour + previous.top / previous.hourHeight;
      viewport.scrollTo({ top: (hour - range.firstHour) * hourHeight, behavior: "instant" });
    }
    hourGeometry.current = { firstHour: range.firstHour, hourHeight, top: viewport.scrollTop };
  }, [range.firstHour, range.lastHour]);

  const recordScroll = useEffectEvent((viewport: HTMLElement) => {
    const hours = hourGeometry.current;
    if (hours && hours.top !== viewport.scrollTop) {
      keepVisibleHour.current = true;
      hours.top = viewport.scrollTop;
    }
    const view = position.current;
    // Scroll snapping can move the offset after a resize before the observer updates our geometry.
    if (
      view?.viewportWidth !== viewport.clientWidth ||
      Math.abs(viewport.scrollLeft - view.left) < 0.5
    ) {
      return false;
    }

    view.left = viewport.scrollLeft;
    keepVisibleHour.current = true;
    updateVisibleWeeks(viewport, view);
    if (!nativeScroll.current) {
      nativeScroll.current = true;
      setFrozenRange({ weekKey, firstHour: range.firstHour, lastHour: range.lastHour });
    }
    return true;
  });

  const finishScroll = useEffectEvent((viewport: HTMLElement) => {
    const view = position.current;
    if (
      !nativeScroll.current ||
      view?.viewportWidth !== viewport.clientWidth ||
      requestedWeek.current
    ) {
      return;
    }
    nativeScroll.current = false;
    setFrozenRange(null);

    const center = view.left + view.visibleWidth / 2;
    const index = Math.min(LAST_WEEK, Math.max(0, Math.floor(center / view.weekWidth)));
    if (index === CURRENT_WEEK) return;

    const nextDate = moveCalendarDay(date, (index - CURRENT_WEEK) * 7);
    requestedWeek.current = {
      weekKey: calendarDayKey(startOfCalendarWeek(nextDate)),
      offset: view.left - index * view.weekWidth,
    };
    onWeekChange(nextDate);
  });

  const resizeViewport = useEffectEvent((viewport: HTMLElement, surface: HTMLDivElement) => {
    const geometry = hourGeometry.current;
    const body = bodyRef.current;
    if (geometry && body) {
      geometry.hourHeight =
        body.getBoundingClientRect().height / (range.lastHour - range.firstHour);
      geometry.top = viewport.scrollTop;
    }

    const size = measureViewport(viewport, surface, activeWeekRef.current);
    const previous = position.current;
    if (
      !size ||
      (size.weekWidth === previous?.weekWidth && size.visibleWidth === previous.visibleWidth)
    )
      return;

    nativeScroll.current = false;
    setFrozenRange(null);
    const fraction = previous ? previous.left / previous.weekWidth - CURRENT_WEEK : 0;
    setPosition(viewport, size, fraction * size.weekWidth);
  });

  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    const viewport = surface?.parentElement;
    if (!surface || !viewport) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hasScrollEnd = "onscrollend" in viewport;
    const onScrollEnd = () => finishScroll(viewport);
    const onScroll = () => {
      if (!recordScroll(viewport) || hasScrollEnd) return;
      clearTimeout(timer);
      timer = setTimeout(onScrollEnd, SCROLL_END_DELAY);
    };
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => resizeViewport(viewport, surface));

    viewport.addEventListener("scroll", onScroll, { passive: true });
    viewport.addEventListener("scrollend", onScrollEnd);
    observer?.observe(viewport);
    return () => {
      viewport.removeEventListener("scroll", onScroll);
      viewport.removeEventListener("scrollend", onScrollEnd);
      observer?.disconnect();
      clearTimeout(timer);
    };
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (
      event.target !== event.currentTarget ||
      (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
    )
      return;
    event.preventDefault();
    onWeekChange(moveCalendarDay(date, event.key === "ArrowRight" ? 7 : -7));
  }

  return { activeWeekRef, bodyRef, surfaceRef, visibleWeeks, range, onKeyDown };
}
