import { expect, it } from "vitest";
import { workspaceCallLinkId, workspaceCallUrl } from "./workspace-call-link.lib";

const origin = "https://workspace.example:8443";
const id = "01000000-0000-4000-8000-000000000001";
const href = workspaceCallUrl(origin, id);

it("recognizes only an exact call route on the selected server", () => {
  expect(workspaceCallLinkId(href, origin)).toBe(id);
  expect(workspaceCallLinkId(new URL(href).pathname + "/", origin)).toBe(id);
  for (const value of [
    href + "/actions/join",
    href.replace(":8443", ""),
    href.replace("https:", "http:"),
    href.replace("workspace.", "other."),
    href.replace("//", "//person@"),
    href.replace("/public/", "/"),
    href.replace(id, "invalid"),
    "data:text/plain,foo",
  ])
    expect(workspaceCallLinkId(value, origin)).toBeNull();
});
