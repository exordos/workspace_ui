import { moveCalendarDay } from "../model/calendar-dates.lib";
import type { CalendarEventDraft } from "../features/meeting";
import type { CalendarFilterGroup } from "../features/navigation";
import type { CalendarEvent } from "../model/calendar.types";

export const previewDay = new Date(2025, 10, 11, 12, 45);
export const previewMonth = new Date(2026, 9, 14, 12, 45);
export const previewMeetingId = "00000000-0000-4000-8000-000000000003";

export function previewGroups(russian: boolean): readonly CalendarFilterGroup[] {
  return [
    {
      id: "work",
      name: russian ? "Рабочий" : "Work",
      eventCount: 18,
      calendars: [
        { id: "project", name: russian ? "Проект" : "Project", color: "orange", eventCount: 14 },
        {
          id: "exploration",
          name: russian ? "Исследования" : "Research",
          color: "yellow",
          eventCount: 2,
        },
        { id: "design", name: russian ? "Дизайн" : "Design", color: "purple" },
        { id: "delivery", name: russian ? "Релизы" : "Releases", color: "red", eventCount: 1 },
        {
          id: "planning",
          name: russian ? "Планирование" : "Planning",
          color: "blue",
          eventCount: 1,
        },
        { id: "team", name: russian ? "Команда" : "Team", color: "green" },
      ],
    },
    {
      id: "personal",
      name: russian ? "Личный" : "Personal",
      eventCount: 3,
      calendars: [
        { id: "personal-home", name: russian ? "Дом" : "Home", color: "green", eventCount: 3 },
      ],
    },
  ];
}

type PreviewEventSeed = readonly [
  offset: number,
  startHour: number,
  startMinute: number,
  endHour: number,
  endMinute: number,
  calendarId: string,
  title?: readonly [string, string],
];

const weekEvents: readonly PreviewEventSeed[] = [
  [-1, 15, 0, 15, 25, "team"],
  [-1, 15, 25, 16, 0, "design"],
  [0, 12, 0, 13, 0, "planning"],
  [0, 15, 30, 17, 0, "planning"],
  [0, 12, 0, 13, 40, "project"],
  [1, 12, 0, 13, 0, "design"],
  [2, 14, 0, 15, 0, "planning"],
  [3, 11, 0, 12, 0, "design"],
  [3, 11, 0, 14, 0, "team"],
  [3, 12, 0, 14, 0, "delivery"],
  [7, 12, 0, 13, 0, "planning"],
];

const swipeWeekEvents: readonly PreviewEventSeed[] = [
  ...weekEvents,
  [-7, 6, 30, 7, 30, "delivery", ["Ранний запуск", "Early launch"]],
  [8, 21, 30, 22, 15, "team", ["Вечерняя встреча", "Evening meeting"]],
  [14, 12, 0, 13, 0, "design", ["Обзор макетов", "Design review"]],
];

const monthEvents: readonly PreviewEventSeed[] = [
  [-2, 9, 30, 10, 0, "team", ["Планёрка", "Standup"]],
  [-1, 11, 0, 12, 0, "project", ["Дизайн-ревью", "Design review"]],
  [0, 12, 0, 13, 0, "design"],
  [0, 15, 30, 16, 30, "planning", ["Интервью", "Interview"]],
  [1, 14, 0, 15, 0, "planning", ["Презентация", "Presentation"]],
  [2, 9, 30, 10, 0, "design"],
  [2, 11, 0, 12, 0, "team", ["Обзор продукта", "Product review"]],
  [2, 14, 0, 15, 0, "delivery", ["Презентация", "Presentation"]],
];

function atTime(day: Date, hour: number, minute = 0): Date {
  const date = new Date(day);
  date.setHours(hour, minute, 0, 0);
  return date;
}

export function previewEvents(
  russian: boolean,
  calendars: CalendarFilterGroup["calendars"],
  today: Date,
  layout: "month" | "week" | "week-swipe",
): CalendarEvent[] {
  const dates = { month: monthEvents, week: weekEvents, "week-swipe": swipeWeekEvents }[layout];
  const sync = russian ? "Синхронизация" : "Sync";
  return dates.map(([offset, hour, minute, endHour, endMinute, calendarId, names], index) => {
    const date = moveCalendarDay(today, offset);
    const calendar = calendars.find(({ id }) => id === calendarId);
    return {
      id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      title: names?.[russian ? 0 : 1] ?? sync,
      startsAt: atTime(date, hour, minute),
      endsAt: atTime(date, endHour, endMinute),
      color: calendar?.color ?? "blue",
      calendarId,
      calendarName: calendar?.name,
    };
  });
}

export function newPreviewMeeting(date: Date): CalendarEventDraft {
  return {
    title: "",
    calendarId: "planning",
    startsAt: atTime(date, 10, 30),
    endsAt: atTime(date, 11),
    location: "",
    description: "",
  };
}

export function editPreviewMeeting(event: CalendarEvent, description = ""): CalendarEventDraft {
  return {
    title: event.title,
    calendarId: event.calendarId,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    location: event.location ?? "",
    description,
  };
}
