export type CalendarColor = "orange" | "yellow" | "purple" | "green" | "blue" | "red";

export type CalendarView = "day" | "week" | "month";

export interface CalendarPerson {
  id: string;
  name: string;
  username?: string;
  initials?: string;
  avatarUrl?: string;
  color?: CalendarColor;
}

export interface CalendarEvent {
  id: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  color: CalendarColor;
  calendarId: string;
  allDay?: boolean;
  repeat?: string;
  location?: string;
  meetingUrl?: string;
  calendarName?: string;
  categoryName?: string;
  organizer?: CalendarPerson;
  participants?: readonly CalendarPerson[];
}
