import { moveCalendarDay } from "../model/calendar-dates.lib";
import type { CalendarMeetingCategory, CalendarMeetingDraft } from "../features/meeting";
import type { CalendarFilterGroup } from "../features/navigation";
import type { CalendarEvent, CalendarPerson } from "../model/calendar.types";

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

export function previewContacts(russian: boolean): readonly CalendarPerson[] {
  return [
    {
      id: "10000000-0000-4000-8000-000000000001",
      name: russian ? "Елена Морозова" : "Elena Morris",
      color: "orange",
    },
    {
      id: "10000000-0000-4000-8000-000000000002",
      name: russian ? "Дмитрий Перов" : "Dmitri Perry",
      color: "blue",
      username: "dperry",
    },
    {
      id: "10000000-0000-4000-8000-000000000003",
      name: russian ? "Майя Ли" : "Maya Lee",
      color: "purple",
    },
    {
      id: "10000000-0000-4000-8000-000000000004",
      name: russian ? "Егор Ким" : "Egor Kim",
      color: "green",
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
  categories: readonly CalendarMeetingCategory[],
  contacts: readonly CalendarPerson[],
  today: Date,
  monthOverview: boolean,
): CalendarEvent[] {
  const dates = monthOverview ? monthEvents : weekEvents;
  const sync = russian ? "Синхронизация" : "Sync";
  const weekly = russian ? "Каждую неделю" : "Every week";
  const calendarName = russian ? "Рабочий" : "Work";
  return dates.map(([offset, hour, minute, endHour, endMinute, calendarId, names], index) => {
    const date = moveCalendarDay(today, offset);
    const category = categories.find(({ id }) => id === calendarId);
    const repeating = !monthOverview && (index === 2 || index === 10);
    return {
      id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      title: names?.[russian ? 0 : 1] ?? sync,
      startsAt: atTime(date, hour, minute),
      endsAt: atTime(date, endHour, endMinute),
      color: category?.color ?? "blue",
      calendarId,
      calendarName,
      categoryName: category?.name,
      repeat: repeating ? weekly : undefined,
      organizer: contacts[0],
      participants: contacts.slice(1),
      meetingUrl: "https://example.com/meet/workspace-preview",
    };
  });
}

export function newPreviewMeeting(
  date: Date,
  participants: readonly CalendarPerson[] = [],
): CalendarMeetingDraft {
  return {
    title: "",
    participants,
    calendarId: "planning",
    categoryId: "planning",
    startsAt: atTime(date, 10, 30),
    endsAt: atTime(date, 11),
    allDay: false,
    repeat: "none",
    notification: "email",
    reminder: "15",
    location: "",
  };
}

export function editPreviewMeeting(event: CalendarEvent): CalendarMeetingDraft {
  return {
    ...newPreviewMeeting(event.startsAt, event.participants),
    title: event.title,
    calendarId: event.calendarId,
    categoryId: event.calendarId,
    startsAt: event.startsAt,
    endsAt: event.allDay ? moveCalendarDay(event.endsAt, -1) : event.endsAt,
    allDay: event.allDay ?? false,
    repeat: event.repeat ? "weekly" : "none",
    location: event.meetingUrl ?? event.location ?? "",
  };
}
