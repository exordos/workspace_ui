/**
 * Theme store — manages palette and light/dark mode selection.
 *
 * Persists choices to localStorage; applies CSS variables via the theme engine.
 * Listens to OS prefers-color-scheme changes when mode is "system".
 */
import { create } from "zustand";
import { localStore } from "~/shared/lib/local-store";
import { applyTheme, getResolvedMode } from "~/shared/lib/themes/engine";
import { defaultPaletteId } from "~/shared/lib/themes/registry";
import type { ThemeMode } from "~/shared/lib/themes/tokens";

interface ThemeState {
  paletteId: string;
  mode: ThemeMode;

  setPalette: (paletteId: string) => void;
  setMode: (mode: ThemeMode) => void;
  toggleMode: () => void;
}

function parsePalette(value: unknown) {
  return { paletteId: typeof value === "string" ? value : defaultPaletteId };
}

function parseMode(value: unknown): { mode: ThemeMode } {
  return { mode: value === "light" || value === "dark" ? value : "system" };
}

const palette = localStore.define({
  key: "workspace-palette",
  defaults: { paletteId: defaultPaletteId },
  format: "text",
  parse: parsePalette,
  parseLegacy: parsePalette,
  serialize: ({ paletteId }) => paletteId,
});

const themeMode = localStore.define<{ mode: ThemeMode }>({
  key: "workspace-theme-mode",
  defaults: { mode: "system" },
  format: "text",
  parse: parseMode,
  parseLegacy: parseMode,
  serialize: ({ mode }) => mode,
});

export const useThemeStore = create<ThemeState>((set, get) => ({
  ...palette.get(),
  ...themeMode.get(),

  setPalette(paletteId) {
    if (!palette.set({ paletteId })) set({ paletteId });
  },

  setMode(mode) {
    if (!themeMode.set({ mode })) set({ mode });
  },

  toggleMode() {
    const { mode, setMode } = get();
    setMode(getResolvedMode(mode) === "dark" ? "light" : "dark");
  },
}));

if (typeof window !== "undefined") {
  const { paletteId, mode } = useThemeStore.getState();
  applyTheme(paletteId, mode);
  useThemeStore.subscribe((theme) => applyTheme(theme.paletteId, theme.mode));
  palette.subscribe((next) => useThemeStore.setState(next));
  themeMode.subscribe((next) => useThemeStore.setState(next));

  const colorSchemeMediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
  const handleColorSchemeChange = () => {
    const { paletteId, mode } = useThemeStore.getState();
    if (mode === "system") {
      applyTheme(paletteId, mode);
    }
  };

  colorSchemeMediaQuery.addEventListener("change", handleColorSchemeChange);
}
