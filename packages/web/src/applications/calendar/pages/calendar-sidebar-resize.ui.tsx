const MIN_WIDTH = 208;
const MAX_WIDTH = 600;
// Match the fixed right panel width in the messenger.
const RIGHT_DEFAULT_WIDTH = 315;
const storageKey = (side: "left" | "right") => `workspace-calendar-sidebar-${side}-width`;
export const calendarSidebarBounds = () => ({
  min: MIN_WIDTH,
  max: Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(window.innerWidth * 0.4))),
});
export function calendarSidebarResize(side: "left" | "right") {
  return {
    name: storageKey(side),
    side,
    ...(side === "right" && {
      getBounds: calendarSidebarBounds,
      defaultWidth: RIGHT_DEFAULT_WIDTH,
    }),
  };
}
