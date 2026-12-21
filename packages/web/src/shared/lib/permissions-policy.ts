/** Only the app itself needs camera and microphone access for calls. */
export function buildPermissionsPolicyHeader(): string {
  return "camera=(self), microphone=(self), fullscreen=(self), geolocation=()";
}
