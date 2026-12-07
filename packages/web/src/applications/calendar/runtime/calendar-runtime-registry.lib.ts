import {
  useWorkspaceAuthStore,
  workspaceAuthLoginId,
} from "~/entities/workspace-auth/workspace-auth.model";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeOwner } from "~/platform/sessions/workspace-runtime.types";
import type { CalendarRuntime } from "./calendar-runtime.lib";

const runtimes = new Map<string, CalendarRuntime>();

useWorkspaceAuthStore.subscribe((state) => {
  for (const [key, runtime] of runtimes) {
    const session = state.getRuntimeContextForOwner(runtime.owner);
    if (session != null && workspaceAuthLoginId(session) === runtime.loginId) continue;
    runtime.controller.abort();
    runtimes.delete(key);
  }
});

export function peekCalendarRuntime(
  owner: WorkspaceRuntimeOwner,
  loginId: string,
): CalendarRuntime | undefined {
  const runtime = runtimes.get(workspaceRuntimeOwnerKey(owner));
  return runtime?.loginId === loginId ? runtime : undefined;
}

export function getOrCreateCalendarRuntime(
  owner: WorkspaceRuntimeOwner,
  loginId: string,
  create: () => CalendarRuntime,
): CalendarRuntime {
  const key = workspaceRuntimeOwnerKey(owner);
  const existing = runtimes.get(key);
  if (existing?.loginId === loginId) return existing;

  existing?.controller.abort();
  const runtime = create();
  runtimes.set(key, runtime);
  return runtime;
}
