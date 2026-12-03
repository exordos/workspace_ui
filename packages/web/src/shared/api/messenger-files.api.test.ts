import { describe, expect, it, vi } from "vitest";
import {
  downloadWorkspaceFile,
  getWorkspaceFileMetadata,
  uploadWorkspaceFile,
} from "./messenger-files.api";
import { MessengerApiError } from "./messenger-transport.internal";

const FILE_UUID = "33333333-3333-4333-8333-333333333333";
const STREAM_UUID = "44444444-4444-4444-8444-444444444444";

function firstFetchCall(fetchMock: ReturnType<typeof vi.fn<typeof fetch>>) {
  const call = fetchMock.mock.calls[0];
  if (call == null) {
    throw new Error("Expected fetch to be called");
  }
  return call;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("messenger files API", () => {
  it.each([undefined, null, STREAM_UUID])(
    "reads file metadata with stream_uuid %s",
    async (streamUuid) => {
      const metadata = {
        uuid: FILE_UUID,
        name: "report.txt",
        content_type: "text/plain",
        size_bytes: 14,
        ...(streamUuid === undefined ? {} : { stream_uuid: streamUuid }),
      };
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(metadata));

      await expect(
        getWorkspaceFileMetadata({ accessToken: "token", fetchImpl: fetchMock }, FILE_UUID),
      ).resolves.toEqual(metadata);
      const [url, init] = firstFetchCall(fetchMock);
      expect(url).toBe(`/api/workspace/v1/messenger/files/${FILE_UUID}`);
      expect(init?.method).toBe("GET");
    },
  );

  it("keeps an unavailable file distinguishable by HTTP status", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({}, 404));

    await expect(
      getWorkspaceFileMetadata({ accessToken: "token", fetchImpl: fetchMock }, FILE_UUID),
    ).rejects.toMatchObject({ name: "MessengerApiError", status: 404 });
  });

  it("downloads Workspace file bytes through the confirmed file download endpoint", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValue(
      new Response("workspace file", {
        status: 200,
        headers: {
          "Content-Type": "text/plain",
          "Content-Disposition": 'attachment; filename="report.txt"',
        },
      }),
    );

    const result = await downloadWorkspaceFile(
      { accessToken: "access-token", fetchImpl: fetchMock },
      FILE_UUID,
    );

    expect(await result.blob.text()).toBe("workspace file");
    expect(result.headers.get("content-disposition")).toContain("report.txt");
    const [url, init] = firstFetchCall(fetchMock);
    expect(url).toBe(`/api/workspace/v1/messenger/files/${FILE_UUID}/actions/download`);
    expect(init?.method).toBe("GET");
    expect(init?.headers).toEqual({
      Accept: "*/*",
      Authorization: "Bearer access-token",
    });
  });

  it("uploads Workspace files as multipart with auth, dev proxy header, and abort signal", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValue(
      jsonResponse({
        uuid: FILE_UUID,
        stream_uuid: STREAM_UUID,
        name: "report.txt",
        description: "Quarterly report",
        content_type: "text/plain",
        size_bytes: 14,
        hash: "abc123",
        created_at: "2026-07-06T10:00:00Z",
        updated_at: "2026-07-06T10:00:00Z",
      }),
    );
    const controller = new AbortController();
    const file = new File(["workspace file"], "original.txt", { type: "text/plain" });

    const result = await uploadWorkspaceFile(
      {
        accessToken: "access-token",
        devTargetOrigin: "https://workspace.example.com",
        fetchImpl: fetchMock,
        signal: controller.signal,
      },
      {
        file,
        streamUuid: STREAM_UUID,
        name: "report.txt",
        description: "Quarterly report",
      },
    );

    expect(result).toMatchObject({
      uuid: FILE_UUID,
      name: "report.txt",
      content_type: "text/plain",
      size_bytes: 14,
    });
    const [url, init] = firstFetchCall(fetchMock);
    expect(url).toBe("/api/workspace/v1/messenger/files/");
    expect(init?.method).toBe("POST");
    expect(init?.signal).toBe(controller.signal);
    expect(init?.headers).toEqual({
      Accept: "application/json",
      Authorization: "Bearer access-token",
      "X-Workspace-Dev-Target-Origin": "https://workspace.example.com",
    });
    expect(new Headers(init?.headers).has("Content-Type")).toBe(false);

    const body = init?.body;
    expect(body).toBeInstanceOf(FormData);
    if (!(body instanceof FormData)) {
      throw new Error("Expected multipart FormData body");
    }
    expect(body.get("stream_uuid")).toBe(STREAM_UUID);
    expect(body.has("acl")).toBe(false);
    expect(body.get("name")).toBe("report.txt");
    expect(body.get("description")).toBe("Quarterly report");
    const filePart = body.get("file");
    expect(filePart).toBeInstanceOf(File);
    if (!(filePart instanceof File)) {
      throw new Error("Expected multipart file part");
    }
    expect(filePart.name).toBe("original.txt");
    expect(filePart.type).toBe("text/plain");
    expect(await filePart.text()).toBe("workspace file");
  });

  it("uploads a private file with owner ACL and no stream field", async () => {
    const metadata = {
      uuid: FILE_UUID,
      name: "private.txt",
      content_type: "text/plain",
      size_bytes: 7,
      stream_uuid: null,
    };
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(metadata, 201));
    const file = new File(["private"], metadata.name, { type: "text/plain" });
    await expect(
      uploadWorkspaceFile({ accessToken: "token", fetchImpl }, { file, acl: { mode: "owner" } }),
    ).resolves.toEqual(metadata);
    const [url, init] = firstFetchCall(fetchImpl);
    expect(url).toBe("/api/workspace/v1/messenger/files/");
    const body = init?.body;
    if (!(body instanceof FormData)) throw new Error("Expected multipart FormData body");
    expect([...body.keys()]).toEqual(["file", "acl"]);
    expect(body.get("acl")).toBe('{"mode":"owner"}');
  });

  it("omits optional multipart metadata when caller does not provide it", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValue(
      jsonResponse({
        uuid: FILE_UUID,
        name: "original.txt",
        content_type: "text/plain",
        size_bytes: 14,
      }),
    );

    await uploadWorkspaceFile(
      { accessToken: "access-token", fetchImpl: fetchMock },
      {
        file: new File(["workspace file"], "original.txt", { type: "text/plain" }),
        streamUuid: STREAM_UUID,
      },
    );

    const [, init] = firstFetchCall(fetchMock);
    const body = init?.body;
    expect(body).toBeInstanceOf(FormData);
    if (!(body instanceof FormData)) {
      throw new Error("Expected multipart FormData body");
    }
    expect(body.has("name")).toBe(false);
    expect(body.has("description")).toBe(false);
  });

  it("throws a MessengerApiError for failed Workspace file uploads", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse({ detail: "Forbidden" }, 403)));

    await expect(
      uploadWorkspaceFile(
        { accessToken: "access-token", fetchImpl: fetchMock },
        {
          file: new File(["workspace file"], "report.txt", { type: "text/plain" }),
          streamUuid: STREAM_UUID,
        },
      ),
    ).rejects.toEqual(
      expect.objectContaining({
        name: "MessengerApiError",
        message: "Messenger API POST /files/ failed",
        status: 403,
        data: { detail: "Forbidden" },
      }),
    );
    await expect(
      uploadWorkspaceFile(
        { accessToken: "access-token", fetchImpl: fetchMock },
        {
          file: new File(["workspace file"], "report.txt", { type: "text/plain" }),
          streamUuid: STREAM_UUID,
        },
      ),
    ).rejects.toBeInstanceOf(MessengerApiError);
  });
});
