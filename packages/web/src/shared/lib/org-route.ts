import { isWorkspaceUuid } from "~/shared/lib/workspace-reference-urn.lib";

/**
 * Organization-scoped routing helpers.
 *
 * Builds deterministic `/org/:orgId` segments from the Workspace organization origin.
 * Helpers prefix or replace `/org/:orgId` in internal routes while preserving query/hash.
 */

const ORG_PATH_PREFIX = "/org/";
const PUBLIC_ROUTE_PREFIXES = ["/login", "/public"] as const;
type OrgRouteIdResolver = (() => string | null) | null;
let currentOrgRouteIdResolver: OrgRouteIdResolver = null;

interface SplitPathResult {
  pathname: string;
  suffix: string;
}

export interface OrgRouteMatch {
  orgId: string | null;
  scopedPathname: string;
}

function normalizePathname(pathname: string): string {
  const trimmed = pathname.trim();
  if (trimmed.length === 0) return "/";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function splitPath(path: string): SplitPathResult {
  const normalizedPath = normalizePathname(path);
  const match = /^([^?#]*)(.*)$/.exec(normalizedPath);
  if (!match) return { pathname: "/", suffix: "" };
  return {
    pathname: normalizePathname(match[1] ?? "/"),
    suffix: match[2] ?? "",
  };
}

function normalizeOrgId(orgId: string): string {
  const trimmed = orgId.trim();
  if (trimmed.length === 0) return "org";
  return encodeURIComponent(trimmed);
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function buildOrgRouteIdFromOrigin(origin: string): string {
  const trimmedOrigin = origin.trim();
  if (trimmedOrigin.length === 0) return "org";

  try {
    const withProtocol = /^https?:\/\//i.test(trimmedOrigin)
      ? trimmedOrigin
      : `https://${trimmedOrigin}`;
    const parsed = new URL(withProtocol);
    const host = parsed.hostname.toLowerCase();
    const portSuffix = parsed.port.length > 0 ? `-${parsed.port}` : "";
    const normalized = `${host}${portSuffix}`
      .replace(/[^a-z0-9.-]/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "");
    return normalized.length > 0 ? normalized : "org";
  } catch {
    const fallback = trimmedOrigin
      .toLowerCase()
      .replace(/[^a-z0-9.-]/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "");
    return fallback.length > 0 ? fallback : "org";
  }
}

export function extractOrgRouteFromPathname(pathname: string): OrgRouteMatch {
  const normalizedPathname = normalizePathname(pathname);
  const match = /^\/org\/([^/]+)(?:\/(.*))?$/.exec(normalizedPathname);
  if (!match) {
    return { orgId: null, scopedPathname: normalizedPathname };
  }

  const rawOrgId = match[1] ?? "";
  const decodedOrgId = rawOrgId.length > 0 ? safeDecodeURIComponent(rawOrgId) : null;
  const scopedTail = match[2];
  return {
    orgId: decodedOrgId,
    scopedPathname: scopedTail == null || scopedTail.length === 0 ? "/" : `/${scopedTail}`,
  };
}

// Telemetry can see an encoded URL in a request, a breadcrumb or a referrer.
export function containsCallInvite(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const decoded = value.replace(/%(?:25)*([a-f\d]{2})/gi, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
  return /\/calls\/links\/[^/?#\s]/i.test(decoded);
}

export function isCallLinkPath(path: string): boolean {
  const match = /^\/public\/calls\/links\/([^/]+)\/?$/.exec(path);
  return isWorkspaceUuid(match?.[1]);
}

export function isOrgRoutePublicPath(pathname: string): boolean {
  const { scopedPathname } = extractOrgRouteFromPathname(pathname);
  return PUBLIC_ROUTE_PREFIXES.some(
    (prefix) => scopedPathname === prefix || scopedPathname.startsWith(`${prefix}/`),
  );
}

export function withOrgRoutePrefix(path: string, orgId: string): string {
  const { pathname, suffix } = splitPath(path);
  if (isOrgRoutePublicPath(pathname)) return `${pathname}${suffix}`;

  const normalizedOrgId = normalizeOrgId(orgId);
  const { scopedPathname } = extractOrgRouteFromPathname(pathname);
  if (scopedPathname === "/") {
    return `/org/${normalizedOrgId}${suffix}`;
  }
  return `${ORG_PATH_PREFIX}${normalizedOrgId}${scopedPathname}${suffix}`;
}

export function replaceOrgRouteInPath(path: string, orgId: string): string {
  return withOrgRoutePrefix(path, orgId);
}

export function setCurrentOrgRouteIdResolver(resolver: OrgRouteIdResolver): void {
  currentOrgRouteIdResolver = resolver;
}

export function withCurrentOrgRoute(path: string): string {
  const { pathname } = splitPath(path);
  const pathMatch = extractOrgRouteFromPathname(pathname);
  if (pathMatch.orgId != null) {
    return path;
  }
  const resolvedOrgId = currentOrgRouteIdResolver?.();
  if (resolvedOrgId == null || resolvedOrgId.trim().length === 0) return path;
  return withOrgRoutePrefix(path, resolvedOrgId);
}
