/**
 * Tests for the shared constants module.
 *
 * Constants are used across the app for consistent configuration
 * (scrollbar styling, API origins). These tests verify
 * that all exported values have the expected types and formats,
 * catching misconfiguration from env vars before it causes runtime errors.
 */

import { describe, expect, it } from "vitest";
import {
  APP_SHELL_MIN_WIDTH_PX,
  CHAT_PAGE_MIN_WIDTH_PX,
  COMPOSER_FORMATTING_TOOLBAR_ALWAYS_VISIBLE,
  SCROLL_AREA_CLASS,
  DESKTOP_MIN_VIEWPORT_WIDTH_PX,
  LAYOUT_MIN_HEIGHT_PX,
  MAIN_WORKSPACE_MAX_WIDTH_PX,
  MULTI_ORG_UNREAD_REFRESH_DEBOUNCE_MS,
  NARROW_PAGE_MAX_WIDTH_PX,
  SEARCH_INPUT_DEBOUNCE_MS,
  WORKSPACE_ORIGIN,
  WORKSPACE_UPLOADS_ORIGIN,
} from "./constants";

describe("constants", () => {
  // SCROLL_AREA_CLASS provides consistent thin-scrollbar styling across all scrollable areas
  it("SCROLL_AREA_CLASS is a non-empty string", () => {
    expect(typeof SCROLL_AREA_CLASS).toBe("string");
    expect(SCROLL_AREA_CLASS.length).toBeGreaterThan(0);
  });

  // Must include Tailwind scrollbar utility classes for the custom scrollbar look
  it("SCROLL_AREA_CLASS contains scrollbar utility classes", () => {
    expect(SCROLL_AREA_CLASS).toContain("scrollbar");
    expect(SCROLL_AREA_CLASS).toContain("scrollbar-thin");
  });

  // API origin is used as the base for all Zulip/Workspace API requests
  it("WORKSPACE_ORIGIN is a string", () => {
    expect(typeof WORKSPACE_ORIGIN).toBe("string");
  });

  // Uploads origin is used to construct user_uploads URLs for file/image display
  it("WORKSPACE_UPLOADS_ORIGIN is a string", () => {
    expect(typeof WORKSPACE_UPLOADS_ORIGIN).toBe("string");
  });

  // All constants must be defined — undefined would cause runtime errors in consumers
  it("all exports are defined (not undefined)", () => {
    expect(SCROLL_AREA_CLASS).toBeDefined();
    expect(WORKSPACE_ORIGIN).toBeDefined();
    expect(WORKSPACE_UPLOADS_ORIGIN).toBeDefined();
  });

  it("timing constants are positive integers", () => {
    expect(SEARCH_INPUT_DEBOUNCE_MS).toBeGreaterThan(0);
    expect(MULTI_ORG_UNREAD_REFRESH_DEBOUNCE_MS).toBe(SEARCH_INPUT_DEBOUNCE_MS);
  });

  it("COMPOSER_FORMATTING_TOOLBAR_ALWAYS_VISIBLE is a boolean", () => {
    expect(typeof COMPOSER_FORMATTING_TOOLBAR_ALWAYS_VISIBLE).toBe("boolean");
  });

  it("layout constants match narrow-page = desktop reference width - 1", () => {
    expect(MAIN_WORKSPACE_MAX_WIDTH_PX).toBeGreaterThan(0);
    expect(LAYOUT_MIN_HEIGHT_PX).toBeGreaterThan(0);
    expect(DESKTOP_MIN_VIEWPORT_WIDTH_PX).toBeGreaterThan(0);
    expect(NARROW_PAGE_MAX_WIDTH_PX).toBe(DESKTOP_MIN_VIEWPORT_WIDTH_PX - 1);
    expect(APP_SHELL_MIN_WIDTH_PX).toBe(360);
    expect(CHAT_PAGE_MIN_WIDTH_PX).toBe(480);
  });
});
