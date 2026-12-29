import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import {
  createSession,
  resetWorkspaceSessionScope,
  setWorkspaceSessionScope,
} from "~/test/workspace-session.fixture";
import { useThemeStore } from "./theme.model";

const ownerA = workspaceRuntimeOwnerKey(createSession("a"));
const ownerB = workspaceRuntimeOwnerKey(createSession("b"));
const getTheme = useThemeStore.getState;

beforeEach(() => {
  resetWorkspaceSessionScope();
  useThemeStore.setState({ paletteId: "orange-warm", mode: "dark" });
});

it("starts with the default palette and system mode", async () => {
  vi.resetModules();
  const { useThemeStore: freshStore } = await import("./theme.model");
  expect(freshStore.getState()).toMatchObject({ paletteId: "blue-cold", mode: "system" });
});

it("switches the palette and toggles both modes in memory while logged out", () => {
  getTheme().setPalette("blue-cold");
  getTheme().setMode("light");
  expect(getTheme()).toMatchObject({ paletteId: "blue-cold", mode: "light" });
  getTheme().toggleMode();
  expect(getTheme().mode).toBe("dark");
  getTheme().toggleMode();
  expect(getTheme().mode).toBe("light");
  expect(localStorage.getItem("workspace-palette")).toBeNull();
  expect(localStorage.getItem("workspace-theme-mode")).toBeNull();
});

it("saves the theme per owner and loads both fields when switching accounts", () => {
  localStorage.setItem(`workspace-palette:${ownerB}`, "orange-warm");
  localStorage.setItem(`workspace-theme-mode:${ownerB}`, "dark");
  setWorkspaceSessionScope();
  getTheme().setPalette("blue-cold");
  getTheme().setMode("light");
  expect(localStorage.getItem(`workspace-palette:${ownerA}`)).toBe("blue-cold");
  expect(localStorage.getItem(`workspace-theme-mode:${ownerA}`)).toBe("light");
  expect(localStorage.getItem("workspace-palette")).toBeNull();
  useWorkspaceAuthStore.getState().setCurrentAccountId("account-b");
  expect(getTheme()).toMatchObject({ paletteId: "orange-warm", mode: "dark" });
  useWorkspaceAuthStore.getState().setCurrentAccountId("account-a");
  expect(getTheme()).toMatchObject({ paletteId: "blue-cold", mode: "light" });
});

it("reads legacy theme values but only updates the owner record", () => {
  localStorage.setItem("workspace-palette:instance-a", "orange-warm");
  localStorage.setItem("workspace-theme-mode:instance-a", "dark");
  setWorkspaceSessionScope();
  expect(getTheme()).toMatchObject({ paletteId: "orange-warm", mode: "dark" });
  getTheme().setMode("light");
  expect(localStorage.getItem(`workspace-theme-mode:${ownerA}`)).toBe("light");
  expect(localStorage.getItem("workspace-theme-mode:instance-a")).toBe("dark");
});

describe("OS color scheme change listener", () => {
  it.each(["system", "light"] as const)(
    "applies OS color scheme changes only in system mode (mode: %s)",
    async (mode) => {
      const query = Object.assign(new EventTarget(), { matches: false });
      vi.stubGlobal("matchMedia", () => query);
      onTestFinished(() => {
        vi.unstubAllGlobals();
      });
      vi.resetModules();
      const { useThemeStore: store } = await import("./theme.model");
      store.setState({ mode });
      expect(document.documentElement.dataset.theme).toBe("light");

      query.matches = true;
      query.dispatchEvent(new Event("change"));
      expect(document.documentElement.dataset.theme).toBe(mode === "system" ? "dark" : "light");
      expect(store.getState().mode).toBe(mode);
    },
  );
});
