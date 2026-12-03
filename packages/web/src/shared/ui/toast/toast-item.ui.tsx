import React, { useCallback, useId } from "react";
import { useTranslation } from "~/i18n/i18n";
import { Icon } from "~/shared/ui/icon";
import type { ToastItemProps } from "./toast-item.types";

const variantClasses: Record<ToastItemProps["toast"]["variant"], string> = {
  error: "border-notice-base/40 bg-notice-base/10 text-notice-base",
  success: "border-border-subtle bg-bg-elevated text-text-primary",
  info: "border-border-subtle bg-bg-elevated text-text-primary",
};

export const ToastItem = React.memo(function ToastItem({ toast, onDismiss }: ToastItemProps) {
  const { t } = useTranslation();
  const messageId = useId();
  const { action } = toast;
  const handleDismiss = useCallback(() => {
    onDismiss(toast.id);
  }, [onDismiss, toast.id]);

  return (
    <div
      role="alert"
      className={`flex max-w-sm items-start gap-2 rounded-lg border px-4 py-3 text-sm shadow-lg ${variantClasses[toast.variant]}`}
    >
      {toast.variant === "success" ? (
        <span
          className="bg-accent/15 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-accent"
          data-testid="toast-success-icon"
        >
          <Icon name="check" size={14} />
        </span>
      ) : null}
      {action == null ? (
        <p className="min-w-0 flex-1 leading-snug">{toast.message}</p>
      ) : (
        <button
          type="button"
          aria-label={action.label}
          aria-describedby={messageId}
          onClick={() => {
            handleDismiss();
            action.onSelect();
          }}
          className="min-w-0 flex-1 rounded text-start leading-snug focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <span id={messageId} className="block">
            {toast.message}
          </span>
          <span className="mt-1 block font-medium underline underline-offset-2">
            {action.label}
          </span>
        </button>
      )}
      <button
        type="button"
        onClick={handleDismiss}
        className="hover:bg-bg/40 shrink-0 rounded p-0.5 opacity-80 transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        aria-label={t("common.close")}
      >
        <Icon name="close" size={16} />
      </button>
    </div>
  );
});
