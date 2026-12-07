import type { WorkspaceClientOptions } from "~/shared/api/workspace-client";

export interface CalendarRequestContext {
  options: WorkspaceClientOptions;
  isInvalidated: () => boolean;
  isSelectionCurrent: () => boolean;
}

export type CaptureCalendarRequest = (signal?: AbortSignal) => CalendarRequestContext | null;
