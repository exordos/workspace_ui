import type { WorkspaceCollectionPage } from "~/shared/api/workspace-client";

export async function visitMailPages<T>(
  load: (marker?: string) => Promise<WorkspaceCollectionPage<T>>,
  isInvalidated: () => boolean,
  visit: (items: readonly T[]) => void,
): Promise<boolean> {
  const seen = new Set<string>();
  let marker: string | undefined;
  while (!isInvalidated()) {
    const page = await load(marker);
    if (isInvalidated()) return false;
    visit(page.items);
    marker = page.nextPageMarker ?? undefined;
    if (marker == null) return true;
    if (seen.has(marker)) throw new Error("Mail page marker did not advance");
    seen.add(marker);
  }
  return false;
}
