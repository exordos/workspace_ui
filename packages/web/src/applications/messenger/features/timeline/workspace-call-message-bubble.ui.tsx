import { useEffect, useRef, useState } from "react";
import {
  openWorkspaceCall,
  readWorkspaceMeet,
  useWorkspaceCall,
} from "~/applications/messenger/model/calls/workspace-call.model";
import type { MessengerMessage } from "~/applications/messenger/model/messenger.types";
import {
  selectCurrentWorkspaceRuntimeContext,
  useWorkspaceAuthStore,
} from "~/entities/workspace-auth/workspace-auth.model";
import { t } from "~/i18n/i18n";
import {
  isWorkspaceRuntimeRequestInvalidated,
  workspaceRuntimeOwnerKey,
} from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeContext } from "~/platform/sessions/workspace-runtime.types";
import { toast } from "~/shared/lib/toast/toast";
import { WorkspaceMessageBubblePresentation } from "./workspace-message-bubble-presentation.ui";
import { WorkspaceMessageCallCard, type CallCardState } from "./workspace-message-call-card.ui";
import type { WorkspaceMessageBubbleProps } from "./workspace-message-bubble.types";

const ACTIVE_REFRESH_MS = 15_000;
const currentRuntime = () => useWorkspaceAuthStore.getState().getCurrentRuntimeContext();

interface CallBubbleProps extends WorkspaceMessageBubbleProps {
  source: MessengerMessage;
  meetUuid: string;
}

export function WorkspaceCallMessageBubble({
  source,
  meetUuid,
  ...props
}: Readonly<CallBubbleProps>) {
  const runtime = useWorkspaceAuthStore(selectCurrentWorkspaceRuntimeContext);
  const interactive =
    props.presentationMode !== "preview" &&
    props.passiveLoadersEnabled !== false &&
    source.projectId === runtime?.projectId &&
    source.userUuid === runtime.userUuid &&
    props.currentUserUuid === runtime.userUuid;
  return (
    <WorkspaceMessageBubblePresentation
      {...props}
      bodyOverride={
        interactive ? (
          <LiveCallCard
            key={`${workspaceRuntimeOwnerKey(runtime)}:${runtime.runtimeGeneration}:${source.topicUuid}:${meetUuid}`}
            runtime={runtime}
            topicUuid={source.topicUuid}
            meetUuid={meetUuid}
          />
        ) : (
          <WorkspaceMessageCallCard state="preview" onJoin={() => {}} onRetry={() => {}} />
        )
      }
    />
  );
}

function LiveCallCard({
  runtime,
  topicUuid,
  meetUuid,
}: Readonly<{ runtime: WorkspaceRuntimeContext; topicUuid: string; meetUuid: string }>) {
  const ref = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<CallCardState>("checking");
  const [visible, setVisible] = useState(false);
  const monitor = state !== "ended" && state !== "error";

  useEffect(() => {
    if (!monitor) return;
    let inView = typeof IntersectionObserver === "undefined";
    const update = () => setVisible(inView && !document.hidden);
    const observer = inView
      ? null
      : new IntersectionObserver((entries) => {
          inView = entries.at(-1)?.isIntersecting === true;
          update();
        });
    if (ref.current) observer?.observe(ref.current);
    document.addEventListener("visibilitychange", update);
    update();
    return () => {
      observer?.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, [monitor]);

  // Calls has no end event. Only refresh a visible active card, never infer expiry from its age.
  useEffect(() => {
    if (!visible || !monitor) return;
    const controller = new AbortController();
    const stale = () =>
      isWorkspaceRuntimeRequestInvalidated(runtime, currentRuntime, controller.signal);
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function check() {
      if (stale()) return;
      try {
        const meet = await readWorkspaceMeet(runtime, meetUuid, controller.signal);
        if (stale()) return;
        if (meet == null) {
          setState("ended");
        } else if (
          meet.uuid !== meetUuid ||
          meet.topicUuid !== topicUuid ||
          meet.projectId !== runtime.projectId
        ) {
          setState("error");
        } else {
          setState("active");
          timer = setTimeout(() => void check(), ACTIVE_REFRESH_MS);
        }
      } catch {
        if (!stale()) setState("error");
      }
    }
    // A Join can observe closure between refreshes. Do not revive the button on dismissal.
    const unsubscribe = useWorkspaceCall.subscribe(({ call }) => {
      if (
        call?.error === "ended" &&
        call.meetUuid === meetUuid &&
        call.topicUuid === topicUuid &&
        call.ownerKey === workspaceRuntimeOwnerKey(runtime) &&
        !stale()
      ) {
        controller.abort();
        setState("ended");
      }
    });
    void check();
    return () => {
      unsubscribe();
      controller.abort();
      clearTimeout(timer);
    };
  }, [visible, monitor, runtime, meetUuid, topicUuid]);

  return (
    <div ref={ref}>
      <WorkspaceMessageCallCard
        state={state}
        onRetry={() => setState("checking")}
        onJoin={() => {
          if (isWorkspaceRuntimeRequestInvalidated(runtime, currentRuntime)) return;
          if (openWorkspaceCall(runtime, { topicUuid, meetUuid }) === "busy") {
            toast.error(t("workspaceCall.busy"));
          }
        }}
      />
    </div>
  );
}
