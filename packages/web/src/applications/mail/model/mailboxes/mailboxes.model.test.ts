import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import type { WorkspaceRuntimeOwner } from "~/platform/sessions/workspace-runtime.types";
import {
  createFolder,
  createMailAccount,
  deleteFolder,
  listFolders,
  listMailAccounts,
  removeMailAccount,
  renameFolder,
} from "~/shared/api/mail-catalog.api";
import type {
  WorkspaceMailAccountDto,
  WorkspaceMailFolderDto,
} from "~/shared/api/mail-catalog.api";
import { MessengerApiError } from "~/shared/api/messenger-client";
import type { WorkspaceCollectionPage } from "~/shared/api/workspace-client";
import { captureMailRequestContext } from "../mail-request-context.lib";
import { createMailboxes, getMailDestinationKey } from "./mailboxes.model";

vi.mock("~/shared/api/mail-catalog.api", () => ({
  createFolder: vi.fn(),
  createMailAccount: vi.fn(),
  deleteFolder: vi.fn(),
  listMailAccounts: vi.fn(),
  listFolders: vi.fn(),
  removeMailAccount: vi.fn(),
  renameFolder: vi.fn(),
}));
vi.mock("../mail-request-context.lib", () => ({ captureMailRequestContext: vi.fn() }));

const owner: WorkspaceRuntimeOwner = {
  accountId: "account-a",
  instanceId: "instance-a",
  organizationId: "organization-a",
  projectId: "22222222-2222-4222-8222-222222222222",
  userUuid: "11111111-1111-4111-8111-111111111111",
};

const account: WorkspaceMailAccountDto = {
  uuid: "1b4660ff-d505-414b-ab52-f185ed3acc96",
  provider: "imap_smtp",
  settings: { email: "work@example.test" },
  disabled: false,
  status: "active",
  capabilities: ["mail"],
};
const folder: WorkspaceMailFolderDto = {
  uuid: "b96d21c0-6a1a-4bfc-a2ed-0c8b3275fefa",
  external_account_uuid: account.uuid,
  name: "Inbox",
  kind: "inbox",
  unread_count: 7,
};

const options = {
  accessToken: "fixture-token",
  getAccessToken: () => Promise.resolve("fixture-token"),
};

function page<T>(items: T[], nextPageMarker: string | null = null): WorkspaceCollectionPage<T> {
  return { items, nextPageMarker, pageLimit: 1 };
}

function authorize(runtimeOwner: WorkspaceRuntimeOwner): void {
  useWorkspaceAuthStore.getState().setSession({
    ...runtimeOwner,
    organizationOrigin: "https://workspace.example.test",
    login: "user@example.test",
    profile: {
      uuid: runtimeOwner.userUuid,
      username: "user",
      firstName: null,
      lastName: null,
      email: null,
    },
    accessToken: options.accessToken,
  });
}

describe("Mailboxes catalog loading", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    const request = {
      loginId: "fixture-login",
      workspaceOptions: options,
      messengerOptions: options,
      isInvalidated: () => false,
    };
    vi.mocked(captureMailRequestContext).mockReturnValue(request);
  });

  afterEach(() => useWorkspaceAuthStore.getState().clear());

  it("rejects a repeated pagination marker without publishing a partial catalog", async () => {
    const mailboxes = createMailboxes(owner, () => null);
    vi.mocked(listMailAccounts).mockResolvedValue(page([account]));
    vi.mocked(listFolders)
      .mockResolvedValueOnce(page([folder], "marker-a"))
      .mockResolvedValueOnce(page([], "marker-b"))
      .mockResolvedValueOnce(page([], "marker-a"));

    await mailboxes.refresh();

    expect(listFolders).toHaveBeenCalledTimes(3);
    expect(mailboxes.getSnapshot()).toMatchObject({
      tree: null,
      isLoading: false,
      error: new Error("Mail page marker did not advance"),
    });
  });

  it("publishes a created account even when the catalog refresh fails", async () => {
    const pending = { ...account, status: "new" } as const;
    const mailboxes = createMailboxes(owner, () => null);
    vi.mocked(listMailAccounts)
      .mockResolvedValueOnce(page([]))
      .mockRejectedValueOnce(new Error("Catalog unavailable"));
    vi.mocked(listFolders).mockResolvedValue(page([]));
    vi.mocked(createMailAccount).mockResolvedValue({ ...pending, capabilities: ["mail"] });

    await mailboxes.refresh();
    await expect(
      mailboxes.connectAccount({
        email: account.settings.email,
        password: "fixture-password",
        imap: { host: "imap.example.test", port: 993, tls: "implicit" },
        smtp: { host: "smtp.example.test", port: 465, tls: "implicit" },
      }),
    ).resolves.toBe("created");
    expect(mailboxes.getMailbox(account.uuid)?.status).toBe("new");
    await mailboxes.refresh();
    expect(mailboxes.getMailbox(account.uuid)?.status).toBe("new");
  });

  it("keeps a removed mailbox out of the catalog when a previous GET finishes later", async () => {
    const revokeAccess = vi.fn();
    const mailboxes = createMailboxes(owner, () => null, undefined, revokeAccess);
    const lateCatalog = Promise.withResolvers<WorkspaceCollectionPage<WorkspaceMailAccountDto>>();
    vi.mocked(listMailAccounts)
      .mockResolvedValueOnce(page([account]))
      .mockReturnValueOnce(lateCatalog.promise)
      .mockRejectedValueOnce(new Error("Catalog unavailable"));
    vi.mocked(listFolders).mockResolvedValue(page([folder]));

    await mailboxes.refresh();
    const previous = mailboxes.refresh();
    await expect(mailboxes.removeAccount(account.uuid, "disable")).resolves.toBe("removed");
    expect(removeMailAccount).toHaveBeenCalledExactlyOnceWith(options, account.uuid, "disable");
    expect(revokeAccess).toHaveBeenCalledWith({
      mailboxUuids: [account.uuid],
      folderUuids: [folder.uuid],
    });

    lateCatalog.resolve(page([account]));
    await previous;
    expect(mailboxes.getMailbox(account.uuid)).toBeUndefined();
    expect(mailboxes.getAccess(account.uuid, folder.uuid)).toBe("denied");
  });

  it("refreshes the catalog after folder writes, leaving it available on a nonempty rejection", async () => {
    const custom: WorkspaceMailFolderDto = {
      ...folder,
      uuid: "d7b1d5eb-1484-4d8c-a8ff-cbfbdc80593f",
      kind: "custom",
      name: "Research",
      unread_count: 0,
    };
    const destination = { externalAccountUuid: account.uuid, folderUuid: custom.uuid };
    const stale = Promise.withResolvers<WorkspaceCollectionPage<WorkspaceMailFolderDto>>();
    const mailboxes = createMailboxes(owner, () => null);
    vi.mocked(listMailAccounts).mockResolvedValue(page([account]));
    vi.mocked(listFolders)
      .mockResolvedValueOnce(page([folder]))
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce(page([folder, custom]));
    vi.mocked(createFolder).mockResolvedValue(undefined);

    await mailboxes.refresh();
    const beforeCreate = mailboxes.refresh();
    await expect(mailboxes.createFolder(account.uuid, custom.name)).resolves.toBe("saved");
    stale.resolve(page([folder]));
    await beforeCreate;
    expect(createFolder).toHaveBeenCalledWith(options, account.uuid, custom.name);
    expect(mailboxes.getFolder(custom.uuid)).toEqual(custom);

    const renamed = { ...custom, name: "Projects" };
    vi.mocked(renameFolder).mockResolvedValue(undefined);
    vi.mocked(listFolders).mockResolvedValueOnce(page([folder, renamed]));
    await expect(mailboxes.renameFolder(account.uuid, custom.uuid, renamed.name)).resolves.toBe(
      "saved",
    );
    expect(mailboxes.getFolder(custom.uuid)?.name).toBe(renamed.name);
    expect(mailboxes.resolveDestination(destination)).toEqual({ status: "available", destination });

    const tree = mailboxes.getSnapshot().tree;
    vi.mocked(deleteFolder).mockRejectedValueOnce(
      new MessengerApiError("Validation error", 400, null),
    );
    await expect(mailboxes.deleteFolder(account.uuid, custom.uuid)).resolves.toBe("notEmpty");
    expect(mailboxes.getSnapshot().tree).toBe(tree);
    expect(listFolders).toHaveBeenCalledTimes(4);

    vi.mocked(deleteFolder).mockResolvedValueOnce(undefined);
    vi.mocked(listFolders).mockResolvedValueOnce(page([folder]));
    await expect(mailboxes.deleteFolder(account.uuid, custom.uuid)).resolves.toBe("saved");
    expect(mailboxes.resolveDestination(destination)).toEqual({ status: "unavailable" });
    expect(mailboxes.resolveDestination(null, destination)).toEqual({
      status: "available",
      destination: { externalAccountUuid: account.uuid, folderUuid: folder.uuid },
    });
  });

  it("does not refresh the catalog for an invalidated folder write", async () => {
    const request = Promise.withResolvers<void>();
    const isInvalidated = vi.fn().mockReturnValue(false);
    const mailboxes = createMailboxes(owner, () => null);
    vi.mocked(listMailAccounts).mockResolvedValue(page([account]));
    vi.mocked(listFolders).mockResolvedValue(page([folder]));
    await mailboxes.refresh();
    vi.mocked(createFolder).mockReturnValue(request.promise);
    vi.mocked(captureMailRequestContext).mockReturnValueOnce({
      loginId: "fixture-login",
      workspaceOptions: options,
      messengerOptions: options,
      isInvalidated,
    });

    const creating = mailboxes.createFolder(account.uuid, "Research");
    isInvalidated.mockReturnValue(true);
    request.resolve();

    await expect(creating).resolves.toBe("saved");
    expect(listFolders).toHaveBeenCalledOnce();
    expect(mailboxes.getFolder(folder.uuid)).toEqual(folder);
  });

  it("walks both collections in parallel and publishes only the complete snapshot", async () => {
    const lastFolderPage = Promise.withResolvers<WorkspaceCollectionPage<WorkspaceMailFolderDto>>();
    const secondAccount = { ...account, uuid: "b51027f0-cd41-47b6-a7cb-b1186b093341" };
    const secondFolder = { ...folder, uuid: "d7b1d5eb-1484-4d8c-a8ff-cbfbdc80593f" };
    vi.mocked(listMailAccounts)
      .mockResolvedValueOnce(page([account], "accounts-next"))
      .mockResolvedValueOnce(page([secondAccount]));
    vi.mocked(listFolders)
      .mockResolvedValueOnce(page([folder], "folders-next"))
      .mockReturnValueOnce(lastFolderPage.promise);
    const mailboxes = createMailboxes(owner, () => null);
    const subscriber = vi.fn();
    const unsubscribe = mailboxes.subscribe(subscriber);

    expect(mailboxes.load()).toEqual({
      catalog: null,
      tree: null,
      freshness: null,
      isLoading: true,
      error: null,
    });
    const complete = mailboxes.refresh();
    expect(listMailAccounts).toHaveBeenNthCalledWith(1, options, { pageMarker: undefined });
    expect(listFolders).toHaveBeenNthCalledWith(1, options, { pageMarker: undefined });
    await vi.waitFor(() => {
      expect(listMailAccounts).toHaveBeenNthCalledWith(2, options, { pageMarker: "accounts-next" });
      expect(listFolders).toHaveBeenNthCalledWith(2, options, { pageMarker: "folders-next" });
    });
    expect(mailboxes.getSnapshot().catalog).toBeNull();
    expect(subscriber).toHaveBeenCalledTimes(1);

    lastFolderPage.resolve(page([secondFolder]));
    await complete;
    expect(mailboxes.getSnapshot()).toMatchObject({
      catalog: { accounts: [account, secondAccount], folders: [folder, secondFolder] },
      isLoading: false,
      error: null,
    });
    expect(subscriber).toHaveBeenCalledTimes(2);
    expect(mailboxes.load()).toBe(mailboxes.getSnapshot());
    expect(listMailAccounts).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it.each([false, true])(
    "preserves a full snapshot on page two failure (loaded: %s)",
    async (loaded) => {
      const mailboxes = createMailboxes(owner, () => null);
      if (loaded) {
        vi.mocked(listMailAccounts).mockResolvedValueOnce(page([account]));
        vi.mocked(listFolders).mockResolvedValueOnce(page([folder]));
        await mailboxes.refresh();
      }
      const previous = mailboxes.getSnapshot().catalog;
      const failure = new TypeError("Failed to fetch");
      vi.mocked(listMailAccounts)
        .mockResolvedValueOnce(page([account], "accounts-next"))
        .mockRejectedValueOnce(failure);
      vi.mocked(listFolders).mockResolvedValueOnce(page([]));

      await mailboxes.refresh();
      expect(mailboxes.getSnapshot()).toMatchObject({
        catalog: previous,
        isLoading: false,
        error: failure,
      });
      expect(mailboxes.getSnapshot().catalog).toBe(previous);

      vi.mocked(listMailAccounts).mockResolvedValueOnce(page([]));
      vi.mocked(listFolders).mockResolvedValueOnce(page([]));
      await mailboxes.refresh();
      expect(mailboxes.getSnapshot()).toMatchObject({
        catalog: { accounts: [], folders: [] },
        isLoading: false,
        error: null,
      });
    },
  );

  it("groups available folders and only updates subscriptions for the changed mailbox", async () => {
    const secondAccount: WorkspaceMailAccountDto = {
      ...account,
      uuid: "b51027f0-cd41-47b6-a7cb-b1186b093341",
      status: "error",
      error_description: "SMTP unavailable",
    };
    const disabledAccount = {
      ...account,
      uuid: "720ff87a-3ca4-4475-ac42-adaccf0085c1",
      disabled: true,
    };
    const secondInbox = {
      ...folder,
      uuid: "d7b1d5eb-1484-4d8c-a8ff-cbfbdc80593f",
      external_account_uuid: secondAccount.uuid,
      unread_count: 4,
    };
    const archiveUuid = "44d7388e-45c1-45b8-8dc6-74e57e6ebfbd";
    const folders: WorkspaceMailFolderDto[] = [
      folder,
      { ...folder, uuid: archiveUuid, name: "Archive", kind: "archive", unread_count: 2 },
      secondInbox,
      {
        ...folder,
        uuid: "1ae11268-93f6-4dae-b315-485b7abc8427",
        external_account_uuid: "bb079d51-cc35-4241-81c7-948e947b160f",
      },
      { ...folder, uuid: "a696f5b0-1b10-4d80-81bf-a42918092a53", external_account_uuid: null },
      {
        ...folder,
        uuid: "cbfc9986-2c77-466e-b8a0-c5eae9af20f5",
        external_account_uuid: disabledAccount.uuid,
      },
    ];
    const accounts = [account, secondAccount, disabledAccount];
    vi.mocked(listMailAccounts).mockResolvedValueOnce(page(accounts));
    vi.mocked(listFolders).mockResolvedValueOnce(page(folders));
    const mailboxes = createMailboxes(owner, () => null);
    await mailboxes.refresh();

    expect(mailboxes.getMailbox(account.uuid)).toMatchObject({
      unreadCount: 9,
      folders: folders.slice(0, 2),
    });
    const secondMailbox = mailboxes.getMailbox(secondAccount.uuid);
    expect(secondMailbox).toMatchObject({
      status: "error",
      unreadCount: 4,
      folders: [secondInbox],
    });
    expect(mailboxes.getMailbox(disabledAccount.uuid)).toBeUndefined();
    expect([...(mailboxes.getSnapshot().tree?.folders.keys() ?? [])]).toEqual([
      folder.uuid,
      archiveUuid,
      secondInbox.uuid,
    ]);

    const firstListener = vi.fn();
    const secondListener = vi.fn();
    const inboxListener = vi.fn();
    const secondInboxListener = vi.fn();
    mailboxes.subscribeMailbox(account.uuid, firstListener);
    mailboxes.subscribeMailbox(secondAccount.uuid, secondListener);
    mailboxes.subscribeFolder(folder.uuid, inboxListener);
    mailboxes.subscribeFolder(secondInbox.uuid, secondInboxListener);
    const oldSecondInbox = mailboxes.getFolder(secondInbox.uuid);
    const updatedFolders = structuredClone(folders);
    updatedFolders[0] = { ...folder, unread_count: 5 };
    vi.mocked(listMailAccounts).mockResolvedValueOnce(page(structuredClone(accounts)));
    vi.mocked(listFolders).mockResolvedValueOnce(page(updatedFolders));

    await mailboxes.refresh();

    expect(mailboxes.getMailbox(account.uuid)?.unreadCount).toBe(7);
    expect(mailboxes.getFolder(folder.uuid)?.unread_count).toBe(5);
    expect(firstListener).toHaveBeenCalledTimes(1);
    expect(inboxListener).toHaveBeenCalledTimes(1);
    expect(mailboxes.getMailbox(secondAccount.uuid)).toBe(secondMailbox);
    expect(mailboxes.getFolder(secondInbox.uuid)).toBe(oldSecondInbox);
    expect(secondListener).not.toHaveBeenCalled();
    expect(secondInboxListener).not.toHaveBeenCalled();
  });

  it("resolves starred and physical destinations only after the full catalog arrives", async () => {
    const secondAccount = { ...account, uuid: "b51027f0-cd41-47b6-a7cb-b1186b093341" };
    const drafts = { ...folder, name: "Drafts", kind: "drafts" } as const;
    const accountFolder = { externalAccountUuid: account.uuid, folderUuid: drafts.uuid };
    const wrongAccountFolder = { ...accountFolder, externalAccountUuid: secondAccount.uuid };
    const lastFolderPage = Promise.withResolvers<WorkspaceCollectionPage<WorkspaceMailFolderDto>>();
    vi.mocked(listMailAccounts).mockResolvedValueOnce(page([account, secondAccount]));
    vi.mocked(listFolders)
      .mockResolvedValueOnce(page([drafts], "folders-next"))
      .mockReturnValueOnce(lastFolderPage.promise);
    const mailboxes = createMailboxes(owner, () => null);
    const complete = mailboxes.refresh();

    expect(mailboxes.resolveDestination(wrongAccountFolder)).toEqual({ status: "unknown" });
    lastFolderPage.resolve(page([]));
    await complete;

    expect(mailboxes.resolveDestination(wrongAccountFolder, accountFolder)).toEqual({
      status: "unavailable",
    });
    expect(mailboxes.resolveDestination(accountFolder)).toEqual({
      status: "available",
      destination: accountFolder,
    });
    const starred = mailboxes.getMailbox(account.uuid)?.starred;
    const otherStarred = mailboxes.getMailbox(secondAccount.uuid)?.starred;
    expect(starred).toEqual({ externalAccountUuid: account.uuid, starred: true });
    expect(otherStarred).toEqual({ externalAccountUuid: secondAccount.uuid, starred: true });
    if (starred == null || otherStarred == null) throw new Error("Expected available mailboxes");
    expect(getMailDestinationKey(starred)).not.toBe(getMailDestinationKey(otherStarred));
    expect(getMailDestinationKey(accountFolder)).toBe(drafts.uuid);
    expect(mailboxes.resolveDestination(null, starred)).toEqual({
      status: "available",
      destination: starred,
    });
  });

  it("defaults to Inbox for the first mailbox and falls back to the first physical folder", async () => {
    const secondAccount = {
      ...account,
      uuid: "b51027f0-cd41-47b6-a7cb-b1186b093341",
      settings: { email: "alpha@example.test" },
    };
    const inbox = {
      ...folder,
      uuid: "d7b1d5eb-1484-4d8c-a8ff-cbfbdc80593f",
      external_account_uuid: secondAccount.uuid,
    };
    const drafts = {
      ...inbox,
      uuid: "44d7388e-45c1-45b8-8dc6-74e57e6ebfbd",
      name: "Drafts",
      kind: "drafts",
    } as const;
    const archive = {
      ...inbox,
      uuid: "a696f5b0-1b10-4d80-81bf-a42918092a53",
      name: "Archive",
      kind: "archive",
    } as const;
    const accounts = [account, secondAccount];
    vi.mocked(listMailAccounts).mockResolvedValue(page(accounts));
    vi.mocked(listFolders)
      .mockResolvedValueOnce(page([folder, drafts, archive, inbox]))
      .mockResolvedValueOnce(page([folder, drafts, archive]))
      .mockResolvedValueOnce(page([]));
    const mailboxes = createMailboxes(owner, () => null);
    await mailboxes.refresh();

    const inboxDestination = { externalAccountUuid: secondAccount.uuid, folderUuid: inbox.uuid };
    expect(mailboxes.resolveDestination()).toEqual({
      status: "available",
      destination: inboxDestination,
    });

    await mailboxes.refresh();
    expect(mailboxes.resolveDestination(null, inboxDestination)).toEqual({
      status: "available",
      destination: { externalAccountUuid: secondAccount.uuid, folderUuid: archive.uuid },
    });

    await mailboxes.refresh();
    expect(mailboxes.resolveDestination()).toEqual({ status: "empty" });
  });

  it("only publishes the latest reconciliation after leaving and returning to the owner", async () => {
    const actual = await vi.importActual<{
      captureMailRequestContext: typeof captureMailRequestContext;
    }>("../mail-request-context.lib");
    vi.mocked(captureMailRequestContext).mockImplementation(actual.captureMailRequestContext);
    authorize(owner);
    const auth = useWorkspaceAuthStore.getState();
    const onAccessRevoked = vi.fn();
    const mailboxes = createMailboxes(
      owner,
      auth.getCurrentRuntimeContext,
      undefined,
      onAccessRevoked,
    );
    const oldFolders = Promise.withResolvers<WorkspaceCollectionPage<WorkspaceMailFolderDto>>();
    vi.mocked(listMailAccounts).mockResolvedValue(page([account]));
    vi.mocked(listFolders)
      .mockReturnValueOnce(oldFolders.promise)
      .mockResolvedValueOnce(page([folder]));
    const old = mailboxes.refresh();

    authorize({ ...owner, accountId: "account-b", instanceId: "instance-b" });
    await mailboxes.refresh();
    expect(listFolders).toHaveBeenCalledTimes(1);
    auth.setCurrentAccountId(owner.accountId);
    await mailboxes.refresh();
    const latest = mailboxes.getSnapshot();
    expect(mailboxes.getFolder(folder.uuid)).toEqual(folder);

    oldFolders.resolve(page([]));
    await old;
    expect(mailboxes.getSnapshot()).toBe(latest);
    expect(onAccessRevoked).not.toHaveBeenCalled();
  });

  it("revokes only confirmed losses and keeps access after a network error", async () => {
    const secondAccount = { ...account, uuid: "b51027f0-cd41-47b6-a7cb-b1186b093341" };
    const secondInbox = {
      ...folder,
      uuid: "d7b1d5eb-1484-4d8c-a8ff-cbfbdc80593f",
      external_account_uuid: secondAccount.uuid,
    };
    const secondArchive = {
      ...secondInbox,
      uuid: "44d7388e-45c1-45b8-8dc6-74e57e6ebfbd",
      name: "Archive",
      kind: "archive",
    } as const;
    const onAccessRevoked = vi.fn();
    const mailboxes = createMailboxes(owner, () => null, undefined, onAccessRevoked);
    expect(mailboxes.getAccess(account.uuid, folder.uuid)).toBe("unknown");
    vi.mocked(listMailAccounts)
      .mockResolvedValueOnce(page([account, secondAccount]))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(page([{ ...account, disabled: true }, secondAccount]));
    vi.mocked(listFolders)
      .mockResolvedValueOnce(page([folder, secondInbox, secondArchive]))
      .mockResolvedValueOnce(page([]))
      .mockResolvedValueOnce(page([folder, secondInbox]));

    await mailboxes.refresh();
    const tree = mailboxes.getSnapshot().tree;
    await mailboxes.refresh();
    expect(mailboxes.getSnapshot().tree).toBe(tree);
    expect(mailboxes.getAccess(account.uuid, folder.uuid)).toBe("allowed");
    expect(onAccessRevoked).not.toHaveBeenCalled();

    await mailboxes.refresh();
    expect(mailboxes.getAccess(account.uuid)).toBe("denied");
    expect(mailboxes.getAccess(secondAccount.uuid, secondInbox.uuid)).toBe("allowed");
    expect(mailboxes.getAccess(secondAccount.uuid, secondArchive.uuid)).toBe("denied");
    expect(onAccessRevoked).toHaveBeenCalledExactlyOnceWith({
      mailboxUuids: [account.uuid],
      folderUuids: [folder.uuid, secondArchive.uuid],
    });
  });

  it("clears the catalog on 403 and retains the access error", async () => {
    const forbidden = new MessengerApiError("Forbidden", 403, null);
    const onAccessRevoked = vi.fn();
    const mailboxes = createMailboxes(owner, () => null, undefined, onAccessRevoked);
    vi.mocked(listMailAccounts)
      .mockResolvedValueOnce(page([account]))
      .mockRejectedValueOnce(forbidden);
    vi.mocked(listFolders).mockResolvedValue(page([folder]));

    await mailboxes.refresh();
    await mailboxes.refresh();
    expect(mailboxes.getSnapshot()).toEqual({
      catalog: null,
      tree: null,
      freshness: null,
      isLoading: false,
      error: forbidden,
    });
    expect(mailboxes.getAccess(account.uuid)).toBe("denied");
    expect(onAccessRevoked).toHaveBeenCalledExactlyOnceWith({
      mailboxUuids: [account.uuid],
      folderUuids: [folder.uuid],
    });
  });
});
