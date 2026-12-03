import { afterEach, expect, it, vi } from "vitest";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import type { WorkspaceMailMessageDto } from "~/shared/api/mail-messages.api";
import { cleanupMailDraftsLogin, createMailDrafts } from "./mail-drafts.model";

const senderId = "33333333-3333-4333-8333-333333333333";
const secondSender = "44444444-4444-4444-8444-444444444444";
const folderId = "55555555-5555-4555-8555-555555555555";
const secondFolder = "66666666-6666-4666-8666-666666666666";
const userUuid = "77777777-7777-4777-8777-777777777777";
const projectId = "88888888-8888-4888-8888-888888888888";
const fileUuid = "99999999-9999-4999-8999-999999999999";
const origin = "https://example.test";

afterEach(() => {
  window.localStorage.clear();
  useWorkspaceAuthStore.getState().clear();
  vi.unstubAllGlobals();
});

it("restores the latest revision and attachment metadata for one owner and login", () => {
  let isCurrent = true;
  const drafts = createMailDrafts("owner", "first-login", () => isCurrent);
  const draft = drafts.create(senderId)!;
  const file = new File(["body"], "attachment.txt");
  drafts.edit(draft.uuid, {
    subject: "First",
    attachments: [{ id: "file", name: file.name, size: file.size, file }],
  });
  drafts.edit(draft.uuid, ({ subject }) => ({ subject: `${subject} revision` }));
  expect(drafts.snapshot(draft.uuid)?.fields.attachments[0]?.file).toBe(file);

  const reopened = createMailDrafts("owner", "first-login", () => isCurrent);
  expect(reopened.latest()).toMatchObject({
    uuid: draft.uuid,
    revision: 2,
    fields: {
      senderId,
      subject: "First revision",
      attachments: [{ id: "file", name: file.name, size: file.size }],
    },
  });
  expect(reopened.latest()?.fields.attachments[0]?.file).toBeUndefined();
  expect(
    createMailDrafts("other-owner", "first-login", () => true).snapshot(draft.uuid),
  ).toBeUndefined();

  isCurrent = false;
  expect(drafts.edit(draft.uuid, { subject: "Stale edit" })).toBeUndefined();
  const nextLogin = createMailDrafts("owner", "next-login", () => true);
  expect(nextLogin.latest()).toBeUndefined();
  const next = nextLogin.create(senderId)!;
  cleanupMailDraftsLogin("owner", "first-login");
  expect(createMailDrafts("owner", "first-login", () => true).latest()).toBeUndefined();
  expect(createMailDrafts("owner", "next-login", () => true).latest()).toEqual(next);
});

function installDraftServer(fetchImpl: typeof fetch) {
  const auth = useWorkspaceAuthStore.getState();
  auth.setSession({
    accountId: "owner",
    instanceId: "instance",
    organizationId: "example.test",
    organizationOrigin: origin,
    projectId,
    userUuid,
    login: "owner@example.test",
    profile: { uuid: userUuid, username: "owner", firstName: null, lastName: null, email: null },
    accessToken: "fixture-access-token",
    expiresAtMs: Date.now() + 3_600_000,
  });
  vi.stubGlobal("fetch", fetchImpl);
  const getRuntimeContext = auth.getCurrentRuntimeContext;
  return () =>
    createMailDrafts("owner", "first-login", () => getRuntimeContext() != null, {
      getRuntimeContext,
      signal: new AbortController().signal,
      getFolder: (id) => (id === senderId ? folderId : secondFolder),
    });
}

function serverDraft(uuid: string, subject: string, sender = senderId): WorkspaceMailMessageDto {
  return {
    uuid,
    subject,
    project_id: projectId,
    folder_uuid: sender === senderId ? folderId : secondFolder,
    external_account_uuid: sender,
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
    from_address: "sender@example.test",
    to_addresses: [],
    cc_addresses: [],
    bcc_addresses: [],
    payload: { kind: "multipart", parts: [] },
    attachment_urns: [],
    read: true,
    starred: false,
    draft: true,
    delivery_status: "draft",
  };
}

it("reopens the response for the same source and action without replacing its edits", async () => {
  const drafts = createMailDrafts("owner", "first-login", () => true);
  const source = { ...serverDraft(crypto.randomUUID(), "Original"), draft: false };
  const open = (
    drafts: ReturnType<typeof createMailDrafts>,
    mode: "reply" | "replyAll" | "forward",
  ) => drafts.openResponse(source, "me@example.test", mode, "Selected quote", String)!;
  const reply = open(drafts, "reply");
  const replyAll = open(drafts, "replyAll");
  const forward = open(drafts, "forward");
  const edited = drafts.edit(reply.uuid, { subject: "Edited reply", bodyHtml: "<p>Body</p>" });
  const movedForward = drafts.edit(forward.uuid, { senderId: secondSender });
  const differentMailbox = drafts.openResponse(
    { ...source, external_account_uuid: secondSender },
    "me@example.test",
    "reply",
    "",
    String,
  );
  expect(new Set([reply.uuid, replyAll.uuid, forward.uuid, differentMailbox?.uuid]).size).toBe(4);
  expect(forward.fields.replyToUuid).toBeUndefined();

  const reopened = createMailDrafts("owner", "first-login", () => true);
  expect(open(reopened, "reply")).toEqual(edited);
  expect(open(reopened, "replyAll")).toEqual(replyAll);
  expect(open(reopened, "forward")).toEqual(movedForward);
  await expect(reopened.discard(reply.uuid)).resolves.toBe(true);
  expect(open(reopened, "reply").uuid).not.toBe(reply.uuid);
  expect(open(reopened, "forward")).toEqual(movedForward);
  const replacement = reopened.openResponse(
    source,
    "me@example.test",
    "forward",
    "",
    String,
    (id) => id === senderId,
  );
  expect(replacement?.fields.senderId).toBe(senderId);
  expect(replacement?.uuid).not.toBe(forward.uuid);
  expect(reopened.snapshot(forward.uuid)).toEqual(movedForward);
});

it("lists recoverable local drafts for their own mailbox and login", () => {
  let isCurrent = true;
  const drafts = createMailDrafts("owner", "first-login", () => isCurrent);
  const first = drafts.create(senderId)!;
  const second = drafts.create(senderId)!;
  const blank = drafts.create(senderId)!;
  const pristine = drafts.create(senderId)!;
  drafts.edit(first.uuid, { subject: "First" });
  drafts.edit(second.uuid, { bodyHtml: "<p>Second</p>" });
  drafts.edit(blank.uuid, { bodyHtml: "<div><br></div>" });
  drafts.close(first.uuid);
  drafts.close(pristine.uuid);

  const reopened = createMailDrafts("owner", "first-login", () => isCurrent);
  expect(reopened.snapshot(pristine.uuid)).toBeUndefined();
  const list = reopened.getLocalDrafts(senderId);
  expect(list.map(({ uuid }) => uuid)).toEqual(expect.arrayContaining([first.uuid, second.uuid]));
  expect(list).toHaveLength(2);
  expect(reopened.getLocalDrafts(senderId)).toBe(list);
  expect(reopened.getLocalDrafts(secondSender)).toEqual([]);
  expect(reopened.openLocal(secondSender, first.uuid)).toBeUndefined();
  expect(reopened.openLocal(senderId, first.uuid)?.fields.subject).toBe("First");
  reopened.edit(second.uuid, { senderId: secondSender });
  expect(reopened.getLocalDrafts(senderId).map(({ uuid }) => uuid)).toEqual([first.uuid]);
  expect(reopened.getLocalDrafts(secondSender).map(({ uuid }) => uuid)).toEqual([second.uuid]);
  expect(createMailDrafts("owner", "next-login", () => true).getLocalDrafts(senderId)).toEqual([]);
  expect(
    createMailDrafts("other-owner", "first-login", () => true).getLocalDrafts(senderId),
  ).toEqual([]);

  isCurrent = false;
  expect(reopened.getLocalDrafts(senderId)).toEqual([]);
  expect(reopened.openLocal(senderId, first.uuid)).toBeUndefined();
});

function requestBody(init?: RequestInit): Record<string, unknown> {
  if (typeof init?.body !== "string") throw new Error("Missing JSON body");
  return JSON.parse(init.body) as Record<string, unknown>;
}

function requestPath(url: RequestInfo | URL): string {
  return new URL(url instanceof Request ? url.url : url, origin).pathname;
}

function testAttachment(name: string) {
  const file = new File(["attachment"], name, { type: "text/plain" });
  return { id: name, name, size: file.size, type: file.type, file };
}

function fileUploadResponse(name: string): Response {
  return Response.json(
    { uuid: fileUuid, name, content_type: "text/plain", size_bytes: 10, stream_uuid: null },
    { status: 201 },
  );
}

it("saves the original message link for a new reply in its own mailbox and restores it from the server", async () => {
  const fetchImpl = vi.fn<typeof fetch>();
  const reopen = installDraftServer(fetchImpl);
  const drafts = reopen();
  const source = {
    ...serverDraft(crypto.randomUUID(), "Re: Project notes", secondSender),
    draft: false,
    from_address: "author@example.test",
    to_addresses: ["ME@example.test", "peer@example.test", "PEER@example.test"],
    cc_addresses: ["AUTHOR@example.test", "cc@example.test"],
    bcc_addresses: ["hidden@example.test"],
  };
  const reply = drafts.openResponse(
    source,
    "me@example.test",
    "replyAll",
    "<script>\nexample",
    String,
  )!;
  expect(reply.uuid).not.toBe(source.uuid);
  expect(reply.fields).toMatchObject({
    replyToUuid: source.uuid,
    senderId: secondSender,
    subject: source.subject,
    to: [{ email: source.from_address }, { email: "peer@example.test" }],
    cc: [{ email: "cc@example.test" }],
    bcc: [],
    bodyHtml: "<p><br></p><blockquote>&lt;script&gt;<br>example</blockquote>",
  });
  const stored = {
    ...serverDraft(reply.uuid, reply.fields.subject, secondSender),
    reply_to_uuid: source.uuid,
    to_addresses: reply.fields.to.map(({ email }) => email),
    cc_addresses: reply.fields.cc.map(({ email }) => email),
    payload: { kind: "multipart", parts: [{ kind: "html", content: reply.fields.bodyHtml }] },
  };
  fetchImpl
    .mockResolvedValueOnce(Response.json(stored, { status: 201 }))
    .mockResolvedValueOnce(Response.json(stored))
    .mockResolvedValueOnce(Response.json({ ...stored, subject: "Edited reply" }))
    .mockResolvedValueOnce(Response.json([{ ...stored, subject: "Edited reply" }]));
  await expect(drafts.save(reply.uuid, reply.revision)).resolves.toMatchObject({
    serverUuid: reply.uuid,
  });
  expect(drafts.getLocalDrafts(secondSender)).toEqual([]);
  expect(drafts.getLocalDrafts(secondSender, true)).toEqual([
    expect.objectContaining({ uuid: reply.uuid }),
  ]);
  expect(requestBody(fetchImpl.mock.calls[0]?.[1])).toMatchObject({
    folder_uuid: secondFolder,
    reply_to_uuid: source.uuid,
  });

  const edited = drafts.edit(reply.uuid, { subject: "Edited reply" })!;
  await expect(drafts.save(edited.uuid, edited.revision)).resolves.toMatchObject({
    serverUuid: reply.uuid,
  });
  expect(requestBody(fetchImpl.mock.calls[2]?.[1]).reply_to_uuid).toBe(source.uuid);

  window.localStorage.clear();
  const independent = reopen();
  await independent.loadList(secondSender);
  expect(independent.openSaved(secondSender, reply.uuid)?.fields).toMatchObject({
    replyToUuid: source.uuid,
    subject: "Edited reply",
  });
});

it("clears a confirmed response after its saved draft is deleted", async () => {
  const fetchImpl = vi.fn<typeof fetch>();
  const drafts = installDraftServer(fetchImpl)();
  const source = { ...serverDraft(crypto.randomUUID(), "Original"), draft: false };
  const open = () => drafts.openResponse(source, "me@example.test", "reply", "", String)!;
  const reply = open();
  const saved = {
    ...serverDraft(reply.uuid, reply.fields.subject),
    reply_to_uuid: source.uuid,
    to_addresses: [source.from_address],
  };
  fetchImpl.mockResolvedValueOnce(Response.json(saved));
  await expect(drafts.save(reply.uuid, reply.revision)).resolves.toMatchObject({
    serverUuid: reply.uuid,
  });

  const staleList = Promise.withResolvers<Response>();
  fetchImpl.mockReturnValueOnce(staleList.promise).mockResolvedValueOnce(Response.json([]));
  const pendingList = drafts.loadList(senderId);
  drafts.observeServerDraftDeletion(reply.uuid);
  staleList.resolve(Response.json([saved]));
  await pendingList;
  await vi.waitFor(() => expect(drafts.getList(senderId)?.page?.items).toEqual([]));

  expect(drafts.snapshot(reply.uuid)).toBeUndefined();
  expect(drafts.getLocalDrafts(senderId, true)).toEqual([]);
  expect(open().uuid).not.toBe(reply.uuid);
});

it("reuses a visible forwarded file and requires a decision for an inaccessible one", async () => {
  const fetchImpl = vi.fn<typeof fetch>();
  const drafts = installDraftServer(fetchImpl)();
  const inaccessible = crypto.randomUUID();
  const source = {
    ...serverDraft(crypto.randomUUID(), "Original"),
    draft: false,
    attachment_urns: [
      `urn:file:${fileUuid}?name=original.txt&size=10`,
      `urn:file:${inaccessible}`,
      `urn:image:${crypto.randomUUID()}`,
    ],
  };
  fetchImpl
    .mockResolvedValueOnce(fileUploadResponse("attached.txt"))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  const forwarded = drafts.openResponse(
    source,
    source.from_address,
    "forward",
    "Selected quote",
    (index) => `Attachment ${index + 1}`,
  )!;
  expect(forwarded.uuid).not.toBe(source.uuid);
  expect(forwarded.fields).toMatchObject({
    senderId,
    subject: "Fwd: Original",
    to: [],
    cc: [],
    bcc: [],
    bodyHtml: "<p><br></p><blockquote>Selected quote</blockquote>",
  });
  expect(forwarded.fields.replyToUuid).toBeUndefined();
  await vi.waitFor(() =>
    expect(drafts.snapshot(forwarded.uuid)?.fields.attachments).toEqual([
      {
        id: fileUuid,
        name: "attached.txt",
        size: 10,
        type: "text/plain",
        urn: `urn:file:${fileUuid}`,
      },
      { id: inaccessible, name: "Attachment 2" },
    ]),
  );
  const copy = drafts.snapshot(forwarded.uuid)!;
  await expect(drafts.save(copy.uuid, copy.revision)).resolves.toBeUndefined();
  expect(
    fetchImpl.mock.calls.map(([url, init]) => [requestPath(url).split("/").at(-1), init?.method]),
  ).toEqual([
    [fileUuid, "GET"],
    [inaccessible, "GET"],
  ]);
});

it("keeps the selection that still belongs to the draft and saves its URN without uploading again", async () => {
  const fetchImpl = vi.fn<typeof fetch>();
  const reopen = installDraftServer(fetchImpl);
  const drafts = reopen();
  const draft = drafts.create(senderId)!;
  const keep = testAttachment("keep.txt");
  const remove = testAttachment("remove.txt");
  const response = Promise.withResolvers<void>();
  fetchImpl.mockImplementationOnce(async () => {
    await response.promise;
    return fileUploadResponse(keep.name);
  });
  fetchImpl.mockImplementationOnce(async () => {
    await response.promise;
    return fileUploadResponse(remove.name);
  });

  const upload = drafts.addAttachments(draft.uuid, [keep, remove]);
  await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
  const pending = drafts.snapshot(draft.uuid)!;
  expect(pending.fields.attachments[0]?.isUploading?.()).toBe(true);
  await expect(drafts.save(draft.uuid, pending.revision)).resolves.toBeUndefined();
  const restored = reopen().snapshot(draft.uuid)?.fields.attachments[0];
  expect(restored).toEqual({ id: keep.id, name: keep.name, size: keep.size, type: keep.type });

  drafts.edit(draft.uuid, { attachments: [pending.fields.attachments[0]!], subject: "Newer edit" });
  const anotherDraft = drafts.create(secondSender)!;
  response.resolve();
  await upload;
  const ready = drafts.snapshot(draft.uuid)!;
  const urn = `urn:file:${fileUuid}`;
  expect(drafts.latest()).toEqual(anotherDraft);
  expect(ready.fields).toMatchObject({
    subject: "Newer edit",
    attachments: [{ id: keep.id, urn }],
  });
  expect(ready.fields.attachments[0]?.file).toBeUndefined();
  expect(reopen().snapshot(draft.uuid)?.fields.attachments).toEqual(ready.fields.attachments);

  const saved = { ...serverDraft(draft.uuid, "Newer edit"), attachment_urns: [urn] };
  fetchImpl.mockResolvedValueOnce(Response.json(saved, { status: 201 }));
  fetchImpl.mockResolvedValueOnce(Response.json(saved));
  fetchImpl.mockResolvedValueOnce(Response.json(saved));
  const confirmed = {
    serverUuid: draft.uuid,
    snapshot: { uuid: draft.uuid, revision: ready.revision, fields: ready.fields },
    message: saved,
  };
  await expect(drafts.save(draft.uuid, ready.revision)).resolves.toEqual(confirmed);
  await expect(drafts.save(draft.uuid, ready.revision)).resolves.toEqual(confirmed);
  expect(
    fetchImpl.mock.calls
      .slice(2)
      .filter(([, init]) => init?.method !== "GET")
      .map(([url, init]) => [requestPath(url), init?.method, requestBody(init).attachment_urns]),
  ).toEqual([
    ["/api/workspace/v1/mail/drafts/", "POST", [urn]],
    [`/api/workspace/v1/mail/drafts/${draft.uuid}`, "PUT", [urn]],
  ]);
});

it("ignores a late upload after switching away and back to the same owner", async () => {
  const response = Promise.withResolvers<Response>();
  const fetchImpl = vi.fn<typeof fetch>().mockImplementation(() => response.promise);
  const reopen = installDraftServer(fetchImpl);
  const drafts = reopen();
  const draft = drafts.create(senderId)!;
  const file = testAttachment("stale.txt");
  const upload = drafts.addAttachments(draft.uuid, [file]);
  await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));

  const auth = useWorkspaceAuthStore.getState();
  const originalOwner = auth.getCurrentSession()!;
  auth.setSession({ ...originalOwner, accountId: "another-owner" });
  auth.setCurrentAccountId(originalOwner.accountId);
  response.resolve(fileUploadResponse(file.name));
  await upload;

  const stale = drafts.snapshot(draft.uuid)?.fields.attachments[0];
  expect(stale?.file).toBe(file.file);
  expect(stale?.isUploading?.()).toBe(false);
  expect(stale?.urn).toBeUndefined();
  expect(reopen().snapshot(draft.uuid)?.fields.attachments[0]?.urn).toBeUndefined();
});

it("reuses the POST UUID after a lost response and restores newer edits on retry", async () => {
  const fetchImpl = vi.fn<typeof fetch>();
  const reopen = installDraftServer(fetchImpl);
  const drafts = reopen();
  const draft = drafts.create(senderId)!;
  const first = drafts.edit(draft.uuid, { subject: "Accepted before disconnect" })!;
  const saved = serverDraft(draft.uuid, first.fields.subject);
  fetchImpl
    .mockRejectedValueOnce(new TypeError("disconnected after POST"))
    .mockRejectedValueOnce(new TypeError("still offline"))
    .mockResolvedValueOnce(Response.json(saved))
    .mockResolvedValueOnce(Response.json({ ...saved, subject: "Newer local edit" }));

  await expect(drafts.save(draft.uuid, first.revision)).rejects.toThrow("still offline");
  expect(drafts.snapshot(draft.uuid)).toEqual(first);
  const restarted = reopen();
  const current = restarted.edit(draft.uuid, { subject: "Newer local edit" })!;
  await expect(restarted.save(draft.uuid, current.revision)).resolves.toMatchObject({
    serverUuid: draft.uuid,
    message: { subject: "Newer local edit" },
  });

  const calls = fetchImpl.mock.calls.map(([url, init]) => [requestPath(url), init?.method]);
  expect(calls.map(([, method]) => method)).toEqual(["POST", "GET", "GET", "PUT"]);
  expect(calls.slice(1).every(([url]) => url?.endsWith(`/mail/drafts/${draft.uuid}`))).toBe(true);
  expect(requestBody(fetchImpl.mock.calls[0]?.[1])).toMatchObject({
    uuid: draft.uuid,
    folder_uuid: folderId,
    subject: first.fields.subject,
  });
  expect(requestBody(fetchImpl.mock.calls[3]?.[1]).subject).toBe("Newer local edit");
});

it("serializes saves for a working copy and deletes the old sender only for the current revision", async () => {
  const fetchImpl = vi.fn<typeof fetch>();
  const drafts = installDraftServer(fetchImpl)();
  const draft = drafts.create(senderId)!;
  const original = serverDraft(draft.uuid, "");
  fetchImpl.mockResolvedValueOnce(Response.json(original, { status: 201 }));
  await drafts.save(draft.uuid, draft.revision);

  const postStarted = Promise.withResolvers<string>();
  const releasePost = Promise.withResolvers<void>();
  const putStarted = Promise.withResolvers<void>();
  const releasePut = Promise.withResolvers<void>();
  fetchImpl
    .mockImplementationOnce(async (_path, init) => {
      const body = requestBody(init);
      expect(init?.method).toBe("POST");
      expect(body.folder_uuid).toBe(secondFolder);
      const uuid = String(body.uuid);
      postStarted.resolve(uuid);
      await releasePost.promise;
      return Response.json(serverDraft(uuid, "First B", secondSender), { status: 201 });
    })
    .mockImplementationOnce(async (_path, init) => {
      expect(init?.method).toBe("GET");
      return Response.json(serverDraft(await postStarted.promise, "First B", secondSender));
    })
    .mockImplementationOnce(async (_path, init) => {
      expect(init?.method).toBe("PUT");
      expect(requestBody(init).subject).toBe("Newer B");
      putStarted.resolve();
      await releasePut.promise;
      return Response.json(serverDraft(await postStarted.promise, "Newer B", secondSender));
    })
    .mockResolvedValueOnce(new Response(null, { status: 204 }));

  const first = drafts.edit(draft.uuid, { senderId: secondSender, subject: "First B" })!;
  const move = drafts.save(draft.uuid, first.revision);
  const serverUuid = await postStarted.promise;
  expect(serverUuid).not.toBe(draft.uuid);
  const current = drafts.edit(draft.uuid, { subject: "Newer B" })!;
  expect(drafts.acknowledge(draft.uuid, current.revision)).toBe(false);
  const save = drafts.save(draft.uuid, current.revision);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  releasePost.resolve();
  await expect(move).resolves.toMatchObject({
    serverUuid,
    snapshot: { revision: first.revision, fields: { subject: "First B" } },
  });
  await putStarted.promise;
  expect(fetchImpl).toHaveBeenCalledTimes(4);
  const stillUnsaved = { ...current, confirmedRevision: first.revision };
  expect(drafts.snapshot(draft.uuid)).toEqual(stillUnsaved);
  expect(createMailDrafts("owner", "first-login", () => true).latest()).toEqual(stillUnsaved);
  releasePut.resolve();
  await expect(save).resolves.toMatchObject({
    serverUuid,
    snapshot: { revision: current.revision, fields: { subject: "Newer B" } },
  });
  expect(drafts.acknowledge(draft.uuid, current.revision)).toBe(true);
  expect(
    fetchImpl.mock.calls
      .slice(2)
      .map(([url, init]) => [requestPath(url).split("/").at(-1), init?.method]),
  ).toEqual([
    [serverUuid, "GET"],
    [serverUuid, "PUT"],
    [draft.uuid, "DELETE"],
  ]);
});

it("keeps local edits and the server version when another client changes the draft", async () => {
  const fetchImpl = vi.fn<typeof fetch>();
  const reopen = installDraftServer(fetchImpl);
  const drafts = reopen();
  const draft = drafts.create(senderId)!;
  const original = drafts.edit(draft.uuid, { subject: "Original" })!;
  fetchImpl.mockResolvedValueOnce(
    Response.json(serverDraft(draft.uuid, "Original"), { status: 201 }),
  );
  await drafts.save(draft.uuid, original.revision);

  const local = drafts.edit(draft.uuid, { subject: "Local edit" })!;
  const remote = {
    ...serverDraft(draft.uuid, "Remote edit"),
    updated_at: "2026-12-01T10:00:00.000001Z",
  };
  fetchImpl.mockResolvedValueOnce(Response.json(remote));
  await expect(drafts.save(draft.uuid, local.revision)).resolves.toBeUndefined();
  expect(fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual(["POST", "GET"]);
  expect(drafts.acknowledge(draft.uuid, local.revision)).toBe(false);
  const restored = reopen();
  expect(restored.latest()).toMatchObject({
    fields: { subject: "Local edit" },
    confirmedRevision: original.revision,
    conflict: remote,
  });

  expect(restored.resolveConflict(draft.uuid, "server")).toBe(true);
  expect(restored.latest()).toMatchObject({
    fields: { subject: "Remote edit" },
    revision: local.revision + 1,
    confirmedRevision: local.revision + 1,
  });
  expect(restored.latest()?.conflict).toBeUndefined();
});
