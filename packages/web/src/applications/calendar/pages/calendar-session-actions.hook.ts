import { useRef, useState } from "react";
import { startOfCalendarDay } from "../model/calendar-dates.lib";
import {
  calendarEventFieldsFromDraft,
  createCalendarEventDraft,
} from "./calendar-event-projection.lib";
import type { CalendarEventDraft, CalendarOperationIssue } from "../features/meeting";
import type { CalendarCatalogAction } from "../features/navigation";
import type { CalendarWriteResult } from "../model/calendar-write.types";
import type { CalendarEventRecord } from "../model/events/calendar-event.types";
import type { CalendarRuntime } from "../runtime/calendar-runtime.lib";

type CalendarSessionDialog =
  | {
      kind: "event";
      id: string;
      draft: CalendarEventDraft;
      resume: number;
      baseline?: CalendarEventRecord;
    }
  | { kind: "move"; id: string }
  | { kind: "catalog" }
  | { kind: "accounts" };

type ExecuteWrite = () => Promise<CalendarWriteResult<unknown>>;

interface CalendarSessionWrite {
  execute: ExecuteWrite;
  reconcile: ExecuteWrite;
  onConfirmed?: () => void;
  canRetryOriginal?: () => boolean;
  hasCreateConflict?: () => boolean;
  discardOriginal?: () => void;
}

function newEventDraft(date: Date, calendarId: string): CalendarEventDraft {
  const startsAt = startOfCalendarDay(date);
  startsAt.setHours(9);
  return {
    title: "",
    description: "",
    location: "",
    calendarId,
    startsAt,
    endsAt: new Date(startsAt.getTime() + 60 * 60_000),
  };
}

export function useCalendarSessionActions({
  runtime,
  selectEvent,
  selectCreatedCalendar,
}: Readonly<{
  runtime: CalendarRuntime;
  selectEvent: (id: string | null) => void;
  selectCreatedCalendar: (id: string) => void;
}>) {
  const [dialog, setDialog] = useState<CalendarSessionDialog | null>(null);
  const [dialogVisible, setDialogVisible] = useState(false);
  const [issue, setIssue] = useState<CalendarOperationIssue>();
  const [verifiedCreate, setVerifiedCreate] = useState<"missing" | "different">();
  const [pending, setPending] = useState(false);
  const active = useRef<CalendarSessionWrite | null>(null);
  const attempt = useRef<CalendarSessionWrite | null>(null);
  const opener = useRef<HTMLElement | null>(null);

  function rememberOpener() {
    const element = document.activeElement;
    opener.current = element instanceof HTMLElement && element !== document.body ? element : null;
  }

  function restoreOpener(event: Event) {
    event.preventDefault();
    if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
  }

  function open(next: CalendarSessionDialog) {
    if (dialog != null) {
      if (!dialogVisible) resume();
      if (dialog.kind === "event") setDialog({ ...dialog, resume: dialog.resume + 1 });
      return;
    }
    rememberOpener();
    setDialog(next);
    setDialogVisible(true);
  }

  function close() {
    if (active.current != null) return;
    setDialogVisible(false);
    if (attempt.current != null) {
      if (verifiedCreate == null) return;
      attempt.current.discardOriginal?.();
      attempt.current = null;
    }
    setVerifiedCreate(undefined);
    setIssue(undefined);
    setDialog(null);
  }

  function resume() {
    rememberOpener();
    setDialogVisible(true);
  }

  async function run(write: CalendarSessionWrite, reconcile: boolean) {
    if (active.current != null) return;
    active.current = write;
    setPending(true);
    let status: CalendarWriteResult<unknown>["status"];
    try {
      const result = await (reconcile ? write.reconcile() : write.execute());
      status = result.status;
    } catch {
      // An unexpected interruption can occur after the server has processed the write.
      status = "unknown";
    }
    if (active.current !== write) return;
    active.current = null;
    setPending(false);
    let verification: typeof verifiedCreate = undefined;
    if (status === "failed") {
      if (write.canRetryOriginal?.()) verification = "missing";
      else if (write.hasCreateConflict?.()) verification = "different";
    }
    attempt.current = status === "unknown" || verification != null ? write : null;
    setVerifiedCreate(verification);
    if (status === "confirmed") {
      setIssue(undefined);
      setDialog(null);
      setDialogVisible(false);
      write.onConfirmed?.();
    } else {
      setIssue(verification == null ? status : undefined);
    }
  }

  function beginWrite(write: CalendarSessionWrite) {
    if (attempt.current == null) void run(write, false);
  }

  function reconcile() {
    if (attempt.current != null) void run(attempt.current, true);
  }

  function repeatOriginal() {
    if (verifiedCreate === "missing" && attempt.current != null) void run(attempt.current, false);
  }

  function openFoundEvent() {
    if (verifiedCreate !== "different" || attempt.current == null || active.current != null) return;
    const { onConfirmed } = attempt.current;
    close();
    onConfirmed?.();
  }

  function save() {
    if (dialog?.kind !== "event") return;
    const { id, baseline, draft } = dialog;
    const fields = calendarEventFieldsFromDraft(draft, baseline);
    const events = runtime.events;
    beginWrite({
      execute:
        baseline != null
          ? () => events.update(id, fields)
          : () => events.create({ id, calendarId: draft.calendarId, ...fields }),
      reconcile: () => events.reconcileWrite(id),
      onConfirmed: () => selectEvent(id),
      canRetryOriginal: baseline == null ? () => events.canRetryVerifiedCreate(id) : undefined,
      hasCreateConflict: baseline == null ? () => events.hasVerifiedCreateConflict(id) : undefined,
      discardOriginal: baseline == null ? () => events.discardVerifiedCreate(id) : undefined,
    });
  }

  function removeEvent() {
    if (dialog?.kind !== "event" || dialog.baseline == null) return;
    const { id } = dialog;
    beginWrite({
      execute: () => runtime.events.remove(id),
      reconcile: () => runtime.events.reconcileWrite(id),
      onConfirmed: () => selectEvent(null),
    });
  }

  function moveEvent(calendarId: string) {
    if (dialog?.kind !== "move") return;
    const { id } = dialog;
    beginWrite({
      execute: () => runtime.events.move(id, calendarId),
      reconcile: () => runtime.events.reconcileWrite(id),
    });
  }

  function saveCalendar(action: CalendarCatalogAction) {
    const catalog = runtime.calendars;
    const id = action.kind === "create" ? crypto.randomUUID() : action.id;
    let execute: ExecuteWrite;
    switch (action.kind) {
      case "create":
        execute = () => catalog.create({ id, name: action.name });
        break;
      case "rename":
        execute = () => catalog.rename(id, action.name);
        break;
      case "remove":
        execute = () => catalog.remove(id);
        break;
    }
    beginWrite({
      execute,
      reconcile: () => catalog.reconcileWrite(id),
      onConfirmed: action.kind === "create" ? () => selectCreatedCalendar(id) : undefined,
    });
  }

  return {
    dialog,
    dialogVisible,
    resume,
    pending,
    issue,
    retryOriginal: verifiedCreate === "missing",
    createConflict: verifiedCreate === "different",
    repeatOriginal,
    openFoundEvent,
    clearIssue: () => setIssue(undefined),
    openCreate: (date: Date, preferredCalendarId: string | null) =>
      open({
        kind: "event",
        id: crypto.randomUUID(),
        resume: 0,
        draft: newEventDraft(date, preferredCalendarId ?? ""),
      }),
    openEdit: (baseline: CalendarEventRecord) =>
      open({
        kind: "event",
        id: baseline.id,
        resume: 0,
        baseline,
        draft: createCalendarEventDraft(baseline),
      }),
    openMove: (id: string) => open({ kind: "move", id }),
    openCatalog: () => open({ kind: "catalog" }),
    openAccounts: () => open({ kind: "accounts" }),
    setDraft: (draft: CalendarEventDraft) =>
      setDialog((current) => (current?.kind === "event" ? { ...current, draft } : current)),
    restoreOpener,
    close,
    save,
    removeEvent,
    moveEvent,
    saveCalendar,
    reconcile,
  };
}
