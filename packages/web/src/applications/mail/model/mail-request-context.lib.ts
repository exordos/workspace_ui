import { buildMessengerRequestOptions } from "~/entities/workspace-auth/workspace-auth-messenger-request-options.lib";
import { buildWorkspaceRequestOptions } from "~/entities/workspace-auth/workspace-auth.lib";
import {
  resolveWorkspaceOwnerRuntimeForRequest,
  useWorkspaceAuthStore,
  workspaceAuthLoginId,
} from "~/entities/workspace-auth/workspace-auth.model";
import {
  isWorkspaceRuntimeRequestInvalidated,
  type WorkspaceRuntimeContextGetter,
} from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceClientOptions } from "~/shared/api/workspace-client";

export function captureMailRequestContext(
  getRuntimeContext: WorkspaceRuntimeContextGetter,
  signal?: AbortSignal,
) {
  const runtime = getRuntimeContext();
  if (runtime == null) return null;
  const session = resolveWorkspaceOwnerRuntimeForRequest(runtime);
  if (session == null) return null;

  const loginId = workspaceAuthLoginId(session);
  const workspaceOptions = buildWorkspaceRequestOptions(runtime, undefined, signal);
  const messengerOptions = buildMessengerRequestOptions(runtime, undefined, signal);

  // A retry can refresh this login but cannot borrow credentials from a later login.
  const isCurrentLogin = (): boolean => {
    const current = useWorkspaceAuthStore.getState().getRuntimeContextForOwner(runtime);
    return current != null && workspaceAuthLoginId(current) === loginId;
  };

  const assertCurrentLogin = (): void => {
    signal?.throwIfAborted();
    if (!isCurrentLogin()) {
      throw new DOMException("Mail request login ended", "AbortError");
    }
  };

  const getAccessToken: WorkspaceClientOptions["getAccessToken"] = async (request) => {
    assertCurrentLogin();
    const token = await workspaceOptions.getAccessToken?.(request);
    assertCurrentLogin();
    return token;
  };

  return {
    loginId,
    workspaceOptions: { ...workspaceOptions, getAccessToken },
    messengerOptions: { ...messengerOptions, getAccessToken },
    isInvalidated: () =>
      !isCurrentLogin() || isWorkspaceRuntimeRequestInvalidated(runtime, getRuntimeContext, signal),
  };
}
