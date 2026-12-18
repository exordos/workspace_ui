import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { deleteWorkspaceExternalAccountOwnerCache } from "./workspace-external-account-cache-db";

const name = "workspace-external-account-cache-v2";

describe("retired account cache cleanup", () => {
  it("does not create new storage for a fresh client", async () => {
    await deleteWorkspaceExternalAccountOwnerCache("a");
    expect((await indexedDB.databases()).some((db) => db.name === name)).toBe(false);
  });

  it("respects the session guard and only clears the signed-out owner", async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore("accounts", { keyPath: "id" });
        store.createIndex("byOwner", "ownerKey");
        store.put({ id: 1, ownerKey: "a" });
        store.put({ id: 2, ownerKey: "b" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("IndexedDB operation failed"));
    });
    try {
      await deleteWorkspaceExternalAccountOwnerCache("b", () => false);
      await deleteWorkspaceExternalAccountOwnerCache("a");
      const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
        const request = db.transaction("accounts").objectStore("accounts").getAllKeys();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("IndexedDB operation failed"));
      });
      expect(keys).toEqual([2]);
    } finally {
      db.close();
      indexedDB.deleteDatabase(name);
    }
  });
});
