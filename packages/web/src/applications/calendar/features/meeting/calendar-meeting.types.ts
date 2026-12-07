import type { SelectOption } from "~/shared/ui/select";
import type { CalendarEvent } from "../../model/calendar.types";
import type { Ref } from "react";

export interface CalendarEventDraft {
  title: string;
  description: string;
  calendarId: string;
  startsAt: Date;
  endsAt: Date;
  location: string;
}

interface CalendarMeetingDialogBaseProps {
  open: boolean;
  mode: "create" | "edit";
  calendarOptions: readonly SelectOption[];
  onOpenChange: (open: boolean) => void;
  /** Change to resume an existing minimized editor. */
  resumeRequest?: number;
  /** Resolves a focus target if the edit or create opener has disappeared. */
  getFallbackFocus?: () => HTMLElement | null;
}

export type CalendarOperationIssue = "failed" | "unknown" | "stale";

export interface CalendarEventMutationFeedback {
  pending?: boolean;
  issue?: CalendarOperationIssue;
  onReconcile?: () => void;
}

export interface CalendarEventDialogProps
  extends CalendarMeetingDialogBaseProps, CalendarEventMutationFeedback {
  draft: CalendarEventDraft;
  calendarName?: string;
  onDraftChange: (draft: CalendarEventDraft) => void;
  onSubmit: () => void;
  onDelete?: () => void;
  /** The current calendar no longer permits writes or the event was removed. */
  readOnly?: boolean;
  accessDenied?: boolean;
  changedRemotely?: boolean;
  retryOriginal?: boolean;
  onRetryOriginal?: () => void;
  createConflict?: boolean;
  onOpenFoundEvent?: () => void;
}

export interface CalendarMeetingDetailsProps {
  event: CalendarEvent;
  description?: string;
  headingRef?: Ref<HTMLHeadingElement>;
  onClose: () => void;
  onEdit?: (event: CalendarEvent) => void;
  onMove?: (event: CalendarEvent) => void;
}
