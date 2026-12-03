/**
 * Imperative in-app toast API (non-OS notifications).
 *
 * Usage:
 *   import { toast } from "~/shared/lib/toast/toast";
 *   toast.error(t("folder.createFailed"));
 */

import { useToastStore } from "./toast.model";
import type { ToastOptions } from "./toast.types";

export const toast = {
  error(message: string, options?: ToastOptions): string | null {
    return useToastStore.getState().push(message, "error", options);
  },
  success(message: string, options?: ToastOptions): string | null {
    return useToastStore.getState().push(message, "success", options);
  },
  info(message: string, options?: ToastOptions): string | null {
    return useToastStore.getState().push(message, "info", options);
  },
  dismiss(id: string): boolean {
    return useToastStore.getState().dismiss(id);
  },
};
