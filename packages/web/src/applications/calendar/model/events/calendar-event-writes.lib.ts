import {
  createEvent,
  deleteEvent,
  moveEvent,
  updateEvent,
} from "~/shared/api/calendar-resources.api";
import { MessengerApiError } from "~/shared/api/messenger-transport.internal";
import { isWorkspaceUuid } from "~/shared/lib/workspace-reference-urn.lib";
import { readCalendarDetails, readInCalendarSelection } from "./calendar-event-reads.lib";
import {
  calendarEventFieldsMatch,
  calendarEventFromDto,
  calendarEventPayload,
  isValidCalendarEventFields,
} from "./calendar-event.types";
import type { CalendarEventFields, CalendarEventRecord } from "./calendar-event.types";
import type { CalendarRequestContext, CaptureCalendarRequest } from "../calendar-request.types";
import type { CalendarWriteResult } from "../calendar-write.types";

type CalendarEventWriteResult = CalendarWriteResult<CalendarEventRecord | null>;

type EventWrite =
  | { kind: "create"; id: string; calendarId: string; fields: CalendarEventFields }
  | { kind: "update"; id: string; fields: CalendarEventFields }
  | { kind: "move"; id: string; calendarId: string }
  | { kind: "delete"; id: string };

interface PendingWrite {
  write: EventWrite;
  request: CalendarRequestContext;
  preserveCreate: boolean;
  verification?: "missing" | "different";
}

interface ActiveWrite {
  write: EventWrite;
  result: Promise<CalendarEventWriteResult>;
}

interface CalendarEventWritesOptions {
  captureRequest: CaptureCalendarRequest;
  signal?: AbortSignal;
  canWrite: (calendarId: string) => boolean;
  canCreateEvent: (calendarId: string) => boolean;
  getRecord: (id: string) => CalendarEventRecord | null;
  getRevision: () => number;
  onChange: () => void;
  onObserved: (id: string, event: CalendarEventRecord | null) => void;
}

const unavailableCreate = new Error("This calendar is unavailable for new events");

function failed(error: unknown): CalendarEventWriteResult {
  return { status: "failed", error };
}

function isDefiniteRejection(error: unknown): boolean {
  return error instanceof MessengerApiError && error.status < 500 && error.status !== 408;
}

function sameWrite(first: EventWrite, second: EventWrite): boolean {
  if (first.kind === "create" && second.kind === "create") {
    return (
      first.calendarId === second.calendarId &&
      calendarEventFieldsMatch(first.fields, second.fields)
    );
  }
  if (first.kind === "update" && second.kind === "update") {
    return calendarEventFieldsMatch(first.fields, second.fields);
  }
  if (first.kind === "move" && second.kind === "move")
    return first.calendarId === second.calendarId;
  return first.kind === "delete" && second.kind === "delete";
}

function matchesWrite(write: EventWrite, current: CalendarEventRecord | null): boolean {
  if (write.kind === "delete") return current == null;
  if (current == null) return false;
  if (write.kind === "move") return write.calendarId === current.calendarId;
  return (
    (write.kind !== "create" || write.calendarId === current.calendarId) &&
    calendarEventFieldsMatch(write.fields, current)
  );
}

async function sendWrite(
  { options }: CalendarRequestContext,
  write: EventWrite,
): Promise<CalendarEventRecord | null> {
  switch (write.kind) {
    case "create":
      return calendarEventFromDto(
        await createEvent(options, {
          uuid: write.id,
          calendar_uuid: write.calendarId,
          payload: calendarEventPayload(write.fields),
        }),
      );
    case "update":
      return calendarEventFromDto(
        await updateEvent(options, write.id, calendarEventPayload(write.fields)),
      );
    case "move":
      return calendarEventFromDto(await moveEvent(options, write.id, write.calendarId));
    case "delete":
      await deleteEvent(options, write.id);
      return null;
  }
}

export function createCalendarEventWrites({
  captureRequest,
  signal,
  canWrite,
  canCreateEvent,
  getRecord,
  getRevision,
  onChange,
  onObserved,
}: CalendarEventWritesOptions) {
  const active = new Map<string, ActiveWrite>();
  const pending = new Map<string, PendingWrite>();

  function getCurrentRequest(): CalendarRequestContext | null {
    return signal?.aborted === true ? null : captureRequest(signal);
  }

  async function reconcile(entry: PendingWrite): Promise<CalendarEventWriteResult> {
    const { write, request } = entry;
    entry.verification = undefined;
    if (!request.isSelectionCurrent() || signal?.aborted) return { status: "stale" };
    const currentRequest = getCurrentRequest();
    if (currentRequest == null) return { status: "stale" };

    const revision = getRevision();
    const current = await readInCalendarSelection(currentRequest, getCurrentRequest, (scope) =>
      readCalendarDetails(scope, write.id),
    );
    if (current.status === "stale" || !request.isSelectionCurrent() || signal?.aborted) {
      return { status: "stale" };
    }
    if (current.status === "error") return { status: "unknown", error: current.error };
    if (current.request.isInvalidated() || revision !== getRevision()) {
      return { status: "unknown", error: new Error("Calendar changed during verification") };
    }

    onObserved(write.id, current.value);
    if (matchesWrite(write, current.value)) return { status: "confirmed", value: current.value };
    if (entry.preserveCreate) entry.verification = current.value == null ? "missing" : "different";
    return failed(new Error("Calendar event does not match the attempted change"));
  }

  async function reconcilePending(entry: PendingWrite): Promise<CalendarEventWriteResult> {
    pending.set(entry.write.id, entry);
    const result = await reconcile(entry);
    if (result.status !== "unknown" && !(entry.preserveCreate && result.status === "failed")) {
      pending.delete(entry.write.id);
    }
    return result;
  }

  function mayWrite(write: EventWrite): boolean {
    if (write.kind === "create") return canCreateEvent(write.calendarId);
    const source = getRecord(write.id);
    return (
      source != null &&
      canWrite(source.calendarId) &&
      (write.kind !== "move" || canWrite(write.calendarId))
    );
  }

  function guardCreateDispatch(
    request: CalendarRequestContext,
    write: EventWrite,
  ): CalendarRequestContext {
    if (write.kind !== "create") return request;
    return {
      ...request,
      options: {
        ...request.options,
        fetchImpl: (input, init) => {
          if (!request.isSelectionCurrent() || signal?.aborted) {
            throw new DOMException("Calendar request is no longer current", "AbortError");
          }
          if (!canCreateEvent(write.calendarId)) throw unavailableCreate;
          const fetchImpl = request.options.fetchImpl ?? fetch;
          return fetchImpl(input, init);
        },
      },
    };
  }

  async function performWrite(
    write: EventWrite,
    request: CalendarRequestContext,
  ): Promise<CalendarEventWriteResult> {
    if (!request.isSelectionCurrent() || signal?.aborted) return { status: "stale" };
    if (!mayWrite(write)) return failed(new Error("Calendar event is read-only or unavailable"));
    const revision = getRevision();
    const attempt: PendingWrite = {
      write,
      request,
      preserveCreate: write.kind === "create" && !canWrite(write.calendarId),
    };
    let value: CalendarEventRecord | null;
    try {
      value = await sendWrite(guardCreateDispatch(request, write), write);
    } catch (error) {
      if (!request.isSelectionCurrent() || signal?.aborted) return { status: "stale" };
      if (isDefiniteRejection(error) || error === unavailableCreate) return failed(error);
      return reconcilePending(attempt);
    }
    if (!request.isSelectionCurrent() || signal?.aborted) return { status: "stale" };
    if (request.isInvalidated() || revision !== getRevision()) {
      return reconcilePending(attempt);
    }
    onObserved(write.id, value);
    return { status: "confirmed", value };
  }

  function repeatVerifiedCreate(entry: PendingWrite): Promise<CalendarEventWriteResult> {
    const request = getCurrentRequest();
    if (request == null) return Promise.resolve({ status: "stale" });
    return track(entry.write, async () => {
      const observed = await reconcilePending(entry);
      if (observed.status !== "failed" || entry.verification !== "missing") return observed;

      // Only a new user submission can dispatch after a verified absence.
      const result = await performWrite(entry.write, request);
      if (result.status === "confirmed" && pending.get(entry.write.id) === entry) {
        pending.delete(entry.write.id);
      }
      return result;
    });
  }

  function track(
    write: EventWrite,
    run: () => Promise<CalendarEventWriteResult>,
  ): Promise<CalendarEventWriteResult> {
    const result = Promise.resolve()
      .then(run)
      .finally(() => {
        active.delete(write.id);
        if (!signal?.aborted) onChange();
      });
    active.set(write.id, { write, result });
    onChange();
    return result;
  }

  function start(write: EventWrite): Promise<CalendarEventWriteResult> {
    if (signal?.aborted) return Promise.resolve({ status: "stale" });
    if (
      !isWorkspaceUuid(write.id) ||
      ("calendarId" in write && !isWorkspaceUuid(write.calendarId))
    ) {
      return Promise.resolve(failed(new TypeError("Invalid Calendar UUID")));
    }
    if ("fields" in write && !isValidCalendarEventFields(write.fields)) {
      return Promise.resolve(failed(new TypeError("Invalid Calendar event fields")));
    }
    const running = active.get(write.id);
    if (running != null) {
      return sameWrite(running.write, write)
        ? running.result
        : Promise.resolve(failed(new Error("A Calendar change is already in progress")));
    }
    const previous = pending.get(write.id);
    if (previous != null) {
      if (!previous.request.isSelectionCurrent()) pending.delete(write.id);
      else if (sameWrite(previous.write, write)) {
        if (previous.verification === "missing") return repeatVerifiedCreate(previous);
        return track(write, () => reconcilePending(previous));
      } else if (previous.verification !== undefined) {
        return Promise.resolve(
          failed(new Error("A CalDAV retry must keep its original calendar and fields")),
        );
      } else {
        return Promise.resolve({
          status: "unknown",
          error: new Error("Verify the previous Calendar change first"),
        });
      }
    }
    const request = getCurrentRequest();
    if (request == null) return Promise.resolve({ status: "stale" });
    return track(write, () => performWrite(write, request));
  }

  function hasCreateVerification(id: string, verification: "missing" | "different"): boolean {
    const key = id.toLowerCase();
    const write = pending.get(key);
    return (
      write?.verification === verification &&
      write.request.isSelectionCurrent() &&
      !active.has(key) &&
      !signal?.aborted
    );
  }

  return {
    create: ({ id, calendarId, ...fields }: CalendarEventRecord) =>
      start({ kind: "create", id: id.toLowerCase(), calendarId: calendarId.toLowerCase(), fields }),
    update: (id: string, fields: CalendarEventFields) =>
      start({ kind: "update", id: id.toLowerCase(), fields: { ...fields } }),
    move: (id: string, calendarId: string) =>
      start({ kind: "move", id: id.toLowerCase(), calendarId: calendarId.toLowerCase() }),
    remove: (id: string) => start({ kind: "delete", id: id.toLowerCase() }),
    reconcileWrite: (id: string) => {
      const key = id.toLowerCase();
      const running = active.get(key);
      if (running != null) return running.result;
      const write = pending.get(key);
      return write == null
        ? Promise.resolve(failed(new Error("No unverified Calendar change")))
        : track(write.write, () => reconcilePending(write));
    },
    canRetryVerifiedCreate: (id: string) => hasCreateVerification(id, "missing"),
    hasVerifiedCreateConflict: (id: string) => hasCreateVerification(id, "different"),
    discardVerifiedCreate: (id: string) => {
      const key = id.toLowerCase();
      if (!active.has(key) && pending.get(key)?.verification !== undefined) pending.delete(key);
    },
    getActiveIds: () => new Set(active.keys()),
    clear: () => {
      pending.clear();
      active.clear();
    },
  };
}
