/**
 * Tests for analytics bootstrap.
 *
 * Verifies that initAnalytics reads env vars and registers the appropriate
 * providers. If neither GA4 nor Yandex Metrica IDs are configured, analytics
 * remains a no-op.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { analytics } from "./analytics";
import { initAnalytics } from "./setup";

vi.mock("./analytics", () => ({
  analytics: {
    registerProvider: vi.fn(),
    init: vi.fn(),
  },
}));

vi.mock("./ga4", () => ({
  createGA4Provider: vi.fn((id: string) => ({ type: "ga4", id })),
}));

vi.mock("./ym", () => ({
  createYMProvider: vi.fn((id: number) => ({ type: "ym", id })),
}));

describe("initAnalytics", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    history.replaceState(null, "", "/");
  });

  it.each(["calls/links", "%63alls/links", "calls%2Flinks"])(
    "skips automatic collectors on an invitation via %s",
    (path) => {
      vi.stubEnv("VITE_YM_COUNTER_ID", "56789");
      vi.stubEnv("VITE_GA4_MEASUREMENT_ID", "G-TEST");
      history.replaceState(null, "", "/public/" + path + "/04000000-0000-4000-8000-000000000004");
      initAnalytics();
      expect(analytics.registerProvider).not.toHaveBeenCalled();
      expect(analytics.init).not.toHaveBeenCalled();
    },
  );

  it("calls analytics.init()", () => {
    initAnalytics();
    expect(analytics.init).toHaveBeenCalledOnce();
  });

  it("calls init even when no provider env vars are configured", () => {
    initAnalytics();
    expect(analytics.init).toHaveBeenCalledOnce();
  });
});
