import { isWorkspaceUuid } from "./workspace-reference-urn.lib";

const prefix = "/public/calls/links/";

export function workspaceCallUrl(origin: string, id: string): string {
  return new URL(prefix + id, origin).href;
}

export function workspaceCallLinkId(href: string, origin: string): string | null {
  if (!href.includes(prefix)) return null;
  let url: URL;
  let base: URL;
  try {
    base = new URL(origin);
    url = new URL(href, base);
  } catch {
    return null;
  }
  if (
    url.origin !== base.origin ||
    url.username ||
    url.password ||
    !url.pathname.startsWith(prefix) ||
    !/^https?:$/.test(url.protocol)
  )
    return null;
  const id = url.pathname.slice(prefix.length).replace(/\/$/, "");
  return isWorkspaceUuid(id) ? id.toLowerCase() : null;
}
