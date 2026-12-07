import { buildWorkspaceRequestOptions } from "~/entities/workspace-auth/workspace-auth.lib";
import {
  resolveWorkspaceOwnerRuntimeForRequest,
  useWorkspaceAuthStore,
  workspaceAuthLoginId,
} from "~/entities/workspace-auth/workspace-auth.model";
import {
  isWorkspaceRuntimeRequestInvalidated,
  workspaceRuntimeOwnerKey,
} from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeOwner } from "~/platform/sessions/workspace-runtime.types";
import type { CalendarRequestContext } from "../model/calendar-request.types";

interface CalendarRequestScope {
  owner: WorkspaceRuntimeOwner;
  loginId: string;
  routeOrganizationId?: string;
  signal?: AbortSignal;
}

export function captureCalendarRequestContext({
  owner,
  loginId,
  routeOrganizationId,
  signal,
}: CalendarRequestScope): CalendarRequestContext | null {
  const { getCurrentRuntimeContext, sessionSelectionGeneration } = useWorkspaceAuthStore.getState();
  const runtime = getCurrentRuntimeContext();
  const ownerKey = workspaceRuntimeOwnerKey(owner);
  if (
    signal?.aborted === true ||
    runtime == null ||
    workspaceRuntimeOwnerKey(runtime) !== ownerKey ||
    (routeOrganizationId !== undefined && runtime.organizationId !== routeOrganizationId)
  ) {
    return null;
  }
  const session = resolveWorkspaceOwnerRuntimeForRequest(runtime);
  if (session == null || workspaceAuthLoginId(session) !== loginId) return null;

  const options = buildWorkspaceRequestOptions(runtime, undefined, signal);

  // Credential refresh keeps the selection valid but fences responses from its old generation.
  const isSelectionCurrent = (): boolean => {
    const auth = useWorkspaceAuthStore.getState();
    const current = auth.getCurrentSession();
    return (
      signal?.aborted !== true &&
      !auth.runtimeSuspended &&
      auth.sessionSelectionGeneration === sessionSelectionGeneration &&
      current != null &&
      workspaceRuntimeOwnerKey(current) === ownerKey &&
      workspaceAuthLoginId(current) === loginId
    );
  };

  const assertCurrentSelection = (requestSignal?: AbortSignal): void => {
    if (requestSignal?.aborted === true || !isSelectionCurrent()) {
      throw new DOMException("Calendar request is no longer current", "AbortError");
    }
  };

  return {
    options: {
      ...options,
      getAccessToken: async (request) => {
        assertCurrentSelection(request?.signal);
        try {
          return await options.getAccessToken?.(request);
        } finally {
          assertCurrentSelection(request?.signal);
        }
      },
      fetchImpl: (input, init) => {
        // The selection can change between token resolution and HTTP dispatch.
        assertCurrentSelection(init?.signal ?? undefined);
        const fetchImpl = options.fetchImpl ?? fetch;
        return fetchImpl(input, init);
      },
    },
    isInvalidated: () =>
      !isSelectionCurrent() ||
      isWorkspaceRuntimeRequestInvalidated(runtime, getCurrentRuntimeContext),
    isSelectionCurrent,
  };
}
