import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "~/i18n/i18n";
import { isAudioAttachment } from "~/shared/lib/attachment-card-meta.lib";
import { sanitizeHtml } from "~/shared/lib/html";
import { createLogger } from "~/shared/lib/logger";
import { MESSAGE_BUBBLE_BODY_CLASS_NAME } from "~/shared/lib/message-body-rich-text-classes";
import type { WorkspaceMessageFileReference } from "~/shared/lib/workspace-message-render/workspace-message-document.types";
import {
  parseWorkspaceSecretUrn,
  type WorkspaceSecretUrnReference,
} from "~/shared/lib/workspace-reference-urn.lib";
import { AttachmentReadyCard } from "~/shared/ui/attachment-card";
import { WorkspaceMessageAttachmentDownload } from "./workspace-message-attachment-download.ui";
import type { WorkspaceMessageBodyProps } from "./messenger-workspace-message-body.types";

const bodyLog = createLogger("workspace-message-body");
const EMPTY_FILE_REFERENCES: readonly WorkspaceMessageFileReference[] = [];

interface MountedSecret {
  host: HTMLElement;
  reference: WorkspaceSecretUrnReference;
}

interface MountedAttachmentCard {
  host: HTMLElement;
  reference: WorkspaceMessageFileReference;
  audio: boolean;
}

function assignBodyRef(
  ref: React.Ref<HTMLDivElement> | undefined,
  node: HTMLDivElement | null,
): void {
  if (ref == null) {
    return;
  }
  if (typeof ref === "function") {
    ref(node);
    return;
  }
  ref.current = node;
}

const BASE_BODY_CLASS_NAME = [
  MESSAGE_BUBBLE_BODY_CLASS_NAME,
  "workspace-message-body",
  "[&_.workspace-message-file-placeholder]:inline-flex",
  // Aligned to the middle rather than the baseline: an inline box on the baseline
  // reserves room for descenders that changes when its content is swapped, and the
  // line — with the text under it — moves by a pixel when the image lands.
  "[&_.workspace-message-file-placeholder]:align-middle",
  // Never the browser's scroll anchor: the placeholder is swapped for the image it
  // was holding the box for, and anchoring on a node that is about to be replaced
  // drifts the conversation by a few pixels. The text around it anchors fine.
  "[&_.workspace-message-file-placeholder]:[overflow-anchor:none]",
  "[&_.workspace-message-file-placeholder]:max-w-full",
  "[&_.workspace-message-file-placeholder]:cursor-pointer",
  "[&_.workspace-message-file-placeholder]:items-center",
  "[&_.workspace-message-file-placeholder]:rounded-md",
  "[&_.workspace-message-file-placeholder]:border",
  "[&_.workspace-message-file-placeholder]:border-border-subtle",
  "[&_.workspace-message-file-placeholder]:bg-bg/40",
  "[&_.workspace-message-file-placeholder]:px-2.5",
  "[&_.workspace-message-file-placeholder]:py-1.5",
  "[&_.workspace-message-file-placeholder]:text-left",
  "[&_.workspace-message-file-placeholder]:font-medium",
  "[&_.workspace-message-file-placeholder]:text-text-primary",
  "[&_.workspace-message-file-placeholder]:no-underline",
  "[&_.workspace-message-file-placeholder]:transition-colors",
  "[&_.workspace-message-file-placeholder]:hover:bg-bg/60",
  "[&_.workspace-message-file-placeholder]:hover:text-text-primary",
  "[&_.workspace-message-file-placeholder]:focus-visible:outline-none",
  "[&_.workspace-message-file-placeholder]:focus-visible:ring-2",
  "[&_.workspace-message-file-placeholder]:focus-visible:ring-accent-soft",
  "[&_.workspace-message-attachment-host]:my-1",
  "[&_.workspace-message-attachment-host]:inline-flex",
  "[&_.workspace-message-attachment-host]:max-w-full",
  "[&_.workspace-message-attachment-host]:align-middle",
  "[&_.workspace-message-attachment-host]:cursor-pointer",
  "[&_.workspace-message-attachment-host[aria-disabled='true']]:cursor-default",
  "[&_.workspace-message-attachment-host--static]:cursor-default",
  "[&_.workspace-message-attachment-host]:rounded-lg",
  "[&_.workspace-message-attachment-host]:focus-visible:outline-none",
  "[&_.workspace-message-attachment-host]:focus-visible:ring-2",
  "[&_.workspace-message-attachment-host]:focus-visible:ring-accent-soft",
  "[&_.workspace-message-file-placeholder[data-workspace-media-kind='image']]:my-1",
  "[&_.workspace-message-file-placeholder[data-workspace-media-kind='image']]:h-40",
  "[&_.workspace-message-file-placeholder[data-workspace-media-kind='image']]:w-60",
  "[&_.workspace-message-file-placeholder[data-workspace-media-kind='image']]:max-w-full",
  "[&_.workspace-message-file-placeholder[data-workspace-media-kind='image']]:justify-center",
  "[&_.workspace-message-file-placeholder[data-workspace-media-kind='image']]:overflow-hidden",
  "[&_.workspace-message-file-placeholder[data-workspace-media-kind='image']]:p-0",
  "[&_.workspace-message-image-composition]:inline-flex",
  "[&_.workspace-message-image-composition]:max-w-full",
  "[&_.workspace-message-image-composition]:flex-wrap",
  "[&_.workspace-message-image-composition]:gap-1",
  "[&_.workspace-message-image-composition]:align-middle",
  "[&_.workspace-message-file-placeholder--composition]:!my-0",
  "[&_.workspace-message-file-placeholder--composition]:!h-[100px]",
  "[&_.workspace-message-file-placeholder--composition]:!max-w-full",
  "[&_.workspace-message-file-placeholder[data-workspace-media-kind='video']]:my-1",
  "[&_.workspace-message-file-placeholder[data-workspace-media-kind='video']]:w-80",
  "[&_.workspace-message-file-placeholder[data-workspace-media-kind='video']]:max-w-full",
  "[&_.workspace-message-file-placeholder[data-workspace-media-kind='video']]:flex-col",
  "[&_.workspace-message-file-placeholder[data-workspace-media-kind='video']]:items-stretch",
  "[&_.workspace-message-file-placeholder[data-workspace-media-kind='video']]:p-0",
  "[&_.workspace-message-file-placeholder[data-workspace-media-kind='video']]:overflow-hidden",
  // An image whose dimensions are known reserves its loaded box from the first paint,
  // so it must already look like the loaded image rather than a padded chip —
  // otherwise the border and padding are their own jump when the bytes arrive.
  "[&_.workspace-message-file-placeholder[data-workspace-media-reserved='true']]:border-transparent",
  "[&_.workspace-message-file-placeholder[data-workspace-media-reserved='true']]:bg-transparent",
  "[&_.workspace-message-file-placeholder[data-workspace-media-reserved='true']]:p-0",
  "[&_.workspace-message-file-placeholder[data-workspace-media-reserved='true']]:overflow-hidden",
  "[&_.workspace-message-file-placeholder[data-workspace-media-reserved='true']]:max-w-full",
  "[&_.workspace-message-file-placeholder[data-workspace-media-reserved='true']_.workspace-message-file-placeholder__image]:h-full",
  "[&_.workspace-message-file-placeholder[data-workspace-media-reserved='true']_.workspace-message-file-placeholder__image]:w-full",
  "[&_.workspace-message-file-placeholder[data-workspace-media-reserved='true']_.workspace-message-file-placeholder__image]:object-contain",
  "[&_.workspace-message-file-preview-loaded[data-workspace-media-kind='image']]:!h-auto",
  "[&_.workspace-message-file-preview-loaded[data-workspace-media-kind='image']]:!w-auto",
  "[&_.workspace-message-file-preview-loaded[data-workspace-media-kind='image']]:!max-h-[180px]",
  "[&_.workspace-message-file-preview-loaded[data-workspace-media-kind='image']]:!overflow-visible",
  "[&_.workspace-message-file-preview-loaded[data-workspace-media-kind='image']]:items-center",
  "[&_.workspace-message-file-preview-loaded]:border-transparent",
  "[&_.workspace-message-file-preview-loaded]:bg-transparent",
  "[&_.workspace-message-file-preview-loaded]:p-0",
  "[&_.workspace-message-file-preview-image]:!block",
  "[&_.workspace-message-file-preview-image]:!h-auto",
  "[&_.workspace-message-file-preview-image]:!max-h-[180px]",
  "[&_.workspace-message-file-preview-image]:!w-auto",
  "[&_.workspace-message-file-preview-image]:!max-w-full",
  "[&_.workspace-message-file-preview-image]:!object-contain",
  "[&_.workspace-message-file-preview-loaded.workspace-message-file-placeholder--composition[data-workspace-media-kind='image']]:!max-h-[100px]",
  "[&_.workspace-message-file-preview-loaded.workspace-message-file-placeholder--composition[data-workspace-media-kind='image']]:!h-[100px]",
  "[&_.workspace-message-file-preview-loaded.workspace-message-file-placeholder--composition[data-workspace-media-kind='image']_.workspace-message-file-preview-image]:!max-h-[100px]",
  "[&_.workspace-message-file-preview-loaded.workspace-message-file-placeholder--composition[data-workspace-media-kind='image']_.workspace-message-file-preview-image]:!h-auto",
  "[&_.workspace-message-file-preview-video]:!block",
  "[&_.workspace-message-file-preview-video]:!h-auto",
  "[&_.workspace-message-file-preview-video]:!max-h-[320px]",
  "[&_.workspace-message-file-preview-video]:!w-auto",
  "[&_.workspace-message-file-preview-video]:!max-w-full",
  "[&_.workspace-message-file-placeholder__label]:min-w-0",
  "[&_.workspace-message-file-placeholder__label]:truncate",
  "[&_.workspace-message-file-placeholder[data-workspace-media-kind='image']_.workspace-message-file-placeholder__label]:px-2.5",
  "[&_.workspace-message-file-placeholder[data-workspace-media-kind='image']_.workspace-message-file-placeholder__label]:py-1.5",
  "[&_.workspace-message-mention]:inline",
  "[&_.workspace-message-mention]:cursor-pointer",
  "[&_.workspace-message-mention]:border-0",
  "[&_.workspace-message-mention]:bg-transparent",
  "[&_.workspace-message-mention]:p-0",
  "[&_.workspace-message-mention]:font-medium",
  "[&_.workspace-message-mention]:text-accent",
  "hover:[&_.workspace-message-mention]:opacity-90",
  "[&_.workspace-message-mention]:focus-visible:outline-none",
  "[&_.workspace-message-mention]:focus-visible:ring-2",
  "[&_.workspace-message-mention]:focus-visible:ring-accent-soft",
].join(" ");

function areWorkspaceMessageBodyPropsEqual(
  prev: WorkspaceMessageBodyProps,
  next: WorkspaceMessageBodyProps,
): boolean {
  return (
    prev.html === next.html &&
    prev.segments === next.segments &&
    prev.fileReferences === next.fileReferences &&
    prev.renderQuote === next.renderQuote &&
    prev.renderSecret === next.renderSecret &&
    prev.downloadOwnerKey === next.downloadOwnerKey &&
    prev.audioMessageUuid === next.audioMessageUuid &&
    prev.audioKeyUuid === next.audioKeyUuid &&
    prev.loadAudio === next.loadAudio &&
    prev.useInlineMeta === next.useInlineMeta &&
    prev.bodyRef === next.bodyRef &&
    prev.onBodyClick === next.onBodyClick &&
    prev.metadata.contentKind === next.metadata.contentKind &&
    prev.metadata.hasRichBlocks === next.metadata.hasRichBlocks &&
    prev.metadata.hasMentions === next.metadata.hasMentions &&
    prev.metadata.hasLinks === next.metadata.hasLinks &&
    prev.metadata.hasCodeBlocks === next.metadata.hasCodeBlocks &&
    prev.metadata.hasMedia === next.metadata.hasMedia &&
    prev.metadata.hasProtectedMedia === next.metadata.hasProtectedMedia &&
    prev.metadata.hasAttachments === next.metadata.hasAttachments &&
    prev.metadata.preferredMetaPlacement === next.metadata.preferredMetaPlacement &&
    prev.metadata.textPreview === next.metadata.textPreview
  );
}

const WorkspaceMessageHtmlSegment = React.memo(function WorkspaceMessageHtmlSegment({
  html,
}: {
  html: string;
}): React.ReactElement {
  const elementRef = useRef<HTMLDivElement | null>(null);
  const safeHtml = useMemo(() => sanitizeHtml(html), [html]);

  useLayoutEffect(() => {
    const element = elementRef.current;
    if (element != null && element.innerHTML !== safeHtml) {
      element.innerHTML = safeHtml;
    }
  }, [safeHtml]);

  return <div ref={elementRef} data-workspace-message-html-segment="true" />;
});

export const WorkspaceMessageBody: React.FC<WorkspaceMessageBodyProps> = React.memo(
  function WorkspaceMessageBody({
    html,
    segments,
    renderQuote,
    renderSecret,
    downloadOwnerKey,
    audioMessageUuid,
    audioKeyUuid,
    loadAudio,
    metadata,
    useInlineMeta,
    bodyRef,
    onBodyClick,
    fileReferences = EMPTY_FILE_REFERENCES,
  }): React.ReactElement {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const lastInjectedHtmlRef = useRef<string | null>(null);
    const lastInjectedElementRef = useRef<HTMLDivElement | null>(null);
    // Nodes injected through innerHTML are invisible to React, so switching to
    // segment rendering has to drop them by hand.
    const injectedNodesRef = useRef<ChildNode[]>([]);
    const [attachmentCards, setAttachmentCards] = useState<MountedAttachmentCard[]>([]);
    const [secrets, setSecrets] = useState<MountedSecret[]>([]);
    const className = `${BASE_BODY_CLASS_NAME} ${
      useInlineMeta ? "workspace-message-bubble-inline-text" : ""
    }`;
    const safeHtml = useMemo(() => sanitizeHtml(html), [html]);
    const hasStructuredSegments = segments != null;

    const setContainerRef = useCallback(
      (node: HTMLDivElement | null) => {
        containerRef.current = node;
        assignBodyRef(bodyRef, node);
      },
      [bodyRef],
    );

    useLayoutEffect(() => {
      const element = containerRef.current;
      if (element == null) {
        return;
      }
      if (hasStructuredSegments) {
        for (const node of injectedNodesRef.current) {
          node.remove();
        }
        injectedNodesRef.current = [];
        lastInjectedHtmlRef.current = null;
        lastInjectedElementRef.current = null;
        return;
      }

      const isSameHtml = lastInjectedHtmlRef.current === safeHtml;
      const isSameElement = lastInjectedElementRef.current === element;
      if (isSameHtml && isSameElement) {
        bodyLog.debug("render skip inject", {
          contentKind: metadata.contentKind,
          hasMedia: metadata.hasMedia,
          htmlLength: safeHtml.length,
        });
        return;
      }

      element.innerHTML = safeHtml;
      injectedNodesRef.current = [...element.childNodes];
      lastInjectedHtmlRef.current = safeHtml;
      lastInjectedElementRef.current = element;

      const imagePlaceholderCount = element.querySelectorAll(
        "[data-workspace-file='true'][data-workspace-media-kind='image']",
      ).length;

      bodyLog.debug("render inject html", {
        contentKind: metadata.contentKind,
        hasMedia: metadata.hasMedia,
        hasProtectedMedia: metadata.hasProtectedMedia,
        htmlLength: safeHtml.length,
        imagePlaceholderCount,
        replacedExistingDom: !isSameHtml,
      });
    }, [
      hasStructuredSegments,
      metadata.contentKind,
      metadata.hasMedia,
      metadata.hasProtectedMedia,
      safeHtml,
    ]);

    const audioQueue = useMemo(() => {
      if (loadAudio == null) return;
      const files = fileReferences.filter(
        (file) => file.kind === "attachment" && isAudioAttachment(file.name, file.contentType),
      );
      return {
        files,
        load: loadAudio,
        ownerKey: downloadOwnerKey,
        messageUuid: audioMessageUuid,
        keyUuid: audioKeyUuid,
      };
    }, [audioKeyUuid, audioMessageUuid, downloadOwnerKey, fileReferences, loadAudio]);

    useLayoutEffect(() => {
      const body = containerRef.current;
      if (body == null) return;

      const hosts = body.querySelectorAll<HTMLElement>(
        ".workspace-message-attachment-host[data-workspace-file-uuid][data-workspace-file-kind='attachment']",
      );
      const referencesByUuid = new Map<string, WorkspaceMessageFileReference>();
      for (const file of fileReferences) {
        if (file.kind === "attachment" && !referencesByUuid.has(file.fileUuid)) {
          referencesByUuid.set(file.fileUuid, file);
        }
      }
      const nextCards: MountedAttachmentCard[] = [];
      for (const host of hosts) {
        const fileUuid = host.dataset.workspaceFileUuid;
        const reference = fileUuid == null ? undefined : referencesByUuid.get(fileUuid);
        const audio = reference != null && audioQueue?.files.includes(reference) === true;
        // Audio has separate play, seek and download controls inside the host.
        host.toggleAttribute("data-workspace-audio-card", audio);
        const interactive = onBodyClick != null && !audio;
        host.classList.toggle("workspace-message-attachment-host--static", !interactive);
        // A completed desktop card already has its own focusable actions.
        if (interactive && host.querySelector("button") == null) {
          host.setAttribute("role", "button");
          host.setAttribute("tabindex", "0");
        } else {
          host.setAttribute("role", "group");
          host.removeAttribute("tabindex");
        }
        const showCard = reference != null;
        const fallback = host.querySelector<HTMLElement>(
          ".workspace-message-file-placeholder__label",
        );
        if (fallback != null) fallback.hidden = showCard;
        if (showCard && reference != null) nextCards.push({ host, reference, audio });
      }

      setAttachmentCards((previous) =>
        previous.length === nextCards.length &&
        previous.every(
          (card, index) =>
            card.host === nextCards[index]?.host &&
            card.reference === nextCards[index]?.reference &&
            card.audio === nextCards[index]?.audio,
        )
          ? previous
          : nextCards,
      );
    }, [audioQueue, fileReferences, hasStructuredSegments, onBodyClick, safeHtml, segments]);

    useLayoutEffect(() => {
      const body = containerRef.current;
      if (body == null) return;
      const next: MountedSecret[] = [];
      for (const host of body.querySelectorAll<HTMLElement>(
        ".workspace-message-secret-host[data-workspace-secret-urn]",
      )) {
        // Nested quotes and revealed fragments own their own hosts.
        if (host.closest("[data-message-body='true']") !== body) continue;
        const reference = parseWorkspaceSecretUrn(host.dataset.workspaceSecretUrn);
        const fallback = host.querySelector<HTMLElement>("[data-workspace-secret-fallback]");
        if (fallback != null) fallback.hidden = renderSecret != null && reference != null;
        if (renderSecret != null && reference != null) next.push({ host, reference });
      }
      setSecrets((previous) =>
        previous.length === next.length &&
        previous.every(
          (secret, index) =>
            secret.host === next[index]?.host &&
            secret.host.dataset.workspaceSecretUrn === next[index]?.host.dataset.workspaceSecretUrn,
        )
          ? previous
          : next,
      );
    }, [safeHtml, segments, renderSecret]);

    return (
      <div
        ref={setContainerRef}
        className={className}
        data-message-body="true"
        data-message-content-kind={metadata.contentKind}
        data-message-meta-preferred-placement={metadata.preferredMetaPlacement}
        onClickCapture={onBodyClick}
      >
        {segments?.map((segment, index) =>
          segment.kind === "html" ? (
            <WorkspaceMessageHtmlSegment key={`html:${index}`} html={segment.html} />
          ) : (
            <React.Fragment key={`quote:${segment.reference.messageUuid}:${index}`}>
              {renderQuote?.(segment, index)}
            </React.Fragment>
          ),
        )}
        {secrets.map(({ host, reference }, index) =>
          createPortal(renderSecret?.(reference), host, `secret:${index}:${reference.keyUuid}`),
        )}
        {attachmentCards.map(({ host, reference, audio }, index) =>
          createPortal(
            downloadOwnerKey != null || audio ? (
              <WorkspaceMessageAttachmentDownload
                reference={reference}
                host={host}
                ownerKey={downloadOwnerKey}
                audioQueue={audio ? audioQueue : undefined}
              />
            ) : (
              <AttachmentReadyCard
                fileName={reference.name ?? t("attachmentCard.unnamedFile")}
                contentType={reference.contentType}
                sizeBytes={reference.sizeBytes}
                appearance="embedded"
                role="presentation"
              />
            ),
            host,
            `${reference.fileUuid}:${index}`,
          ),
        )}
      </div>
    );
  },
  areWorkspaceMessageBodyPropsEqual,
);
