import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { MediaIcon, mediaAction } from "~/applications/messenger/features/calls/call-media.ui";
import {
  RemoteAudio,
  WorkspaceCallDialog,
} from "~/applications/messenger/features/calls/workspace-call.ui";
import {
  connectCallLink,
  findCallLinkSession,
  linkOptions,
  type GuestEntry,
  type LinkStatus,
  type LinkView,
} from "~/applications/messenger/model/calls/call-link.model";
import {
  type WorkspaceAuthSession,
  workspaceAuthLoginId,
  useWorkspaceAuthStore,
} from "~/entities/workspace-auth/workspace-auth.model";
import { t } from "~/i18n/i18n";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import { anonymousCallOptions, previewCallLink } from "~/shared/api/workspace-calls.api";
import { isWorkspaceUuid } from "~/shared/lib/workspace-reference-urn.lib";
import { AppDialog } from "~/shared/ui/app-dialog";
import { Button } from "~/shared/ui/button";
import { CompactTextField, CompactTextFieldInput } from "~/shared/ui/compact-text-field";
import { Icon } from "~/shared/ui/icon";
import { Spinner } from "~/shared/ui/loading";

function GuestForm({ onJoin }: Readonly<{ onJoin: (guest: GuestEntry) => void }>) {
  const [values, set] = useState<GuestEntry>({ name: "", microphone: false, camera: false });
  const valid = values.name.trim().length > 0 && !/[\p{Cc}\p{Cf}]/u.test(values.name);
  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) onJoin(values);
      }}
    >
      <label className="block space-y-2 text-left text-sm font-medium">
        <span>{t("workspaceCall.yourName")}</span>
        <CompactTextField className="h-11! px-3!">
          <CompactTextFieldInput
            autoComplete="name"
            required
            maxLength={64}
            value={values.name}
            onChange={(event) => set({ ...values, name: event.target.value })}
          />
        </CompactTextField>
      </label>
      <div className="flex justify-center gap-3">
        {(["microphone", "camera"] as const).map((media) => (
          <button
            type="button"
            className={`flex h-12 w-16 cursor-pointer items-center justify-center rounded-xl ${values[media] ? "bg-accent text-on-accent" : "bg-card-bg-active text-text-secondary hover:text-text-primary"}`}
            key={media}
            aria-label={mediaAction(media, values[media])}
            title={mediaAction(media, values[media])}
            aria-pressed={values[media]}
            onClick={() => set({ ...values, [media]: !values[media] })}
          >
            <MediaIcon media={media} enabled={values[media]} />
          </button>
        ))}
      </div>
      <Button size="lg" type="submit" fullWidth disabled={!valid}>
        {t("workspaceCall.asGuest")}
      </Button>
    </form>
  );
}

function LinkEntry({
  id,
  runtime,
  needsLogin,
}: Readonly<{
  id: string;
  runtime: WorkspaceAuthSession | null;
  needsLogin: boolean;
}>) {
  const navigate = useNavigate();
  const controller = useRef<ReturnType<typeof connectCallLink> | null>(null);
  const [view, setView] = useState<LinkView>();
  const [status, setStatus] = useState<LinkStatus>();
  const [guests, setGuests] = useState<boolean>();
  const [confirm, setConfirm] = useState<"leave" | "end" | null>(null);
  const canJoin = runtime != null && !needsLogin;

  function start(guest?: GuestEntry) {
    if (controller.current || needsLogin) return;
    // A reload, history restoration or an expired connection must never
    // restart a meeting. Only a fresh entry or explicit rejoin may do so.
    window.history.replaceState({ ...window.history.state, callEntered: true }, "");
    setStatus(undefined);
    controller.current = connectCallLink(id, runtime, guest, setView, (outcome) => {
      controller.current = null;
      setView(undefined);
      setStatus(outcome);
      setConfirm(null);
    });
  }

  useEffect(() => {
    const abort = new AbortController();
    function hide() {
      controller.current?.close("left", "pagehide");
    }
    window.addEventListener("pagehide", hide);
    function autoJoin() {
      if (document.visibilityState !== "visible" || abort.signal.aborted) return;
      document.removeEventListener("visibilitychange", autoJoin);
      if (!window.history.state?.callEntered) start();
      else if (!controller.current) setStatus("left");
    }
    if (canJoin) {
      document.addEventListener("visibilitychange", autoJoin);
      queueMicrotask(autoJoin);
    } else if (!needsLogin) {
      void previewCallLink(id, anonymousCallOptions(abort.signal))
        .then((result) => {
          if (!abort.signal.aborted) setGuests(result.allowGuests);
        })
        .catch(() => {
          if (!abort.signal.aborted) setStatus("failed");
        });
    }
    return () => {
      abort.abort();
      window.removeEventListener("pagehide", hide);
      document.removeEventListener("visibilitychange", autoJoin);
      controller.current?.close(undefined, "unmount");
      controller.current = null;
    };
    // Parent keys this component by route, account and reauthentication state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, canJoin, needsLogin]);

  if (view)
    return (
      <>
        {!view.room?.held &&
          view.room?.participants.map(
            (person) => person.audio && <RemoteAudio key={person.identity} track={person.audio} />,
          )}
        <WorkspaceCallDialog
          title={t("workspaceCall.linkTitle")}
          call={view}
          onLeave={() => controller.current?.close("left")}
          onRequestLeave={() => setConfirm("leave")}
          onEnd={view.canEnd ? () => setConfirm("end") : undefined}
          endFailed={view.endFailed}
          onToggle={(media) => void controller.current?.room?.toggle(media)}
          onHold={() => controller.current?.room?.toggleHold()}
          onResumeAudio={() => void controller.current?.room?.resumeAudio()}
          onRetry={() => start()}
        />
        {confirm && (
          <AppDialog
            open
            onOpenChange={(open) => {
              if (!open) setConfirm(null);
            }}
            title={t(confirm === "end" ? "workspaceCall.end" : "workspaceCall.leave")}
            positionClassName="top-1/2 -translate-y-1/2"
          >
            <p className="mb-5 text-sm text-text-muted">
              {t(confirm === "end" ? "workspaceCall.endHint" : "workspaceCall.leaveHint")}
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="neutral" onClick={() => setConfirm(null)}>
                {t("workspaceCall.cancel")}
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  setConfirm(null);
                  if (confirm === "end") void controller.current?.end();
                  else controller.current?.close("left");
                }}
              >
                {t(confirm === "end" ? "workspaceCall.end" : "workspaceCall.leave")}
              </Button>
            </div>
          </AppDialog>
        )}
      </>
    );
  const message = {
    failed: "workspaceCall.linkUnavailable",
    closed: "workspaceCall.linkClosed",
    left: "workspaceCall.left",
  } as const;
  return (
    <main className="grid h-dvh place-items-center overflow-auto bg-bg p-5 text-text-primary">
      <section className="w-full max-w-sm space-y-5 rounded-2xl border border-border-subtle bg-bg-elevated p-6 text-center shadow-lg sm:p-8">
        <div className="bg-accent/10 mx-auto flex size-14 items-center justify-center rounded-2xl text-accent">
          <Icon name="phone" className="text-current" size={28} />
        </div>
        <h1 className="text-xl font-semibold">{t("workspaceCall.linkTitle")}</h1>
        {status && (
          <p role="status" className="text-sm text-text-muted">
            {t(message[status])}
          </p>
        )}
        {canJoin && !status && <Spinner />}
        {canJoin && status && (
          <>
            <Button fullWidth onClick={() => start()}>
              {t("workspaceCall.linkStart")}
            </Button>
            <Button
              variant="neutral"
              fullWidth
              appearance="ghost"
              onClick={() => void navigate("/", { replace: true })}
            >
              {t("workspaceCall.back")}
            </Button>
          </>
        )}
        {!canJoin && (
          <>
            {guests === true && <GuestForm onJoin={start} />}
            {(guests === false || needsLogin) && (
              <p className="text-sm text-text-muted">{t("workspaceCall.loginRequired")}</p>
            )}
            {guests === undefined && !needsLogin && !status && <Spinner />}
            <Button
              fullWidth
              variant={guests ? "neutral" : "primary"}
              appearance={guests ? "outline" : "filled"}
              onClick={() =>
                void navigate("/login", { state: { callPath: "/public/calls/links/" + id } })
              }
            >
              {t("workspaceCall.signIn")}
            </Button>
          </>
        )}
      </section>
    </main>
  );
}

function MemberLink({ id, selected }: Readonly<{ id: string; selected: WorkspaceAuthSession }>) {
  const [project, setProject] = useState<string | null>();
  useEffect(() => {
    if (project !== undefined) return;
    const abort = new AbortController();
    void previewCallLink(id, linkOptions(selected, abort.signal))
      .then(({ projectId }) => {
        if (!abort.signal.aborted) setProject(projectId ?? null);
      })
      .catch(() => {
        if (!abort.signal.aborted) setProject(null);
      });
    return () => abort.abort();
  }, [id, selected, project]);

  // Keep the main window's selection. Do not join under another identity.
  const owner = useWorkspaceAuthStore((s) => findCallLinkSession(s.sessions, selected, project));
  if (project === undefined) return <Spinner />;
  if (project === null) return <p role="alert">{t("workspaceCall.linkUnavailable")}</p>;
  return (
    <LinkEntry
      key={owner ? workspaceRuntimeOwnerKey(owner) + ":" + workspaceAuthLoginId(owner) : "login"}
      id={id}
      runtime={owner ?? null}
      needsLogin={!owner}
    />
  );
}

export function CallLinkPage() {
  const { linkUuid } = useParams();
  const selected = useWorkspaceAuthStore((s) =>
    s.runtimeSuspended
      ? null
      : s.sessions.find((session) => session.accountId === s.currentAccountId),
  );
  const saved = useWorkspaceAuthStore((s) => s.currentAccountId !== null);
  if (!isWorkspaceUuid(linkUuid)) return <p role="alert">{t("workspaceCall.linkUnavailable")}</p>;
  if (selected && new URL(selected.organizationOrigin).origin === window.location.origin) {
    return (
      <MemberLink
        key={
          linkUuid + ":" + workspaceRuntimeOwnerKey(selected) + ":" + workspaceAuthLoginId(selected)
        }
        id={linkUuid}
        selected={selected}
      />
    );
  }
  return (
    <LinkEntry
      key={linkUuid + ":" + String(saved)}
      id={linkUuid}
      runtime={null}
      needsLogin={saved}
    />
  );
}
