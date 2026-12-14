import DOMPurify from "dompurify";
import { readMailExternalHref } from "../../model/messages/mail-message-text.lib";
import { readMailInlineImageContentId } from "./mail-reader-inline-images.lib";

const mailSanitizer = DOMPurify();

const HTML_TAGS = [
  "a",
  "address",
  "b",
  "blockquote",
  "br",
  "caption",
  "center",
  "code",
  "col",
  "colgroup",
  "dd",
  "del",
  "div",
  "dl",
  "dt",
  "em",
  "font",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "i",
  "img",
  "li",
  "ol",
  "p",
  "pre",
  "s",
  "small",
  "span",
  "strong",
  "style",
  "sub",
  "sup",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "u",
  "ul",
];
const HTML_ATTRIBUTES = [
  "align",
  "alt",
  "bgcolor",
  "border",
  "cellpadding",
  "cellspacing",
  "class",
  "color",
  "colspan",
  "dir",
  "face",
  "height",
  "href",
  "lang",
  "media",
  "rowspan",
  "scope",
  "span",
  "src",
  "start",
  "style",
  "text",
  "title",
  "type",
  "valign",
  "width",
];
const CONTENT_CSS = [
  "background-color",
  "border",
  "border-top",
  "border-right",
  "border-bottom",
  "border-left",
  "border-collapse",
  "border-radius",
  "border-spacing",
  "box-sizing",
  "color",
  "display",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "width",
  "max-width",
  "letter-spacing",
  "line-height",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "text-align",
  "text-decoration",
  "text-indent",
  "vertical-align",
  "white-space",
];
const BODY_CSS = [
  "background-color",
  "color",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "line-height",
  "text-align",
];
const ALLOWED_DISPLAY = new Set([
  "block",
  "inline",
  "inline-block",
  "none",
  "table",
  "table-cell",
  "table-row",
  "table-row-group",
]);
const DISALLOWED_CSS_VALUE = /\d(?:[dls]?v|cq)(?:min|max|[bhiw])\b|(?:attr|env|url|var)\(/i;
const COMPOUND_SELECTOR = /^(?:[a-z][\w-]*|\.[-_a-z][\w-]*)(?:\.[-_a-z][\w-]*)*$/i;
const WIDTH_MEDIA_FEATURE = /^\((?:min-|max-)?width:\s*(?:0|\d+(?:\.\d+)?(?:px|em|rem))\)$/i;
const MAIL_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
const MAX_IMAGE_DIMENSION = 4096;

export type MailReaderImage =
  { kind: "external"; url: string } | { kind: "inline"; contentId: string };

interface PreparedMailDocument {
  document: string;
  documentWithExternalImages?: () => string;
  images: readonly MailReaderImage[];
  inlineImageIds: readonly string[];
}
const DOCUMENT_STYLES = `
  html { color-scheme: light; }
  body { margin: 0; font: 14px/1.4 system-ui, sans-serif; }
  #mail-content {
    display: flow-root;
    box-sizing: border-box;
    overflow: auto;
    overflow-wrap: anywhere;
    padding: 8px;
    background: white;
    color: #1b1b1b;
  }
  #mail-content > :first-child { margin-block-start: 0; }
  #mail-content > :last-child { margin-block-end: 0; }
  table, pre { max-width: 100% !important; }
  pre { white-space: pre-wrap; }
  a[role="link"] { color: inherit; text-decoration: underline; cursor: pointer; }
  a[role="link"]:focus-visible { outline: 2px solid currentColor; }
  #mail-content img[data-mail-image] { max-width: 100% !important; height: auto !important; }
  #mail-content img[data-mail-image]:not([src]),
  #mail-content img[data-mail-image][src] + [data-mail-image-fallback] { display: none !important; }
  #mail-content [data-mail-pending] {
    background: color-mix(in srgb, currentColor 9%, transparent);
    border-radius: 4px;
    min-height: 1.5em;
    min-width: min(6em, 100%);
    overflow: hidden;
    text-indent: -9999px;
    white-space: nowrap;
  }
  [data-mail-image-fallback] { display: inline-block; max-width: 100%; vertical-align: middle; }
`;

function copyAllowedStyle(
  input: CSSStyleDeclaration,
  output: CSSStyleDeclaration,
  properties: readonly string[],
): void {
  for (const property of properties) {
    const value = input.getPropertyValue(property);
    // Prevent declarations from feeding the frame height back into layout or loading resources.
    if (
      value &&
      !DISALLOWED_CSS_VALUE.test(value) &&
      (property !== "display" || ALLOWED_DISPLAY.has(value))
    ) {
      output.setProperty(property, value, input.getPropertyPriority(property));
    }
  }
}

function isWidthMedia(mediaText: string): boolean {
  const conditions = mediaText.toLowerCase().replaceAll(/\s+/g, " ").split(" and ");
  if (/^(?:all|(?:only )?screen)$/i.test(conditions[0] ?? "")) conditions.shift();
  return (
    conditions.length > 0 && conditions.every((condition) => WIDTH_MEDIA_FEATURE.test(condition))
  );
}

function scopeStyleRule(rule: CSSStyleRule, declaration: CSSStyleDeclaration): string {
  const selectors = rule.selectorText.split(",").map((selector) => selector.trim());
  const scopedSelectors = selectors
    .filter(
      (selector) =>
        selector.includes(".") &&
        selector
          .replaceAll(/[>+~]/g, " ")
          .split(/\s+/)
          .every((part) => COMPOUND_SELECTOR.test(part)),
    )
    // Match message ancestors but only style descendants of the content canvas.
    .map((selector) => `${selector}:where(#mail-content *)`);

  if (scopedSelectors.length === 0) return "";
  declaration.cssText = "";
  copyAllowedStyle(rule.style, declaration, CONTENT_CSS);
  return declaration.length > 0 ? `${scopedSelectors.join(", ")} { ${declaration.cssText} }` : "";
}

function readStyleRules(
  rules: CSSRuleList,
  declaration: CSSStyleDeclaration,
  allowMedia = true,
): string {
  const stylesheet: string[] = [];
  for (const rule of rules) {
    if (rule instanceof CSSStyleRule) {
      stylesheet.push(scopeStyleRule(rule, declaration));
    } else if (allowMedia && rule instanceof CSSMediaRule && isWidthMedia(rule.media.mediaText)) {
      const scopedRules = readStyleRules(rule.cssRules, declaration, false);
      if (scopedRules) stylesheet.push(`@media ${rule.media.mediaText} { ${scopedRules} }`);
    }
  }
  return stylesheet.filter(Boolean).join("\n");
}

function readAuthorStyles(fragment: DocumentFragment, declaration: CSSStyleDeclaration): string {
  const canParse =
    typeof CSSStyleSheet !== "undefined" &&
    typeof CSSStyleSheet.prototype.replaceSync === "function";
  const stylesheet: string[] = [];
  for (const source of fragment.querySelectorAll("style")) {
    source.remove();

    const type = source.getAttribute("type")?.trim().toLowerCase();
    if (!canParse || (type && type !== "text/css")) continue;
    const media = source.media.trim();
    const hasWidthCondition = isWidthMedia(media);
    if (media && !hasWidthCondition && !/^(?:all|screen)$/i.test(media)) continue;

    // Parse in a fresh sheet that never joins a document. The browser ignores @import here.
    const parsed = new CSSStyleSheet();
    parsed.replaceSync(source.textContent);
    const rules = readStyleRules(parsed.cssRules, declaration);
    if (rules) stylesheet.push(media ? `@media ${media} { ${rules} }` : rules);
  }

  // Keep string-valued declarations inside the generated HTML raw-text element.
  return stylesheet.join("\n").replaceAll("<", "\\3c ");
}

function readExternalImageUrl(source: string): string | undefined {
  if (!/^https:\/\//i.test(source.trim()) || source.includes("\\")) return;
  try {
    const url = new URL(source);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return;

    const host = url.hostname.replace(/\.$/, "");
    const workspaceHost = globalThis.location?.hostname.replace(/\.$/, "");
    // HTTPS is not enough to distinguish a public website from localhost or a private literal.
    if (host === workspaceHost || /^(?:[\d.]+|\[.*\])$/.test(host)) return;
    if (!host.includes(".") || /\.(?:localhost|local|internal|lan|home|localdomain)$/.test(host))
      return;
    return url.href;
  } catch {
    return;
  }
}

function readImageDimension(value: string | null): number | undefined {
  if (value == null || !/^\d+$/.test(value)) return;
  const dimension = Number(value);
  if (dimension > 0 && dimension <= MAX_IMAGE_DIMENSION) return dimension;
}

function normalizeImage(
  image: HTMLImageElement,
  images: MailReaderImage[],
  fallbackLabel: string,
  includeInlineImages: boolean,
): void {
  const source = image.getAttribute("src") ?? "";
  const contentId = includeInlineImages ? readMailInlineImageContentId(source) : undefined;
  const url = readExternalImageUrl(source);
  image.removeAttribute("src");
  if (contentId == null && url == null) {
    image.replaceWith(image.alt);
    return;
  }

  const width = readImageDimension(image.getAttribute("width"));
  const height = readImageDimension(image.getAttribute("height"));
  image.removeAttribute("width");
  image.removeAttribute("height");
  if (width != null) image.width = width;
  if (height != null) image.height = height;

  const fallback = image.ownerDocument.createElement("span");
  fallback.dataset.mailImageFallback = "";
  if (contentId != null) fallback.dataset.mailPending = "";
  fallback.textContent = image.alt || fallbackLabel;
  if (width != null) fallback.style.width = `${width}px`;
  if (width != null && height != null) fallback.style.aspectRatio = `${width} / ${height}`;
  image.after(fallback);
  image.dataset.mailImage = String(images.length);
  image.referrerPolicy = "no-referrer";
  if (contentId != null) images.push({ kind: "inline", contentId });
  else if (url != null) images.push({ kind: "external", url });
}

function normalizeContent(
  body: HTMLElement,
  scratchStyle: CSSStyleDeclaration,
  fallbackLabel: string,
  includeInlineImages: boolean,
): MailReaderImage[] {
  for (const element of body.querySelectorAll<HTMLElement>("[style]")) {
    scratchStyle.cssText = element.style.cssText;
    element.removeAttribute("style");
    copyAllowedStyle(scratchStyle, element.style, CONTENT_CSS);
  }
  const images: MailReaderImage[] = [];
  for (const image of body.querySelectorAll("img")) {
    normalizeImage(image, images, fallbackLabel, includeInlineImages);
  }
  for (const element of body.querySelectorAll("[src], [height]:not(img)")) {
    element.removeAttribute("src");
    element.removeAttribute("height");
  }
  for (const anchor of body.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    const href = readMailExternalHref(anchor.getAttribute("href"));
    anchor.removeAttribute("href");
    if (href == null) continue;

    // The viewer opens these links. The frame has no navigation target.
    anchor.dataset.mailHref = href;
    anchor.role = "link";
    anchor.tabIndex = 0;
    anchor.title = href;
  }
  return images;
}

export function prepareMailReaderHtml(
  html: string,
  { fallbackLabel = "", includeInlineImages = false } = {},
): PreparedMailDocument | { imagesOnly: true } | undefined {
  if (!mailSanitizer.isSupported || html.trim() === "") return;

  // Read body colors and styles from a detached document. The source head is never mounted.
  // eslint-disable-next-line sonarjs/dompurify-unsafe-config
  const fragment = mailSanitizer.sanitize(html, {
    ALLOWED_TAGS: HTML_TAGS,
    ALLOWED_ATTR: HTML_ATTRIBUTES,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    WHOLE_DOCUMENT: true,
    RETURN_DOM_FRAGMENT: true,
  });
  if (fragment == null) return;
  const sourceBody = fragment.querySelector("body");
  if (sourceBody == null) return;

  const ownerDocument = sourceBody.ownerDocument;
  const canvas = ownerDocument.createElement("main");
  const scratchStyle = ownerDocument.createElement("span").style;
  canvas.id = "mail-content";
  canvas.dir = sourceBody.dir || "auto";
  canvas.lang = sourceBody.lang;
  canvas.style.backgroundColor = sourceBody.getAttribute("bgcolor") ?? "";
  canvas.style.color = sourceBody.getAttribute("text") ?? "";
  copyAllowedStyle(sourceBody.style, canvas.style, BODY_CSS);
  const authorStyles = readAuthorStyles(fragment, scratchStyle);
  const hasImages = sourceBody.querySelector("img") != null;
  const images = normalizeContent(sourceBody, scratchStyle, fallbackLabel, includeInlineImages);
  if (
    images.length === 0 &&
    sourceBody.textContent?.trim() === "" &&
    !sourceBody.querySelector("hr")
  ) {
    return hasImages ? { imagesOnly: true } : undefined;
  }
  while (sourceBody.firstChild != null) canvas.appendChild(sourceBody.firstChild);

  const frameBody = ownerDocument.createElement("body");
  frameBody.className = sourceBody.className;
  frameBody.append(canvas);
  const markup = frameBody.outerHTML;
  const inlineImageIds = images.flatMap((image) =>
    image.kind === "inline" ? [image.contentId] : [],
  );
  const imageOrigins = new Set(
    images.flatMap((image) => (image.kind === "external" ? [new URL(image.url).origin] : [])),
  );
  const buildDocument = (allowExternalImages: boolean) => {
    const imageSources = inlineImageIds.length > 0 ? ["blob:"] : [];
    if (allowExternalImages) {
      for (const origin of imageOrigins) imageSources.push(origin);
    }
    const csp =
      imageSources.length > 0 ? `${MAIL_CSP}; img-src ${imageSources.join(" ")}` : MAIL_CSP;
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="referrer" content="no-referrer"><style>${DOCUMENT_STYLES}${authorStyles}</style></head>${markup}</html>`;
  };
  return {
    document: buildDocument(false),
    documentWithExternalImages: imageOrigins.size > 0 ? () => buildDocument(true) : undefined,
    images,
    inlineImageIds,
  };
}
