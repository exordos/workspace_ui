import { create } from "zustand";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeContext } from "~/platform/sessions/workspace-runtime.types";
import type { WorkspaceRealtimeTransportState } from "./workspace-realtime-runtime.lib";

export type WorkspaceConnection = Pick<
  WorkspaceRealtimeTransportState,
  "mode" | "reconnectAttempt"
>;

interface Entry {
  generation: number;
  signal: AbortSignal;
  connection: WorkspaceConnection;
}

const useConnections = create<Record<string, Entry>>(() => ({}));

// The manager aborts this signal on replacement, removal and shutdown.
export function publishWorkspaceConnection(
  {
    ownerKey,
    owner,
    mode,
    reconnectAttempt,
  }: Pick<WorkspaceRealtimeTransportState, "ownerKey" | "owner" | keyof WorkspaceConnection>,
  signal: AbortSignal,
): void {
  if (signal.aborted) return;
  if (useConnections.getState()[ownerKey]?.signal !== signal) {
    signal.addEventListener(
      "abort",
      () => {
        if (useConnections.getState()[ownerKey]?.signal !== signal) return;
        const next = { ...useConnections.getState() };
        delete next[ownerKey];
        useConnections.setState(next, true);
      },
      { once: true },
    );
  }
  useConnections.setState({
    [ownerKey]: {
      signal,
      generation: owner.runtimeGeneration,
      connection: { mode, reconnectAttempt },
    },
  });
}

export function useWorkspaceConnection(
  runtime: WorkspaceRuntimeContext | null,
): WorkspaceConnection | null {
  return useConnections((entries) => {
    if (runtime == null) return null;
    const entry = entries[workspaceRuntimeOwnerKey(runtime)];
    return entry?.generation === (runtime.ownerRuntimeGeneration ?? runtime.runtimeGeneration)
      ? entry.connection
      : null;
  });
}
