import type { MediaPickerTab } from "./message-composer.types";

export const MEDIA_PICKER_TAB_STORAGE_KEY = "workspace-composer-media-picker-tab";

let unsavedTab: MediaPickerTab | undefined;

export function readLastMediaPickerTab(): MediaPickerTab {
  if (unsavedTab !== undefined) return unsavedTab;
  try {
    return window.localStorage.getItem(MEDIA_PICKER_TAB_STORAGE_KEY) === "sticker"
      ? "sticker"
      : "emoji";
  } catch {
    return "emoji";
  }
}

export function rememberMediaPickerTab(tab: MediaPickerTab): void {
  try {
    window.localStorage.setItem(MEDIA_PICKER_TAB_STORAGE_KEY, tab);
    unsavedTab = undefined;
  } catch {
    // Keep the preference for this window if storage is unavailable.
    unsavedTab = tab;
  }
}
