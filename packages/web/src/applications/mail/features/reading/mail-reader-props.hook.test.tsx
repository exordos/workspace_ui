import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
    onBack: () => {},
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

  it("keeps sanitized HTML-only text readable without mounting HTML or loading resources", () => {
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
    expect(within(article).getByText("Hello & welcome Second line").textContent).toBe(
      "Hello & welcome\nSecond\nline",
    );
    expect(article.querySelector("img[src], iframe, script, [onclick]")).toBeNull();
    expect(article).not.toHaveTextContent("hidden script");
    expect(within(article).getByText(/Saved in Workspace:/)).toHaveAttribute("datetime", createdAt);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("preserves plain text when a multipart message includes HTML alternatives", () => {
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
    expect(screen.getByText("Plain <br> text")).toBeVisible();
    expect(screen.queryByText("Alternate HTML body")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("preserves safe HTML-only links and displays other link labels as text", () => {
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
    const refreshedToken = `header.${btoa(JSON.stringify(claims)).replace(/=+$/, "")}.rotated`;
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
