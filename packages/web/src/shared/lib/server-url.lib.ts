export function normalizeServerBaseUrl(url: string): string {
  let value = url.trim().replace(/\/+$/, "");
  const suffixes = ["/api/v1", "/json", "/api"];
  for (const suffix of suffixes) {
    if (suffix.length > 0 && value.endsWith(suffix)) {
      value = value.slice(0, -suffix.length);
      break;
    }
  }
  return value.replace(/\/+$/, "");
}
