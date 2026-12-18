import { describe, expect, it } from "vitest";
import {
  normalizeWorkspaceApiOrigin,
  workspaceOrgOriginFromLoginServerUrlInput,
} from "./workspace-org-origin.lib";

describe("workspaceOrgOriginFromLoginServerUrlInput", () => {
  it("returns origin from typed server URL", () => {
    expect(workspaceOrgOriginFromLoginServerUrlInput("https://workspace.example.com")).toBe(
      "https://workspace.example.com",
    );
  });

  it("strips /api/v1 before taking origin", () => {
    expect(workspaceOrgOriginFromLoginServerUrlInput("https://gw.example.com/api/v1")).toBe(
      "https://gw.example.com",
    );
  });

  it("adds https when scheme omitted", () => {
    expect(workspaceOrgOriginFromLoginServerUrlInput("gw.example.com")).toBe(
      "https://gw.example.com",
    );
  });
});

describe("normalizeWorkspaceApiOrigin", () => {
  it("preserves the original server subdomain", () => {
    expect(normalizeWorkspaceApiOrigin("https://zulip.example.com")).toBe(
      "https://zulip.example.com",
    );
  });

  it("normalizes hostname case without changing the host", () => {
    expect(normalizeWorkspaceApiOrigin("https://ZULIP.example.com")).toBe(
      "https://zulip.example.com",
    );
  });

  it("preserves the server port", () => {
    expect(normalizeWorkspaceApiOrigin("https://zulip.example.com:8443")).toBe(
      "https://zulip.example.com:8443",
    );
  });

  it("leaves other hosts unchanged", () => {
    expect(normalizeWorkspaceApiOrigin("https://chat.example.com")).toBe(
      "https://chat.example.com",
    );
  });

  it("returns trimmed input when URL cannot be parsed", () => {
    expect(normalizeWorkspaceApiOrigin("https://not a host")).toBe("https://not a host");
  });
});
