export type CalendarColor = "orange" | "yellow" | "purple" | "green" | "blue" | "red";

export type CalendarView = "day" | "week" | "month";

export interface CalendarEvent {
  id: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  color: CalendarColor;
  calendarId: string;
  location?: string;
  participantIds?: readonly string[];
  authorId?: string;
  calendarName?: string;
}
