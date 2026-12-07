import { isCalendarUtcInterval } from "~/shared/api/calendar-resource.types";
import { MessengerApiError } from "~/shared/api/messenger-client";
import { isWorkspaceUuid } from "~/shared/lib/workspace-reference-urn.lib";
import {
  readCalendarDetails,
  readCalendarRange,
  readInCalendarSelection,
} from "./calendar-event-reads.lib";
import { createCalendarEventWrites } from "./calendar-event-writes.lib";
import {
  calendarEventOverlapsRange,
  calendarEventRangeKey,
  compareCalendarEvents,
} from "./calendar-event.types";
import type { CalendarEventRecord } from "./calendar-event.types";
import type { CalendarRange } from "../calendar-ranges.lib";
import type { CalendarRequestContext, CaptureCalendarRequest } from "../calendar-request.types";

export { calendarEventRangeKey } from "./calendar-event.types";
export type { CalendarEventFields, CalendarEventRecord } from "./calendar-event.types";

type CalendarEventRangeStatus = "idle" | "loading" | "ready" | "error";
type CalendarEventDetailsStatus = CalendarEventRangeStatus | "missing";

export interface CalendarEventRangeState {
  status: CalendarEventRangeStatus;
  events: readonly CalendarEventRecord[];
  complete: boolean;
  error?: unknown;
}

export interface CalendarEventDetailsState {
  status: CalendarEventDetailsStatus;
  event: CalendarEventRecord | null;
  accessDenied: boolean;
  error?: unknown;
}

interface CalendarEventsSnapshot {
  ranges: ReadonlyMap<string, CalendarEventRangeState>;
  details: ReadonlyMap<string, CalendarEventDetailsState>;
  writing: ReadonlySet<string>;
}

interface CalendarEventsOptions {
  captureRequest: CaptureCalendarRequest;
  canWrite: (calendarId: string) => boolean;
  canCreateEvent?: (calendarId: string) => boolean;
  signal?: AbortSignal;
  pageLimit?: number;
}

interface Flight {
  request: CalendarRequestContext;
  controller: AbortController;
  order: number;
  done: Promise<void>;
  expectedMembers?: Set<string>;
}

interface Entry {
  refs: number;
  dirty: boolean;
  error?: unknown;
  flight?: Flight;
}

interface RangeEntry extends Entry {
  range: CalendarRange;
  members: Set<string>;
  loaded: boolean;
}

interface DetailsEntry extends Entry {
  id: string;
  accessDenied: boolean;
}

interface VersionedEvent {
  event: CalendarEventRecord | null;
  order: number;
}

export interface CalendarEventInvalidation {
  kind: "created" | "updated" | "deleted";
  id: string;
}

// Models are instantiated per owner and login. The injected capture also fences screen selection.
export function createCalendarEventsModel({
  captureRequest,
  canWrite,
  canCreateEvent = canWrite,
  signal,
  pageLimit = 100,
}: CalendarEventsOptions) {
  const listeners = new Set<() => void>();
  const ranges = new Map<string, RangeEntry>();
  const details = new Map<string, DetailsEntry>();
  const records = new Map<string, VersionedEvent>();
  const rangeRechecks = new Set<RangeEntry>();
  let recheckQueued = false;
  let lastClosedRange: string | null = null;
  let sequence = 0;
  let revision = 0;
  let snapshot: CalendarEventsSnapshot = {
    ranges: new Map(),
    details: new Map(),
    writing: new Set(),
  };

  function getRecord(id: string): CalendarEventRecord | null {
    return records.get(id)?.event ?? null;
  }

  function publish(): void {
    const rangeStates = new Map<string, CalendarEventRangeState>();
    for (const [key, entry] of ranges) {
      const events: CalendarEventRecord[] = [];
      for (const id of entry.members) {
        const event = getRecord(id);
        if (event != null && calendarEventOverlapsRange(event, entry.range)) events.push(event);
      }
      events.sort(compareCalendarEvents);
      rangeStates.set(key, {
        status: rangeStatus(entry),
        events,
        complete: entry.loaded && !entry.dirty,
        error: entry.error,
      });
    }

    const detailStates = new Map<string, CalendarEventDetailsState>();
    for (const [id, entry] of details) {
      const record = records.get(id);
      detailStates.set(id, {
        status: detailsStatus(entry, record),
        event: entry.accessDenied ? null : (record?.event ?? null),
        accessDenied: entry.accessDenied,
        error: entry.error,
      });
    }
    snapshot = { ranges: rangeStates, details: detailStates, writing: writes.getActiveIds() };
    for (const notify of listeners) notify();
  }

  function pruneRecords(): void {
    const referenced = new Set(details.keys());
    let oldestRead = Number.POSITIVE_INFINITY;
    for (const entry of details.values())
      oldestRead = Math.min(oldestRead, entry.flight?.order ?? Infinity);
    for (const entry of ranges.values()) {
      for (const id of entry.members) referenced.add(id);
      oldestRead = Math.min(oldestRead, entry.flight?.order ?? Infinity);
    }
    for (const [id, record] of records) {
      // Keep a version fence until older overlapping reads have finished.
      if (!referenced.has(id) && oldestRead >= record.order) records.delete(id);
    }
  }

  function queueRangeRechecks(): void {
    if (recheckQueued || rangeRechecks.size === 0) return;
    recheckQueued = true;
    queueMicrotask(() => {
      recheckQueued = false;
      for (const entry of rangeRechecks) {
        if (entry.refs === 0) rangeRechecks.delete(entry);
        else if (entry.flight == null) {
          rangeRechecks.delete(entry);
          void loadRange(entry);
        }
      }
    });
  }

  function markRangeForRecheck(entry: RangeEntry): void {
    entry.dirty = true;
    if (entry.refs > 0) rangeRechecks.add(entry);
  }

  function storeReadRecord(
    id: string,
    event: CalendarEventRecord | null,
    order: number,
    source?: RangeEntry,
  ): CalendarEventRecord | null {
    const previous = records.get(id);
    if (previous != null && previous.order > order) return previous.event;
    records.set(id, { event, order });

    for (const entry of ranges.values()) {
      if (entry === source) continue;
      const wasInRange =
        previous?.event != null && calendarEventOverlapsRange(previous.event, entry.range);
      const isInRange = event != null && calendarEventOverlapsRange(event, entry.range);
      if (isInRange && entry.flight != null && entry.flight.order < order) {
        entry.flight.expectedMembers ??= new Set();
        entry.flight.expectedMembers.add(id);
      }
      const membershipRemoved = !isInRange && entry.members.delete(id);
      const membershipDisagrees = isInRange && !entry.members.has(id);
      const membershipChanged = previous != null && wasInRange !== isInRange;
      if (membershipRemoved || (entry.loaded && (membershipDisagrees || membershipChanged))) {
        markRangeForRecheck(entry);
      }
    }
    return event;
  }

  function acceptRange(
    entry: RangeEntry,
    items: ReadonlyMap<string, CalendarEventRecord>,
    flight: Flight,
  ): void {
    const members = new Set<string>();
    let inconsistent = false;
    for (const [id, item] of items) {
      const event = storeReadRecord(id, item, flight.order, entry);
      if (event != null && calendarEventOverlapsRange(event, entry.range)) members.add(id);
      else if (event !== item) inconsistent = true;
    }
    entry.members = members;
    entry.loaded = true;
    entry.dirty = rangeRechecks.has(entry);
    for (const id of flight.expectedMembers ?? []) {
      const latest = getRecord(id);
      if (!members.has(id) && latest != null && calendarEventOverlapsRange(latest, entry.range)) {
        inconsistent = true;
      }
    }
    if (inconsistent) markRangeForRecheck(entry);
  }

  function cancelRead(entry: Entry): void {
    const flight = entry.flight;
    entry.flight = undefined;
    flight?.controller.abort();
  }

  function startRead<T>(
    entry: Entry,
    load: (request: CalendarRequestContext) => Promise<T>,
    accept: (value: T, flight: Flight) => void,
    deny: (error: MessengerApiError) => void,
  ): Promise<void> {
    if (signal?.aborted) return Promise.resolve();
    if (entry.flight?.request.isSelectionCurrent()) return entry.flight.done;
    cancelRead(entry);
    const controller = new AbortController();
    const requestSignal =
      signal == null ? controller.signal : AbortSignal.any([signal, controller.signal]);
    const recapture = () => captureRequest(requestSignal);
    const request = recapture();
    if (request == null) {
      publish();
      return Promise.resolve();
    }
    const order = ++sequence;
    const done = Promise.resolve().then(async () => {
      const result = await readInCalendarSelection(request, recapture, load);
      const flight = entry.flight;
      if (flight?.order !== order) return;
      entry.flight = undefined;
      if (requestSignal.aborted || !request.isSelectionCurrent()) {
        entry.dirty = true;
        pruneRecords();
        publish();
        queueRangeRechecks();
        return;
      }
      if (result.status === "ready" && !result.request.isInvalidated()) {
        entry.dirty = false;
        accept(result.value, flight);
      } else {
        entry.dirty = true;
        if (result.status === "error" && result.request?.isInvalidated() !== true) {
          const { error } = result;
          entry.error = error;
          if (error instanceof MessengerApiError && (error.status === 401 || error.status === 403))
            deny(error);
        }
      }
      pruneRecords();
      publish();
      queueRangeRechecks();
    });
    entry.error = undefined;
    entry.flight = { request, controller, order, done };
    publish();
    return done;
  }

  function loadRange(entry: RangeEntry): Promise<void> {
    if (entry.flight?.request.isSelectionCurrent()) return entry.flight.done;
    rangeRechecks.delete(entry);
    return startRead(
      entry,
      (request) => readCalendarRange(request, entry.range, pageLimit),
      (items, flight) => acceptRange(entry, items, flight),
      denyCollection,
    );
  }

  function loadDetails(entry: DetailsEntry): Promise<void> {
    return startRead(
      entry,
      (request) => readCalendarDetails(request, entry.id),
      (event, flight) => {
        entry.accessDenied = false;
        storeReadRecord(entry.id, event, flight.order);
      },
      () => {
        revision++;
        entry.accessDenied = true;
        applyEvent(entry.id, null);
      },
    );
  }

  function rememberClosedRange(key: string): void {
    const previousKey = lastClosedRange;
    lastClosedRange = key;
    if (previousKey == null) return;
    const previous = ranges.get(previousKey);

    // A view change can release the current range and reacquire a cached range in the same commit.
    queueMicrotask(() => {
      if (
        previous == null ||
        previous.refs > 0 ||
        lastClosedRange === previousKey ||
        ranges.get(previousKey) !== previous
      )
        return;
      ranges.delete(previousKey);
      pruneRecords();
      publish();
    });
  }

  function openRange(range: CalendarRange): () => void {
    if (!isCalendarUtcInterval(range.from, range.to) || signal?.aborted) return () => undefined;
    const key = calendarEventRangeKey(range);
    let current = ranges.get(key);
    if (current == null) {
      current = { range: { ...range }, refs: 0, dirty: true, loaded: false, members: new Set() };
      ranges.set(key, current);
    }
    const entry = current;
    if (lastClosedRange === key) lastClosedRange = null;
    entry.refs++;
    if (entry.dirty || !entry.loaded) void loadRange(entry);

    return once(() => {
      if (ranges.get(key) !== entry || --entry.refs > 0) return;
      cancelRead(entry);
      rangeRechecks.delete(entry);
      rememberClosedRange(key);
      pruneRecords();
      publish();
    });
  }

  function openDetails(uuid: string): () => void {
    if (!isWorkspaceUuid(uuid) || signal?.aborted) return () => undefined;
    const id = uuid.toLowerCase();
    const existing = details.get(id);
    const entry = existing ?? { id, refs: 0, dirty: !records.has(id), accessDenied: false };
    if (existing == null) details.set(id, entry);
    entry.refs++;
    if (entry.dirty || entry.flight?.request.isSelectionCurrent() === false)
      void loadDetails(entry);
    else if (existing == null) publish();

    return once(() => {
      if (details.get(id) !== entry || --entry.refs > 0) return;
      cancelRead(entry);
      details.delete(id);
      pruneRecords();
      publish();
    });
  }

  function resetReads(): void {
    revision++;
    rangeRechecks.clear();
    for (const entry of [...ranges.values(), ...details.values()]) {
      cancelRead(entry);
      entry.dirty = true;
      entry.error = undefined;
    }
  }

  function denyCollection(error: MessengerApiError): void {
    // Every range reads the same collection in this owner and project.
    resetReads();
    records.clear();
    for (const range of ranges.values()) {
      range.members.clear();
      range.loaded = false;
      range.error = error;
    }
    for (const detail of details.values()) {
      detail.accessDenied = true;
      detail.error = error;
    }
  }

  function applyEvent(id: string, event: CalendarEventRecord | null): void {
    records.set(id, { event, order: ++sequence });
    for (const entry of ranges.values()) {
      if (event != null && calendarEventOverlapsRange(event, entry.range)) entry.members.add(id);
      else entry.members.delete(id);
    }
  }

  function invalidate(change?: CalendarEventInvalidation): void {
    if (signal?.aborted) return;
    resetReads();
    if (change?.kind === "deleted") applyEvent(change.id.toLowerCase(), null);
    pruneRecords();
    publish();
  }

  function retryRange(range: CalendarRange): Promise<void> {
    const entry = ranges.get(calendarEventRangeKey(range));
    return entry != null && entry.refs > 0 ? loadRange(entry) : Promise.resolve();
  }

  function retryDetails(id: string): Promise<void> {
    const entry = details.get(id.toLowerCase());
    return entry != null ? loadDetails(entry) : Promise.resolve();
  }

  async function refreshOpen({ invalidateClosed = false } = {}): Promise<boolean> {
    const openRanges: RangeEntry[] = [];
    for (const range of ranges.values()) {
      if (range.refs > 0) openRanges.push(range);
      else if (invalidateClosed) range.dirty = true;
    }
    const openDetails = [...details.values()];
    await Promise.all([...openRanges.map(loadRange), ...openDetails.map(loadDetails)]);
    return (
      !signal?.aborted &&
      openRanges.every((entry) => entry.refs === 0 || !entry.dirty) &&
      openDetails.every((entry) => entry.refs === 0 || !entry.dirty)
    );
  }

  const writes = createCalendarEventWrites({
    captureRequest,
    canWrite,
    canCreateEvent,
    signal,
    getRecord,
    getRevision: () => revision,
    onChange: publish,
    onObserved: (id, event) => {
      resetReads();
      applyEvent(id, event);
      pruneRecords();
      publish();
      void refreshOpen();
    },
  });

  signal?.addEventListener(
    "abort",
    () => {
      resetReads();
      records.clear();
      ranges.clear();
      details.clear();
      writes.clear();
      publish();
    },
    { once: true },
  );

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    openRange,
    retryRange,
    openDetails,
    retryDetails,
    refreshOpen,
    invalidate,
    create: writes.create,
    update: writes.update,
    move: writes.move,
    remove: writes.remove,
    reconcileWrite: writes.reconcileWrite,
    canRetryVerifiedCreate: writes.canRetryVerifiedCreate,
    hasVerifiedCreateConflict: writes.hasVerifiedCreateConflict,
    discardVerifiedCreate: writes.discardVerifiedCreate,
  };
}

function rangeStatus(entry: RangeEntry): CalendarEventRangeStatus {
  if (entry.flight != null) return "loading";
  if (entry.error !== undefined) return "error";
  return entry.loaded ? "ready" : "idle";
}

function detailsStatus(
  entry: DetailsEntry,
  record: VersionedEvent | undefined,
): CalendarEventDetailsStatus {
  if (entry.flight != null) return "loading";
  if (entry.error !== undefined || entry.accessDenied) return "error";
  if (record == null) return "idle";
  return record.event == null ? "missing" : "ready";
}

function once(callback: () => void): () => void {
  let called = false;
  return () => {
    if (called) return;
    called = true;
    callback();
  };
}
