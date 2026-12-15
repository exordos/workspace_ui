import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  resetWorkspaceSessionScope,
  setWorkspaceSessionScope,
} from "~/test/workspace-session.fixture";
import { loadMentionFrecency, recordMentionPick } from "./mention-frecency.lib";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 8, 3);

describe("mention frecency", () => {
  beforeEach(() => {
    setWorkspaceSessionScope();
  });
  afterEach(resetWorkspaceSessionScope);

  it("ignores picks from an unverified legacy owner and empty user IDs", () => {
    const picks = { colleague: { count: 8, lastUsedAt: NOW } };
    localStorage.setItem("workspace-mention-frecency:instance-a", JSON.stringify(picks));
    recordMentionPick("", NOW);
    expect(loadMentionFrecency(NOW)).toEqual({});
  });

  it("adds each pick to the previous decayed score", () => {
    recordMentionPick("user-a", NOW - 14 * DAY_MS);
    recordMentionPick("user-a", NOW);
    expect(loadMentionFrecency(NOW)["user-a"]).toBeCloseTo(1.5, 5);
  });

  it("forgets stale picks while retaining recent ones", () => {
    recordMentionPick("stale", NOW - 365 * DAY_MS);
    recordMentionPick("fresh", NOW - DAY_MS);
    expect(loadMentionFrecency(NOW)).toEqual({ fresh: expect.any(Number) });
  });
});
