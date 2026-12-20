import { useTranslation } from "~/i18n/i18n";
import { Button } from "~/shared/ui/button";
import { Icon } from "~/shared/ui/icon";

export type CallCardState = "preview" | "checking" | "active" | "ended" | "error";

interface WorkspaceMessageCallCardProps {
  state: CallCardState;
  onJoin: () => void;
  onRetry: () => void;
}

export function WorkspaceMessageCallCard({
  state,
  onJoin,
  onRetry,
}: Readonly<WorkspaceMessageCallCardProps>) {
  const { t } = useTranslation();
  return (
    <div
      data-workspace-call-card="true"
      data-call-state={state}
      className="relative flex flex-col gap-1.5"
    >
      <div className="flex min-w-0 items-center justify-between gap-2">
        <span className="text-[15px] font-semibold leading-5">
          {t("workspaceMessenger.callCard.title")}
        </span>
        <Icon
          name="phone"
          size={20}
          className={state === "active" ? "text-call-green" : "text-text-muted"}
        />
      </div>
      {/* Leave room for the bubble's time and delivery indicator. */}
      <div className="flex min-h-8 flex-wrap items-center gap-1.5 pr-16" aria-live="polite">
        {state === "active" && (
          <Button
            type="button"
            size="sm"
            className="static! hover:!bg-call-green/85 min-w-20 !bg-call-green !text-black after:absolute after:inset-0"
            onClick={onJoin}
          >
            {t("workspaceMessenger.callCard.join")}
          </Button>
        )}
        {state === "error" && (
          <>
            <span className="text-sm">{t("workspaceMessenger.callCard.error")}</span>
            <Button type="button" size="sm" variant="neutral" onClick={onRetry}>
              {t("workspaceMessenger.callCard.retry")}
            </Button>
          </>
        )}
        {(state === "checking" || state === "ended") && (
          <span className="text-sm" data-call-status="true">
            {t(
              state === "ended"
                ? "workspaceMessenger.callCard.ended"
                : "workspaceMessenger.callCard.checking",
            )}
          </span>
        )}
      </div>
    </div>
  );
}
