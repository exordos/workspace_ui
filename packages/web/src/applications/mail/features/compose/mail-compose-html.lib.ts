import { sanitizeHtmlToFragment } from "~/shared/lib/html";

const FORMAT_ATTRIBUTE = "data-compose-format";
const FORMATTING_TAGS = new Set(["FONT", "S", "STRIKE", "U"]);
const REMOVED_CONTENT = "img, picture, audio, video, source, button, template";
const CONTENT_ATTRIBUTES = new Set(["datetime", "start", "value", "colspan", "rowspan", "title"]);
const COLOR = /^(?:#[\da-f]{3,8}|[a-z]+|rgba?\([\d.,\s]+\))$/i;
const ALLOWED_STYLES = {
  color: COLOR,
  "font-size": /^(?:\d{1,2}(?:\.\d+)?px|(?:x{1,3}-)?(?:small|large)|medium)$/,
  "font-style": /^(?:normal|italic|oblique)$/,
  "font-weight": /^(?:normal|bold|[1-9]00)$/,
  "text-align": /^(?:left|center|right|justify|start|end)$/,
  "text-decoration-line":
    /^(?:none|underline|line-through|underline line-through|line-through underline)$/,
};

interface DraftFormatting {
  tag?: string;
  color?: string;
  size?: string;
  styles: [property: string, value: string][];
}

function readFormatting(element: HTMLElement): DraftFormatting {
  const tag = FORMATTING_TAGS.has(element.tagName) ? element.tagName.toLowerCase() : undefined;
  const color = tag === "font" ? (element.getAttribute("color") ?? "").trim() : "";
  const size = tag === "font" ? (element.getAttribute("size") ?? "").trim() : "";
  const styles: DraftFormatting["styles"] = [];
  const style = element.style;
  for (const [property, pattern] of Object.entries(ALLOWED_STYLES)) {
    let value = style.getPropertyValue(property);
    if (property === "text-align") value ||= element.getAttribute("align")?.toLowerCase() ?? "";
    if (property === "text-decoration-line") value ||= style.textDecoration;
    if (pattern.test(value)) styles.push([property, value]);
  }

  // Chromium indents with a blockquote that has no quote border or padding.
  if (
    element.tagName === "BLOCKQUOTE" &&
    style.borderStyle === "none" &&
    style.padding === "0px" &&
    /^(?:0|[1-9]\d{0,2})px$/.test(style.marginLeft)
  ) {
    styles.push(["margin-left", style.marginLeft], ["border", "none"], ["padding", "0px"]);
  }

  return {
    tag,
    color: COLOR.test(color) ? color : undefined,
    size: /^[1-7]$/.test(size) ? size : undefined,
    styles,
  };
}

function restoreFormatting(placeholder: HTMLElement, format: DraftFormatting) {
  const element = format.tag ? document.createElement(format.tag) : placeholder;
  if (element !== placeholder) {
    element.append(...placeholder.childNodes);
    placeholder.replaceWith(element);
  }
  if (format.color) element.setAttribute("color", format.color);
  if (format.size) element.setAttribute("size", format.size);
  for (const [property, value] of format.styles) element.style.setProperty(property, value);
}

// Drop message-specific classes and resource attributes before calling the shared sanitizer.
function stripContentAttributes(element: Element) {
  for (const attribute of element.getAttributeNames()) {
    const link = attribute === "href" && element.tagName === "A";
    if (!link && !CONTENT_ATTRIBUTES.has(attribute)) element.removeAttribute(attribute);
  }
}

/** Keep native editor formatting through the shared sanitizer without passing arbitrary CSS. */
export function sanitizeComposeSeed(html: string): string {
  const template = document.createElement("template");
  template.innerHTML = html;
  template.content.querySelectorAll(REMOVED_CONTENT).forEach((element) => element.remove());
  const formats: DraftFormatting[] = [];

  for (const original of template.content.querySelectorAll("*")) {
    const format = original instanceof HTMLElement ? readFormatting(original) : undefined;
    stripContentAttributes(original);
    if (!format || (!format.tag && !format.styles.length)) continue;

    const placeholder = format.tag ? document.createElement("span") : original;
    if (placeholder !== original) {
      placeholder.append(...original.childNodes);
      original.replaceWith(placeholder);
    }
    placeholder.setAttribute(FORMAT_ATTRIBUTE, String(formats.length));
    formats.push(format);
  }

  const sanitized = sanitizeHtmlToFragment(template.innerHTML);
  if (!sanitized) return "";

  for (const placeholder of sanitized.querySelectorAll<HTMLElement>(`[${FORMAT_ATTRIBUTE}]`)) {
    const format = formats[Number(placeholder.getAttribute(FORMAT_ATTRIBUTE))];
    placeholder.removeAttribute(FORMAT_ATTRIBUTE);
    if (format) restoreFormatting(placeholder, format);
  }

  template.content.replaceChildren(sanitized);
  return template.innerHTML;
}
