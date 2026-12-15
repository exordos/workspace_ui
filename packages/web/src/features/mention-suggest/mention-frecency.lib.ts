/**
 * Mention frecency — how often and how recently you picked someone from the "@" dropdown.
 *
 * Counts decay with a half-life, so a person you mentioned daily last year does not
 * outrank the one you mention this week.
 */
import { localStore } from "~/shared/lib/local-store";

const STORAGE_KEY = "workspace-mention-frecency";
const HALF_LIFE_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 200;
/** Below this a decayed entry no longer changes any order, so it is dropped. */
const MIN_KEPT_SCORE = 0.05;

interface MentionFrecencyEntry {
  count: number;
  lastUsedAt: number;
}

type MentionFrecencyStore = Record<string, MentionFrecencyEntry>;

function decay(count: number, ageMs: number): number {
  if (count <= 0) return 0;
  if (ageMs <= 0) return count;
  return count * Math.pow(2, -ageMs / HALF_LIFE_MS);
}

function isEntry(value: unknown): value is MentionFrecencyEntry {
  if (typeof value !== "object" || value == null) return false;
  const entry = value as Partial<MentionFrecencyEntry>;
  return (
    typeof entry.count === "number" &&
    Number.isFinite(entry.count) &&
    entry.count > 0 &&
    typeof entry.lastUsedAt === "number" &&
    Number.isFinite(entry.lastUsedAt)
  );
}

const mentionHistory = localStore.define<MentionFrecencyStore>({
  key: STORAGE_KEY,
  defaults: {},
  parse(value) {
    if (typeof value !== "object" || value == null || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([, entry]) => isEntry(entry)));
  },
});

let unsavedHistory: MentionFrecencyStore | undefined;
mentionHistory.subscribe(() => {
  unsavedHistory = undefined;
});

/** Records one pick, folding the previous count through its decay first. */
export function recordMentionPick(userUuid: string, now: number = Date.now()): void {
  if (!localStore.hasOwner() || userUuid.length === 0) return;

  const store = unsavedHistory ?? mentionHistory.get();
  const previous = store[userUuid];
  const decayed = previous == null ? 0 : decay(previous.count, now - previous.lastUsedAt);
  store[userUuid] = { count: decayed + 1, lastUsedAt: now };

  const entries = Object.entries(store)
    .map(([uuid, entry]) => ({ uuid, entry, score: decay(entry.count, now - entry.lastUsedAt) }))
    .filter(({ score }) => score >= MIN_KEPT_SCORE)
    .sort((left, right) => right.score - left.score)
    .slice(0, MAX_ENTRIES);

  const next = Object.fromEntries(entries.map(({ uuid, entry }) => [uuid, entry]));
  if (!mentionHistory.set(next)) unsavedHistory = next;
}

/** Decayed score per user, ready to be fed into mention ranking. */
export function loadMentionFrecency(now: number = Date.now()): Record<string, number> {
  if (typeof window === "undefined") return {};

  const scores: Record<string, number> = {};
  for (const [userUuid, entry] of Object.entries(unsavedHistory ?? mentionHistory.get())) {
    const score = decay(entry.count, now - entry.lastUsedAt);
    if (score >= MIN_KEPT_SCORE) scores[userUuid] = score;
  }
  return scores;
}
