import { createStore } from "zustand/vanilla";
import {
  createCalendar,
  deleteCalendar,
  listCalendars,
  renameCalendar,
} from "~/shared/api/calendar-resources.api";
import type { WorkspaceCalendarDto } from "~/shared/api/calendar-resources.api";
import { MessengerApiError } from "~/shared/api/messenger-client";
import { isWorkspaceUuid } from "~/shared/lib/workspace-reference-urn.lib";
import type { CalendarRequestContext, CaptureCalendarRequest } from "../calendar-request.types";
import type { CalendarWriteResult } from "../calendar-write.types";

const PAGE_LIMIT = 100;

export interface CalendarCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly primary: boolean;
  readonly readOnly: boolean;
  readonly externalAccountId: string | null;
}

export interface CalendarCatalogSnapshot {
  status: "idle" | "loading" | "ready" | "error";
  calendars: ReadonlyMap<string, CalendarCatalogEntry>;
  isComplete: boolean;
  error: unknown;
  preferredCalendarId: string | null;
  writing: ReadonlySet<string>;
}

interface NamedCalendarWrite {
  kind: "create" | "rename";
  id: string;
  name: string;
}

interface RemoveCalendarWrite {
  kind: "remove";
  id: string;
}

type CalendarCommand = NamedCalendarWrite | RemoveCalendarWrite;
type CatalogWriteValue = CalendarCatalogEntry | void;
type CatalogWriteResult = CalendarWriteResult<CatalogWriteValue>;

interface CatalogRead {
  controller: AbortController;
  request: CalendarRequestContext;
  promise: Promise<boolean>;
  revision: number;
}

interface WriteAttempt {
  command: CalendarCommand;
  request: CalendarRequestContext;
  pending: Promise<CatalogWriteResult> | null;
  error: unknown;
}

function emptySnapshot(): CalendarCatalogSnapshot {
  return {
    status: "idle",
    calendars: new Map(),
    isComplete: false,
    error: null,
    preferredCalendarId: null,
    writing: new Set(),
  };
}

function toCatalogEntry(dto: WorkspaceCalendarDto): CalendarCatalogEntry {
  return {
    id: dto.uuid.toLowerCase(),
    name: dto.name,
    primary: dto.primary,
    readOnly: dto.read_only,
    externalAccountId: dto.external_account_uuid ?? null,
  };
}

async function collectCalendars(
  request: CalendarRequestContext,
): Promise<ReadonlyMap<string, CalendarCatalogEntry> | null> {
  const calendars = new Map<string, CalendarCatalogEntry>();
  const markers = new Set<string>();
  let pageMarker: string | undefined;
  while (!request.isInvalidated()) {
    const page = await listCalendars(request.options, { pageLimit: PAGE_LIMIT, pageMarker });
    if (request.isInvalidated()) return null;
    for (const dto of page.items) {
      const calendar = toCatalogEntry(dto);
      calendars.set(calendar.id, calendar);
    }
    if (page.nextPageMarker === null) return calendars;
    if (markers.has(page.nextPageMarker)) throw new Error("Calendar page marker did not advance");
    markers.add(page.nextPageMarker);
    pageMarker = page.nextPageMarker;
  }
  return null;
}

function isAccessDenied(error: unknown): boolean {
  return error instanceof MessengerApiError && (error.status === 401 || error.status === 403);
}

function isDefiniteRejection(error: unknown): boolean {
  return (
    error instanceof MessengerApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 408
  );
}

function sameCommand(first: CalendarCommand, second: CalendarCommand): boolean {
  if (first.kind === "remove") return second.kind === "remove";
  return second.kind === first.kind && second.name === first.name;
}

function validationError(command: CalendarCommand): Error | null {
  if (!isWorkspaceUuid(command.id)) return new Error("Invalid Calendar UUID");
  if (command.kind !== "remove" && (command.name === "" || Array.from(command.name).length > 256)) {
    return new Error("Invalid Calendar name");
  }
  return null;
}

async function sendCommand(
  command: CalendarCommand,
  options: CalendarRequestContext["options"],
): Promise<CatalogWriteValue> {
  switch (command.kind) {
    case "create":
      return toCatalogEntry(
        await createCalendar(options, { uuid: command.id, name: command.name }),
      );
    case "rename":
      return toCatalogEntry(await renameCalendar(options, command.id, command.name));
    case "remove":
      await deleteCalendar(options, command.id);
  }
}

export function createCalendarCatalog(
  captureRequest: CaptureCalendarRequest,
  lifetime?: AbortSignal,
) {
  const store = createStore(emptySnapshot);
  const attempts = new Map<string, WriteAttempt>();
  let read: CatalogRead | null = null;
  let latestReadRevision = 0;
  let publishedReadRevision = 0;

  function stopRead(): void {
    const pending = read;
    read = null;
    pending?.controller.abort();
  }

  function syncWriting(): void {
    const writing = new Set<string>();
    for (const [id, attempt] of attempts) {
      if (!attempt.request.isSelectionCurrent()) attempts.delete(id);
      else if (attempt.pending != null) writing.add(id);
    }
    const previous = store.getState().writing;
    if (writing.size !== previous.size || [...writing].some((id) => !previous.has(id))) {
      store.setState({ writing });
    }
  }

  async function finishRead(
    promise: Promise<boolean>,
    result: { calendars: ReadonlyMap<string, CalendarCatalogEntry> | null } | { error: unknown },
    retryAfterRefresh: boolean,
  ): Promise<boolean> {
    if (read?.promise !== promise) return false;
    const { request, revision } = read;
    read = null;
    if (request.isInvalidated()) {
      if (retryAfterRefresh && request.isSelectionCurrent()) return loadCatalog(false);
      if (request.isSelectionCurrent()) {
        store.setState({ status: store.getState().isComplete ? "ready" : "idle" });
      }
      return false;
    }

    if ("error" in result) {
      store.setState(
        isAccessDenied(result.error)
          ? {
              status: "error",
              error: result.error,
              calendars: new Map(),
              isComplete: false,
              preferredCalendarId: null,
            }
          : { status: "error", error: result.error },
      );
      return false;
    }

    const { calendars } = result;
    if (calendars === null) return false;
    const { preferredCalendarId } = store.getState();
    publishedReadRevision = revision;
    store.setState({
      status: "ready",
      calendars,
      isComplete: true,
      error: null,
      preferredCalendarId:
        preferredCalendarId != null && calendars.has(preferredCalendarId)
          ? preferredCalendarId
          : null,
    });
    return true;
  }

  function loadCatalog(retryAfterRefresh: boolean): Promise<boolean> {
    if (lifetime?.aborted) return Promise.resolve(false);
    syncWriting();
    if (read != null && !read.request.isInvalidated()) return read.promise;
    stopRead();

    const controller = new AbortController();
    const signal =
      lifetime == null ? controller.signal : AbortSignal.any([lifetime, controller.signal]);
    const request = captureRequest(signal);
    if (request == null || request.isInvalidated()) return Promise.resolve(false);
    const promise: Promise<boolean> = collectCalendars(request).then(
      (calendars) => finishRead(promise, { calendars }, retryAfterRefresh),
      (error: unknown) => finishRead(promise, { error }, retryAfterRefresh),
    );
    read = { controller, request, promise, revision: ++latestReadRevision };
    store.setState({ status: "loading", error: null });
    return promise;
  }

  function load(): Promise<boolean> {
    return loadCatalog(true);
  }

  function invalidate(): void {
    stopRead();
    if (lifetime?.aborted) return;
    store.setState({ status: "idle", isComplete: false, error: null });
  }

  function canWrite(id: string): boolean {
    const state = store.getState();
    const calendar = state.calendars.get(id.toLowerCase());
    return (
      state.isComplete &&
      calendar != null &&
      !calendar.readOnly &&
      calendar.externalAccountId === null
    );
  }

  function applyConfirmed(command: CalendarCommand, value: CatalogWriteValue): void {
    stopRead();
    const state = store.getState();
    const calendars = new Map(state.calendars);
    if (value == null) calendars.delete(command.id);
    else calendars.set(command.id, value);
    const preferred = command.kind === "create" ? command.id : state.preferredCalendarId;
    store.setState({
      calendars,
      preferredCalendarId: preferred != null && calendars.has(preferred) ? preferred : null,
    });
    void load();
  }

  async function checkWrite(attempt: WriteAttempt, error: unknown): Promise<CatalogWriteResult> {
    if (!attempt.request.isSelectionCurrent()) return { status: "stale" };
    // A read already in flight may have started before the uncertain write.
    const minimumRevision = latestReadRevision + 1;
    stopRead();
    let pending = load();
    while (!(await pending)) {
      const replacement = read?.promise;
      if (replacement == null || replacement === pending || !attempt.request.isSelectionCurrent())
        break;
      pending = replacement;
    }
    if (!attempt.request.isSelectionCurrent()) return { status: "stale" };
    const state = store.getState();
    if (!state.isComplete || publishedReadRevision < minimumRevision)
      return { status: "unknown", error };

    const { command } = attempt;
    const calendar = state.calendars.get(command.id);
    if (command.kind === "remove") {
      return calendar === undefined
        ? { status: "confirmed", value: undefined }
        : { status: "unknown", error };
    }
    if (calendar?.name !== command.name) return { status: "unknown", error };
    if (command.kind === "create") store.setState({ preferredCalendarId: command.id });
    return { status: "confirmed", value: calendar };
  }

  async function runWrite(attempt: WriteAttempt): Promise<CatalogWriteResult> {
    const { command, request } = attempt;
    if (request.isInvalidated()) return { status: "stale" };
    let value: CatalogWriteValue;
    try {
      value = await sendCommand(command, request.options);
    } catch (error) {
      if (!request.isSelectionCurrent()) return { status: "stale" };
      if (!request.isInvalidated() && isDefiniteRejection(error))
        return { status: "failed", error };
      return checkWrite(attempt, error);
    }
    if (!request.isSelectionCurrent()) return { status: "stale" };
    if (request.isInvalidated()) {
      return checkWrite(
        attempt,
        new Error("Calendar write response used an earlier credential generation"),
      );
    }
    applyConfirmed(command, value);
    return { status: "confirmed", value };
  }

  function track(
    attempt: WriteAttempt,
    operation: () => Promise<CatalogWriteResult>,
  ): Promise<CatalogWriteResult> {
    const { id } = attempt.command;
    const pending = Promise.resolve()
      .then(operation)
      .then((result) => {
        if (attempts.get(id) !== attempt) return { status: "stale" } as const;
        if (!attempt.request.isSelectionCurrent()) {
          attempts.delete(id);
          syncWriting();
          return { status: "stale" } as const;
        }
        if (result.status === "unknown") {
          attempt.pending = null;
          attempt.error = result.error;
        } else {
          attempts.delete(id);
        }
        syncWriting();
        return result;
      });
    attempts.set(id, attempt);
    attempt.pending = pending;
    syncWriting();
    return pending;
  }

  function reconcileWrite(id: string): Promise<CatalogWriteResult> {
    const attempt = attempts.get(id.toLowerCase());
    if (!attempt?.request.isSelectionCurrent()) return Promise.resolve({ status: "stale" });
    return attempt.pending ?? track(attempt, () => checkWrite(attempt, attempt.error));
  }

  function write(command: NamedCalendarWrite): Promise<CalendarWriteResult<CalendarCatalogEntry>>;
  function write(command: RemoveCalendarWrite): Promise<CalendarWriteResult<void>>;
  function write(command: CalendarCommand): Promise<CatalogWriteResult> {
    if (lifetime?.aborted) return Promise.resolve({ status: "stale" });
    const error = validationError(command);
    if (error != null) return Promise.resolve({ status: "failed", error });
    syncWriting();
    const existing = attempts.get(command.id);
    if (existing != null) {
      if (sameCommand(existing.command, command))
        return existing.pending ?? reconcileWrite(command.id);
      return Promise.resolve({
        status: "failed",
        error: new Error("Another Calendar operation is awaiting confirmation"),
      });
    }
    const request = captureRequest(lifetime);
    if (request == null || request.isInvalidated()) return Promise.resolve({ status: "stale" });
    if (command.kind !== "create" && !canWrite(command.id)) {
      return Promise.resolve({ status: "failed", error: new Error("Calendar is not writable") });
    }
    const attempt: WriteAttempt = { command, request, pending: null, error: null };
    return track(attempt, () => runWrite(attempt));
  }

  lifetime?.addEventListener(
    "abort",
    () => {
      stopRead();
      attempts.clear();
      store.setState(emptySnapshot(), true);
    },
    { once: true },
  );

  return {
    getSnapshot: store.getState,
    subscribe: store.subscribe,
    load,
    invalidate,
    canWrite,
    create: ({ id, name }: { id: string; name: string }) =>
      write({ kind: "create", id: id.toLowerCase(), name: name.trim() }),
    rename: (id: string, name: string) =>
      write({ kind: "rename", id: id.toLowerCase(), name: name.trim() }),
    remove: (id: string) => write({ kind: "remove", id: id.toLowerCase() }),
    reconcileWrite,
  };
}
