import type { WorkspaceMailInlineAttachmentDto } from "~/shared/api/mail-resource.types";
import { parseWorkspaceMessageFileHref } from "~/shared/lib/workspace-message-render/workspace-message-file-reference.lib";

const RASTER_TYPES = new Set(["image/avif", "image/gif", "image/jpeg", "image/png", "image/webp"]);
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
  references: readonly WorkspaceMailInlineAttachmentDto[],
  attachmentUrns: readonly string[],
): ReadonlyMap<string, string | undefined> {
  const attachmentIds = new Set(
    attachmentUrns.map((urn) => parseWorkspaceMessageFileHref(urn, "")?.fileUuid.toLowerCase()),
  );
  const files = new Map<string, string | undefined>();

  for (const { content_id, file_urn } of references) {
    const id = normalizeContentId(content_id);
    const fileUuid = parseWorkspaceMessageFileHref(file_urn, "")?.fileUuid.toLowerCase();
    if (id == null || fileUuid == null || !attachmentIds.has(fileUuid)) continue;

    // Conflicting Content-IDs cannot identify a unique attachment.
    files.set(id, !files.has(id) || files.get(id) === fileUuid ? fileUuid : undefined);
  }
  return files;
}

export function isMailInlineImageBlob(blob: Blob): boolean {
  return blob.size > 0 && RASTER_TYPES.has(blob.type);
}
