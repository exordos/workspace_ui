import { afterEach, describe, expect, it } from "vitest";
import {
  buildOrgRouteIdFromOrigin,
  extractOrgRouteFromPathname,
  isOrgRoutePublicPath,
  isCallLinkPath,
  replaceOrgRouteInPath,
  setCurrentOrgRouteIdResolver,
  withCurrentOrgRoute,
  withOrgRoutePrefix,
} from "./org-route";

afterEach(() => {
  window.history.replaceState({}, "", "/");
  setCurrentOrgRouteIdResolver(null);
});

describe("org-route", () => {
  it("builds stable org route id from origin host", () => {
    expect(buildOrgRouteIdFromOrigin("https://chat.example.com")).toBe("chat.example.com");
  });

  it("includes port in org route id when present", () => {
    expect(buildOrgRouteIdFromOrigin("https://localhost:9991")).toBe("localhost-9991");
  });

  it("extracts org route id and scoped pathname", () => {
    expect(extractOrgRouteFromPathname("/org/chat.example.com/stream/10-general")).toEqual({
      orgId: "chat.example.com",
      scopedPathname: "/stream/10-general",
    });
  });

  it("returns scoped root when pathname has only org prefix", () => {
    expect(extractOrgRouteFromPathname("/org/chat.example.com")).toEqual({
      orgId: "chat.example.com",
      scopedPathname: "/",
    });
  });

  it("does not throw for malformed encoded org ids", () => {
    expect(extractOrgRouteFromPathname("/org/%E0%A4%A/stream/10-general")).toEqual({
      orgId: "%E0%A4%A",
      scopedPathname: "/stream/10-general",
    });
  });

  it("prefixes path with org route id and keeps query/hash", () => {
    expect(withOrgRoutePrefix("/dm/42?msg=17#x", "chat.example.com")).toBe(
      "/org/chat.example.com/dm/42?msg=17#x",
    );
  });

  it("replaces existing org route id in path", () => {
    expect(
      replaceOrgRouteInPath("/org/a.example.com/stream/10-general?msg=3", "b.example.com"),
    ).toBe("/org/b.example.com/stream/10-general?msg=3");
  });

  it("detects login as a public route", () => {
    expect(isOrgRoutePublicPath("/login")).toBe(true);
    expect(isOrgRoutePublicPath("/stream/10-general")).toBe(false);
  });

  it("uses configured current org resolver when available", () => {
    setCurrentOrgRouteIdResolver(() => "chat.example.com");
    expect(withCurrentOrgRoute("/stream/10-general")).toBe(
      "/org/chat.example.com/stream/10-general",
    );
  });
});

it("keeps a reusable call link public while management stays organization scoped", () => {
  const path = "/calls/links/04000000-0000-4000-8000-000000000004";
  expect(isOrgRoutePublicPath(path)).toBe(false);
  expect(isCallLinkPath(path)).toBe(false);
  expect(withOrgRoutePrefix("/calls", "example.org")).toBe("/org/example.org/calls");
  expect(isOrgRoutePublicPath(path + "/extra")).toBe(false);
  expect(withOrgRoutePrefix("/public" + path, "example.org")).toBe("/public" + path);
  expect(isOrgRoutePublicPath("/public/calls/links/")).toBe(true);
  expect(isOrgRoutePublicPath("/publicity")).toBe(false);
  expect(isCallLinkPath("/public" + path)).toBe(true);
  expect(isCallLinkPath("/public" + path + "/extra")).toBe(false);
});
