// Old clients cached account settings per owner. Only remove the signed-out
// owner's records. Opening a missing database must not create a new cache.
export async function deleteWorkspaceExternalAccountOwnerCache(
  ownerKey: string,
  isWriteCurrent?: () => boolean,
): Promise<void> {
  if (typeof indexedDB === "undefined" || isWriteCurrent?.() === false) return;
  let database: IDBDatabase | undefined;
  try {
    database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("workspace-external-account-cache-v2");
      request.onupgradeneeded = () => request.transaction?.abort();
      request.onerror = () => reject(request.error ?? new Error("IndexedDB operation failed"));
      request.onsuccess = () => resolve(request.result);
    });
    if (isWriteCurrent?.() === false) return;
    const transaction = database.transaction("accounts", "readwrite");
    await new Promise<void>((resolve, reject) => {
      transaction.onabort = () =>
        reject(transaction.error ?? new Error("IndexedDB operation failed"));
      transaction.oncomplete = () => resolve();
      const request = transaction.objectStore("accounts").index("byOwner").openCursor(ownerKey);
      request.onsuccess = () => {
        if (isWriteCurrent?.() === false) {
          transaction.abort();
          return;
        }
        const cursor = request.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };
    });
  } catch {
    // Cleanup is best-effort, including when there was no old cache.
  } finally {
    database?.close();
  }
}
