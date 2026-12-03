import { describe, expect, it, vi } from "vitest";
import { createMailPrefetch, shouldRefreshMailFolder } from "./mail-prefetch.lib";
import type { MailMessageWindowQuery, MailMessageWindowSnapshot } from "./mail-messages.model";

const inbox = { externalAccountUuid: "account-a", folderUuid: "inbox" };
const archive = { externalAccountUuid: "account-b", folderUuid: "archive" };
const sent = { externalAccountUuid: "account-b", folderUuid: "sent" };
const custom = { externalAccountUuid: "account-b", folderUuid: "custom" };
const getWindowKey = (query: MailMessageWindowQuery) =>
  `${query.externalAccountUuid}:${query.folderUuid}`;

describe("Mail folder prefetch", () => {
  it("keeps two background requests, replaces hidden work, and releases a failed slot", async () => {
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    const third = Promise.withResolvers<void>();
    const refreshFolder = vi
      .fn<(query: MailMessageWindowQuery) => Promise<void>>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise);
    const prefetch = createMailPrefetch({
      getWindowKey,
      canSchedule: () => true,
      shouldWarm: () => true,
      refreshFolder,
    });

    prefetch.warmVisible([inbox, archive, sent]);
    prefetch.warmVisible([inbox, archive, custom, { ...custom }]);
    expect(refreshFolder.mock.calls).toEqual([[inbox], [archive]]);

    first.reject(new Error("Offline"));
    await Promise.allSettled([first.promise]);
    expect(refreshFolder.mock.calls).toEqual([[inbox], [archive], [custom]]);

    second.resolve();
    third.resolve();
    await Promise.all([second.promise, third.promise]);
    expect(refreshFolder).toHaveBeenCalledTimes(3);
  });

  it("keeps queued work from starting after the owner has ended", async () => {
    const controller = new AbortController();
    const release = Promise.withResolvers<void>();
    const refreshFolder = vi.fn(() => release.promise);
    const prefetch = createMailPrefetch({
      getWindowKey,
      canSchedule: () => !controller.signal.aborted,
      shouldWarm: () => true,
      refreshFolder,
    });

    prefetch.warmVisible([inbox, archive, sent]);
    controller.abort();
    release.resolve();
    await release.promise;
    expect(refreshFolder.mock.calls).toHaveLength(2);
  });

  it("treats a recently confirmed empty folder as fresh", () => {
    const snapshot: MailMessageWindowSnapshot = {
      page: { confirmedUuids: [], tailUuids: [], gapBeforeUuid: null, nextPageMarker: null },
      freshness: { source: "disk", validatedAt: Date.now() - 5_000 },
      pending: null,
      error: null,
    };

    expect(shouldRefreshMailFolder(snapshot)).toBe(false);
    expect(shouldRefreshMailFolder({ ...snapshot, freshness: null })).toBe(true);
    expect(
      shouldRefreshMailFolder({
        ...snapshot,
        freshness: { source: "disk", validatedAt: Date.now() - 60_000 },
      }),
    ).toBe(true);
  });
});
