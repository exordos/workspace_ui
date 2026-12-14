import * as Dialog from "@radix-ui/react-dialog";
import React, { useEffect, useRef, useState } from "react";
import { t } from "~/i18n/i18n";
import { validateFileUpload } from "~/shared/lib/validation";
import {
  WORKSPACE_AVATAR_ACCEPT,
  WORKSPACE_AVATAR_MIME_TYPES,
} from "~/shared/lib/workspace-avatar.lib";
import { AppDialogShell, DialogPrimaryButton } from "~/shared/ui/app-dialog";
import { Avatar } from "~/shared/ui/avatar";
import { Icon, type IconName } from "~/shared/ui/icon";
import { WorkspaceAvatar } from "./workspace-avatar.ui";
import type { AvatarEditorDialogProps } from "./avatar-editor-dialog.types";

/**
 * Figma «Edit avatar modal window» (12715:26983):
 * 323×212, radius 12, pad 12/20, actions gap 8, row 32, icon box 32 + glyph 24,
 * cancel 40h / pad 6×16 / accent Medium 14/20.
 *
 * Классы собраны явно (без APP_DIALOG_CONTENT_BASE_CLASS), чтобы не конфликтовать
 * rounded-xl/shadow-xl из общего shell с нужными rounded-2xl / без тени.
 */
const CONTENT_CLASS =
  "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed left-1/2 top-1/2 z-modal w-[323px] max-w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border-subtle bg-bg-elevated p-0";

/** Ряд действия: высота 32, gap иконка→текст 12, Inter Regular 14/20. */
const ACTION_ROW_CLASS =
  "flex h-8 w-full items-center gap-3 rounded-lg text-left text-sm font-normal leading-5 text-text-primary transition-colors hover:bg-card-bg-active/60 disabled:cursor-not-allowed disabled:opacity-50";

/** Cancel: 40h, radius ~8→lg, фон card-bg-active, accent Medium 14/20. */
const CANCEL_BUTTON_CLASS =
  "flex h-10 w-full items-center justify-center rounded-lg bg-card-bg-active px-4 py-1.5 text-sm font-medium leading-5 text-accent transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50";

interface AvatarActionRowProps {
  icon: IconName;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  testId: string;
}

const AvatarActionRow = React.memo<AvatarActionRowProps>(
  ({ icon, label, onClick, disabled = false, danger = false, testId }) => {
    // В макете destructive = #f04c4c → token call-red (не danger #d92d20).
    const toneClass = danger ? "text-call-red" : "text-text-muted";
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className={ACTION_ROW_CLASS}
        data-testid={testId}
      >
        {/* Bounding box 32×32; глифы Figma: camera 24×21.3, images 21.3², delete 18.7×21. */}
        <span className={`inline-flex h-8 w-8 shrink-0 items-center justify-center ${toneClass}`}>
          <Icon name={icon} size={24} className="text-current" />
        </span>
        <span className={`min-w-0 flex-1 ${danger ? "text-call-red" : "text-text-primary"}`}>
          {label}
        </span>
      </button>
    );
  },
);

export function AvatarEditorDialog(props: Readonly<AvatarEditorDialogProps>) {
  const title = props.title ?? t("settings.changeAvatar");
  return (
    <AppDialogShell
      open={props.open}
      onOpenChange={(open) => {
        if (!props.busy) props.onOpenChange(open);
      }}
      onCloseAutoFocus={props.onCloseAutoFocus}
      contentClassName={CONTENT_CLASS}
    >
      <Dialog.Title className="sr-only">{title}</Dialog.Title>
      <Dialog.Description className="sr-only">{title}</Dialog.Description>
      <AvatarEditorForm {...props} />
    </AppDialogShell>
  );
}

function AvatarEditorForm({
  open,
  hasAvatar,
  busy = false,
  changesDisabled,
  maxSizeMb = 25,
  error,
  onErrorChange,
  onApply,
  warnings,
  preview,
  confirmLabel,
}: Readonly<AvatarEditorDialogProps>) {
  const input = useRef<HTMLInputElement>(null);
  // Undefined keeps the current picture, null is an explicit reset.
  const [pending, setPending] = useState<{ file: File; url: string; ready: boolean } | null>();
  const url = pending?.url;
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );

  function select(file: File | null) {
    if (!open || busy) return;
    if (changesDisabled) {
      onErrorChange(t("settings.avatarChangesDisabled"));
      return;
    }
    setPending(undefined);
    if (file != null) {
      if (!file.size || !WORKSPACE_AVATAR_MIME_TYPES.has(file.type.toLowerCase())) {
        onErrorChange(t("settings.avatarInvalidFile"));
        return;
      }
      if (!validateFileUpload(file).valid || file.size > maxSizeMb * 1024 * 1024) {
        onErrorChange(t("settings.avatarTooLarge", { maxSizeMb }));
        return;
      }
    }
    onErrorChange(null);
    setPending(file ? { file, url: URL.createObjectURL(file), ready: false } : null);
  }

  return (
    <div
      className="flex max-h-[85dvh] flex-col gap-5 overflow-y-auto px-3 py-5"
      data-testid="right-panel-edit-avatar-dialog"
    >
      <div className="flex items-center gap-3">
        {pending ? (
          <Avatar size="xl" style={{ backgroundColor: preview.backgroundColor }}>
            <img
              key={pending.url}
              src={pending.url}
              alt=""
              className="h-full w-full object-cover"
              onLoad={() => setPending({ ...pending, ready: true })}
              onError={() => {
                setPending(undefined);
                onErrorChange(t("settings.avatarInvalidFile"));
              }}
            />
          </Avatar>
        ) : pending === undefined && preview.localUrl ? (
          <Avatar size="xl" src={preview.localUrl}>
            {preview.fallback}
          </Avatar>
        ) : (
          <WorkspaceAvatar
            size="xl"
            avatarUrn={pending === null ? preview.resetAvatarUrn : preview.avatarUrn}
            style={{ backgroundColor: preview.backgroundColor }}
          >
            {preview.fallback}
          </WorkspaceAvatar>
        )}
        <div className="min-w-0">
          <p className="truncate font-medium text-text-primary">{preview.name}</p>
          <p className="text-sm text-text-secondary">{t("settings.avatarHint", { maxSizeMb })}</p>
        </div>
      </div>
      {warnings?.map((warning) => (
        <p key={warning} className="rounded-lg bg-accent-soft p-3 text-sm text-text-primary">
          {warning}
        </p>
      ))}
      <input
        ref={input}
        type="file"
        className="hidden"
        accept={WORKSPACE_AVATAR_ACCEPT}
        data-testid="right-panel-edit-avatar-gallery-input"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) select(file);
        }}
      />
      <div className="flex flex-col gap-2">
        <AvatarActionRow
          icon="images"
          label={t("settings.chooseFromGallery")}
          onClick={() => input.current?.click()}
          disabled={busy}
          testId="right-panel-edit-avatar-choose-gallery"
        />
        <AvatarActionRow
          icon="delete"
          label={t("settings.removeCurrentPhoto")}
          onClick={() => select(null)}
          disabled={busy || !hasAvatar || pending === null}
          danger
          testId="right-panel-edit-avatar-remove"
        />
      </div>
      {error && (
        <p role="alert" className="text-xs text-danger" data-testid="right-panel-edit-avatar-error">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Dialog.Close asChild>
          <button
            type="button"
            disabled={busy}
            className={CANCEL_BUTTON_CLASS}
            data-testid="right-panel-edit-avatar-cancel"
          >
            {t("common.cancel")}
          </button>
        </Dialog.Close>
        <DialogPrimaryButton
          disabled={pending !== null && !pending?.ready}
          isSubmitting={busy}
          onClick={() => onApply(pending?.file ?? null)}
        >
          {confirmLabel ?? t(pending === null ? "common.delete" : "common.save")}
        </DialogPrimaryButton>
      </div>
    </div>
  );
}
