import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import {
  resetWorkspaceSessionScope,
  setWorkspaceSessionScope,
} from "~/test/workspace-session.fixture";
import { localStore } from "./local-store";

describe("localStore", () => {
  const panel = localStore.define({
    key: "panel",
    defaults: { width: 320, open: true, query: "x" },
  });
  let owner: string;
  let key: string;

  beforeEach(() => {
    owner = workspaceRuntimeOwnerKey(setWorkspaceSessionScope().sessionA);
    key = `panel:${owner}`;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    resetWorkspaceSessionScope();
  });

  it("isolates accounts even with identical global keys and supports background reads", () => {
    const device = localStore.define({ key: "panel", defaults: { width: 290 }, scope: "global" });
    const listener = vi.fn();
    const unsubscribe = panel.subscribe(listener);
    panel.patch({ width: 440 });
    setWorkspaceSessionScope("account-b");
    expect(panel.get().width).toBe(320);
    expect(panel.getForOwner(owner).width).toBe(440);
    setWorkspaceSessionScope("account-a");
    expect(listener).toHaveBeenLastCalledWith(expect.objectContaining({ width: 440 }), "owner");
    resetWorkspaceSessionScope();
    expect(device.patch({ width: 200 })).toBe(true);
    expect(panel.reset()).toBe(false);
    expect(panel.get().width).toBe(320);
    expect(device.get().width).toBe(200);
    unsubscribe();
    setWorkspaceSessionScope();
    expect(listener).toHaveBeenCalledTimes(4);
  });

  it("validates fields independently and leaves broken JSON untouched on read", () => {
    localStorage.setItem(key, '{"width":"no","open":false,"query":"","extra":"y"}');
    expect(panel.get()).toEqual({ width: 320, open: false, query: "" });
    panel.patch(({ width }) => ({ width: width - 320 }));
    expect(panel.get()).toEqual({ width: 0, open: false, query: "" });
    localStorage.setItem(key, "{");
    expect(panel.get().width).toBe(320);
    expect(localStorage.getItem(key)).toBe("{");
  });

  it.each(["getItem", "setItem"] as const)(
    "preserves the record and skips notifications if %s fails",
    (method) => {
      panel.patch({ width: 480 });
      const listener = vi.fn();
      const unsubscribe = panel.subscribe(listener);
      vi.spyOn(Storage.prototype, method).mockImplementationOnce(() => {
        throw new Error("blocked");
      });
      expect(panel.patch({ open: false })).toBe(false);
      expect(panel.get()).toEqual({ width: 480, open: true, query: "x" });
      expect(listener).not.toHaveBeenCalled();
      unsubscribe();
    },
  );

  it("masks the legacy record on reset and keeps defaults immutable", () => {
    const legacy = localStore.define({
      key: "people",
      defaults: { name: "" },
      parseLegacy: (name) => ({ name: typeof name === "string" ? name : "" }),
    });
    localStorage.setItem("people:instance-a", '"foo"');
    expect(legacy.get().name).toBe("foo");
    expect(legacy.reset()).toBe(true);
    expect(legacy.get().name).toBe("");
    expect(localStorage.getItem("people:instance-a")).toBe('"foo"');
    panel.get().width = 45;
    expect(panel.get().width).toBe(320);
  });

  it("only notifies for the current owner's key in another window", () => {
    const listener = vi.fn();
    const unsubscribe = panel.subscribe(listener);
    localStorage.setItem(key, '{"width":70}');
    window.dispatchEvent(new StorageEvent("storage", { key: "panel:other" }));
    window.dispatchEvent(new StorageEvent("storage", { key }));
    expect(listener).toHaveBeenCalledExactlyOnceWith(panel.get(), "storage");
    unsubscribe();
  });
});
