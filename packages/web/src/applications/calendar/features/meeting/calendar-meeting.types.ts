import type { SelectOption } from "~/shared/ui/select";
import type { CalendarColor, CalendarEvent, CalendarPerson } from "../../model/calendar.types";
import type { Ref } from "react";

export type CalendarMeetingScope = "occurrence" | "series";

export interface CalendarMeetingCategory {
  id: string;
  name: string;
  color: CalendarColor;
}

export interface CalendarEventDraft {
  title: string;
  description: string;
  calendarId: string;
  startsAt: Date;
  endsAt: Date;
  location: string;
}

export interface CalendarMeetingDraft extends Omit<CalendarEventDraft, "description"> {
  participants: readonly CalendarPerson[];
  categoryId: string;
  allDay: boolean;
  repeat: "none" | "daily" | "weekly" | "monthly";
  notification: "none" | "email";
  reminder: "none" | "5" | "15" | "30" | "60";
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

export interface CalendarMeetingPreviewDialogProps extends CalendarMeetingDialogBaseProps {
  type?: "preview";
  draft: CalendarMeetingDraft;
  categories: readonly CalendarMeetingCategory[];
  contacts: readonly CalendarPerson[];
  onDraftChange: (draft: CalendarMeetingDraft) => void;
  onSubmit: (scope: CalendarMeetingScope) => void;
  onDelete?: (scope: CalendarMeetingScope) => void;
  onRequestLink?: () => void;
}

export type CalendarOperationIssue = "failed" | "unknown" | "stale";

export interface CalendarEventMutationFeedback {
  pending?: boolean;
  issue?: CalendarOperationIssue;
  onReconcile?: () => void;
}

export interface CalendarEventDialogProps
  extends CalendarMeetingDialogBaseProps, CalendarEventMutationFeedback {
  type: "event";
  draft: CalendarEventDraft;
  calendarName?: string;
  onDraftChange: (draft: CalendarEventDraft) => void;
  onSubmit: () => void;
  onDelete?: () => void;
  /** The current calendar no longer permits writes or the event was removed. */
  readOnly?: boolean;
  changedRemotely?: boolean;
  retryOriginal?: boolean;
  onRetryOriginal?: () => void;
  createConflict?: boolean;
  onOpenFoundEvent?: () => void;
}

export type CalendarMeetingDialogProps =
  CalendarMeetingPreviewDialogProps | CalendarEventDialogProps;

export interface CalendarMeetingDetailsProps {
  event: CalendarEvent;
  description?: string;
  headingRef?: Ref<HTMLHeadingElement>;
  onClose: () => void;
  onJoin?: (event: CalendarEvent) => void;
  onEdit?: (event: CalendarEvent) => void;
  onMove?: (event: CalendarEvent) => void;
}
