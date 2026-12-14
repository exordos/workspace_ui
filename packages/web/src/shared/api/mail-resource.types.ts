import { isWorkspaceUuid } from "~/shared/lib/workspace-reference-urn.lib";

const DELIVERY_STATUSES = ["draft", "failed", "queued", "received", "sent"] as const;
const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const SQL_UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{6}$/;

export interface WorkspaceMailFolderDto {
  uuid: string;
  external_account_uuid?: string | null;
  name: string;
  kind: "inbox" | "sent" | "drafts" | "trash" | "spam" | "archive" | "custom";
  unread_count: number;
  created_at?: string;
}

export interface WorkspaceMailInlineAttachmentDto {
  content_id: string;
  file_urn: string;
}

export interface WorkspaceMailMessageDto {
  uuid: string;
  project_id: string;
  folder_uuid: string;
  external_account_uuid?: string | null;
  created_at: string;
  updated_at: string;
  sent_at?: string | null;
  from_address: string;
  to_addresses: string[];
  cc_addresses: string[];
  bcc_addresses: string[];
  reply_to_uuid?: string | null;
  subject: string;
  payload: { kind: "multipart"; parts: { kind: "text" | "html"; content: string }[] };
  attachment_urns: string[];
  inline_attachments?: readonly WorkspaceMailInlineAttachmentDto[];
  read: boolean;
  starred: boolean;
  draft: boolean;
  delivery_status: (typeof DELIVERY_STATUSES)[number];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

export function normalizeSentAt(value: unknown): unknown {
  if (
    !isRecord(value) ||
    typeof value.sent_at !== "string" ||
    !SQL_UTC_TIMESTAMP.test(value.sent_at)
  ) {
    return value;
  }
  // The backend can serialize sent_at as a UTC SQL timestamp.
  return { ...value, sent_at: `${value.sent_at.replace(" ", "T")}Z` };
}

function isUtcTimestamp(value: unknown): value is string {
  return (
    typeof value === "string" && UTC_TIMESTAMP.test(value) && Number.isFinite(Date.parse(value))
  );
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isFileUrn(value: unknown): boolean {
  return (
    typeof value === "string" && isWorkspaceUuid(/^urn:file:([^?]+)(?:\?.*)?$/i.exec(value)?.[1])
  );
}

function isMailInlineAttachment(value: unknown): value is WorkspaceMailInlineAttachmentDto {
  return (
    isRecord(value) &&
    typeof value.content_id === "string" &&
    value.content_id.trim() !== "" &&
    isFileUrn(value.file_urn)
  );
}

function isMailPayload(value: unknown): value is WorkspaceMailMessageDto["payload"] {
  return (
    isRecord(value) &&
    value.kind === "multipart" &&
    Array.isArray(value.parts) &&
    value.parts.every(
      (part) =>
        isRecord(part) &&
        (part.kind === "text" || part.kind === "html") &&
        typeof part.content === "string",
    )
  );
}

export function isMailMessage(value: unknown): value is WorkspaceMailMessageDto {
  return (
    isRecord(value) &&
    isWorkspaceUuid(value.uuid) &&
    isWorkspaceUuid(value.project_id) &&
    isWorkspaceUuid(value.folder_uuid) &&
    (value.external_account_uuid == null || isWorkspaceUuid(value.external_account_uuid)) &&
    isUtcTimestamp(value.created_at) &&
    isUtcTimestamp(value.updated_at) &&
    (value.sent_at == null || isUtcTimestamp(value.sent_at)) &&
    typeof value.from_address === "string" &&
    isStringList(value.to_addresses) &&
    isStringList(value.cc_addresses) &&
    isStringList(value.bcc_addresses) &&
    (value.reply_to_uuid == null || isWorkspaceUuid(value.reply_to_uuid)) &&
    typeof value.subject === "string" &&
    isMailPayload(value.payload) &&
    Array.isArray(value.attachment_urns) &&
    value.attachment_urns.every(isFileUrn) &&
    (value.inline_attachments === undefined ||
      (Array.isArray(value.inline_attachments) &&
        value.inline_attachments.every(isMailInlineAttachment))) &&
    typeof value.read === "boolean" &&
    typeof value.starred === "boolean" &&
    typeof value.draft === "boolean" &&
    DELIVERY_STATUSES.some((status) => status === value.delivery_status)
  );
}

export function isMailFolder(value: unknown): value is WorkspaceMailFolderDto {
  return (
    isRecord(value) &&
    isWorkspaceUuid(value.uuid) &&
    (value.external_account_uuid == null || isWorkspaceUuid(value.external_account_uuid)) &&
    (value.created_at === undefined || isUtcTimestamp(value.created_at)) &&
    typeof value.name === "string" &&
    value.name.length > 0 &&
    (value.kind === "inbox" ||
      value.kind === "sent" ||
      value.kind === "drafts" ||
      value.kind === "trash" ||
      value.kind === "spam" ||
      value.kind === "archive" ||
      value.kind === "custom") &&
    typeof value.unread_count === "number" &&
    Number.isInteger(value.unread_count) &&
    value.unread_count >= 0
  );
}
