import type { MailMessageWindowQuery, MailMessageWindowSnapshot } from "./mail-messages.model";

const BACKGROUND_LIMIT = 2;
const WINDOW_FRESHNESS_MS = 30_000;

interface MailPrefetchOptions {
  getWindowKey: (query: MailMessageWindowQuery) => string;
  canSchedule: () => boolean;
  shouldWarm: (query: MailMessageWindowQuery) => boolean;
  refreshFolder: (query: MailMessageWindowQuery) => Promise<void>;
}

export function shouldRefreshMailFolder(snapshot: MailMessageWindowSnapshot): boolean {
  const validatedAt = snapshot.freshness?.validatedAt;
  return (
    snapshot.page == null || validatedAt == null || Date.now() - validatedAt >= WINDOW_FRESHNESS_MS
  );
}

export function createMailPrefetch({
  getWindowKey,
  canSchedule,
  shouldWarm,
  refreshFolder,
}: MailPrefetchOptions) {
  let visible = new Map<string, { query: MailMessageWindowQuery; started: boolean }>();
  const running = new Set<string>();

  function fillSlots(): void {
    if (!canSchedule()) {
      visible.clear();
      return;
    }
    for (const [key, interest] of visible) {
      if (running.size >= BACKGROUND_LIMIT) break;
      if (interest.started || running.has(key) || !shouldWarm(interest.query)) continue;

      // An error leaves retries to the next visibility change or explicit opening.
      interest.started = true;
      running.add(key);
      const finish = () => {
        running.delete(key);
        fillSlots();
      };
      void refreshFolder(interest.query).then(finish, finish);
    }
  }

  function warmVisible(queries: readonly MailMessageWindowQuery[]): void {
    const next: typeof visible = new Map();
    for (const query of queries) {
      const key = getWindowKey(query);
      next.set(key, visible.get(key) ?? { query, started: false });
    }
    visible = next;
    fillSlots();
  }

  return { warmVisible };
}
