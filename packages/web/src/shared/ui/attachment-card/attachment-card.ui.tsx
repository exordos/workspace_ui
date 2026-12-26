import React from "react";
import { t } from "~/i18n/i18n";
import AttachmentRetryIcon from "~/shared/assets/icons/attachment-retry.svg?react";
import AttachmentUploadErrorIcon from "~/shared/assets/icons/attachment-upload-error.svg?react";
import { getAttachmentCardMetadata } from "~/shared/lib/attachment-card-meta.lib";
import { Icon } from "~/shared/ui/icon";
import { Spinner } from "~/shared/ui/loading";
import type {
  AttachmentCardListProps,
  AttachmentCardProps,
  AttachmentDownloadState,
  AttachmentErrorCardProps,
  AttachmentPendingCardProps,
  AttachmentReadyCardProps,
  AttachmentUploadingCardProps,
} from "./attachment-card.types";

const ATTACHMENT_CARD_CLASS_NAME =
  "flex h-[58px] w-60 max-w-full shrink-0 items-center gap-3 border p-2 text-text-primary";
const DOWNLOAD_ACTION_CLASS =
  "truncate rounded-sm px-0.5 text-[color:color-mix(in_srgb,var(--color-accent)_50%,var(--color-text-primary))] hover:underline focus-visible:outline-1! focus-visible:-outline-offset-1! focus-visible:outline-current!";

interface AttachmentCardFrameProps {
  fileName: string;
  preview: React.ReactNode;
  details: React.ReactNode;
  action: React.ReactNode;
  onOpen?: () => void;
  tone?: "default" | "error";
  appearance?: "default" | "embedded";
  className?: string;
  role?: "listitem" | "presentation";
}

function AttachmentCardFrame({
  fileName,
  preview,
  details,
  action,
  onOpen,
  tone = "default",
  appearance = "default",
  className = "",
  role = "listitem",
}: Readonly<AttachmentCardFrameProps>) {
  const content = (
    <>
      {preview}
      <span className="w-[134px] min-w-0 flex-1">
        <span className="block truncate text-[12px] font-medium leading-[14px]" title={fileName}>
          {fileName}
        </span>
        <span className="mt-0.5 block truncate text-xs leading-[15px] text-text-muted">
          {details}
        </span>
      </span>
    </>
  );
  return (
    <span
      className={`${ATTACHMENT_CARD_CLASS_NAME} ${
        tone === "error"
          ? "rounded-xl border-danger bg-composer-outer"
          : appearance === "embedded"
            ? "rounded-lg border-transparent bg-transparent"
            : "rounded-lg border-border-subtle bg-composer-outer"
      } ${className}`.trim()}
      role={role}
    >
      {onOpen == null ? (
        content
      ) : (
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-3 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-soft"
          aria-label={`${t("common.open")} ${fileName}`}
          onClick={onOpen}
        >
          {content}
        </button>
      )}
      {action == null ? null : (
        <span className="flex h-6 min-w-6 shrink-0 items-center justify-center">{action}</span>
      )}
    </span>
  );
}

function AttachmentMetadataText({
  formatLabel,
  sizeLabel,
}: Readonly<{ formatLabel: string; sizeLabel?: string }>) {
  return (
    <>
      <span>{formatLabel}</span>
      {sizeLabel != null && sizeLabel.length > 0 ? (
        <>
          <span aria-hidden> · </span>
          <span>{sizeLabel}</span>
        </>
      ) : null}
    </>
  );
}

function AttachmentActionButton({
  ariaLabel,
  onClick,
  children,
}: Readonly<{
  ariaLabel: string;
  onClick?: () => void;
  children: React.ReactNode;
}>) {
  if (onClick == null) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-6 w-6 items-center justify-center rounded-full text-text-muted transition-colors hover:bg-bg hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-soft"
      aria-label={ariaLabel}
      title={ariaLabel}
      data-icon-hover="custom"
    >
      {children}
    </button>
  );
}

function AttachmentFilePreview({
  iconName,
}: Readonly<{ iconName: "files" | "images" | "videos" }>) {
  return (
    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-bg">
      <Icon name={iconName} size={18} className="text-text-muted" />
    </span>
  );
}

function AttachmentDownloadPreview({ download }: Readonly<{ download: AttachmentDownloadState }>) {
  let indicator: React.ReactNode;
  if (download.status === "downloading") {
    indicator =
      download.percent == null ? (
        <Spinner size="sm" className="motion-reduce:animate-none" />
      ) : (
        <AttachmentProgressRing progress={download.percent} />
      );
  } else if (download.status === "downloaded") {
    indicator = <Icon name="check" size={18} className="text-accent" />;
  } else {
    indicator = <AttachmentUploadErrorIcon className="h-[18px] w-[18px]" />;
  }
  return (
    <span
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-bg"
      aria-hidden
    >
      {indicator}
    </span>
  );
}

function AttachmentDownloadDetails({
  download,
  metadata,
  fileName,
}: Readonly<{ download: AttachmentDownloadState; metadata: React.ReactNode; fileName: string }>) {
  if (download.status === "downloading") {
    return (
      <span className="text-text-primary">
        {download.percent == null
          ? t("downloads.attachmentDownloading")
          : t("downloads.attachmentDownloadingWithPercent", { percent: download.percent })}
      </span>
    );
  }
  if (download.status === "downloaded") {
    const { nativeActions } = download;
    const showHandoff = download.showConfirmation && nativeActions == null;
    return (
      <>
        <span className="block truncate leading-3">
          {showHandoff ? (
            <span className="text-text-primary">{t("downloads.browserHandoff")}</span>
          ) : (
            metadata
          )}
        </span>
        {nativeActions != null ? (
          <span className="flex items-center gap-1 leading-[18px]">
            <button
              type="button"
              className={`${DOWNLOAD_ACTION_CLASS} shrink-0`}
              aria-label={`${fileName}. ${t("downloads.attachmentOpen")}`}
              onClick={nativeActions.onOpen}
            >
              {t("downloads.attachmentOpen")}
            </button>
            <span aria-hidden>·</span>
            <button
              type="button"
              className={DOWNLOAD_ACTION_CLASS}
              aria-label={`${t("downloads.reveal")} ${fileName}`}
              title={t("downloads.reveal")}
              onClick={nativeActions.onReveal}
            >
              {t("downloads.reveal")}
            </button>
          </span>
        ) : (
          <span className="block truncate leading-3 text-accent">
            {t("downloads.attachmentDownloadAgain")}
          </span>
        )}
      </>
    );
  }
  return (
    <>
      <span className="block truncate leading-3 text-text-primary">
        {t(download.cancelled ? "downloads.cancelled" : "downloads.failed")}
      </span>
      <span className="block truncate leading-3 text-accent">{t("downloads.attachmentRetry")}</span>
    </>
  );
}

export const AttachmentReadyCard = React.memo<AttachmentReadyCardProps>(
  ({
    fileName,
    contentType,
    sizeBytes,
    previewUrl,
    onRemove,
    onOpen,
    appearance,
    role,
    className,
    download,
  }) => {
    const metadata = getAttachmentCardMetadata(fileName, contentType, sizeBytes);
    const metadataText = <AttachmentMetadataText {...metadata} />;
    const showDownloadPreview =
      download != null && (download.status !== "downloaded" || download.showConfirmation);
    const filePreview =
      previewUrl == null ? (
        <AttachmentFilePreview iconName={metadata.iconName} />
      ) : (
        <img
          src={previewUrl}
          alt={fileName}
          className="h-10 w-10 shrink-0 rounded-lg object-cover"
          loading="lazy"
        />
      );
    return (
      <AttachmentCardFrame
        fileName={fileName}
        onOpen={download?.status === "downloaded" && download.nativeActions ? undefined : onOpen}
        preview={
          showDownloadPreview ? <AttachmentDownloadPreview download={download} /> : filePreview
        }
        details={
          download == null ? (
            metadataText
          ) : (
            <AttachmentDownloadDetails
              download={download}
              metadata={metadataText}
              fileName={fileName}
            />
          )
        }
        action={
          onRemove == null ? null : (
            <AttachmentActionButton
              ariaLabel={t("attachmentCard.remove", { fileName })}
              onClick={onRemove}
            >
              <Icon name="close" size={12} />
            </AttachmentActionButton>
          )
        }
        role={role}
        appearance={appearance}
        className={className}
      />
    );
  },
);

AttachmentReadyCard.displayName = "AttachmentReadyCard";

function clampProgress(progress: number): number {
  if (!Number.isFinite(progress)) return 0;
  return Math.min(100, Math.max(0, Math.round(progress)));
}

function AttachmentProgressRing({ progress }: Readonly<{ progress: number }>) {
  return (
    <span
      className="relative h-[18px] w-[18px] rounded-full"
      style={{
        background: `conic-gradient(var(--color-accent) ${progress}%, color-mix(in srgb, var(--color-text-muted) 24%, transparent) 0)`,
      }}
      aria-hidden
    >
      <span className="absolute inset-[3px] rounded-full bg-bg" />
    </span>
  );
}

function AttachmentProgressPreview({
  fileName,
  progress,
}: Readonly<{ fileName: string; progress: number }>) {
  const safeProgress = clampProgress(progress);
  return (
    <span
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-bg"
      role="progressbar"
      aria-label={t("attachmentCard.uploadProgress", {
        fileName,
        percent: safeProgress,
      })}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={safeProgress}
    >
      <AttachmentProgressRing progress={safeProgress} />
    </span>
  );
}

export const AttachmentUploadingCard = React.memo<AttachmentUploadingCardProps>(
  ({ fileName, progress, detailText, onCancel, onOpen, className }) => {
    const safeProgress = clampProgress(progress);
    return (
      <AttachmentCardFrame
        fileName={fileName}
        onOpen={onOpen}
        preview={<AttachmentProgressPreview fileName={fileName} progress={safeProgress} />}
        details={detailText ?? t("attachmentCard.uploading", { percent: safeProgress })}
        action={
          <AttachmentActionButton
            ariaLabel={t("attachmentCard.cancelUpload", { fileName })}
            onClick={onCancel}
          >
            <Icon name="close" size={12} />
          </AttachmentActionButton>
        }
        className={className}
      />
    );
  },
);

AttachmentUploadingCard.displayName = "AttachmentUploadingCard";

export const AttachmentPendingCard = React.memo<AttachmentPendingCardProps>(
  ({ fileName, detailText, onRemove, onOpen, className }) => (
    <AttachmentCardFrame
      fileName={fileName}
      onOpen={onOpen}
      preview={<AttachmentFilePreview iconName="files" />}
      details={detailText}
      action={
        <AttachmentActionButton
          ariaLabel={t("attachmentCard.remove", { fileName })}
          onClick={onRemove}
        >
          <Icon name="close" size={12} />
        </AttachmentActionButton>
      }
      className={className}
    />
  ),
);

AttachmentPendingCard.displayName = "AttachmentPendingCard";

export const AttachmentErrorCard = React.memo<AttachmentErrorCardProps>(
  ({
    fileName,
    errorMessage = t("attachmentCard.uploadError"),
    onRetry,
    onRemove,
    onOpen,
    className,
  }) => (
    <AttachmentCardFrame
      fileName={fileName}
      onOpen={onOpen}
      preview={
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-bg">
          <AttachmentUploadErrorIcon className="h-[18px] w-[18px]" aria-hidden />
        </span>
      }
      details={<span className="text-danger">{errorMessage}</span>}
      action={
        <span className="flex items-center">
          <AttachmentActionButton
            ariaLabel={t("attachmentCard.retryUpload", { fileName })}
            onClick={onRetry}
          >
            <AttachmentRetryIcon className="h-4 w-4" aria-hidden />
          </AttachmentActionButton>
          <AttachmentActionButton
            ariaLabel={t("attachmentCard.remove", { fileName })}
            onClick={onRemove}
          >
            <Icon name="close" size={12} />
          </AttachmentActionButton>
        </span>
      }
      tone="error"
      className={className}
    />
  ),
);

AttachmentErrorCard.displayName = "AttachmentErrorCard";

export const AttachmentCard = React.memo<AttachmentCardProps>((props) => {
  switch (props.status) {
    case "file":
    case "image":
      return <AttachmentReadyCard {...props} />;
    case "validating":
    case "queued":
      return <AttachmentPendingCard {...props} />;
    case "uploading":
      return <AttachmentUploadingCard {...props} />;
    case "error":
      return <AttachmentErrorCard {...props} />;
  }
});

AttachmentCard.displayName = "AttachmentCard";

export const AttachmentCardList = React.memo<AttachmentCardListProps>(
  ({ children, ariaLabel, className = "" }) => (
    <div
      className={`flex flex-nowrap items-center gap-2.5 overflow-x-auto scrollbar-none ${className}`.trim()}
      role="list"
      aria-label={ariaLabel}
    >
      {children}
    </div>
  ),
);

AttachmentCardList.displayName = "AttachmentCardList";
