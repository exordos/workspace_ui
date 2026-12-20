import { useEffect, useState } from "react";
import {
  readTopicMeets,
  useWorkspaceCall,
} from "~/applications/messenger/model/calls/workspace-call.model";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeContext } from "~/platform/sessions/workspace-runtime.types";
import type { WorkspaceMeet } from "~/shared/api/workspace-calls.api";

// Encrypted topics deliberately receive no call message. Refresh discovery while visible.
export function useTopicCalls(runtime: WorkspaceRuntimeContext | null, topicUuid: string | null) {
  const [active, setActive] = useState<{ key: string; meets: WorkspaceMeet[] | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const local = useWorkspaceCall(({ call }) => call?.meetUuid);
  const key =
    runtime && topicUuid
      ? [workspaceRuntimeOwnerKey(runtime), runtime.runtimeGeneration, topicUuid].join(":")
      : null;

  useEffect(() => {
    if (!runtime || !topicUuid || !key) return;
    let controller: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout>;
    function cancel() {
      controller?.abort();
      clearTimeout(timer);
    }
    function refresh() {
      cancel();
      if (!runtime || !topicUuid || !key || document.hidden) return;
      controller = new AbortController();
      const { signal } = controller;
      void readTopicMeets(runtime, topicUuid, signal)
        .then(
          (meets) => {
            if (signal.aborted) return;
            setActive({ key, meets });
          },
          () => {
            if (!signal.aborted) setActive({ key, meets: null });
          },
        )
        .finally(() => {
          if (!signal.aborted) timer = setTimeout(refresh, 30000);
        });
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      cancel();
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [runtime, topicUuid, key, local, attempt]);

  return {
    meets: active?.key === key ? active.meets : undefined,
    retry: () => {
      setActive(null);
      setAttempt((value) => value + 1);
    },
  };
}
