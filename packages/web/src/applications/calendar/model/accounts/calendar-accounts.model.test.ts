import { describe, expect, it, vi } from "vitest";
import { createCalendarAccounts } from "./calendar-accounts.model";
import type { CaptureCalendarRequest } from "../calendar-request.types";

const fixture = {
  uuid: "11111111-1111-4111-8111-111111111111",
  provider: "caldav",
  status: "active",
  disabled: false,
  capabilities: ["calendar"],
  settings: {
    url: "https://userinfo:secret@dav.example.test/private-path/?key=secret#anything",
    username: "fixture-account",
    password: "fixture-password",
  },
};

function setup(fetchImpl: typeof fetch) {
  let selection = 0;
  const capture: CaptureCalendarRequest = (signal) => {
    const captured = selection;
    const isSelectionCurrent = () => selection === captured && !signal?.aborted;
    return {
      options: { accessToken: "fixture-token", fetchImpl, signal },
      isInvalidated: () => !isSelectionCurrent(),
      isSelectionCurrent,
    };
  };
  return {
    accounts: createCalendarAccounts(capture),
    changeSelection: () => {
      selection += 1;
    },
  };
}

describe("calendar connection model", () => {
  it("publishes a complete catalog and stores only display metadata", async () => {
    const next = Promise.withResolvers<Response>();
    const marker = "caldav/+?=";
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json([fixture], { headers: { "X-Pagination-Marker": marker } }),
      )
      .mockReturnValueOnce(next.promise);
    const { accounts } = setup(fetchImpl);
    const result = accounts.load();
    expect(accounts.load()).toBe(result);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
    expect(accounts.getSnapshot().accounts.size).toBe(0);
    expect(fetchImpl).toHaveBeenLastCalledWith(
      `/api/workspace/v1/external_accounts/?page_limit=100&page_marker=${encodeURIComponent(marker)}&provider=caldav`,
      expect.anything(),
    );
    next.resolve(Response.json([{ ...fixture, status: "syncing" }]));
    await expect(result).resolves.toBe(true);
    expect([...accounts.getSnapshot().accounts.values()]).toEqual([
      {
        id: fixture.uuid,
        name: "dav.example.test · fixture-account",
        disabled: false,
        status: "syncing",
      },
    ]);
  });

  it("ignores a late result after changing selection", async () => {
    const late = Promise.withResolvers<Response>();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce(Response.json([]));
    const { accounts, changeSelection } = setup(fetchImpl);
    const pending = accounts.load();
    changeSelection();
    await expect(accounts.load()).resolves.toBe(true);
    late.resolve(Response.json([fixture]));
    await expect(pending).resolves.toBe(false);
    expect(accounts.getSnapshot()).toMatchObject({ status: "ready", accounts: new Map() });
  });

  it("does not repeat a connection request after losing its response", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError("Lost response"))
      .mockResolvedValueOnce(Response.json([fixture]));
    const { accounts } = setup(fetchImpl);
    const result = await accounts.connect({
      url: "https://dav.example.test/",
      username: "fixture-account",
      password: "fixture-password",
    });
    expect(result).toEqual({ status: "unknown", error: null });
    await vi.waitFor(() => expect(accounts.getSnapshot().status).toBe("ready"));
    expect(fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual(["POST", "GET"]);
    expect(accounts.getSnapshot().writing.size).toBe(0);
  });
});
