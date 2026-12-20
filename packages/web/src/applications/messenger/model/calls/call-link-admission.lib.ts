// IndexedDB allocates increasing keys atomically across tabs, even if a tab
// closes or its POST times out. Deleting the row preserves the key generator.
// Neither the link nor the device identity goes into this database.
export function nextMemberJoinOrder(): Promise<number> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("workspace-call-order", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("counter", { autoIncrement: true });
    open.onerror = () => reject(open.error ?? new Error("Cannot open call order"));
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction("counter", "readwrite");
        const store = tx.objectStore("counter");
        const key = store.add(0);
        key.onsuccess = () => store.delete(key.result);
        tx.oncomplete = () => resolve(Number(key.result));
        tx.onabort = () => reject(tx.error ?? new Error("Cannot allocate call order"));
      } catch (error) {
        reject(error instanceof Error ? error : new Error("Cannot allocate call order"));
      } finally {
        db.close();
      }
    };
  });
}
