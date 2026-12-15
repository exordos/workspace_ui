import { renderHook } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { loadLastMessengerRoute } from "~/shared/lib/last-messenger-route.lib";
import {
  resetWorkspaceSessionScope,
  setWorkspaceSessionScope,
} from "~/test/workspace-session.fixture";
import { useLayoutLastMessengerRoutePersistence } from "./layout-last-messenger-route.hook";

afterEach(() => {
  vi.useRealTimers();
  resetWorkspaceSessionScope();
});

it("drops a pending route after A → B → A and accepts the current generation", () => {
  vi.useFakeTimers();
  const { sessionA, sessionB } = setWorkspaceSessionScope();
  const { getCurrentRuntimeContext, setCurrentAccountId } = useWorkspaceAuthStore.getState();
  const path = "/project/project-a/stream/x";
  const { rerender } = renderHook(
    () => useLayoutLastMessengerRoutePersistence(getCurrentRuntimeContext()),
    {
      wrapper: ({ children }) => (
        <MemoryRouter initialEntries={[`/org/org-a${path}`]}>{children}</MemoryRouter>
      ),
    },
  );
  setCurrentAccountId(sessionB.accountId);
  setCurrentAccountId(sessionA.accountId);
  vi.runOnlyPendingTimers();
  expect(loadLastMessengerRoute(sessionA.instanceId)).toBeNull();
  rerender();
  vi.runOnlyPendingTimers();
  expect(loadLastMessengerRoute(sessionA.instanceId)).toBe(path);
});
