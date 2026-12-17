import {
  useWorkspaceAuthStore,
  type WorkspaceAuthSession,
} from "~/entities/workspace-auth/workspace-auth.model";

export function resetWorkspaceSessionScope(): void {
  useWorkspaceAuthStore.setState({
    sessions: [],
    currentAccountId: null,
    runtimeGeneration: 0,
  });
}

export function createSession(
  id: string,
  overrides: Partial<WorkspaceAuthSession> = {},
): WorkspaceAuthSession {
  return {
    accountId: `account-${id}`,
    instanceId: `instance-${id}`,
    organizationId: `org-${id}`,
    organizationOrigin: `https://org-${id}.example.com`,
    projectId: `project-${id}`,
    userUuid: overrides.userUuid ?? `user-${id}`,
    accessToken: `access-token-${id}`,
    refreshToken: `refresh-token-${id}`,
    runtimeGeneration: 1,
    login: `user-${id}@example.com`,
    profile: {
      uuid: overrides.userUuid ?? `user-${id}`,
      username: `user-${id}`,
      firstName: "User",
      lastName: id.toUpperCase(),
      email: `user-${id}@example.com`,
    },
    ...overrides,
  };
}

export function setWorkspaceSessionScope(
  currentAccountId: "account-a" | "account-b" = "account-a",
) {
  const sessionA = createSession("a");
  const sessionB = createSession("b");
  useWorkspaceAuthStore.setState({
    sessions: [sessionA, sessionB],
    currentAccountId,
    runtimeGeneration: 1,
  });
  return { sessionA, sessionB };
}
