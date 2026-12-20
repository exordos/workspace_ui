import { describe, expect, it } from "vitest";
import { resolveLayoutTopBannerKind } from "./layout-top-banner.lib";

describe("resolveLayoutTopBannerKind", () => {
  it("prioritizes connection over notification permission", () => {
    expect(resolveLayoutTopBannerKind("offline", true)).toBe("connection");
  });

  it("falls back to notification permission when connection is inactive", () => {
    expect(resolveLayoutTopBannerKind(null, true)).toBe("notification-permission");
  });

  it("returns null when no top banner is active", () => {
    expect(resolveLayoutTopBannerKind(null, false)).toBeNull();
  });

  it("keeps the call return button clear of the permission prompt without masking connection issues", () => {
    expect(resolveLayoutTopBannerKind(null, true, true)).toBeNull();
    expect(resolveLayoutTopBannerKind("offline", true, true)).toBe("connection");
    expect(resolveLayoutTopBannerKind(null, true, false)).toBe("notification-permission");
  });
});
