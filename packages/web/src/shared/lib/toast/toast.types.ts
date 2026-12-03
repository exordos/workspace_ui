export type ToastVariant = "error" | "success" | "info";

export interface ToastAction {
  label: string;
  onSelect: () => void;
}

export interface ToastOptions {
  action?: ToastAction;
  deduplicate?: boolean;
}

export interface ToastEntry {
  id: string;
  message: string;
  variant: ToastVariant;
  createdAt: number;
  action?: ToastAction;
}
