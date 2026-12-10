import type { MailPreset } from "./mail-connect-dialog.ui";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isEndpoint(value: unknown): value is MailPreset["imap"] {
  return (
    isRecord(value) &&
    (value.host === undefined ||
      (typeof value.host === "string" && value.host.trim().length > 0)) &&
    typeof value.port === "number" &&
    Number.isInteger(value.port) &&
    value.port >= 1 &&
    value.port <= 65535 &&
    (value.tls === "implicit" || value.tls === "starttls")
  );
}

function isPreset(value: unknown): value is MailPreset {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    value.id.trim().length > 0 &&
    typeof value.name === "string" &&
    value.name.trim().length > 0 &&
    (value.serverHost === undefined || typeof value.serverHost === "string") &&
    isEndpoint(value.imap) &&
    isEndpoint(value.smtp)
  );
}

export function parseMailPresets(raw: string): readonly MailPreset[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter(isPreset) : [];
  } catch {
    return [];
  }
}
