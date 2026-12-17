/**
 * Internationalization module.
 *
 * Lightweight i18n without heavy dependencies.
 * Supports: nested keys, interpolation ({{var}}), plurals (_one/_few/_many/_other).
 *
 * Usage:
 *   import { t, setLocale, getLocale } from "~/i18n/i18n";
 *
 *   t("auth.login")                        → "Login"
 *   t("presence.minutesAgo", { count: 5 }) → "5 min ago"
 *   t("message.selected", { count: 3 })    → "3 messages" (plural)
 *
 * React hook:
 *   import { useTranslation } from "~/i18n/i18n";
 *   const { t, locale, setLocale } = useTranslation();
 */

import { useCallback, useSyncExternalStore } from "react";
import { localStore } from "~/shared/lib/local-store";
import enMessages from "./locales/en.json";
import ruMessages from "./locales/ru.json";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type Locale = "ru" | "en";

type Messages = Record<string, unknown>;

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

const MESSAGES: Record<Locale, Messages> = {
  ru: ruMessages,
  en: enMessages,
};

const LOCALE_STORAGE_KEY = "workspace-locale";
const DEFAULT_LOCALE: Locale = "en";

const SUPPORTED_LOCALES: readonly { id: Locale; label: string; nativeLabel: string }[] = [
  { id: "ru", label: "Russian", nativeLabel: "Русский" },
  { id: "en", label: "English", nativeLabel: "English" },
];

// ---------------------------------------------------------------------------
// State (reactive, no external deps)
// ---------------------------------------------------------------------------

function browserLocale(): Locale {
  return typeof navigator !== "undefined" && navigator.language.startsWith("ru")
    ? "ru"
    : DEFAULT_LOCALE;
}

function parseLocale(value: unknown): { locale: Locale } {
  return { locale: value === "ru" || value === "en" ? value : browserLocale() };
}

const localeOptions = {
  key: LOCALE_STORAGE_KEY,
  defaults: { locale: browserLocale() },
  format: "text" as const,
  parse: parseLocale,
  serialize: ({ locale }: { locale: Locale }) => locale,
};
const accountLocale = localStore.define({ ...localeOptions, parseLegacy: parseLocale });
// The login screen has its own language, independent of signed-in accounts.
const loginLocale = localStore.define({ ...localeOptions, scope: "global" });
function activeLocaleStore() {
  return localStore.hasOwner() ? accountLocale : loginLocale;
}

let currentLocale: Locale = activeLocaleStore().get().locale;
const subscribers = new Set<() => void>();

function notify() {
  subscribers.forEach((cb) => cb());
}

function applyLocale(locale: Locale): void {
  currentLocale = locale;
  if (typeof document !== "undefined") {
    document.documentElement.lang = locale;
  }
  notify();
}

accountLocale.subscribe(({ locale }) => {
  applyLocale(localStore.hasOwner() ? locale : loginLocale.get().locale);
});
loginLocale.subscribe(({ locale }) => {
  if (!localStore.hasOwner()) applyLocale(locale);
});

export function getLocale(): Locale {
  return currentLocale;
}

export function setLocale(locale: Locale): void {
  if (!Object.hasOwn(MESSAGES, locale)) return;
  if (!activeLocaleStore().set({ locale })) applyLocale(locale);
}

export function getSupportedLocales() {
  return SUPPORTED_LOCALES;
}

// ---------------------------------------------------------------------------
// Translation
// ---------------------------------------------------------------------------

function resolve(obj: Messages, path: string): string | undefined {
  const parts = path.split(".");
  let current: unknown = obj;
  for (const part of parts) {
    if (current == null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return typeof current === "string" ? current : undefined;
}

function selectPlural(locale: Locale, count: number): string {
  if (locale === "ru") {
    const mod10 = count % 10;
    const mod100 = count % 100;
    if (mod10 === 1 && mod100 !== 11) return "one";
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return "few";
    return "many";
  }
  return count === 1 ? "one" : "other";
}

function formatInterpolationValue(val: unknown): string {
  switch (typeof val) {
    case "string":
      return val;
    case "number":
    case "boolean":
    case "bigint":
      return val.toString();
    case "object":
      return JSON.stringify(val);
    default:
      return String(val);
  }
}

function interpolate(template: string, vars: Record<string, unknown>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
    const val = vars[key];
    if (val == null) return `{{${key}}}`;
    return formatInterpolationValue(val);
  });
}

export function t(key: string, vars?: Record<string, unknown>): string {
  const messages = MESSAGES[currentLocale] ?? MESSAGES[DEFAULT_LOCALE];

  let value: string | undefined;

  if (vars && "count" in vars) {
    const count = Number(vars.count);
    const pluralKey = selectPlural(currentLocale, count);
    value = resolve(messages, `${key}_${pluralKey}`);
    if (value == null || value.length === 0) {
      value = resolve(messages, `${key}_other`);
    }
  }

  if (value == null || value.length === 0) {
    value = resolve(messages, key);
  }

  if (value == null || value.length === 0) {
    const fallback = MESSAGES[DEFAULT_LOCALE];
    value = resolve(fallback, key);
  }

  if (!value) return key;

  return vars ? interpolate(value, vars) : value;
}

// ---------------------------------------------------------------------------
// React hook
// ---------------------------------------------------------------------------

export function useTranslation() {
  const locale = useSyncExternalStore(
    (cb) => {
      subscribers.add(cb);
      return () => subscribers.delete(cb);
    },
    () => currentLocale,
  );

  const translate = useCallback(
    (key: string, vars?: Record<string, unknown>) => t(key, vars),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `t` closes over module locale; `locale` is the only external input that must invalidate the callback when switching language.
    [locale],
  );

  return {
    t: translate,
    locale,
    setLocale,
    supportedLocales: SUPPORTED_LOCALES,
  };
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

if (typeof document !== "undefined") {
  document.documentElement.lang = currentLocale;
}
