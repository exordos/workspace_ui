export type LayoutTopBannerKind = "connection" | "notification-permission" | null;

export function resolveLayoutTopBannerKind(
  connectionMessage: string | null,
  showNotificationPermission: boolean,
  callConnected = false,
): LayoutTopBannerKind {
  if (connectionMessage != null) {
    return "connection";
  }
  if (showNotificationPermission && !callConnected) {
    return "notification-permission";
  }
  return null;
}
