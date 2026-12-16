const TEXT_LAYOUT_PROPERTIES = [
  "direction",
  "font-family",
  "font-feature-settings",
  "font-kerning",
  "font-size",
  "font-stretch",
  "font-style",
  "font-variant",
  "font-weight",
  "letter-spacing",
  "line-height",
  "overflow-wrap",
  "padding-bottom",
  "padding-left",
  "padding-right",
  "padding-top",
  "tab-size",
  "text-align",
  "text-indent",
  "text-transform",
  "white-space",
  "word-break",
  "word-spacing",
] as const;

export function createTextareaMirror(textarea: HTMLTextAreaElement): HTMLDivElement {
  const document = textarea.ownerDocument;
  const mirror = document.createElement("div");
  mirror.setAttribute("aria-hidden", "true");
  Object.assign(mirror.style, {
    position: "fixed",
    boxSizing: "border-box",
    margin: "0",
    border: "0",
    overflow: "hidden",
    opacity: "0",
    pointerEvents: "none",
    zIndex: "2147483647",
  });
  document.body.append(mirror);
  return mirror;
}

export function getTextareaClientBounds(textarea: HTMLTextAreaElement): DOMRectReadOnly {
  const bounds = textarea.getBoundingClientRect();
  return new DOMRectReadOnly(
    bounds.left + textarea.clientLeft,
    bounds.top + textarea.clientTop,
    textarea.clientWidth,
    textarea.clientHeight,
  );
}

export function syncTextareaMirror(
  mirror: HTMLDivElement,
  textarea: HTMLTextAreaElement,
  bounds: DOMRectReadOnly,
): CSSStyleDeclaration {
  const styles = textarea.ownerDocument.defaultView?.getComputedStyle(textarea);
  if (styles == null) return mirror.style;

  for (const property of TEXT_LAYOUT_PROPERTIES) {
    mirror.style.setProperty(property, styles.getPropertyValue(property));
  }
  Object.assign(mirror.style, {
    left: `${bounds.left}px`,
    top: `${bounds.top}px`,
    width: `${bounds.width}px`,
    height: `${bounds.height}px`,
  });
  // Keep the last empty line measurable when the value ends with a newline.
  const content = `${textarea.value}\u200b`;
  if (mirror.textContent !== content) mirror.textContent = content;
  mirror.scrollTop = textarea.scrollTop;
  mirror.scrollLeft = textarea.scrollLeft;
  return styles;
}
