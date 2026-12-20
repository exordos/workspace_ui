import { describe, expect, it, vi } from "vitest";
import { MessengerApiError } from "~/shared/api/messenger-client";
import type {
  WorkspaceMessengerEventDto,
  WorkspaceMessengerMessageDto,
  WorkspaceMessengerRawEventDto,
  WorkspaceMessengerRealtimeEventDto,
  WorkspaceRealtimeEvent,
} from "~/shared/api/messenger.types";
import type { WorkspaceCollectionPage } from "~/shared/api/workspace-client";
import {
  composeWorkspaceRealtimeAppliers,
  WorkspaceRealtimeParticipantNotReadyError,
} from "./workspace-realtime-applier.lib";
import { createWorkspaceRealtimeCursorStorage } from "./workspace-realtime-cursor.lib";
import { createWorkspaceRealtimeTransportCore } from "./workspace-realtime-runtime.lib";
import type {
  WorkspaceRealtimeCursorOwner,
  WorkspaceRealtimeCursorStorageLike,
} from "./workspace-realtime-cursor.lib";
import type {
  WorkspaceRealtimeEventApplier,
  WorkspaceRealtimeRuntimeContext,
  WorkspaceRealtimeRuntimeOptions,
  WorkspaceRealtimeRuntimeOwner,
  WorkspaceRealtimeSkipReason,
  WorkspaceRealtimeWebSocketLike,
  WorkspaceRealtimeWebSocketMessageEvent,
} from "./workspace-realtime-runtime.lib";

const PROJECT_UUID = "22222222-2222-4222-8222-222222222222";
const USER_UUID = "11111111-1111-4111-8111-111111111111";
const USER_B_UUID = "33333333-3333-4333-8333-333333333333";
const STREAM_UUID = "75309057-419c-4b12-a7c1-3932429ec4a6";
const TOPIC_UUID = "4ec0b996-b778-45f8-8ef4-ef863be0c047";
const MESSAGE_UUID = "a93dca35-3061-4748-bda4-7f6f8c660ea5";
const EVENT_UUID = "0cb14b5a-6bf0-4de2-bdb5-4e98df4044e0";
const DATE = "2026-06-30T10:10:00Z";
const EPOCH_GENERATION = "generation-a";

function cursor(epochVersion: number) {
  return { epochGeneration: EPOCH_GENERATION, epochVersion };
}

class MemoryStorage implements WorkspaceRealtimeCursorStorageLike {
  readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

class FakeWebSocket implements WorkspaceRealtimeWebSocketLike {
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: WorkspaceRealtimeWebSocketMessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: Event) => void) | null = null;
  closed = false;
  readonly sent: string[] = [];
  readonly url: string;
  readonly protocols: string[];

  constructor(url: string, protocols: string[]) {
    this.url = url;
    this.protocols = protocols;
  }

  open(): void {
    this.onopen?.(new Event("open"));
  }

  message(data: unknown): void {
    this.onmessage?.({ data });
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(_code?: number, _reason?: string): void {
    this.closed = true;
    this.onclose?.(new Event("close"));
  }

  networkClose(code?: number): void {
    this.closed = true;
    this.onclose?.({ code: code ?? 1006 } as CloseEvent);
  }
}

const owner: WorkspaceRealtimeRuntimeOwner = {
  accountId: "account-a",
  instanceId: "instance-a",
  organizationId: "org-a",
  projectId: PROJECT_UUID,
  userUuid: USER_UUID,
  runtimeGeneration: 1,
};

const cursorOwner: WorkspaceRealtimeCursorOwner = owner;

const context: WorkspaceRealtimeRuntimeContext = {
  owner,
  ownerKey: "owner-key-a",
  surface: "active",
};

const messageDto: WorkspaceMessengerMessageDto = {
  uuid: MESSAGE_UUID,
  project_id: PROJECT_UUID,
  stream_uuid: STREAM_UUID,
  topic_uuid: TOPIC_UUID,
  author_uuid: USER_B_UUID,
  payload: {
    kind: "markdown",
    content: "Hello, workspace",
  },
  user_uuid: USER_UUID,
  read: false,
  pinned: false,
  starred: false,
  is_own: false,
  reactions: {},
  reaction_users: {},
  created_at: DATE,
  updated_at: DATE,
};

function createEvent(epochVersion: number): WorkspaceRealtimeEvent {
  return {
    epoch_version: epochVersion,
    type: "message",
    message: {
      ...messageDto,
      uuid: `${MESSAGE_UUID.slice(0, -1)}${epochVersion % 10}`,
    },
  };
}

function createRestEventDto(epochVersion: number): WorkspaceMessengerEventDto {
  return {
    schema_version: 1,
    epoch_version: epochVersion,
    uuid: EVENT_UUID,
    project_id: PROJECT_UUID,
    user_uuid: USER_UUID,
    object_type: "message",
    action: "created",
    payload: {
      kind: "message.created",
      ...messageDto,
    },
    created_at: DATE,
    updated_at: DATE,
  };
}

function createRawEventDto(epochVersion: number): WorkspaceMessengerRawEventDto {
  return {
    schema_version: 2,
    epoch_version: epochVersion,
    uuid: EVENT_UUID,
    project_id: PROJECT_UUID,
    user_uuid: USER_UUID,
    object_type: "workspace_widget",
    action: "refreshed",
    payload: {
      kind: "workspace_widget.refreshed",
      uuid: "bb2ac71e-85ed-45d6-87da-89f9f0bcc523",
    },
    created_at: DATE,
    updated_at: DATE,
  };
}

function createPage(
  items: WorkspaceMessengerRealtimeEventDto[],
): WorkspaceCollectionPage<WorkspaceMessengerRealtimeEventDto> {
  return {
    items,
    nextPageMarker: null,
    pageLimit: 100,
  };
}

function createApplier() {
  const appliedEpochs: number[] = [];
  const skippedEvents: { epochVersion: number; reason: WorkspaceRealtimeSkipReason }[] = [];
  const states: string[] = [];
  const applier: WorkspaceRealtimeEventApplier = {
    applyEvent: vi.fn((event: WorkspaceRealtimeEvent) => {
      appliedEpochs.push(event.epoch_version);
    }),
    skipEvent: vi.fn((event, reason) => {
      skippedEvents.push({ epochVersion: event.epoch_version, reason });
    }),
    onTransportStateChange: vi.fn((state) => {
      states.push(state.mode);
    }),
  };

  return { applier, appliedEpochs, skippedEvents, states };
}

async function flushAsyncHandlers(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("workspace-realtime transport runtime", () => {
  it.each(["count", "bytes"] as const)(
    "bounds a websocket backlog by %s and replays discarded frames from the completed cursor",
    async (limit) => {
      const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
      cursorStorage.write(cursorOwner, cursor(10));
      const { applier, appliedEpochs } = createApplier();
      let release: (() => void) | undefined;
      const blocked = new Promise<void>((resolve) => {
        release = resolve;
      });
      applier.applyEvent = vi.fn((event, eventContext) => {
        appliedEpochs.push(event.epoch_version);
        if (eventContext.source === "websocket") return blocked;
      });
      const lastEpoch = limit === "count" ? 311 : 12;
      const replay = Array.from({ length: lastEpoch - 11 }, (_, index) =>
        createRestEventDto(index + 12),
      );
      const getEventsPage = vi
        .fn()
        .mockResolvedValueOnce(createPage([]))
        .mockResolvedValue({ ...createPage(replay), pageLimit: 500 });
      const sockets: FakeWebSocket[] = [];
      const diagnostic = vi.fn();
      const runtime = createWorkspaceRealtimeTransportCore({
        clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
        cursorStorage,
        applier,
        getEventsPage,
        pageLimit: 500,
        onDiagnostic: diagnostic,
        webSocketFactory: (url, protocols) => {
          const socket = new FakeWebSocket(url, protocols);
          sockets.push(socket);
          return socket;
        },
      });
      try {
        await runtime.start(context);
        const socket = sockets[0];
        expect(socket).toBeDefined();
        socket?.message(JSON.stringify(createRestEventDto(11)));
        if (limit === "count") {
          for (let epoch = 12; epoch <= lastEpoch; epoch += 1) {
            socket?.message(JSON.stringify(createRestEventDto(epoch)));
          }
        } else {
          socket?.message(
            JSON.stringify({
              ...createRestEventDto(12),
              payload: {
                kind: "message.created",
                ...messageDto,
                payload: { kind: "markdown", content: "x".repeat(2 * 1024 * 1024) },
              },
            }),
          );
        }
        expect(diagnostic).toHaveBeenCalledTimes(1);
        expect(diagnostic).toHaveBeenCalledWith(
          expect.objectContaining({ reason: "websocket_backpressure" }),
        );
        expect(appliedEpochs).toEqual([11]);
        expect(getEventsPage).toHaveBeenCalledTimes(1);
        expect(cursorStorage.read(cursorOwner)).toEqual(cursor(10));
        release?.();
        await vi.waitFor(() => expect(sockets).toHaveLength(2));
        expect(getEventsPage).toHaveBeenLastCalledWith(
          expect.anything(),
          expect.objectContaining({ afterEpochVersion: 11 }),
        );
        expect(appliedEpochs).toEqual(
          Array.from({ length: lastEpoch - 10 }, (_, index) => index + 11),
        );
        expect(cursorStorage.read(cursorOwner)).toEqual(cursor(lastEpoch));
      } finally {
        release?.();
        await runtime.stop();
      }
    },
  );

  it("continues draining queued frames after an invalid-frame handler rejects", async () => {
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier, appliedEpochs } = createApplier();
    applier.skipEvent = vi.fn().mockRejectedValueOnce(new Error("skip failed"));
    let socket: FakeWebSocket | undefined;
    const diagnostic = vi.fn();
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: () => Promise.resolve(createPage([])),
      onDiagnostic: diagnostic,
      webSocketFactory: (url, protocols) => {
        socket = new FakeWebSocket(url, protocols);
        return socket;
      },
    });
    try {
      await runtime.start(context);
      socket?.message("{invalid");
      socket?.message(JSON.stringify(createRestEventDto(11)));
      socket?.message(JSON.stringify(createRestEventDto(12)));
      await vi.waitFor(() => expect(appliedEpochs).toEqual([11, 12]));
      expect(cursorStorage.read(cursorOwner)).toEqual(cursor(12));
      expect(diagnostic).toHaveBeenCalledWith(
        expect.objectContaining({ reason: "websocket_error" }),
      );
    } finally {
      await runtime.stop();
    }
  });

  it("yields to browser tasks during a burst of synchronously applied frames", async () => {
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier, appliedEpochs } = createApplier();
    let appliedAtBrowserTask = 0;
    applier.applyEvent = vi.fn((event) => {
      appliedEpochs.push(event.epoch_version);
      if (appliedEpochs.length === 1)
        setTimeout(() => {
          appliedAtBrowserTask = appliedEpochs.length;
        }, 0);
    });
    let socket: FakeWebSocket | undefined;
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: () => Promise.resolve(createPage([])),
      webSocketFactory: (url, protocols) => {
        socket = new FakeWebSocket(url, protocols);
        return socket;
      },
    });
    try {
      await runtime.start(context);
      for (let epoch = 11; epoch <= 90; epoch += 1)
        socket?.message(JSON.stringify(createRestEventDto(epoch)));
      await vi.waitFor(() => expect(appliedEpochs).toHaveLength(80));
      expect(appliedAtBrowserTask).toBeGreaterThan(0);
      expect(appliedAtBrowserTask).toBeLessThan(80);
      expect(cursorStorage.read(cursorOwner)).toEqual(cursor(90));
    } finally {
      await runtime.stop();
    }
  });

  it("releases an old socket backlog without blocking or advancing a replacement owner", async () => {
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier } = createApplier();
    let release: (() => void) | undefined;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    applier.applyEvent = vi.fn((event) => (event.epoch_version === 99 ? blocked : undefined));
    const sockets: FakeWebSocket[] = [];
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: () => Promise.resolve(createPage([])),
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });
    const nextOwner = { ...owner, userUuid: USER_B_UUID, runtimeGeneration: 2 };
    try {
      await runtime.start(context);
      sockets[0]?.message(JSON.stringify(createRestEventDto(99)));
      for (let epoch = 100; epoch < 200; epoch += 1)
        sockets[0]?.message(JSON.stringify(createRestEventDto(epoch)));
      await runtime.start({
        ...context,
        owner: nextOwner,
        ownerKey: "owner-b",
        startCursor: cursor(20),
      });
      sockets[1]?.message(JSON.stringify(createRestEventDto(21)));
      await vi.waitFor(() => expect(cursorStorage.read(nextOwner)).toEqual(cursor(21)));
      release?.();
      await flushAsyncHandlers();
      expect(cursorStorage.read(cursorOwner)).toEqual(cursor(10));
      expect(cursorStorage.read(nextOwner)).toEqual(cursor(21));
      expect(applier.applyEvent).toHaveBeenCalledTimes(2);
    } finally {
      release?.();
      await runtime.stop();
    }
  });

  it.each([3, 99])(
    "starts from the bootstrap boundary with stored cursor %i and reconnects from applied events",
    async (storedEpoch) => {
      const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
      cursorStorage.write(cursorOwner, cursor(storedEpoch));
      const { applier, appliedEpochs } = createApplier();
      const sockets: FakeWebSocket[] = [];
      const getEpoch = vi.fn();
      const getEventsPage = vi
        .fn()
        .mockResolvedValueOnce(createPage([createRestEventDto(11)]))
        .mockResolvedValueOnce(createPage([createRestEventDto(12)]));
      const runtime = createWorkspaceRealtimeTransportCore({
        clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
        cursorStorage,
        applier,
        getEpoch,
        getEventsPage,
        webSocketFactory: (url, protocols) => {
          const socket = new FakeWebSocket(url, protocols);
          sockets.push(socket);
          return socket;
        },
      });

      await runtime.start({ ...context, startCursor: cursor(10) });
      expect(getEventsPage).toHaveBeenNthCalledWith(
        1,
        expect.anything(),
        expect.objectContaining({ afterEpochVersion: 10, epochGeneration: EPOCH_GENERATION }),
      );
      expect(sockets[0]?.url).toContain("last_epoch_version=11");

      await runtime.reconnect();
      expect(getEventsPage).toHaveBeenNthCalledWith(
        2,
        expect.anything(),
        expect.objectContaining({ afterEpochVersion: 11, epochGeneration: EPOCH_GENERATION }),
      );
      expect(sockets[1]?.url).toContain("last_epoch_version=12");
      expect(appliedEpochs).toEqual([11, 12]);
      expect(getEpoch).not.toHaveBeenCalled();
      expect(cursorStorage.read(cursorOwner)).toEqual(cursor(Math.max(storedEpoch, 12)));
      await runtime.stop();
    },
  );

  it("persists a completed bootstrap boundary even when the catch-up is empty", async () => {
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(3));
    const { applier } = createApplier();
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: () => Promise.resolve(createPage([])),
      webSocketFactory: (url, protocols) => new FakeWebSocket(url, protocols),
    });

    await runtime.start({ ...context, startCursor: cursor(10) });
    expect(cursorStorage.read(cursorOwner)).toEqual(cursor(10));
    await runtime.stop();
  });

  it.each(["aborted", "stale-owner"] as const)(
    "does not persist a bootstrap boundary or request events for an %s start",
    async (reason) => {
      const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
      cursorStorage.write(cursorOwner, cursor(3));
      const { applier } = createApplier();
      const controller = new AbortController();
      if (reason === "aborted") controller.abort();
      const getEventsPage = vi.fn();
      const webSocketFactory = vi.fn();
      const runtime = createWorkspaceRealtimeTransportCore({
        clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
        cursorStorage,
        applier,
        isOwnerCurrent: () => reason !== "stale-owner",
        getEventsPage,
        webSocketFactory,
      });

      await runtime.start({ ...context, startCursor: cursor(10), signal: controller.signal });
      expect(cursorStorage.read(cursorOwner)).toEqual(cursor(3));
      expect(getEventsPage).not.toHaveBeenCalled();
      expect(webSocketFactory).not.toHaveBeenCalled();
      await runtime.stop();
    },
  );

  it("runs catch-up before opening the websocket", async () => {
    const order: string[] = [];
    const sockets: FakeWebSocket[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    const { applier } = createApplier();
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEpoch: () => {
        order.push("epoch");
        return Promise.resolve({
          epoch_version: 10,
          epoch_generation: EPOCH_GENERATION,
          current_epoch_version: 10,
          minimum_epoch_version: 1,
        });
      },
      getEventsPage: () => {
        order.push("catch-up");
        return Promise.resolve(createPage([]));
      },
      webSocketBaseUrl: "https://workspace.example.test/",
      webSocketFactory: (url, protocols) => {
        order.push("connect");
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });

    await runtime.start(context);

    expect(order).toEqual(["epoch", "catch-up", "connect"]);
    expect(sockets[0]?.url).toBe(
      "wss://workspace.example.test/api/workspace/v1/events/ws?last_epoch_version=10&epoch_generation=generation-a",
    );
    expect(sockets[0]?.protocols).toEqual([
      "workspace.events.v1.calls",
      "workspace.events.v1",
      "bearer.access-token",
    ]);
  });

  it("applies a websocket event and advances cursor", async () => {
    const sockets: FakeWebSocket[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier, appliedEpochs } = createApplier();
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: () => Promise.resolve(createPage([])),
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });

    await runtime.start(context);
    sockets[0]?.message(JSON.stringify(createRestEventDto(11)));
    await flushAsyncHandlers();

    expect(appliedEpochs).toEqual([11]);
    expect(applier.applyEvent).toHaveBeenCalledWith(
      expect.objectContaining({ epoch_version: 11 }),
      expect.objectContaining({ source: "websocket", epochGeneration: EPOCH_GENERATION }),
    );
    await vi.waitFor(() => expect(cursorStorage.read(cursorOwner)).toEqual(cursor(11)));
    expect(sockets[0]?.sent).toEqual([]);
  });

  it("keeps notification effects disabled until websocket ready", async () => {
    const sockets: FakeWebSocket[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const notificationFlags: boolean[] = [];
    const applier: WorkspaceRealtimeEventApplier = {
      applyEvent: (_event, eventContext) => {
        notificationFlags.push(eventContext.notificationsEnabled === true);
      },
      skipEvent: () => undefined,
      onTransportStateChange: () => undefined,
    };
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: () => Promise.resolve(createPage([])),
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });

    await runtime.start(context);
    sockets[0]?.message(JSON.stringify(createRestEventDto(11)));
    await flushAsyncHandlers();
    sockets[0]?.message(
      JSON.stringify({ type: "ready", epoch_generation: EPOCH_GENERATION, epoch_version: 11 }),
    );
    await flushAsyncHandlers();
    sockets[0]?.message(JSON.stringify(createRestEventDto(12)));
    for (let index = 0; index < 12; index += 1) {
      await Promise.resolve();
    }

    expect(notificationFlags).toEqual([false, true]);
  });

  it("clears the cursor and snapshots before retrying a pruned REST cursor", async () => {
    vi.useFakeTimers();
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier } = createApplier();
    const prepareSnapshots = vi.fn<
      NonNullable<WorkspaceRealtimeRuntimeOptions["prepareSnapshots"]>
    >((_context, { savedCursor }) => Promise.resolve(savedCursor ?? cursor(20)));
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: () =>
        Promise.reject(
          new MessengerApiError("cursor expired", 410, {
            type: "EventsCursorExpiredError",
            code: 410,
            error: "epoch_pruned",
            message: "The saved events cursor is outside the retained event journal",
            reason: "epoch_pruned",
            epoch_generation: EPOCH_GENERATION,
            current_epoch_version: 20,
            minimum_epoch_version: 11,
          }),
        ),
      prepareSnapshots,
      reconnectDelayMs: () => 10,
    });

    await runtime.start(context);

    expect(cursorStorage.read(cursorOwner)).toEqual(cursor(20));
    expect(prepareSnapshots).toHaveBeenLastCalledWith(
      expect.objectContaining({ owner: context.owner, signal: expect.any(AbortSignal) }),
      {
        savedCursor: null,
        expiry: expect.objectContaining({
          error: "epoch_pruned",
          epoch_generation: EPOCH_GENERATION,
        }),
        resetRequired: true,
      },
    );
    await runtime.stop();
    vi.useRealTimers();
  });

  it("treats websocket close 4410 as the same cursor reset boundary", async () => {
    const sockets: FakeWebSocket[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier } = createApplier();
    const prepareSnapshots = vi.fn<
      NonNullable<WorkspaceRealtimeRuntimeOptions["prepareSnapshots"]>
    >((_context, { savedCursor }) => Promise.resolve(savedCursor ?? cursor(20)));
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: () => Promise.resolve(createPage([])),
      prepareSnapshots,
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });

    await runtime.start(context);
    sockets[0]?.networkClose(4410);
    await vi.waitFor(() => expect(cursorStorage.read(cursorOwner)).toEqual(cursor(20)));
    expect(prepareSnapshots).toHaveBeenCalledTimes(2);
    await runtime.stop();
  });

  it("serializes websocket frames before applying the next epoch", async () => {
    const sockets: FakeWebSocket[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const appliedEpochs: number[] = [];
    let releaseFirstEvent = (): void => {
      throw new Error("First event was not started");
    };
    const applier: WorkspaceRealtimeEventApplier = {
      applyEvent: vi.fn((event: WorkspaceRealtimeEvent) => {
        if (event.epoch_version === 11) {
          return new Promise<void>((resolve) => {
            releaseFirstEvent = () => {
              appliedEpochs.push(event.epoch_version);
              resolve();
            };
          });
        }
        appliedEpochs.push(event.epoch_version);
      }),
      skipEvent: vi.fn(),
      onTransportStateChange: vi.fn(),
    };
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: () => Promise.resolve(createPage([])),
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });

    await runtime.start(context);
    sockets[0]?.message(JSON.stringify(createRestEventDto(11)));
    sockets[0]?.message(JSON.stringify(createRestEventDto(12)));
    await flushAsyncHandlers();

    expect(appliedEpochs).toEqual([]);
    releaseFirstEvent();
    for (let index = 0; index < 12; index += 1) {
      await Promise.resolve();
    }

    expect(appliedEpochs).toEqual([11, 12]);
    expect(cursorStorage.read(cursorOwner)).toEqual(cursor(12));
  });

  it("opens the notification gate only after the ready frame", async () => {
    const sockets: FakeWebSocket[] = [];
    const diagnostics: string[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier, appliedEpochs, skippedEvents } = createApplier();
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: () => Promise.resolve(createPage([])),
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
      onDiagnostic: (diagnostic) => {
        diagnostics.push(diagnostic.reason);
      },
    });

    await runtime.start(context);
    sockets[0]?.message(
      JSON.stringify({ type: "ready", epoch_generation: EPOCH_GENERATION, epoch_version: 10 }),
    );
    await flushAsyncHandlers();

    expect(sockets[0]?.sent).toEqual([]);
    expect(appliedEpochs).toEqual([]);
    expect(skippedEvents).toEqual([]);
    expect(diagnostics).toEqual([]);
    expect(cursorStorage.read(cursorOwner)).toEqual(cursor(10));
  });

  it("checks for visible events again after a full idle timeout", async () => {
    vi.useFakeTimers();
    const sockets: FakeWebSocket[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier } = createApplier();
    const getEventsPage = vi.fn(() => Promise.resolve(createPage([])));
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage,
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });

    await runtime.start(context);
    sockets[0]?.message(
      JSON.stringify({ type: "ready", epoch_generation: EPOCH_GENERATION, epoch_version: 10 }),
    );
    await flushAsyncHandlers();
    getEventsPage.mockClear();
    await vi.advanceTimersByTimeAsync(59_999);
    expect(getEventsPage).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(getEventsPage).toHaveBeenCalledWith(
      expect.objectContaining({ accessToken: "access-token" }),
      {
        afterEpochVersion: 10,
        epochGeneration: EPOCH_GENERATION,
        pageLimit: 1,
      },
    );
    await flushAsyncHandlers();
    expect(sockets).toHaveLength(1);
    expect(sockets[0]?.closed).toBe(false);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(60_000);
    await flushAsyncHandlers();
    expect(getEventsPage).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(1);
    await runtime.stop();
    vi.useRealTimers();
  });

  it("keeps the websocket open when the probed event arrives through realtime first", async () => {
    vi.useFakeTimers();
    const sockets: FakeWebSocket[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier } = createApplier();
    let resolveProbe = (
      _page: WorkspaceCollectionPage<WorkspaceMessengerRealtimeEventDto>,
    ): void => {
      throw new Error("Visible-events probe was not started");
    };
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: (_options, query) =>
        query.pageLimit === 1
          ? new Promise((resolve) => {
              resolveProbe = resolve;
            })
          : Promise.resolve(createPage([])),
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });

    await runtime.start(context);
    sockets[0]?.message(
      JSON.stringify({ type: "ready", epoch_generation: EPOCH_GENERATION, epoch_version: 10 }),
    );
    await flushAsyncHandlers();
    await vi.advanceTimersByTimeAsync(60_000);
    sockets[0]?.message(JSON.stringify(createRestEventDto(11)));
    await flushAsyncHandlers();
    resolveProbe(createPage([createRestEventDto(11)]));
    await flushAsyncHandlers();

    expect(sockets).toHaveLength(1);
    expect(sockets[0]?.closed).toBe(false);
    expect(cursorStorage.read(cursorOwner)).toEqual(cursor(11));
    await runtime.stop();
    vi.useRealTimers();
  });

  it("keeps the websocket open when it catches up during the visible-event grace period", async () => {
    vi.useFakeTimers();
    const sockets: FakeWebSocket[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier } = createApplier();
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: (_options, query) =>
        Promise.resolve(createPage(query.pageLimit === 1 ? [createRestEventDto(11)] : [])),
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });

    await runtime.start(context);
    sockets[0]?.message(
      JSON.stringify({ type: "ready", epoch_generation: EPOCH_GENERATION, epoch_version: 10 }),
    );
    await flushAsyncHandlers();
    await vi.advanceTimersByTimeAsync(60_000);
    await flushAsyncHandlers();

    expect(sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2_999);
    sockets[0]?.message(JSON.stringify(createRestEventDto(11)));
    await flushAsyncHandlers();
    await vi.advanceTimersByTimeAsync(1);

    expect(sockets).toHaveLength(1);
    expect(sockets[0]?.closed).toBe(false);
    expect(cursorStorage.read(cursorOwner)).toEqual(cursor(11));
    await runtime.stop();
    vi.useRealTimers();
  });

  it("keeps the websocket open when a stale visible-events probe returns 410", async () => {
    vi.useFakeTimers();
    const sockets: FakeWebSocket[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier } = createApplier();
    const prepareSnapshots = vi.fn<
      NonNullable<WorkspaceRealtimeRuntimeOptions["prepareSnapshots"]>
    >((_context, { savedCursor }) => Promise.resolve(savedCursor ?? cursor(20)));
    let rejectProbe = (_error: unknown): void => {
      throw new Error("Visible-events probe was not started");
    };
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: (_options, query) =>
        query.pageLimit === 1
          ? new Promise((_resolve, reject) => {
              rejectProbe = reject;
            })
          : Promise.resolve(createPage([])),
      prepareSnapshots,
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });

    await runtime.start(context);
    sockets[0]?.message(
      JSON.stringify({ type: "ready", epoch_generation: EPOCH_GENERATION, epoch_version: 10 }),
    );
    await flushAsyncHandlers();
    await vi.advanceTimersByTimeAsync(60_000);
    sockets[0]?.message(JSON.stringify(createRestEventDto(11)));
    await flushAsyncHandlers();
    rejectProbe(
      new MessengerApiError("cursor expired", 410, {
        type: "EventsCursorExpiredError",
        code: 410,
        error: "epoch_pruned",
        message: "The probed events cursor is outside the retained event journal",
        reason: "epoch_pruned",
        epoch_generation: EPOCH_GENERATION,
        current_epoch_version: 20,
        minimum_epoch_version: 11,
      }),
    );
    await flushAsyncHandlers();

    expect(prepareSnapshots).toHaveBeenCalledOnce();
    expect(sockets).toHaveLength(1);
    expect(sockets[0]?.closed).toBe(false);
    expect(cursorStorage.read(cursorOwner)).toEqual(cursor(11));
    expect(vi.getTimerCount()).toBe(1);
    await runtime.stop();
    vi.useRealTimers();
  });

  it("reconnects through the normal path when a visible event remains pending", async () => {
    vi.useFakeTimers();
    const sockets: FakeWebSocket[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier, appliedEpochs } = createApplier();
    let eventsAvailable = false;
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: () =>
        Promise.resolve(createPage(eventsAvailable ? [createRestEventDto(11)] : [])),
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });

    await runtime.start(context);
    sockets[0]?.message(
      JSON.stringify({ type: "ready", epoch_generation: EPOCH_GENERATION, epoch_version: 10 }),
    );
    await flushAsyncHandlers();
    eventsAvailable = true;
    await vi.advanceTimersByTimeAsync(60_000);
    await flushAsyncHandlers();
    await vi.advanceTimersByTimeAsync(3_000);
    await flushAsyncHandlers();

    expect(sockets).toHaveLength(2);
    expect(sockets[0]?.closed).toBe(true);
    expect(appliedEpochs).toEqual([11]);
    expect(cursorStorage.read(cursorOwner)).toEqual(cursor(11));
    await runtime.stop();
    vi.useRealTimers();
  });

  it("replays this tab's missing events when another tab advances the durable cursor", async () => {
    vi.useFakeTimers();
    const sockets: FakeWebSocket[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier, appliedEpochs } = createApplier();
    let eventsAvailable = false;
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: (_options, query) =>
        Promise.resolve(
          createPage(
            eventsAvailable && query.afterEpochVersion === 10
              ? query.pageLimit === 1
                ? [createRestEventDto(11)]
                : [createRestEventDto(11), createRestEventDto(12)]
              : [],
          ),
        ),
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });

    await runtime.start(context);
    sockets[0]?.message(
      JSON.stringify({ type: "ready", epoch_generation: EPOCH_GENERATION, epoch_version: 10 }),
    );
    await flushAsyncHandlers();

    // Browser tabs share localStorage, but this runtime has not received epochs 11 and 12.
    eventsAvailable = true;
    cursorStorage.write(cursorOwner, cursor(12));
    await vi.advanceTimersByTimeAsync(60_000);
    await flushAsyncHandlers();
    await vi.advanceTimersByTimeAsync(3_000);
    await flushAsyncHandlers();

    expect(sockets).toHaveLength(2);
    expect(sockets[0]?.closed).toBe(true);
    expect(appliedEpochs).toEqual([11, 12]);
    expect(sockets[1]?.url).toContain("last_epoch_version=12");
    await runtime.stop();
    vi.useRealTimers();
  });

  it("uses cursor expiry recovery when the visible-events probe returns 410", async () => {
    vi.useFakeTimers();
    const sockets: FakeWebSocket[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier } = createApplier();
    const prepareSnapshots = vi.fn<
      NonNullable<WorkspaceRealtimeRuntimeOptions["prepareSnapshots"]>
    >((_context, { savedCursor }) =>
      Promise.resolve(savedCursor ?? { epochGeneration: "generation-b", epochVersion: 20 }),
    );
    let probeShouldExpire = false;
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: (_options, query) =>
        probeShouldExpire && query.pageLimit === 1
          ? Promise.reject(
              new MessengerApiError("cursor expired", 410, {
                type: "EventsCursorExpiredError",
                code: 410,
                error: "epoch_pruned",
                message: "The saved events cursor is outside the retained event journal",
                reason: "epoch_pruned",
                epoch_generation: "generation-b",
                current_epoch_version: 20,
                minimum_epoch_version: 11,
              }),
            )
          : Promise.resolve(createPage([])),
      prepareSnapshots,
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });

    await runtime.start(context);
    sockets[0]?.message(
      JSON.stringify({ type: "ready", epoch_generation: EPOCH_GENERATION, epoch_version: 10 }),
    );
    await flushAsyncHandlers();
    probeShouldExpire = true;
    await vi.advanceTimersByTimeAsync(60_000);
    await flushAsyncHandlers();

    expect(cursorStorage.read(cursorOwner)).toEqual({
      epochGeneration: "generation-b",
      epochVersion: 20,
    });
    expect(prepareSnapshots).toHaveBeenLastCalledWith(
      expect.objectContaining({ owner: context.owner, signal: expect.any(AbortSignal) }),
      {
        savedCursor: null,
        expiry: expect.objectContaining({
          reason: "epoch_pruned",
          epoch_generation: "generation-b",
        }),
        resetRequired: true,
      },
    );
    await runtime.stop();
    vi.useRealTimers();
  });

  it("only reports a visible-events request failure and keeps the socket open", async () => {
    vi.useFakeTimers();
    const sockets: FakeWebSocket[] = [];
    const diagnostics: string[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier } = createApplier();
    let probeShouldFail = false;
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: (_options, query) =>
        probeShouldFail && query.pageLimit === 1
          ? Promise.reject(new Error("request failed"))
          : Promise.resolve(createPage([])),
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
      onDiagnostic: (diagnostic) => {
        diagnostics.push(diagnostic.reason);
      },
    });

    await runtime.start(context);
    sockets[0]?.message(
      JSON.stringify({ type: "ready", epoch_generation: EPOCH_GENERATION, epoch_version: 10 }),
    );
    await flushAsyncHandlers();
    probeShouldFail = true;
    await vi.advanceTimersByTimeAsync(60_000);
    await flushAsyncHandlers();

    expect(sockets).toHaveLength(1);
    expect(sockets[0]?.closed).toBe(false);
    expect(diagnostics).toContain("epoch_check_failed");
    await runtime.stop();
    vi.useRealTimers();
  });

  it("ignores a visible-events response that resolves after runtime stop", async () => {
    vi.useFakeTimers();
    const sockets: FakeWebSocket[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier } = createApplier();
    let resolveProbe = (): void => {
      throw new Error("Visible-events probe was not started");
    };
    let probeStarted = false;
    const getEventsPage = vi.fn((_options, query) => {
      if (query.pageLimit !== 1) {
        return Promise.resolve(createPage([]));
      }
      probeStarted = true;
      return new Promise<WorkspaceCollectionPage<WorkspaceMessengerRealtimeEventDto>>((resolve) => {
        resolveProbe = () => resolve(createPage([createRestEventDto(11)]));
      });
    });
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage,
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });

    await runtime.start(context);
    sockets[0]?.message(
      JSON.stringify({ type: "ready", epoch_generation: EPOCH_GENERATION, epoch_version: 10 }),
    );
    await flushAsyncHandlers();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(probeStarted).toBe(true);

    await runtime.stop();
    resolveProbe();
    await flushAsyncHandlers();

    expect(sockets).toHaveLength(1);
    expect(sockets[0]?.closed).toBe(true);
    vi.useRealTimers();
  });

  it("skips duplicate or old websocket events without rolling cursor back", async () => {
    const sockets: FakeWebSocket[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(12));
    const { applier, appliedEpochs, skippedEvents } = createApplier();
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: () => Promise.resolve(createPage([])),
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });

    await runtime.start(context);
    sockets[0]?.message(JSON.stringify(createRestEventDto(11)));
    await flushAsyncHandlers();

    expect(appliedEpochs).toEqual([]);
    expect(skippedEvents).toEqual([{ epochVersion: 11, reason: "duplicate_epoch" }]);
    expect(cursorStorage.read(cursorOwner)).toEqual(cursor(12));
    expect(sockets[0]?.sent).toEqual([]);
  });

  it("rejects invalid websocket control frames without advancing cursor", async () => {
    const sockets: FakeWebSocket[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier, skippedEvents } = createApplier();
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: () => Promise.resolve(createPage([])),
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });

    await runtime.start(context);
    sockets[0]?.message(
      JSON.stringify({
        type: "error",
        code: "backend_error",
        message: "Bad event",
        epoch_version: 11,
      }),
    );
    await flushAsyncHandlers();

    expect(skippedEvents).toEqual([{ epochVersion: 10, reason: "invalid_frame" }]);
    expect(cursorStorage.read(cursorOwner)).toEqual(cursor(10));
    expect(sockets[0]?.sent).toEqual([]);
  });

  it("skips unknown flat websocket events without treating them as invalid frames", async () => {
    const sockets: FakeWebSocket[] = [];
    const diagnostics: string[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier, appliedEpochs, skippedEvents } = createApplier();
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: () => Promise.resolve(createPage([])),
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
      onDiagnostic: (diagnostic) => {
        diagnostics.push(diagnostic.reason);
      },
    });

    await runtime.start(context);
    sockets[0]?.message(JSON.stringify(createRawEventDto(12)));
    await flushAsyncHandlers();

    expect(appliedEpochs).toEqual([]);
    expect(skippedEvents).toEqual([{ epochVersion: 12, reason: "unsupported_event" }]);
    expect(diagnostics).not.toContain("invalid_frame");
    expect(cursorStorage.read(cursorOwner)).toEqual(cursor(12));
  });

  it("reports and skips an invalid websocket frame without crashing runtime", async () => {
    const sockets: FakeWebSocket[] = [];
    const diagnostics: string[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier, skippedEvents } = createApplier();
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: () => Promise.resolve(createPage([])),
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
      onDiagnostic: (diagnostic) => {
        diagnostics.push(diagnostic.reason);
      },
    });

    await runtime.start(context);
    sockets[0]?.message("{");
    await flushAsyncHandlers();

    expect(diagnostics).toContain("invalid_frame");
    expect(skippedEvents).toEqual([{ epochVersion: 10, reason: "invalid_frame" }]);
    expect(cursorStorage.read(cursorOwner)).toEqual(cursor(10));
  });

  it("closes socket on stop and does not reconnect", async () => {
    vi.useFakeTimers();
    const sockets: FakeWebSocket[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier } = createApplier();
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: () => Promise.resolve(createPage([])),
      reconnectDelayMs: () => 10,
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });

    await runtime.start(context);
    await runtime.stop("test_stop");
    await vi.advanceTimersByTimeAsync(20);

    expect(sockets).toHaveLength(1);
    expect(sockets[0]?.closed).toBe(true);
    vi.useRealTimers();
  });

  it("ignores stale owner websocket callbacks", async () => {
    const sockets: FakeWebSocket[] = [];
    const diagnostics: string[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier, appliedEpochs, skippedEvents } = createApplier();
    let current = true;
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      isOwnerCurrent: () => current,
      getEventsPage: () => Promise.resolve(createPage([])),
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
      onDiagnostic: (diagnostic) => {
        diagnostics.push(diagnostic.reason);
      },
    });

    await runtime.start(context);
    current = false;
    sockets[0]?.message(JSON.stringify(createRestEventDto(11)));
    await flushAsyncHandlers();

    expect(appliedEpochs).toEqual([]);
    expect(skippedEvents).toEqual([]);
    expect(diagnostics).toContain("stale_owner");
    expect(cursorStorage.read(cursorOwner)).toEqual(cursor(10));
    expect(sockets[0]?.sent).toEqual([]);
  });

  it("runs catch-up again after a websocket close before reconnecting", async () => {
    vi.useFakeTimers();
    const order: string[] = [];
    const sockets: FakeWebSocket[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier } = createApplier();
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: () => {
        order.push("catch-up");
        return Promise.resolve(createPage([createRestEventDto(11)]));
      },
      normalizeRestEvent: (event) => createEvent(event.epoch_version),
      reconnectDelayMs: () => 10,
      webSocketFactory: (url, protocols) => {
        order.push("connect");
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });

    await runtime.start(context);
    sockets[0]?.networkClose();
    await vi.advanceTimersByTimeAsync(10);

    expect(order).toEqual(["catch-up", "connect", "catch-up", "connect"]);
    expect(sockets).toHaveLength(2);
    vi.useRealTimers();
  });

  it("cancels a pending retry when reconnecting explicitly", async () => {
    vi.useFakeTimers();
    const sockets: FakeWebSocket[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier } = createApplier();
    const getEventsPage = vi.fn(() => Promise.resolve(createPage([])));
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage,
      reconnectDelayMs: () => 10,
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });

    await runtime.start(context);
    sockets[0]?.networkClose();
    await runtime.reconnect("power_resume");

    expect(getEventsPage).toHaveBeenCalledTimes(2);
    expect(sockets).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(10);

    expect(getEventsPage).toHaveBeenCalledTimes(2);
    expect(sockets).toHaveLength(2);
    await runtime.stop();
    vi.useRealTimers();
  });

  it("coalesces concurrent explicit reconnects", async () => {
    const sockets: FakeWebSocket[] = [];
    const pendingCatchUps: ((
      page: WorkspaceCollectionPage<WorkspaceMessengerRealtimeEventDto>,
    ) => void)[] = [];
    let delayCatchUp = false;
    const getEventsPage = vi.fn(() => {
      if (!delayCatchUp) return Promise.resolve(createPage([]));
      return new Promise<WorkspaceCollectionPage<WorkspaceMessengerRealtimeEventDto>>((resolve) => {
        pendingCatchUps.push(resolve);
      });
    });
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier } = createApplier();
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage,
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });

    await runtime.start(context);
    delayCatchUp = true;

    const firstReconnect = runtime.reconnect("power_resume");
    const secondReconnect = runtime.reconnect("power_resume");
    expect(secondReconnect).toBe(firstReconnect);
    for (let index = 0; index < 10; index += 1) {
      await Promise.resolve();
    }

    expect(getEventsPage).toHaveBeenCalledTimes(2);
    expect(pendingCatchUps).toHaveLength(1);

    pendingCatchUps[0]?.(createPage([]));
    await Promise.all([firstReconnect, secondReconnect]);

    expect(sockets).toHaveLength(2);
    await runtime.stop();
  });

  it("reconnects when the websocket errors without a close event", async () => {
    vi.useFakeTimers();
    const sockets: FakeWebSocket[] = [];
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier } = createApplier();
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: () => Promise.resolve(createPage([])),
      reconnectDelayMs: () => 10,
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });

    await runtime.start(context);
    const stalledSocket = sockets[0]!;
    stalledSocket.onerror?.(new Event("error"));
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10);

    // A transport error is not guaranteed to be followed by close in every browser state.
    expect(stalledSocket.closed).toBe(true);
    expect(sockets).toHaveLength(2);
    await runtime.stop();
    vi.useRealTimers();
  });

  it("lets an auth close supersede a websocket-error reconnect", async () => {
    vi.useFakeTimers();
    const sockets: FakeWebSocket[] = [];
    let completeRefresh = (): void => {
      throw new Error("Session refresh was not started");
    };
    const refreshSession = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          completeRefresh = resolve;
        }),
    );
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier } = createApplier();
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "expired-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: () => Promise.resolve(createPage([])),
      refreshSession,
      reconnectDelayMs: () => 10,
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });

    await runtime.start(context);
    const failedSocket = sockets[0]!;
    failedSocket.onerror?.(new Event("error"));
    await vi.advanceTimersByTimeAsync(0);
    failedSocket.networkClose(4401);
    await flushAsyncHandlers();
    await vi.advanceTimersByTimeAsync(10);

    expect(refreshSession).toHaveBeenCalledOnce();
    expect(sockets).toHaveLength(1);
    completeRefresh();
    await flushAsyncHandlers();
    await runtime.stop();
    vi.useRealTimers();
  });

  it("refreshes the session instead of reconnecting with the old token after websocket 4401", async () => {
    vi.useFakeTimers();
    const sockets: FakeWebSocket[] = [];
    const states: string[] = [];
    const refreshSession = vi.fn(() => Promise.resolve());
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier } = createApplier();
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "expired-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier: {
        ...applier,
        onTransportStateChange: vi.fn((state) => {
          states.push(state.mode);
        }),
      },
      getEventsPage: () => Promise.resolve(createPage([])),
      refreshSession,
      reconnectDelayMs: () => 10,
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });

    await runtime.start(context);
    sockets[0]?.networkClose(4401);
    await flushAsyncHandlers();
    await vi.advanceTimersByTimeAsync(20);

    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(refreshSession).toHaveBeenCalledWith(
      owner.accountId,
      expect.objectContaining({ force: true, signal: expect.any(AbortSignal) }),
    );
    expect(states).toContain("auth_refreshing");
    expect(sockets).toHaveLength(1);
    vi.useRealTimers();
  });

  it("refreshes the session instead of reconnecting after catch-up 401", async () => {
    vi.useFakeTimers();
    const sockets: FakeWebSocket[] = [];
    const refreshSession = vi.fn(() => Promise.resolve());
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier, states } = createApplier();
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "expired-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: () => Promise.reject(new MessengerApiError("unauthorized", 401, {})),
      refreshSession,
      reconnectDelayMs: () => 10,
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });

    await runtime.start(context);
    await flushAsyncHandlers();
    await vi.advanceTimersByTimeAsync(20);

    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(refreshSession).toHaveBeenCalledWith(
      owner.accountId,
      expect.objectContaining({ force: true, signal: expect.any(AbortSignal) }),
    );
    expect(states).toContain("auth_refreshing");
    expect(sockets).toHaveLength(0);
    vi.useRealTimers();
  });

  it("refreshes the session after catch-up 403", async () => {
    const refreshSession = vi.fn(() => Promise.resolve());
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier } = createApplier();
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "expired-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage: () => Promise.reject(new MessengerApiError("forbidden", 403, {})),
      refreshSession,
    });

    await runtime.start(context);

    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(refreshSession).toHaveBeenCalledWith(
      owner.accountId,
      expect.objectContaining({ force: true, signal: expect.any(AbortSignal) }),
    );
  });
  it.each([
    ["catch_up", true],
    ["catch_up", false],
    ["websocket", true],
    ["websocket", false],
  ] as const)(
    "holds 120 while 121 fails over %s (participant not ready: %s) and replays before applying 122",
    async (source, notReady) => {
      const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
      cursorStorage.write(cursorOwner, cursor(source === "catch_up" ? 119 : 120));
      const first = createApplier().applier;
      const second = createApplier().applier;
      const appliedOnce = new Set<number>();
      const liveEffects: number[] = [];
      const handled: number[] = [];
      const replayQueries: number[] = [];
      let failed = false;
      let releaseFirst: (() => void) | undefined;
      const pending = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      first.applyEvent = vi.fn(async (event, eventContext) => {
        if (event.epoch_version === 121 && !appliedOnce.has(121)) await pending;
        if (eventContext.notificationsEnabled) liveEffects.push(event.epoch_version);
        appliedOnce.add(event.epoch_version);
      });
      second.applyEvent = vi.fn((event) => {
        if (event.epoch_version === 121 && !failed) {
          failed = true;
          throw notReady
            ? new WorkspaceRealtimeParticipantNotReadyError("messenger")
            : new Error("required write failed");
        }
        handled.push(event.epoch_version);
      });
      const prepareParticipant = vi.fn(() => Promise.resolve());
      const onDiagnostic = vi.fn();
      const sockets: FakeWebSocket[] = [];
      const runtime = createWorkspaceRealtimeTransportCore({
        clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
        cursorStorage,
        applier: composeWorkspaceRealtimeAppliers([first, second]),
        prepareParticipant,
        onDiagnostic,
        reconnectDelayMs: () => 10_000,
        webSocketFactory: (url, protocols) => {
          const socket = new FakeWebSocket(url, protocols);
          sockets.push(socket);
          return socket;
        },
        getEventsPage: (_options, query) => {
          const after = query.afterEpochVersion ?? 0;
          replayQueries.push(after);
          if (source === "websocket" && replayQueries.length === 1) {
            return Promise.resolve(createPage([]));
          }
          const events = [120, 121, 122].filter((epoch) => epoch > after);
          return Promise.resolve(createPage(events.map(createRestEventDto)));
        },
      });
      const starting = runtime.start(context);
      const expectedFailure = notReady
        ? "participant_not_ready"
        : source === "catch_up"
          ? "catch_up_failed"
          : "event_apply_failed";
      try {
        if (source === "websocket") {
          await starting;
          sockets[0]?.message(
            JSON.stringify({
              type: "ready",
              epoch_generation: EPOCH_GENERATION,
              epoch_version: 120,
            }),
          );
          sockets[0]?.message(JSON.stringify(createRestEventDto(121)));
          sockets[0]?.message(JSON.stringify(createRestEventDto(122)));
        }
        await vi.waitFor(() => expect(failed).toBe(true));
        expect(onDiagnostic).not.toHaveBeenCalledWith(
          expect.objectContaining({ reason: expectedFailure }),
        );
        expect(cursorStorage.read(cursorOwner)).toEqual(cursor(120));
        expect(handled).not.toContain(122);
        expect(appliedOnce.has(122)).toBe(false);
        releaseFirst?.();
        await starting;
        await vi.waitFor(() =>
          expect(onDiagnostic).toHaveBeenCalledWith(
            expect.objectContaining({ reason: expectedFailure }),
          ),
        );
        expect(cursorStorage.read(cursorOwner)).toEqual(cursor(120));
        expect(handled).not.toContain(122);

        await runtime.reconnect("test_replay");
        if (notReady) {
          expect(prepareParticipant).toHaveBeenCalledWith(
            expect.objectContaining({ owner: context.owner }),
            "messenger",
          );
        } else {
          expect(prepareParticipant).not.toHaveBeenCalled();
        }
        expect(replayQueries.at(-1)).toBe(120);
        expect(handled.slice(-2)).toEqual([121, 122]);
        expect(appliedOnce.has(121)).toBe(true);
        expect(first.applyEvent).toHaveBeenCalledTimes(source === "catch_up" ? 4 : 3);
        expect(liveEffects).toEqual(source === "websocket" ? [121] : []);
        expect(cursorStorage.read(cursorOwner)).toEqual(cursor(122));
      } finally {
        releaseFirst?.();
        await runtime.stop();
      }
    },
  );

  it("retries a failed expiry snapshot before issuing any new catch-up request", async () => {
    vi.useFakeTimers();
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier } = createApplier();
    const prepareSnapshots = vi.fn<
      NonNullable<WorkspaceRealtimeRuntimeOptions["prepareSnapshots"]>
    >((_context, { savedCursor }) => Promise.resolve(savedCursor ?? cursor(30)));
    prepareSnapshots
      .mockResolvedValueOnce(cursor(10))
      .mockRejectedValueOnce(new Error("snapshot HTTP failed"));
    const getEventsPage = vi.fn(() => Promise.resolve(createPage([])));
    getEventsPage.mockRejectedValueOnce(
      new MessengerApiError("cursor expired", 410, {
        type: "EventsCursorExpiredError",
        code: 410,
        error: "epoch_pruned",
        message: "The saved events cursor is outside the retained event journal",
        reason: "epoch_pruned",
        epoch_generation: EPOCH_GENERATION,
        current_epoch_version: 20,
        minimum_epoch_version: 11,
      }),
    );
    const webSocketFactory = vi.fn(
      (url: string, protocols: string[]) => new FakeWebSocket(url, protocols),
    );
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      prepareSnapshots,
      getEventsPage,
      webSocketFactory,
      reconnectDelayMs: () => 10,
    });
    try {
      await runtime.start(context);
      expect(prepareSnapshots).toHaveBeenCalledTimes(2);
      expect(getEventsPage).toHaveBeenCalledOnce();
      expect(webSocketFactory).not.toHaveBeenCalled();
      expect(cursorStorage.read(cursorOwner)).toBeNull();
      await vi.advanceTimersByTimeAsync(10);
      expect(prepareSnapshots).toHaveBeenCalledTimes(3);
      expect(getEventsPage).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ afterEpochVersion: 30 }),
      );
      expect(cursorStorage.read(cursorOwner)).toEqual(cursor(30));
      expect(webSocketFactory).toHaveBeenCalledOnce();
    } finally {
      await runtime.stop();
      vi.useRealTimers();
    }
  });

  it("retains expiry-only recovery when a surface restart replaces a failed attempt", async () => {
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const { applier } = createApplier();
    const prepareSnapshots = vi.fn<
      NonNullable<WorkspaceRealtimeRuntimeOptions["prepareSnapshots"]>
    >((_context, { savedCursor }) => Promise.resolve(savedCursor ?? cursor(30)));
    prepareSnapshots
      .mockResolvedValueOnce(cursor(10))
      .mockRejectedValueOnce(new Error("epoch HTTP failed"));
    const getEventsPage = vi.fn(() => Promise.resolve(createPage([])));
    getEventsPage.mockRejectedValueOnce(
      new MessengerApiError("cursor expired", 410, {
        type: "EventsCursorExpiredError",
        code: 410,
        error: "epoch_pruned",
        message: "The saved events cursor is outside the retained event journal",
        reason: "epoch_pruned",
        epoch_generation: EPOCH_GENERATION,
        current_epoch_version: 20,
        minimum_epoch_version: 11,
      }),
    );
    const options: WorkspaceRealtimeRuntimeOptions = {
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      prepareSnapshots,
      getEventsPage,
      webSocketFactory: (url, protocols) => new FakeWebSocket(url, protocols),
    };
    const previous = createWorkspaceRealtimeTransportCore(options);
    const replacement = createWorkspaceRealtimeTransportCore(options);
    try {
      await previous.start(context);
      expect(cursorStorage.isSnapshotResetRequired(cursorOwner)).toBe(true);
      await previous.stop("token_rotated");
      await replacement.start({ ...context, surface: "background" });
      expect(prepareSnapshots).toHaveBeenLastCalledWith(
        expect.objectContaining({ surface: "background" }),
        { expiry: null, savedCursor: null, resetRequired: true },
      );
      expect(getEventsPage).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ afterEpochVersion: 30 }),
      );
      expect(cursorStorage.isSnapshotResetRequired(cursorOwner)).toBe(false);
    } finally {
      await previous.stop();
      await replacement.stop();
    }
  });

  it("retries new-attempt auth recovery even when the previous surface shared the refresh", async () => {
    vi.useFakeTimers();
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(10));
    const sockets: FakeWebSocket[] = [];
    const { applier } = createApplier();
    let failRefresh: ((error: Error) => void) | undefined;
    const pending = new Promise<void>((_resolve, reject) => {
      failRefresh = reject;
    });
    const refreshSession = vi
      .fn<NonNullable<WorkspaceRealtimeRuntimeOptions["refreshSession"]>>()
      .mockReturnValueOnce(pending)
      .mockReturnValueOnce(pending)
      .mockResolvedValue(undefined);
    const getEventsPage = vi
      .fn()
      .mockResolvedValueOnce(createPage([]))
      .mockRejectedValue(new MessengerApiError("unauthorized", 401, {}));
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      applier,
      getEventsPage,
      refreshSession,
      reconnectDelayMs: () => 10,
      webSocketFactory: (url, protocols) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });
    try {
      await runtime.start(context);
      sockets[0]?.networkClose(4401);
      await vi.advanceTimersByTimeAsync(0);
      expect(refreshSession).toHaveBeenCalledOnce();
      const restarted = runtime.start({ ...context, surface: "background" });
      await vi.advanceTimersByTimeAsync(0);
      expect(refreshSession).toHaveBeenCalledTimes(2);
      expect(refreshSession.mock.calls[0]?.[1].signal?.aborted).toBe(true);
      expect(refreshSession.mock.calls[1]?.[1].signal?.aborted).toBe(false);
      failRefresh?.(new Error("temporary refresh error"));
      await restarted;
      await vi.advanceTimersByTimeAsync(10);
      expect(refreshSession).toHaveBeenCalledTimes(3);
    } finally {
      await runtime.stop();
      vi.useRealTimers();
    }
  });

  it("waits for an old same-owner REST application before replay on the new surface", async () => {
    const cursorStorage = createWorkspaceRealtimeCursorStorage(new MemoryStorage());
    cursorStorage.write(cursorOwner, cursor(120));
    const events = createPage([createRestEventDto(121), createRestEventDto(122)]);
    const getEventsPage = vi.fn(() => Promise.resolve(events));
    const { applier } = createApplier();
    let release: (() => void) | undefined;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    applier.applyEvent = vi.fn().mockReturnValueOnce(pending);
    const runtime = createWorkspaceRealtimeTransportCore({
      clientOptions: { accessToken: "access-token", projectId: PROJECT_UUID },
      cursorStorage,
      getEventsPage,
      applier,
      webSocketFactory: (url, protocols) => new FakeWebSocket(url, protocols),
    });
    const starting = runtime.start(context);
    try {
      await vi.waitFor(() => expect(applier.applyEvent).toHaveBeenCalledOnce());
      const restarted = runtime.start({ ...context, surface: "background" });
      await flushAsyncHandlers();
      expect(getEventsPage).toHaveBeenCalledOnce();
      expect(cursorStorage.read(cursorOwner)).toEqual(cursor(120));
      release?.();
      await Promise.all([starting, restarted]);
      expect(applier.applyEvent).toHaveBeenCalledTimes(3);
      expect(applier.applyEvent).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ epoch_version: 121 }),
        expect.objectContaining({
          surface: "background",
          source: "catch_up",
          epochGeneration: EPOCH_GENERATION,
        }),
      );
      expect(applier.applyEvent).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({ epoch_version: 122 }),
        expect.objectContaining({ surface: "background" }),
      );
      expect(cursorStorage.read(cursorOwner)).toEqual(cursor(122));
    } finally {
      release?.();
      await runtime.stop();
    }
  });
});
