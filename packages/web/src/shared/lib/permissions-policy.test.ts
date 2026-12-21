import { describe, expect, it } from "vitest";
import { buildPermissionsPolicyHeader } from "./permissions-policy";

describe("buildPermissionsPolicyHeader", () => {
  it("limits media permissions to the app origin", () => {
    expect(buildPermissionsPolicyHeader()).toBe(
      "camera=(self), microphone=(self), fullscreen=(self), geolocation=()",
    );
  });
});
