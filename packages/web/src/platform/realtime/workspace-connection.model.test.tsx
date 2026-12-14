import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import { publishWorkspaceConnection, useWorkspaceConnection } from "./workspace-connection.model";

it("tracks the selected credential generation across screen changes and manager cleanup", () => {
  const owner = {
    accountId: "account",
    instanceId: "instance",
    organizationId: "organization",
    projectId: "project",
    userUuid: "user",
    runtimeGeneration: 1,
  };
  const runtime = {
    ...owner,
    accessToken: "test",
    organizationOrigin: "https://workspace.example.com",
    ownerRuntimeGeneration: 1,
    runtimeGeneration: 5,
  };
  const first = new AbortController();
  const second = new AbortController();
  const state = {
    owner,
    ownerKey: workspaceRuntimeOwnerKey(owner),
    mode: "connected" as const,
    reconnectAttempt: 0,
  };
  publishWorkspaceConnection(state, first.signal);
  const { result, rerender, unmount } = renderHook(useWorkspaceConnection, {
    initialProps: runtime,
  });
  try {
    expect(result.current?.mode).toBe("connected");
    rerender({ ...runtime, accountId: "other" });
    expect(result.current).toBeNull();
    rerender({ ...runtime, ownerRuntimeGeneration: 2 });
    expect(result.current).toBeNull();

    act(() => {
      publishWorkspaceConnection(
        {
          ...state,
          owner: { ...owner, runtimeGeneration: 2 },
          mode: "reconnecting",
          reconnectAttempt: 2,
        },
        second.signal,
      );
      first.abort();
      publishWorkspaceConnection(state, first.signal);
    });
    expect(result.current).toEqual({ mode: "reconnecting", reconnectAttempt: 2 });
    act(() => second.abort());
    expect(result.current).toBeNull();
  } finally {
    unmount();
    first.abort();
    second.abort();
  }
});
