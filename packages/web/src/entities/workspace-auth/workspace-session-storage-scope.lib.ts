import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import {
  selectCurrentWorkspaceRuntimeContext,
  useWorkspaceAuthStore,
  type WorkspaceAuthState,
} from "./workspace-auth.model";

export interface WorkspaceSessionStorageScope {
  ownerKey: string | null;
  legacyInstanceId: string | null;
}

export function getWorkspaceSessionStorageScopeFromAuthState(
  state: Pick<WorkspaceAuthState, "sessions" | "currentAccountId"> &
    Partial<Pick<WorkspaceAuthState, "reauthRequiredAccounts">>,
): WorkspaceSessionStorageScope {
  const account =
    selectCurrentWorkspaceRuntimeContext(state) ??
    state.reauthRequiredAccounts?.find((item) => item.accountId === state.currentAccountId);
  if (account == null) {
    return { ownerKey: null, legacyInstanceId: null };
  }
  return {
    ownerKey: workspaceRuntimeOwnerKey(account),
    legacyInstanceId: account.instanceId,
  };
}

export function getCurrentWorkspaceSessionStorageScope(): WorkspaceSessionStorageScope {
  return getWorkspaceSessionStorageScopeFromAuthState(useWorkspaceAuthStore.getState());
}
