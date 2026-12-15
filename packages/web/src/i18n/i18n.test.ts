import { renderHook, act } from "@testing-library/react";
import { describe, expect, it, beforeEach, vi } from "vitest";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import {
  createSession,
  resetWorkspaceSessionScope,
  setWorkspaceSessionScope,
} from "~/test/workspace-session.fixture";
import { t, setLocale, getLocale, getSupportedLocales, useTranslation } from "./i18n";

const localeKey = `workspace-locale:${workspaceRuntimeOwnerKey(createSession("a"))}`;

describe("i18n", () => {
  beforeEach(() => {
    resetWorkspaceSessionScope();
    setLocale("en");
  });

  it("resolves keys and interpolates available variables", () => {
    expect(t("auth.login")).toBe("Login");
    expect(t("nav.messenger")).toBe("Messenger");
    expect(t("nonexistent.key")).toBe("nonexistent.key");
    expect(t("update.available", { version: "1.2.3" })).toBe("Version 1.2.3 available");
    expect(t("update.available")).toBe("Version {{version}} available");
  });

  it.each([
    ["ru", 1, "1 день назад"],
    ["ru", 3, "3 дня назад"],
    ["ru", 7, "7 дней назад"],
    ["ru", 12, "12 дней назад"],
    ["ru", 21, "21 день назад"],
    ["en", 1, "1 day ago"],
    ["en", 5, "5 days ago"],
  ] as const)("selects the plural form in %s for %i", (locale, count, expected) => {
    setLocale(locale);
    expect(t("presence.daysAgo", { count })).toBe(expected);
  });

  it("supports English and Russian and ignores unsupported locales", () => {
    expect(new Set(getSupportedLocales().map(({ id }) => id))).toEqual(new Set(["en", "ru"]));
    // @ts-expect-error Simulate an unsupported value from a JavaScript caller.
    setLocale("zz");
    expect(getLocale()).toBe("en");
  });

  it("keeps the login language and the two account languages independent", () => {
    setWorkspaceSessionScope();
    setLocale("ru");
    expect(localStorage.getItem(localeKey)).toBe("ru");
    expect(localStorage.getItem("workspace-locale")).toBe("en");
    setWorkspaceSessionScope("account-b");
    expect(getLocale()).toBe("en");
    setWorkspaceSessionScope();
    expect(getLocale()).toBe("ru");
    resetWorkspaceSessionScope();
    expect(getLocale()).toBe("en");
  });

  it("reads legacy locale but writes only the owner key", () => {
    localStorage.setItem("workspace-locale:instance-a", "ru");
    setWorkspaceSessionScope();
    expect(getLocale()).toBe("ru");
    setLocale("en");
    expect(localStorage.getItem(localeKey)).toBe("en");
    expect(localStorage.getItem("workspace-locale:instance-a")).toBe("ru");
  });

  it("restores the account language on startup", async () => {
    localStorage.setItem(localeKey, "ru");
    vi.resetModules();
    const { setWorkspaceSessionScope: signIn } = await import("~/test/workspace-session.fixture");
    signIn();
    const { getLocale: getFreshLocale } = await import("./i18n");
    expect(getFreshLocale()).toBe("ru");
  });

  it("updates translations in both directions through the hook", () => {
    const { result } = renderHook(() => useTranslation());
    expect(result.current.supportedLocales).toHaveLength(2);
    expect(result.current.locale).toBe("en");
    expect(result.current.t("auth.login")).toBe("Login");
    act(() => result.current.setLocale("ru"));
    expect(result.current.locale).toBe("ru");
    expect(result.current.t("auth.login")).toBe("Войти");
    act(() => result.current.setLocale("en"));
    expect(result.current.t("auth.login")).toBe("Login");
  });
});
