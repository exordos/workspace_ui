import { describe, expect, it } from "vitest";
import {
  calendarEventFieldsFromDraft,
  createCalendarEventDraft,
} from "./calendar-event-projection.lib";
import type { CalendarEventRecord } from "../model/events/calendar-event.types";

const event: CalendarEventRecord = {
  id: "event",
  calendarId: "calendar",
  title: "Meeting",
  description: null,
  location: null,
  startsAtUtc: "2026-12-03T23:59:59.999998Z",
  endsAtUtc: "2026-12-04T00:00:00.000001Z",
};

describe("calendar event draft projection", () => {
  it("rounds the displayed end without losing original precision on title-only edits", () => {
    const draft = createCalendarEventDraft(event);
    expect(draft.endsAt.toISOString()).toBe("2026-12-04T00:00:00.001Z");
    expect(calendarEventFieldsFromDraft({ ...draft, title: "Status" }, event)).toEqual({
      title: "Status",
      description: null,
      location: null,
      startsAtUtc: event.startsAtUtc,
      endsAtUtc: event.endsAtUtc,
    });
  });

  it("serializes only the edited endpoint", () => {
    const draft = createCalendarEventDraft(event);
    const endsAt = new Date("2026-12-04T00:30:00Z");
    expect(calendarEventFieldsFromDraft({ ...draft, endsAt }, event)).toMatchObject({
      startsAtUtc: event.startsAtUtc,
      endsAtUtc: "2026-12-04T00:30:00.000Z",
    });
  });
});
