import { describe, expect, it } from "vitest";
import {
  calendarLinkDismissPathname,
  hasWorkspaceCalendarLinkQuery,
  parseWorkspaceCalendarLink,
  withoutWorkspaceCalendarLinkQuery,
} from "./workspace-calendar-link.lib";

const organizationId = "workspace.example.test";
const projectId = "1b4660ff-d505-414b-ab52-f185ed3acc96";
const eventId = "b96d21c0-6a1a-4bfc-a2ed-0c8b3275fefa";
const pathname = `/org/${organizationId}/calendar`;
const search = `?project=${projectId}&event=${eventId}`;

describe("Workspace Calendar links", () => {
  it("parses a scoped event and preserves separate WebView query options", () => {
    expect(
      parseWorkspaceCalendarLink(
        pathname,
        `?event=${eventId.toUpperCase()}&project=${projectId}&webview=1`,
      ),
    ).toEqual({ organizationId, projectId, eventId });
    expect(hasWorkspaceCalendarLinkQuery(search)).toBe(true);
    expect(withoutWorkspaceCalendarLinkQuery(`${search}&webview=1&mode=day`)).toBe(
      "?webview=1&mode=day",
    );
  });

  it.each([
    [`?event=${eventId}`],
    [`?project=${projectId}`],
    [`?project=bad&event=${eventId}`],
    [`?project=${projectId}&event=`],
    [`${search}&project=${projectId}`],
    [`${search}&event=${eventId}`],
  ])("detects malformed link intent without resolving %s", (malformed) => {
    expect(hasWorkspaceCalendarLinkQuery(malformed)).toBe(true);
    expect(parseWorkspaceCalendarLink(pathname, malformed)).toBeNull();
    expect(withoutWorkspaceCalendarLinkQuery(malformed)).toBe("");
  });

  it("requires a calendar route with an organization and ignores unrelated search options", () => {
    expect(parseWorkspaceCalendarLink("/calendar", search)).toBeNull();
    expect(parseWorkspaceCalendarLink(`/org/${organizationId}/mail`, search)).toBeNull();
    expect(parseWorkspaceCalendarLink(`${pathname}/event`, search)).toBeNull();
    expect(hasWorkspaceCalendarLinkQuery("?webview=1&mode=week")).toBe(false);
    expect(withoutWorkspaceCalendarLinkQuery("?webview=1&mode=week")).toBe("?webview=1&mode=week");
  });

  it("returns dismissal to the selected organization and preserves the WebView route prefix", () => {
    const activeOrganization = "active.example.test";
    expect(calendarLinkDismissPathname(pathname, activeOrganization)).toBe(
      `/org/${activeOrganization}/calendar`,
    );
    expect(calendarLinkDismissPathname(`/webview${pathname}`, activeOrganization)).toBe(
      `/webview/org/${activeOrganization}/calendar`,
    );
    expect(calendarLinkDismissPathname(pathname, organizationId)).toBe(pathname);
    expect(calendarLinkDismissPathname(pathname)).toBe(pathname);
    expect(calendarLinkDismissPathname("/calendar", activeOrganization)).toBe("/calendar");
  });
});
