import { useEffect, useRef } from "react";
import { openWorkspaceCallLink } from "~/applications/messenger/model/calls/workspace-call.model";
import { readMailExternalHref } from "../../model/messages/mail-message-text.lib";
import type { MailReaderImage } from "./mail-reader-html.lib";
import type { RefObject } from "react";

interface MailReaderHtmlProps {
  document: string;
  images: readonly MailReaderImage[];
  inlineImageUrls: ReadonlyMap<string, string | null>;
  title: string;
  frameRef: RefObject<HTMLIFrameElement | null>;
  onUnavailable: () => void;
}

const MAX_FRAME_HEIGHT = 16_384;
const failedImageSources = new WeakMap<HTMLImageElement, string>();

function connectFrame(frame: HTMLIFrameElement, canvas: HTMLElement): () => void {
  const view = canvas.ownerDocument.defaultView;
  const parent = frame.ownerDocument.defaultView;

  function openLink(event: MouseEvent | KeyboardEvent) {
    if (view == null || !(event.target instanceof view.Element)) return;
    const link = event.target.closest("a[data-mail-href]");
    const href = readMailExternalHref(link?.getAttribute("data-mail-href") ?? null);
    if (href == null) return;
    event.preventDefault();
    if (
      event.type !== "auxclick" &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey &&
      openWorkspaceCallLink(href)
    )
      return;
    parent?.open(href, "_blank", "noopener,noreferrer");
  }

  function onAuxClick(event: MouseEvent) {
    if (event.button === 1) openLink(event);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Enter" && !event.repeat) openLink(event);
  }

  function onImageError(event: Event) {
    if (view == null || !(event.target instanceof view.HTMLImageElement)) return;
    const url = event.target.getAttribute("src");
    if (url == null) return;
    failedImageSources.set(event.target, url);
    event.target.removeAttribute("src");
  }

  function resize() {
    const height = Math.min(MAX_FRAME_HEIGHT, Math.ceil(canvas.getBoundingClientRect().height));
    frame.style.height = `${height}px`;
    canvas.tabIndex =
      canvas.scrollWidth > canvas.clientWidth || height === MAX_FRAME_HEIGHT ? 0 : -1;
  }

  canvas.addEventListener("click", openLink);
  canvas.addEventListener("auxclick", onAuxClick);
  canvas.addEventListener("keydown", onKeyDown);
  canvas.addEventListener("error", onImageError, true);
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  return () => {
    observer.disconnect();
    canvas.removeEventListener("click", openLink);
    canvas.removeEventListener("auxclick", onAuxClick);
    canvas.removeEventListener("keydown", onKeyDown);
    canvas.removeEventListener("error", onImageError, true);
  };
}

function applyImageSources(
  canvas: HTMLElement,
  images: readonly MailReaderImage[],
  inlineImageUrls: ReadonlyMap<string, string | null>,
): void {
  for (const image of canvas.querySelectorAll<HTMLImageElement>("img[data-mail-image]")) {
    const source = images[Number(image.dataset.mailImage)];
    if (source == null) continue;
    const url = source.kind === "inline" ? inlineImageUrls.get(source.contentId) : source.url;
    if (source.kind === "inline") {
      image.nextElementSibling?.toggleAttribute("data-mail-pending", url === undefined);
    }
    if (url == null) {
      image.removeAttribute("src");
      continue;
    }
    if (url === image.getAttribute("src") || url === failedImageSources.get(image)) continue;
    failedImageSources.delete(image);
    image.setAttribute("src", url);
  }
}

export function MailReaderHtml({
  document,
  images,
  inlineImageUrls,
  title,
  frameRef,
  onUnavailable,
}: Readonly<MailReaderHtmlProps>) {
  const disconnect = useRef<() => void>(undefined);
  const connected = useRef<{ document: string; canvas: HTMLElement }>(undefined);
  useEffect(() => () => disconnect.current?.(), []);
  useEffect(() => {
    if (connected.current?.document === document) {
      applyImageSources(connected.current.canvas, images, inlineImageUrls);
    }
  }, [document, images, inlineImageUrls]);

  return (
    <iframe
      ref={frameRef}
      className="mail-reader-message__html"
      title={title}
      sandbox="allow-same-origin"
      referrerPolicy="no-referrer"
      srcDoc={document}
      onLoad={({ currentTarget: frame }) => {
        disconnect.current?.();
        const canvas = frame.contentDocument?.getElementById("mail-content");
        connected.current = undefined;
        if (canvas == null) {
          onUnavailable();
          return;
        }
        connected.current = { document, canvas };
        disconnect.current = connectFrame(frame, canvas);
        applyImageSources(canvas, images, inlineImageUrls);
      }}
    />
  );
}
