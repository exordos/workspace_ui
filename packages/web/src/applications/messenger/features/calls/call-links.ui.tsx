import { useEffect, useState } from "react";
import { callOptions } from "~/applications/messenger/model/calls/workspace-call.model";
import {
  selectCurrentWorkspaceRuntimeContext,
  useWorkspaceAuthStore,
} from "~/entities/workspace-auth/workspace-auth.model";
import { t } from "~/i18n/i18n";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeContext } from "~/platform/sessions/workspace-runtime.types";
import {
  createCallLink,
  listCallLinks,
  revokeCallLink,
  type CallLink,
} from "~/shared/api/workspace-calls.api";
import { workspaceCallUrl } from "~/shared/lib/workspace-call-link.lib";
import { AppDialog } from "~/shared/ui/app-dialog";
import { Button } from "~/shared/ui/button";
import { Checkbox } from "~/shared/ui/checkbox";
import { Icon } from "~/shared/ui/icon";
import { Spinner } from "~/shared/ui/loading";

function LinkList({
  runtime,
  onJoin,
}: Readonly<{ runtime: WorkspaceRuntimeContext; onJoin?: () => void }>) {
  const [links, setLinks] = useState<CallLink[]>();
  const [guests, setGuests] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState<string>();
  const [confirm, setConfirm] = useState<string>();
  const [refreshing, setRefreshing] = useState(true);
  const busy = refreshing || pending;

  useEffect(() => {
    if (!refreshing) return;
    const abort = new AbortController();
    void listCallLinks(callOptions(runtime, abort.signal))
      .then((items) => {
        if (!abort.signal.aborted) setLinks(items);
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      })
      .finally(() => {
        if (!abort.signal.aborted) setRefreshing(false);
      });
    return () => abort.abort();
  }, [runtime, refreshing]);

  async function run(action: () => Promise<void>) {
    setPending(true);
    setFailed(false);
    setCopied(undefined);
    try {
      await action();
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }
  async function create() {
    const link = await createCallLink(callOptions(runtime), guests);
    setLinks((current) => [link, ...(current ?? []).filter((item) => item.uuid !== link.uuid)]);
    setConfirm(undefined);
    setGuests(false);
  }
  async function revoke(id: string) {
    await revokeCallLink(callOptions(runtime), id);
    setLinks((current) => current?.filter((link) => link.uuid !== id));
    setConfirm(undefined);
  }
  return (
    <div className="space-y-4 text-sm">
      <p className="text-text-muted">{t("workspaceCall.linkIntro")}</p>
      <div className="space-y-3 rounded-xl bg-bg-elevated p-4">
        <label className="flex cursor-pointer items-center gap-2 text-text-primary">
          <Checkbox
            shape="square"
            checked={guests}
            onChange={(event) => setGuests(event.target.checked)}
            disabled={busy}
          />
          {t("workspaceCall.allowGuests")}
        </label>
        {guests && <p className="text-xs text-text-muted">{t("workspaceCall.guestNotice")}</p>}
        <Button
          fullWidth
          disabled={busy || !links}
          leadingIcon={<Icon name="plus" className="text-current" size={16} />}
          onClick={() => void run(create)}
        >
          {t("workspaceCall.createLink")}
        </Button>
      </div>
      {failed && (
        <div role="alert" className="flex items-center justify-between gap-2 text-danger">
          {t("workspaceCall.linkFailure")}
          <Button
            variant="neutral"
            size="sm"
            onClick={() => {
              setFailed(false);
              setRefreshing(true);
            }}
          >
            {t("app.retry")}
          </Button>
        </div>
      )}
      {!links && !failed && <Spinner />}
      <ul data-sentry-block="" className="divide-y divide-border-subtle">
        {links?.map((link) => {
          const url = workspaceCallUrl(runtime.organizationOrigin, link.uuid);
          return (
            <li key={link.uuid} className="space-y-2 py-3">
              <div className="flex flex-wrap justify-between gap-1">
                <span className="font-medium text-text-primary">
                  {t(link.allowGuests ? "workspaceCall.guests" : "workspaceCall.members")}
                </span>
                <time className="text-xs text-text-muted" dateTime={link.createdAt}>
                  {new Date(link.createdAt).toLocaleString()}
                </time>
              </div>
              <a
                className="block truncate text-accent hover:underline"
                href={url}
                onClick={(event) => {
                  if (event.defaultPrevented) onJoin?.();
                }}
                target="_blank"
                rel="noopener noreferrer"
              >
                {url}
              </a>
              {confirm === link.uuid ? (
                <>
                  <p className="text-text-muted">{t("workspaceCall.revokeNotice")}</p>
                  <div className="flex gap-2">
                    <Button
                      variant="neutral"
                      size="sm"
                      disabled={busy}
                      onClick={() => setConfirm(undefined)}
                    >
                      {t("workspaceCall.cancel")}
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={busy}
                      onClick={() => void run(() => revoke(link.uuid))}
                    >
                      {t("workspaceCall.revoke")}
                    </Button>
                  </div>
                </>
              ) : (
                <div className="flex flex-wrap items-center gap-1">
                  <Button
                    appearance="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await navigator.clipboard.writeText(url);
                        setCopied(link.uuid);
                      })
                    }
                    leadingIcon={<Icon name="copy" size={15} className="text-current" />}
                  >
                    {t(
                      copied === link.uuid ? "workspaceCall.copiedLink" : "workspaceCall.copyLink",
                    )}
                  </Button>
                  <a
                    className="hover:bg-accent/10 rounded-lg px-3 py-2 text-xs font-medium text-accent"
                    href={url}
                    onClick={(event) => {
                      if (event.defaultPrevented) onJoin?.();
                    }}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t("workspaceCall.join")}
                  </a>
                  <Button
                    className="ml-auto"
                    appearance="ghost"
                    variant="danger"
                    size="sm"
                    disabled={busy}
                    onClick={() => setConfirm(link.uuid)}
                  >
                    {t("workspaceCall.revoke")}
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function CallLinks({ onJoin }: Readonly<{ onJoin?: () => void }>) {
  const runtime = useWorkspaceAuthStore(selectCurrentWorkspaceRuntimeContext);
  return runtime ? (
    <LinkList key={workspaceRuntimeOwnerKey(runtime)} runtime={runtime} onJoin={onJoin} />
  ) : null;
}

export function CallLinksButton() {
  const [open, setOpen] = useState(false);
  const label = t("workspaceCall.links");
  return (
    <>
      <button
        type="button"
        className="flex h-10 w-full shrink-0 cursor-pointer items-center gap-2 rounded-lg px-4 text-sm text-text-primary hover:bg-sidebar-hover"
        onClick={() => setOpen(true)}
      >
        <Icon name="links" size={20} className="text-current" />
        {label}
      </button>
      {open && (
        <AppDialog
          open
          title={label}
          onOpenChange={setOpen}
          scrollBody
          positionClassName="top-1/2 -translate-y-1/2"
        >
          <CallLinks onJoin={() => setOpen(false)} />
        </AppDialog>
      )}
    </>
  );
}
