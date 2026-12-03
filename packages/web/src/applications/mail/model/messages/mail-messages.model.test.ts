import { afterEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import type { WorkspaceMailMessageDto } from "~/shared/api/mail-messages.api";
import { createMailboxes } from "../mailboxes/mailboxes.model";
import { compareMailMessageRecords, createMailMessages } from "./mail-messages.model";
import type { MailMessageAccess } from "./mail-messages.model";
import type { MailSearchQuery } from "./mail-search-intent.lib";

const owner = {
  accountId: "account-a",
  instanceId: "instance-a",
  organizationId: "organization-a",
  projectId: "22222222-2222-4222-8222-222222222222",
  userUuid: "11111111-1111-4111-8111-111111111111",
};
const externalAccountUuid = "33333333-3333-4333-8333-333333333333";
const folderUuid = "44444444-4444-4444-8444-444444444444";
const firstUuid = "55555555-5555-4555-8555-555555555555";
const secondUuid = "66666666-6666-4666-8666-666666666666";
const thirdUuid = "77777777-7777-4777-8777-777777777777";
const allowed: MailMessageAccess = { getAccess: () => "allowed", subscribe: () => () => {} };

const message: WorkspaceMailMessageDto = {
  uuid: firstUuid,
  project_id: owner.projectId,
  folder_uuid: folderUuid,
  external_account_uuid: externalAccountUuid,
  created_at: "2026-11-30T12:00:00Z",
  updated_at: "2026-11-30T12:00:00Z",
  from_address: "sender@example.test",
  to_addresses: ["recipient@example.test"],
  cc_addresses: [],
  bcc_addresses: [],
  subject: "Workspace mail",
  payload: { kind: "multipart", parts: [{ kind: "text", content: "First body" }] },
  attachment_urns: [],
  read: false,
  starred: true,
  draft: false,
  delivery_status: "received",
};

describe("Mail messages model", () => {
  it("scopes the search key by owner, mailbox, folder, mode and criteria", () => {
    const messages = createMailMessages(owner, () => null, allowed);
    const otherOwner = createMailMessages(
      { ...owner, accountId: "account-b" },
      () => null,
      allowed,
    );
    const local = { externalAccountUuid, mode: "local", text: "Plan" } as const;
    const server = { externalAccountUuid, mode: "server", subject: "Plan" } as const;
    const key = messages.setSearchQuery(local)?.key;

    expect(messages.setSearchQuery({ text: "Plan", mode: "local", externalAccountUuid })?.key).toBe(
      key,
    );
    expect(otherOwner.setSearchQuery(local)?.key).not.toBe(key);

    const queries: MailSearchQuery[] = [
      local,
      { ...local, externalAccountUuid: thirdUuid },
      { ...local, folderUuid },
      { ...local, text: "Budget" },
      { ...local, read: false },
      { ...local, starred: true },
      { ...local, hasAttachments: true },
      server,
      { ...server, subject: "Budget" },
      { ...server, fromAddress: "sender@example.test" },
    ];
    expect(new Set(queries.map((query) => messages.setSearchQuery(query)?.key)).size).toBe(
      queries.length,
    );
  });

  it("switches the active search before an older response can publish", async () => {
    const lifecycle = new AbortController();
    const messages = createMailMessages(owner, () => null, allowed, lifecycle.signal);
    const listen = vi.fn();
    const unsubscribe = messages.subscribeSearchIntent(listen);
    const queryA = { externalAccountUuid, mode: "local", text: "Plan" } as const;
    const first = messages.setSearchQuery(queryA)!;
    const delayed = Promise.resolve([firstUuid]);
    let rows = [secondUuid];
    const complete = delayed.then((nextRows) => {
      if (messages.isSearchIntentCurrent(first)) rows = nextRows;
    });

    const second = messages.setSearchQuery({ ...queryA, text: "Budget" })!;
    expect(messages.getSearchIntent()).toBe(second);
    expect(first.signal.aborted).toBe(true);
    await complete;
    expect(rows).toEqual([secondUuid]);
    expect(listen).toHaveBeenCalledTimes(2);

    const reopened = messages.setSearchQuery(queryA)!;
    expect(reopened.key).toBe(first.key);
    expect(messages.isSearchIntentCurrent(first)).toBe(false);
    expect(messages.isSearchIntentCurrent(reopened)).toBe(true);
    lifecycle.abort();
    expect(reopened.signal.aborted).toBe(true);
    expect(messages.getSearchIntent()).toBeNull();
    unsubscribe();
  });

  it("keeps one current record per UUID across windows and scopes it to its owner", () => {
    const messages = createMailMessages(owner, () => null, allowed);
    const otherOwner = createMailMessages(
      { ...owner, accountId: "account-b" },
      () => null,
      allowed,
    );
    const inbox = { externalAccountUuid, folderUuid };
    const filteredInbox = { ...inbox, starred: true };
    const favorites = { externalAccountUuid, starred: true } as const;
    const updated: WorkspaceMailMessageDto = {
      ...message,
      updated_at: "2026-11-30T12:00:01Z",
      payload: { kind: "multipart", parts: [{ kind: "text", content: "Current body" }] },
    };

    const inboxKey = messages.getWindowKey(inbox);
    expect(messages.getWindowKey({ folderUuid, externalAccountUuid })).toBe(inboxKey);
    expect(messages.getWindowKey(filteredInbox)).not.toBe(inboxKey);
    expect(messages.getWindowKey(favorites)).not.toBe(inboxKey);
    expect(otherOwner.getWindowKey(inbox)).not.toBe(inboxKey);

    const rowsByWindow = new Map([
      [inboxKey, [message.uuid]],
      [messages.getWindowKey(favorites), [updated.uuid]],
    ]);
    messages.acceptMessages([message]);
    messages.acceptMessages([updated]);

    const inboxRecord = rowsByWindow.get(inboxKey)?.map(messages.getMessage);
    const starredRecord = rowsByWindow
      .get(messages.getWindowKey(favorites))
      ?.map(messages.getMessage);
    expect(inboxRecord?.[0]?.message.payload).toBe(updated.payload);
    expect(starredRecord?.[0]).toBe(inboxRecord?.[0]);
    expect(otherOwner.getMessage(updated.uuid)).toBeUndefined();
  });

  it("sorts exact UTC microseconds descending and UUIDs ascending within a tie", () => {
    const messages = createMailMessages(owner, () => null, allowed);
    messages.acceptMessages([
      message,
      { ...message, uuid: secondUuid, created_at: "2026-11-30T12:00:00.000000Z" },
      { ...message, uuid: thirdUuid, created_at: "2026-11-30T12:00:00.000001Z" },
    ]);

    const first = messages.getMessage(firstUuid);
    const second = messages.getMessage(secondUuid);
    const third = messages.getMessage(thirdUuid);
    if (first == null || second == null || third == null) {
      throw new Error("Expected all three messages");
    }
    expect(first.message.created_at).toBe("2026-11-30T12:00:00Z");
    expect(first.createdAtKey).toBe(second.createdAtKey);
    expect(third.createdAtKey).toBe("2026-11-30T12:00:00.000001Z");
    expect([second, third, first].sort(compareMailMessageRecords)).toEqual([third, first, second]);
  });
});

const inbox = { externalAccountUuid, folderUuid };
const favorites = { externalAccountUuid, starred: true } as const;

function letterUuid(letter: string): string {
  return `00000000-0000-4000-8000-${String(letter.charCodeAt(0)).padStart(12, "0")}`;
}

function messagePage(items: WorkspaceMailMessageDto[], marker?: string): Response {
  const headers = new Headers({ "X-Pagination-Limit": "20" });
  if (marker != null) headers.set("X-Pagination-Marker", marker);
  return Response.json(items, { headers });
}

function page(letters: string, marker?: string): Response {
  return messagePage(
    [...letters].map((letter) => ({ ...message, uuid: letterUuid(letter), subject: letter })),
    marker,
  );
}

function missingMarker(): Response {
  return Response.json({ type: "RecordNotFound" }, { status: 404 });
}

function authorizeOwner() {
  const auth = useWorkspaceAuthStore.getState();
  auth.setSession({
    ...owner,
    organizationOrigin: "https://workspace.example.test",
    login: "user@example.test",
    profile: {
      uuid: owner.userUuid,
      username: "user",
      firstName: null,
      lastName: null,
      email: null,
    },
    accessToken: "fixture-access-token",
    expiresAtMs: Date.now() + 3_600_000,
  });
  return auth.getCurrentRuntimeContext;
}

function startSession() {
  return createMailMessages(owner, authorizeOwner(), allowed);
}

describe("Mail message windows", () => {
  afterEach(() => {
    useWorkspaceAuthStore.getState().clear();
    vi.unstubAllGlobals();
  });

  it("matches local subject, addresses and sanitized body only within the search scope", async () => {
    const messages = startSession();
    const html = {
      ...message,
      payload: {
        kind: "multipart",
        parts: [
          {
            kind: "html",
            content: "<p>First line</p><p>Second &amp; third</p><script>hidden marker</script>",
          },
        ],
      },
    } satisfies WorkspaceMailMessageDto;
    messages.acceptMessages([
      html,
      { ...html, uuid: secondUuid, folder_uuid: thirdUuid },
      { ...html, uuid: thirdUuid, external_account_uuid: thirdUuid },
      { ...html, uuid: letterUuid("X"), project_id: thirdUuid },
    ]);

    for (const [text, expected] of [
      ["space MAIL", [firstUuid]],
      ["Sender@", [firstUuid]],
      ["recipient@", [firstUuid]],
      ["line second &", [firstUuid]],
      ["hidden marker", []],
    ] as const) {
      const intent = messages.setSearchQuery({ ...inbox, mode: "local", text })!;
      messages.localSearch.open(intent);
      await vi.waitFor(() =>
        expect(messages.localSearch.getSnapshot(intent)).toMatchObject({
          uuids: expected,
          coverage: { scannedCount: 1 },
          status: "ready",
        }),
      );
    }
  });

  it("keeps the active server search and its continuation separate from the folder", async () => {
    const messages = startSession();
    const obsolete = Promise.withResolvers<Response>();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page("BC", "folder-marker"))
      .mockReturnValueOnce(obsolete.promise)
      .mockResolvedValueOnce(page("B", "search-marker"))
      .mockResolvedValueOnce(Response.json({}, { status: 503 }))
      .mockResolvedValueOnce(page("C"));
    vi.stubGlobal("fetch", fetchImpl);
    await messages.refreshFolder(inbox);

    const first = messages.setSearchQuery({ ...inbox, mode: "server", subject: "A" })!;
    messages.serverSearch.open(first);
    const firstRequest = messages.serverSearch.loadMore(first);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));

    const second = messages.setSearchQuery({
      ...inbox,
      mode: "server",
      fromAddress: message.from_address,
      read: false,
      starred: true,
    })!;
    messages.serverSearch.open(second);
    await messages.serverSearch.loadMore(second);
    const searchHead = messages.serverSearch.getSnapshot(second).page;
    expect(searchHead).toMatchObject({
      confirmedUuids: [letterUuid("B")],
      nextPageMarker: "search-marker",
    });

    obsolete.resolve(page("A", "obsolete-marker"));
    await firstRequest;
    expect(fetchImpl.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
    expect(messages.getMessage(letterUuid("A"))).toBeUndefined();
    expect(messages.serverSearch.getSnapshot(second).page).toBe(searchHead);

    await messages.serverSearch.loadMore(second);
    expect(messages.serverSearch.getSnapshot(second)).toMatchObject({
      page: searchHead,
      error: { operation: "more" },
    });
    await messages.serverSearch.retry(second);

    const searchRows = messages.serverSearch.getSnapshot(second).page?.confirmedUuids;
    const folderPage = messages.getWindowSnapshot(inbox).page;
    expect(searchRows).toEqual(["B", "C"].map(letterUuid));
    expect(folderPage?.nextPageMarker).toBe("folder-marker");
    expect(searchRows?.map(messages.getMessage)).toEqual(
      folderPage?.confirmedUuids.map(messages.getMessage),
    );
    const continuationQueries = fetchImpl.mock.calls
      .slice(3)
      .map(
        ([url]) =>
          new URL(url instanceof Request ? url.url : url, "https://workspace.example.test")
            .searchParams,
      );
    expect(continuationQueries.map((params) => params.get("page_marker"))).toEqual([
      "search-marker",
      "search-marker",
    ]);
    expect(
      continuationQueries.every((params) => params.get("from_address") === message.from_address),
    ).toBe(true);
  });

  it("joins the warmed request and opens another folder while both background slots are occupied", async () => {
    const messages = startSession();
    const queued = { externalAccountUuid, folderUuid: secondUuid };
    const selected = { externalAccountUuid, folderUuid: thirdUuid };
    const inboxHead = Promise.withResolvers<Response>();
    const favoritesHead = Promise.withResolvers<Response>();
    const selectedHead = Promise.withResolvers<Response>();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockReturnValueOnce(inboxHead.promise)
      .mockReturnValueOnce(favoritesHead.promise)
      .mockReturnValueOnce(selectedHead.promise);
    vi.stubGlobal("fetch", fetchImpl);

    messages.warmVisible([inbox, favorites, queued]);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
    expect(messages.openFolder(favorites).pending).toBe("head");
    expect(messages.openFolder(selected).pending).toBe("head");
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(3));
    expect(
      fetchImpl.mock.calls.map(([url]) =>
        new URL(
          url instanceof Request ? url.url : url,
          "https://workspace.example.test",
        ).searchParams.get("folder_uuid"),
      ),
    ).toEqual([inbox.folderUuid, null, selected.folderUuid]);

    messages.warmVisible([inbox, favorites]);
    const pending = [inbox, favorites, selected].map(messages.refreshFolder);
    inboxHead.resolve(page(""));
    favoritesHead.resolve(page(""));
    selectedHead.resolve(page(""));
    await Promise.all(pending);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(messages.getWindowSnapshot(queued).page).toBeNull();
  });

  it("keeps cached rows when refreshing a stale visible folder fails", async () => {
    const messages = startSession();
    const secondResponse = Promise.withResolvers<Response>();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page("A"))
      .mockReturnValueOnce(secondResponse.promise);
    vi.stubGlobal("fetch", fetchImpl);
    await messages.refreshFolder(inbox);

    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31_000);
    try {
      messages.warmVisible([inbox]);
      const request = messages.refreshFolder(inbox);
      expect(messages.openFolder(inbox)).toMatchObject({
        page: { confirmedUuids: [letterUuid("A")] },
        pending: "head",
      });
      secondResponse.resolve(Response.json({}, { status: 503 }));
      await request;
      expect(messages.getWindowSnapshot(inbox)).toMatchObject({
        page: { confirmedUuids: [letterUuid("A")] },
        pending: null,
        error: { operation: "head", cause: { status: 503 } },
      });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it("keeps the previous tail until the server bridges the gap, without duplicating requests or rows", async () => {
    const messages = startSession();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page("GHI"))
      .mockResolvedValueOnce(page("ABC", "cursor/C"))
      .mockResolvedValueOnce(page("ABC", "cursor/C"))
      .mockResolvedValueOnce(page("DEFG", "cursor/G"));
    vi.stubGlobal("fetch", fetchImpl);
    const onFavoritesChange = vi.fn();
    const unsubscribe = messages.subscribeWindow(favorites, onFavoritesChange);

    expect(messages.openFolder(inbox)).toMatchObject({ page: null, pending: "head" });
    const initialRequest = messages.refreshFolder(inbox);
    expect(messages.refreshFolder({ ...inbox })).toBe(initialRequest);
    await initialRequest;
    expect(messages.openFolder(inbox).page?.confirmedUuids).toEqual([..."GHI"].map(letterUuid));
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    await messages.refreshFolder(inbox);
    await messages.refreshFolder(inbox);
    expect(messages.getWindowSnapshot(inbox).page).toEqual({
      confirmedUuids: [..."ABC"].map(letterUuid),
      tailUuids: [..."GHI"].map(letterUuid),
      gapBeforeUuid: letterUuid("G"),
      nextPageMarker: "cursor/C",
    });
    const more = messages.loadMore(inbox);
    expect(messages.loadMore(inbox)).toBe(more);
    await more;
    expect(messages.getWindowSnapshot(inbox).page).toEqual({
      confirmedUuids: [..."ABCDEFG"].map(letterUuid),
      tailUuids: [..."HI"].map(letterUuid),
      gapBeforeUuid: null,
      nextPageMarker: "cursor/G",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    const requestUrl = fetchImpl.mock.calls[3]?.[0];
    if (typeof requestUrl !== "string") throw new Error("Expected a continuation URL");
    const continuationUrl = new URL(requestUrl, "https://workspace.example.test");
    expect(Object.fromEntries(continuationUrl.searchParams)).toEqual({
      folder_uuid: folderUuid,
      external_account_uuid: externalAccountUuid,
      page_limit: "20",
      page_marker: "cursor/C",
    });
    expect(onFavoritesChange).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("removes obsolete membership only over the confirmed range and can retry a failed append", async () => {
    const messages = startSession();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page("ABCDE"))
      .mockResolvedValueOnce(page("ACD", "cursor/D"))
      .mockResolvedValueOnce(Response.json({}, { status: 500 }))
      .mockResolvedValueOnce(page(""));
    vi.stubGlobal("fetch", fetchImpl);

    await messages.refreshFolder(inbox);
    const removed = messages.getMessage(letterUuid("B"));
    await messages.refreshFolder(inbox);
    const refreshed = messages.getWindowSnapshot(inbox).page;
    expect(refreshed).toMatchObject({
      confirmedUuids: [..."ACD"].map(letterUuid),
      tailUuids: [letterUuid("E")],
      gapBeforeUuid: null,
    });
    expect(messages.getMessage(letterUuid("B"))).toBe(removed);

    await messages.loadMore(inbox);
    expect(messages.getWindowSnapshot(inbox)).toMatchObject({
      pending: null,
      error: { operation: "more", cause: { status: 500 } },
    });
    expect(messages.getWindowSnapshot(inbox).page).toBe(refreshed);

    await messages.retry(inbox);
    expect(fetchImpl.mock.calls[2]?.[0]).toBe(fetchImpl.mock.calls[3]?.[0]);
    expect(messages.getWindowSnapshot(inbox)).toMatchObject({
      page: { confirmedUuids: [..."ACD"].map(letterUuid), tailUuids: [], nextPageMarker: null },
      error: null,
    });
  });

  it("distinguishes confirmed empty from unloaded and stops at a full page without a marker", async () => {
    const messages = startSession();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page("ABCDEFGHIJKLMNOPQRST"))
      .mockResolvedValueOnce(page(""));
    vi.stubGlobal("fetch", fetchImpl);

    expect(messages.getWindowSnapshot(favorites).page).toBeNull();
    await messages.refreshFolder(inbox);
    expect(messages.getWindowSnapshot(inbox).page?.confirmedUuids).toHaveLength(20);
    await messages.loadMore(inbox);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    await messages.refreshFolder(favorites);
    expect(messages.openFolder(favorites).page).toEqual({
      confirmedUuids: [],
      tailUuids: [],
      gapBeforeUuid: null,
      nextPageMarker: null,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("restarts a lost continuation once and keeps the loaded rows available until the new head", async () => {
    const messages = startSession();
    const newHead = Promise.withResolvers<Response>();
    const newHeadStarted = Promise.withResolvers<void>();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page("ABC", "cursor/C"))
      .mockResolvedValueOnce(missingMarker())
      .mockImplementationOnce(() => {
        newHeadStarted.resolve();
        return newHead.promise;
      })
      .mockResolvedValueOnce(missingMarker())
      .mockResolvedValueOnce(page("AB"));
    vi.stubGlobal("fetch", fetchImpl);

    await messages.refreshFolder(inbox);
    const oldPage = messages.getWindowSnapshot(inbox).page;
    const recovery = messages.loadMore(inbox);
    await newHeadStarted.promise;
    expect(messages.getWindowSnapshot(inbox)).toMatchObject({ page: oldPage, pending: "head" });
    expect(fetchImpl).toHaveBeenNthCalledWith(
      3,
      expect.not.stringContaining("page_marker"),
      expect.anything(),
    );

    newHead.resolve(page("ABD", "cursor/D"));
    await recovery;
    expect(messages.getWindowSnapshot(inbox).page).toMatchObject({
      confirmedUuids: [..."ABD"].map(letterUuid),
      nextPageMarker: "cursor/D",
    });

    await messages.loadMore(inbox);
    expect(fetchImpl).toHaveBeenNthCalledWith(
      4,
      expect.stringContaining("page_marker=cursor%2FD"),
      expect.anything(),
    );
    expect(messages.getWindowSnapshot(inbox).error).toMatchObject({ operation: "more" });
    await messages.loadMore(inbox);
    expect(fetchImpl).toHaveBeenCalledTimes(4);

    await messages.retry(inbox);
    expect(fetchImpl).toHaveBeenNthCalledWith(
      5,
      expect.not.stringContaining("page_marker"),
      expect.anything(),
    );
    expect(messages.getWindowSnapshot(inbox)).toMatchObject({
      page: { confirmedUuids: [..."AB"].map(letterUuid), nextPageMarker: null },
      pending: null,
      error: null,
    });
  });

  it("stops a repeated continuation marker until the caller retries from the head", async () => {
    const messages = startSession();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page("A", "cursor/A"))
      .mockResolvedValueOnce(page("A", "cursor/A"))
      .mockResolvedValueOnce(page("B"));
    vi.stubGlobal("fetch", fetchImpl);

    await messages.refreshFolder(inbox);
    const oldPage = messages.getWindowSnapshot(inbox).page;
    await messages.loadMore(inbox);
    expect(messages.getWindowSnapshot(inbox)).toMatchObject({
      page: oldPage,
      pending: null,
      error: { operation: "more" },
    });
    await messages.loadMore(inbox);
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    await messages.retry(inbox);
    expect(fetchImpl).toHaveBeenNthCalledWith(
      3,
      expect.not.stringContaining("page_marker"),
      expect.anything(),
    );
    expect(messages.getWindowSnapshot(inbox).error).toBeNull();
  });

  it.each(["folder", "server search"])(
    "stops a marker cycle in %s and restarts from the head",
    async (scope) => {
      const messages = startSession();
      const fetchImpl = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(page("A", "cursor/A"))
        .mockResolvedValueOnce(page("B", "cursor/B"))
        .mockResolvedValueOnce(page("C", "cursor/A"))
        .mockResolvedValueOnce(page("D", "cursor/D"))
        .mockResolvedValueOnce(page("E", "cursor/A"))
        .mockResolvedValueOnce(page("F"));
      vi.stubGlobal("fetch", fetchImpl);

      const intent =
        scope === "server search"
          ? messages.setSearchQuery({ ...inbox, mode: "server", subject: "Plan" })
          : null;
      const { loadMore, getSnapshot, retry } =
        intent == null
          ? {
              loadMore: () => messages.loadMore(inbox),
              getSnapshot: () => messages.getWindowSnapshot(inbox),
              retry: () => messages.retry(inbox),
            }
          : {
              loadMore: () => messages.serverSearch.loadMore(intent),
              getSnapshot: () => messages.serverSearch.getSnapshot(intent),
              retry: () => messages.serverSearch.retry(intent),
            };
      if (intent == null) await messages.refreshFolder(inbox);
      else {
        messages.serverSearch.open(intent);
        await loadMore();
      }

      await loadMore();
      const acceptedPage = getSnapshot().page;
      expect(acceptedPage?.nextPageMarker).toBe("cursor/B");
      await loadMore();
      expect(getSnapshot()).toMatchObject({
        page: acceptedPage,
        pending: null,
        error: { operation: "more" },
      });
      expect(messages.getMessage(letterUuid("C"))).toBeUndefined();
      await loadMore();
      expect(fetchImpl).toHaveBeenCalledTimes(3);

      await retry();
      expect(fetchImpl).toHaveBeenNthCalledWith(
        4,
        expect.not.stringContaining("page_marker"),
        expect.anything(),
      );
      if (scope === "server search") {
        expect(fetchImpl).toHaveBeenNthCalledWith(
          4,
          expect.stringContaining("subject=Plan"),
          expect.anything(),
        );
      }
      await loadMore();
      expect(getSnapshot()).toMatchObject({ page: { nextPageMarker: "cursor/A" }, error: null });
      await loadMore();
      expect(getSnapshot()).toMatchObject({
        page: { confirmedUuids: [..."DEF"].map(letterUuid), nextPageMarker: null },
        error: null,
      });
    },
  );

  it("drops an old continuation after switching accounts and returning to the same owner", async () => {
    const messages = startSession();
    const oldResponse = Promise.withResolvers<Response>();
    const oldRequestStarted = Promise.withResolvers<void>();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page("A", "cursor/A"))
      .mockImplementationOnce(() => {
        oldRequestStarted.resolve();
        return oldResponse.promise;
      });
    vi.stubGlobal("fetch", fetchImpl);

    await messages.refreshFolder(inbox);
    const pending = messages.loadMore(inbox);
    await oldRequestStarted.promise;
    const auth = useWorkspaceAuthStore.getState();
    const session = auth.getCurrentSession();
    if (session == null) throw new Error("Expected a current session");
    auth.setSession({ ...session, accountId: "account-b", instanceId: "instance-b" });
    auth.setCurrentAccountId(owner.accountId);

    oldResponse.resolve(page("B"));
    await pending;
    expect(messages.getWindowSnapshot(inbox)).toMatchObject({
      page: { confirmedUuids: [letterUuid("A")], nextPageMarker: "cursor/A" },
      pending: null,
      error: null,
    });
    expect(messages.getMessage(letterUuid("B"))).toBeUndefined();
  });
});

describe("Mail message detail", () => {
  afterEach(() => {
    useWorkspaceAuthStore.getState().clear();
    vi.unstubAllGlobals();
  });

  it.each([403, 404])(
    "retains the warm detail on a network failure and removes it on HTTP %s",
    async (status) => {
      const messages = startSession();
      const networkError = new TypeError("Offline");
      const fetchImpl = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(messagePage([message]))
        .mockRejectedValueOnce(networkError)
        .mockResolvedValueOnce(Response.json({}, { status }));
      vi.stubGlobal("fetch", fetchImpl);

      await messages.refreshFolder(inbox);
      const opening = messages.openMessage(firstUuid);
      expect(messages.getMessageDetail(firstUuid).record?.message).toEqual(message);
      await opening;
      expect(fetchImpl).toHaveBeenCalledTimes(1);

      await messages.refreshMessage(firstUuid);
      expect(messages.getMessageDetail(firstUuid)).toMatchObject({
        record: { message },
        pending: false,
        error: networkError,
      });

      await messages.refreshMessage(firstUuid);
      expect(messages.getMessageDetail(firstUuid)).toMatchObject({
        record: null,
        unavailable: true,
      });
      expect(messages.getMessage(firstUuid)).toBeUndefined();
      expect(messages.getWindowSnapshot(inbox).page?.confirmedUuids).toEqual([]);
    },
  );

  it("waits for the catalog before showing a cold detail and revokes only the affected mailbox", async () => {
    const runtime = authorizeOwner();
    const catalog = createMailboxes(owner, runtime, undefined, (scope) =>
      messages.revokeAccess(scope),
    );
    const messages = createMailMessages(owner, runtime, catalog);
    const mailboxB = "88888888-8888-4888-8888-888888888888";
    const folderB = "99999999-9999-4999-8999-999999999999";
    const inboxB = { externalAccountUuid: mailboxB, folderUuid: folderB };
    const messageB = {
      ...message,
      uuid: secondUuid,
      external_account_uuid: mailboxB,
      folder_uuid: folderB,
    };
    const lateDetail = Promise.withResolvers<Response>();
    const lateWindow = Promise.withResolvers<Response>();
    const startedDetail = Promise.withResolvers<void>();
    const startedWindow = Promise.withResolvers<void>();
    let disabledA = false;
    let delayA = false;
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(
        input instanceof Request ? input.url : input,
        "https://workspace.example.test",
      );
      if (url.pathname.endsWith("/external_accounts/")) {
        return Response.json(
          [externalAccountUuid, mailboxB].map((uuid) => ({
            uuid,
            provider: "imap_smtp",
            settings: { email: `${uuid}@example.test` },
            disabled: uuid === externalAccountUuid && disabledA,
            status: "active",
            capabilities: ["mail"],
          })),
        );
      }
      if (url.pathname.endsWith("/mail/folders/")) {
        return Response.json(
          [inbox, inboxB].map((entry) => ({
            uuid: entry.folderUuid,
            external_account_uuid: entry.externalAccountUuid,
            kind: "inbox",
            name: "Inbox",
            unread_count: 1,
          })),
        );
      }
      if (url.pathname.endsWith(`/mail/messages/${firstUuid}`)) return Response.json(message);
      if (url.pathname.endsWith(`/mail/messages/${thirdUuid}`)) {
        startedDetail.resolve();
        return lateDetail.promise;
      }
      if (url.searchParams.get("external_account_uuid") === mailboxB)
        return messagePage([messageB]);
      if (!delayA) return messagePage([message]);
      startedWindow.resolve();
      return lateWindow.promise;
    });
    vi.stubGlobal("fetch", fetchImpl);

    const listener = vi.fn();
    const unsubscribe = messages.subscribeMessage(firstUuid, listener);
    const opening = messages.openMessage(firstUuid);
    expect(messages.openMessage(firstUuid)).toBe(opening);
    await opening;
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(messages.getMessageDetail(firstUuid)).toMatchObject({ record: null, pending: true });
    expect(messages.getMessage(firstUuid)).toBeUndefined();

    await catalog.refresh();
    expect(messages.getMessageDetail(firstUuid)).toMatchObject({
      record: { message },
      pending: false,
    });
    expect(listener).toHaveBeenCalledTimes(2);
    await Promise.all([messages.refreshFolder(inbox), messages.refreshFolder(inboxB)]);
    await messages.openMessage(secondUuid);

    delayA = true;
    const openingLate = messages.openMessage(thirdUuid);
    const windowRefresh = messages.refreshFolder(inbox);
    await Promise.all([startedDetail.promise, startedWindow.promise]);
    disabledA = true;
    await catalog.refresh();

    lateDetail.resolve(Response.json({ ...message, uuid: thirdUuid }));
    lateWindow.resolve(messagePage([message]));
    await Promise.all([openingLate, windowRefresh]);
    expect(messages.getMessage(firstUuid)).toBeUndefined();
    expect(messages.getMessageDetail(firstUuid)).toMatchObject({ record: null, unavailable: true });
    expect(messages.getMessage(thirdUuid)).toBeUndefined();
    expect(messages.getMessageDetail(thirdUuid)).toMatchObject({ record: null, unavailable: true });
    expect(messages.getWindowSnapshot(inbox)).toMatchObject({ page: null, pending: null });
    expect(messages.getWindowSnapshot(inboxB).page?.confirmedUuids).toEqual([secondUuid]);
    expect(messages.getMessageDetail(secondUuid).record?.message).toEqual(messageB);
    unsubscribe();
  });
});
