import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resetToastStateForTests, useToastStore } from "~/shared/lib/toast/toast.model";
import { useMailOutgoingNotifications } from "./mail-outgoing-notifications.hook";
import type { MailOutgoingAttempt } from "../../model/messages/mail-outgoing.model";

type HookOptions = Parameters<typeof useMailOutgoingNotifications>[0];
type OutboxRows = ReturnType<HookOptions["outgoing"]["getOutbox"]>;

function attempt(status: MailOutgoingAttempt["status"], serverUuid = "mail-1") {
  return { mailboxUuid: "mailbox", draftUuid: "draft", revision: 1, serverUuid, status };
}

function setup(initial: readonly MailOutgoingAttempt[] = [], initialServer: OutboxRows = []) {
  const listeners = new Set<() => void>();
  let local = new Map(initial.map((record) => [record.serverUuid, record]));
  let server = initialServer;
  const options = {
    outgoing: {
      getAttempts: () => local,
      getOutbox: () => server,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    mailboxes: new Set(["mailbox"]),
    onOpenOutbox: vi.fn(),
    isCurrent: () => true,
    runtimeGeneration: 1,
  };
  const hook = renderHook(useMailOutgoingNotifications, { initialProps: options });
  return {
    ...hook,
    options,
    publish(records: readonly MailOutgoingAttempt[], nextServer: OutboxRows = server) {
      act(() => {
        local = new Map(records.map((record) => [record.serverUuid, record]));
        server = nextServer;
        for (const listener of listeners) listener();
      });
    },
  };
}

function toasts() {
  return useToastStore.getState().toasts;
}

describe("useMailOutgoingNotifications", () => {
  afterEach(resetToastStateForTests);

  it("ignores restored failures and shows one action for a known status transition", () => {
    const restored = { ...attempt("failed", "restored"), status: "failed" } as const;
    const failed = { ...attempt("failed"), status: "failed" } as const;
    const { options, publish } = setup([attempt("queued")]);

    publish([attempt("queued")], [restored]);
    expect(toasts()).toHaveLength(0);

    publish([failed], [restored, failed]);
    publish([failed], [restored, failed]);
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]?.variant).toBe("error");
    expect(toasts()[0]?.action).toBeDefined();
    toasts()[0]?.action?.onSelect();
    expect(options.onOpenOutbox).toHaveBeenCalledExactlyOnceWith("mailbox");
  });

  it("notifies about a verified retry and preserves a subsequent confirmation", () => {
    const { publish } = setup([attempt("checking")]);
    publish([attempt("retryable")]);
    expect(toasts()[0]?.action).toBeDefined();

    publish([attempt("queued")]);
    expect(toasts()).toHaveLength(0);
    publish([attempt("sent")]);

    expect(toasts().map(({ variant }) => variant)).toEqual(["success"]);
    expect(toasts()[0]?.action).toBeUndefined();
  });

  it("clears a visible warning during retry without repeating it on a return to retryable", () => {
    const { publish } = setup([attempt("checking")]);
    publish([attempt("retryable")]);
    expect(toasts()).toHaveLength(1);

    publish([attempt("checking")]);
    expect(toasts()).toHaveLength(0);
    publish([attempt("retryable")]);
    expect(toasts()).toHaveLength(0);
  });

  it("can notify about an unsuccessful retry after the first warning was dismissed", () => {
    const { publish } = setup([attempt("checking")]);
    publish([attempt("retryable")]);
    const id = toasts()[0]?.id;
    act(() => expect(useToastStore.getState().dismiss(id ?? "")).toBe(true));

    publish([attempt("checking")]);
    publish([attempt("retryable")]);
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]?.id).not.toBe(id);
  });

  it("clears old notifications and rejects a click after a runtime change", () => {
    const queued = { ...attempt("queued"), status: "queued" } as const;
    const failed = { ...attempt("failed"), status: "failed" } as const;
    const { options, publish, rerender } = setup([], [queued]);
    publish([], [failed]);
    const action = toasts()[0]?.action;
    expect(action).toBeDefined();

    const nextOpenOutbox = vi.fn();
    rerender({ ...options, runtimeGeneration: 2, onOpenOutbox: nextOpenOutbox });
    action?.onSelect();

    expect(options.onOpenOutbox).not.toHaveBeenCalled();
    expect(nextOpenOutbox).not.toHaveBeenCalled();
    expect(toasts()).toHaveLength(0);
  });
});
