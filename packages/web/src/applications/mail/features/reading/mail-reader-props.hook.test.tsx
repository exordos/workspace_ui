import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import * as workspaceDownload from "~/features/workspace-file-download/workspace-file-download.lib";
import { setLocale } from "~/i18n/i18n";
import { DEFAULT_IAM_TOKEN_URL } from "~/shared/api/workspace-iam-auth";
import { useMailReaderProps } from "./mail-reader-props.hook";
import { MailReader } from "./mail-reader.ui";
import type { MailMessageRecord } from "../../model/messages/mail-messages.model";

const createdAt = "2026-11-30T12:00:00Z";
const fileUuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const filePath = `/api/workspace/v1/messenger/files/${fileUuid}`;
const logoInlineImages = {
  "logo@example.test": `urn:file:${fileUuid}`,
};
const record: MailMessageRecord = {
  createdAtKey: "2026-11-30T12:00:00.000000Z",
  message: {
    uuid: "11111111-1111-4111-8111-111111111111",
    project_id: "22222222-2222-4222-8222-222222222222",
    folder_uuid: "33333333-3333-4333-8333-333333333333",
    external_account_uuid: "44444444-4444-4444-8444-444444444444",
    created_at: createdAt,
    updated_at: createdAt,
    from_address: "sender@example.test",
    to_addresses: ["reader@example.test"],
    cc_addresses: [],
    bcc_addresses: [],
    subject: "Mail reader test",
    payload: { kind: "multipart", parts: [{ kind: "text", content: "Message body" }] },
    attachment_urns: [`urn:file:${fileUuid}`],
    read: false,
    starred: false,
    draft: false,
    delivery_status: "received",
  },
};

function ConnectedReader({
  letter = record,
  isAvailable = () => true,
}: Readonly<{ letter?: MailMessageRecord; isAvailable?: (uuid: string) => boolean }>) {
  const props = useMailReaderProps(letter, {
    getRuntimeContext: useWorkspaceAuthStore.getState().getCurrentRuntimeContext,
    isAvailable,
  });
  return props == null ? null : <MailReader {...props} />;
}

function fileMetadata(): Response {
  return Response.json({
    uuid: fileUuid,
    name: "agenda.txt",
    stream_uuid: null,
    content_type: "text/plain",
    size_bytes: 4,
  });
}

function openAttachment() {
  fireEvent.click(screen.getByText("1 attachment", { selector: "summary" }));
  fireEvent.click(screen.getByRole("button", { name: "Open Attachment 1" }));
}

function inlineImageResponse() {
  return new Response("image", { headers: { "Content-Type": "image/png" } });
}

function renderInlineImageLoader(
  inlineImages: unknown = logoInlineImages,
  isAvailable = () => true,
) {
  const letter = {
    ...record,
    message: {
      ...record.message,
      payload: { ...record.message.payload, inline_images: inlineImages },
    },
  };
  const { result } = renderHook(() =>
    useMailReaderProps(letter, {
      getRuntimeContext: useWorkspaceAuthStore.getState().getCurrentRuntimeContext,
      isAvailable,
    }),
  );
  return result.current?.thread.messages[0]?.loadInlineImage;
}

describe("Connected MailReader", () => {
  beforeEach(() => {
    setLocale("en");
    const userUuid = "55555555-5555-4555-8555-555555555555";
    useWorkspaceAuthStore.getState().setSession({
      accountId: "mail-reader-test",
      instanceId: "mail-reader-test-instance",
      organizationId: "workspace.example.test",
      organizationOrigin: "https://workspace.example.test",
      projectId: record.message.project_id,
      userUuid,
      login: "reader@example.test",
      profile: { uuid: userUuid, username: "reader", firstName: null, lastName: null, email: null },
      accessToken: "fixture-token",
      refreshToken: "fixture-refresh-token",
      expiresAtMs: Date.now() + 3_600_000,
    });
  });

  afterEach(() => {
    useWorkspaceAuthStore.getState().clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("keeps HTML-only text readable in the plain-text mode", () => {
    const fetchImpl = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchImpl);
    render(
      <ConnectedReader
        letter={{
          ...record,
          message: {
            ...record.message,
            payload: {
              kind: "multipart",
              parts: [
                {
                  kind: "html",
                  content:
                    '<p onclick="prompt(1)">Hello &amp; welcome</p><p>Second<br>line</p>' +
                    '<script>hidden script</script><img src="https://example.test/track.png">' +
                    '<iframe src="https://example.test/frame"></iframe>',
                },
              ],
            },
          },
        }}
      />,
    );

    const article = screen.getByRole("article");
    expect(within(article).getByTitle("Formatted email")).toHaveAttribute(
      "sandbox",
      "allow-same-origin",
    );
    fireEvent.click(within(article).getByRole("button", { name: "Show plain text" }));
    expect(within(article).getByText("Hello & welcome Second line").textContent).toBe(
      "Hello & welcome\nSecond\nline",
    );
    expect(article.querySelector("img[src], iframe, script, [onclick]")).toBeNull();
    expect(article).not.toHaveTextContent("hidden script");
    expect(within(article).getByText(/Saved in Workspace:/)).toHaveAttribute("datetime", createdAt);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("shows HTML by default and preserves the plain-text alternative", () => {
    render(
      <ConnectedReader
        letter={{
          ...record,
          message: {
            ...record.message,
            payload: {
              kind: "multipart",
              parts: [
                { kind: "text", content: "Plain <br> text" },
                {
                  kind: "html",
                  content:
                    '<p><a href="https://example.test/alternate">Alternate HTML body</a></p>',
                },
              ],
            },
          },
        }}
      />,
    );
    expect(screen.getByTitle("Formatted email")).toHaveAttribute(
      "srcdoc",
      expect.stringContaining("Alternate HTML body"),
    );
    expect(screen.queryByText("Plain <br> text")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show plain text" }));
    expect(screen.getByText("Plain <br> text")).toBeVisible();
    expect(screen.queryByText("Alternate HTML body")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show HTML" }));
    expect(screen.getByTitle("Formatted email")).toBeInTheDocument();
  });

  it("preserves safe HTML-only links in the plain-text mode", () => {
    render(
      <ConnectedReader
        letter={{
          ...record,
          message: {
            ...record.message,
            payload: {
              kind: "multipart",
              parts: [
                {
                  kind: "html",
                  content:
                    '  <p>Hi 👋, <a href="https://example.test/invoice?a=1&amp;b=2"><strong>open</strong> invoice</a></p>' +
                    '<br><p><a href="mailto:billing@example.test">Email billing</a> or ' +
                    '<a href="javascript:alert(1)"><b>unsafe</b> label</a> and ' +
                    '<a href="/relative">relative link</a>.</p>',
                },
              ],
            },
          },
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Show plain text" }));
    const article = within(screen.getByRole("article"));
    const invoice = article.getByRole("link", { name: "open invoice" });
    expect(invoice).toHaveAttribute("href", "https://example.test/invoice?a=1&b=2");
    expect(invoice).toHaveAttribute("target", "_blank");
    expect(invoice).toHaveAttribute("rel", "noopener noreferrer");
    expect(article.getByRole("link", { name: "Email billing" })).toHaveAttribute(
      "href",
      "mailto:billing@example.test",
    );
    expect(article.getAllByRole("link")).toHaveLength(2);
    expect(article.getByText(/unsafe label and relative link/)).toBeVisible();
  });

  it("uses the text alternative when the HTML has no displayable content", () => {
    render(
      <ConnectedReader
        letter={{
          ...record,
          message: {
            ...record.message,
            payload: {
              kind: "multipart",
              parts: [
                { kind: "text", content: "Visible text" },
                { kind: "html", content: "<p><br></p><script>void 0</script>" },
              ],
            },
          },
        }}
      />,
    );
    expect(screen.getByText("Visible text")).toBeVisible();
    expect(screen.queryByTitle("Formatted email")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show HTML" })).not.toBeInTheDocument();
  });

  it("explains why an image-only message has no visible text", () => {
    render(
      <ConnectedReader
        letter={{
          ...record,
          message: {
            ...record.message,
            payload: {
              kind: "multipart",
              parts: [{ kind: "html", content: '<p><img src="cid:image"></p>' }],
            },
          },
        }}
      />,
    );
    expect(screen.getByText("This email contains only images, which are blocked.")).toBeVisible();
    expect(screen.queryByTitle("Formatted email")).not.toBeInTheDocument();
  });

  it("downloads an owner file only after explicit activation", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(fileMetadata())
      .mockResolvedValueOnce(new Response("file"));
    vi.stubGlobal("fetch", fetchImpl);
    const download = vi
      .spyOn(workspaceDownload, "triggerWorkspaceBrowserDownload")
      .mockImplementation(() => {});
    render(<ConnectedReader />);

    expect(fetchImpl).not.toHaveBeenCalled();
    openAttachment();

    await waitFor(() =>
      expect(download).toHaveBeenCalledWith(expect.objectContaining({ size: 4 }), "agenda.txt"),
    );
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      filePath,
      `${filePath}/actions/download`,
    ]);
    expect(screen.getByText("Message body")).toBeVisible();
  });

  it("keeps the loader across equivalent refreshes and reuses bytes after reopening", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("image", { headers: { "Content-Type": "image/png" } }));
    vi.stubGlobal("fetch", fetchImpl);
    const { result, rerender } = renderHook(
      ({ open }) => {
        const message = {
          ...record.message,
          attachment_urns: [...(record.message.attachment_urns ?? [])],
          payload: { ...record.message.payload, inline_images: { ...logoInlineImages } },
        };
        return useMailReaderProps(open ? { ...record, message } : null, {
          getRuntimeContext: useWorkspaceAuthStore.getState().getCurrentRuntimeContext,
          isAvailable: () => true,
        })?.thread.messages[0]?.loadInlineImage;
      },
      { initialProps: { open: true } },
    );
    const load = result.current;
    const signal = new AbortController().signal;
    const blob = await load?.("logo@example.test", signal);
    expect(blob).toBeDefined();
    rerender({ open: true });
    expect(result.current).toBe(load);
    rerender({ open: false });
    expect(result.current).toBeUndefined();
    rerender({ open: true });
    expect(await result.current?.("logo@example.test", signal)).toBe(blob);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("shares one file request across inline references when one consumer cancels", async () => {
    const response = Promise.withResolvers<void>();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementation(() => response.promise.then(inlineImageResponse));
    vi.stubGlobal("fetch", fetchImpl);
    const load = renderInlineImageLoader({
      ...logoInlineImages,
      "copy@example.test": `urn:file:${fileUuid}`,
    });
    const first = new AbortController();
    const original = load?.("logo@example.test", first.signal);
    const copy = load?.("copy@example.test", new AbortController().signal);
    first.abort();
    response.resolve();
    await expect(original).resolves.toBeUndefined();
    await expect(copy).resolves.toMatchObject({ type: "image/png" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("checks access before serving cached bytes and isolates account selections", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementation(() => Promise.resolve(inlineImageResponse()));
    vi.stubGlobal("fetch", fetchImpl);
    let allowed = true;
    const load = renderInlineImageLoader(logoInlineImages, () => allowed);
    const signal = new AbortController().signal;
    const initial = await load?.("logo@example.test", signal);
    expect(initial).toBeDefined();
    allowed = false;
    await expect(load?.("logo@example.test", signal)).resolves.toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    allowed = true;
    const auth = useWorkspaceAuthStore.getState();
    auth.setCurrentAccountId(null);
    auth.setCurrentAccountId("mail-reader-test");
    const next = await load?.("logo@example.test", signal);
    expect(next).toBeDefined();
    expect(next).not.toBe(initial);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("loads a mapped inline file with the active Workspace credentials", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response("synthetic image", { headers: { "Content-Type": "image/png" } }),
      );
    vi.stubGlobal("fetch", fetchImpl);
    const load = renderInlineImageLoader();
    expect(load).toBeDefined();

    await expect(load?.("unknown@example.test", new AbortController().signal)).resolves.toBe(
      undefined,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(load?.("logo@example.test", new AbortController().signal)).resolves.toMatchObject({
      type: "image/png",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const request = fetchImpl.mock.calls[0];
    expect(request?.[0]).toBe(`${filePath}/actions/download`);
    expect(request?.[1]?.cache).toBe("no-store");
    expect(new Headers(request?.[1]?.headers).get("Authorization")).toBe("Bearer fixture-token");
  });

  it("keeps valid mappings and skips malformed or unrelated entries", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response("synthetic image", { headers: { "Content-Type": "image/png" } }),
      );
    vi.stubGlobal("fetch", fetchImpl);
    expect(renderInlineImageLoader([logoInlineImages])).toBeUndefined();

    const load = renderInlineImageLoader({
      ...logoInlineImages,
      "malformed@example.test": 7,
      "unrelated@example.test": "urn:file:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    });
    const signal = new AbortController().signal;
    await expect(load?.("malformed@example.test", signal)).resolves.toBeUndefined();
    await expect(load?.("unrelated@example.test", signal)).resolves.toBeUndefined();
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(load?.("logo@example.test", signal)).resolves.toMatchObject({ type: "image/png" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("ignores an inline image finishing after access to the letter is lost", async () => {
    const response = Promise.withResolvers<Response>();
    const fetchImpl = vi.fn<typeof fetch>().mockReturnValueOnce(response.promise);
    vi.stubGlobal("fetch", fetchImpl);
    let allowed = true;
    const load = renderInlineImageLoader(logoInlineImages, () => allowed);
    const pending = load?.("logo@example.test", new AbortController().signal);
    await waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));

    allowed = false;
    response.resolve(new Response("synthetic image", { headers: { "Content-Type": "image/png" } }));
    await expect(pending).resolves.toBeUndefined();
  });

  it("discards an inline response from before leaving and reselecting the account", async () => {
    const response = Promise.withResolvers<Response>();
    const fetchImpl = vi.fn<typeof fetch>().mockReturnValueOnce(response.promise);
    vi.stubGlobal("fetch", fetchImpl);
    const load = renderInlineImageLoader();
    const pending = load?.("logo@example.test", new AbortController().signal);
    await waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));

    const auth = useWorkspaceAuthStore.getState();
    auth.setCurrentAccountId(null);
    auth.setCurrentAccountId("mail-reader-test");
    response.resolve(new Response("synthetic image", { headers: { "Content-Type": "image/png" } }));
    await expect(pending).resolves.toBeUndefined();
  });

  it("marks an unavailable attachment while keeping the message open", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(fileMetadata())
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetchImpl);
    const download = vi.spyOn(workspaceDownload, "triggerWorkspaceBrowserDownload");
    render(<ConnectedReader />);

    openAttachment();

    expect(await screen.findByText("Attachment unavailable")).toBeVisible();
    expect(screen.getByText("Message body")).toBeVisible();
    expect(download).not.toHaveBeenCalled();
  });

  it("completes one attachment click after refreshing the same IAM login", async () => {
    const before = useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
    if (before == null) throw new Error("Expected a Workspace session");
    const claims = { user_uuid: before.userUuid, project_id: before.projectId };
    const refreshedToken = `header.${btoa(JSON.stringify(claims)).replaceAll("=", "")}.rotated`;
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({}, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ access_token: refreshedToken, expires_in: 3600 }))
      .mockResolvedValueOnce(fileMetadata())
      .mockResolvedValueOnce(new Response("file"));
    vi.stubGlobal("fetch", fetchImpl);
    const download = vi
      .spyOn(workspaceDownload, "triggerWorkspaceBrowserDownload")
      .mockImplementation(() => {});
    render(<ConnectedReader />);

    openAttachment();

    await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      filePath,
      `${before.organizationOrigin}${DEFAULT_IAM_TOKEN_URL}`,
      filePath,
      `${filePath}/actions/download`,
    ]);
    expect(useWorkspaceAuthStore.getState().getCurrentRuntimeContext()?.runtimeGeneration).not.toBe(
      before.runtimeGeneration,
    );
  });

  it("discards a file response after the message loses access", async () => {
    const body = Promise.withResolvers<Response>();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(fileMetadata())
      .mockReturnValueOnce(body.promise);
    vi.stubGlobal("fetch", fetchImpl);
    const download = vi.spyOn(workspaceDownload, "triggerWorkspaceBrowserDownload");
    let allowed = true;
    render(<ConnectedReader isAvailable={() => allowed} />);

    openAttachment();
    await waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
    allowed = false;
    await act(async () => {
      body.resolve(new Response("file"));
      await body.promise;
    });

    expect(download).not.toHaveBeenCalled();
  });
});
