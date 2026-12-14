import { parseWorkspaceMessageFileHref } from "~/shared/lib/workspace-message-render/workspace-message-file-reference.lib";

const PRINTABLE_CONTENT_ID = /^[\x21-\x3b\x3d\x3f-\x7e]+$/;

function normalizeContentId(value: string): string | undefined {
  const trimmed = value.trim();
  const id = trimmed.startsWith("<") && trimmed.endsWith(">") ? trimmed.slice(1, -1) : trimmed;
  return PRINTABLE_CONTENT_ID.test(id) ? id : undefined;
}

export function readMailInlineImageContentId(src: string): string | undefined {
  const source = src.trim();
  if (!/^cid:/i.test(source)) return;
  try {
    return normalizeContentId(decodeURIComponent(source.slice(4)));
  } catch {
    return;
  }
}

export function getMailInlineImageFiles(
  references: unknown,
  attachmentUrns: readonly string[],
): ReadonlyMap<string, string | undefined> {
  const files = new Map<string, string | undefined>();
  if (references == null || typeof references !== "object" || Array.isArray(references)) {
    return files;
  }
  const attachmentIds = new Set(
    attachmentUrns.map((urn) => parseWorkspaceMessageFileHref(urn, "")?.fileUuid.toLowerCase()),
  );
  const entries: [string, unknown][] = Object.entries(references);

  for (const [contentId, fileUrn] of entries) {
    if (typeof fileUrn !== "string" || !/^urn:file:/i.test(fileUrn)) continue;
    const id = normalizeContentId(contentId);
    const fileUuid = parseWorkspaceMessageFileHref(fileUrn, "")?.fileUuid.toLowerCase();
    if (id == null || fileUuid == null || !attachmentIds.has(fileUuid)) continue;

    // Conflicting Content-IDs cannot identify a unique attachment.
    files.set(id, !files.has(id) || files.get(id) === fileUuid ? fileUuid : undefined);
  }
  return files;
}

const RASTER_TYPES = new Set(["image/avif", "image/gif", "image/jpeg", "image/png", "image/webp"]);

export function isInlineRaster(blob: Blob): boolean {
  return blob.size > 0 && RASTER_TYPES.has(blob.type);
}
