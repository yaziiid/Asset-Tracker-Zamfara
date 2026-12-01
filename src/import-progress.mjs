import { MAX_IMPORT_ROWS } from "./bulk-domain.mjs";

export const DRAFT_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
export function draftKey(projectId, userId) {
  if (!projectId || !userId)
    throw new Error("Sign in before restoring an upload.");
  return `${projectId}:${userId}`;
}
export function restorableDraft(value, userId, now = Date.now()) {
  if (
    !value ||
    value.version !== 1 ||
    value.userId !== userId ||
    !Number.isFinite(value.savedAt) ||
    value.savedAt > now + 60000 ||
    now - value.savedAt > DRAFT_LIFETIME_MS ||
    typeof value.importId !== "string" ||
    value.importId.length < 20 ||
    value.importId.length > 80 ||
    typeof value.fileName !== "string" ||
    value.fileName.length > 500 ||
    !Array.isArray(value.rows) ||
    !value.rows.length ||
    value.rows.length > MAX_IMPORT_ROWS
  )
    return null;
  const states = new Set([
    "pending",
    "ready",
    "review",
    "invalid",
    "skipped",
    "imported",
    "failed",
  ]);
  if (
    value.rows.some(
      (row) =>
        !Number.isSafeInteger(row.row) ||
        row.row < 2 ||
        !states.has(row.status) ||
        !row.data ||
        typeof row.data !== "object" ||
        !Array.isArray(row.errors),
    )
  )
    return null;
  return value;
}

let opened;
function database() {
  if (!globalThis.indexedDB)
    return Promise.reject(
      new Error("Saved upload progress is unavailable in this browser."),
    );
  if (!opened)
    opened = new Promise((resolve, reject) => {
      const request = indexedDB.open("save80-import-progress", 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore("drafts");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        opened = undefined;
        reject(
          new Error("Upload progress could not be stored in this browser."),
        );
      };
      request.onblocked = () =>
        reject(
          new Error("Close other Save80 tabs to enable saved upload progress."),
        );
    });
  return opened;
}
async function operation(mode, key, value) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(
      "drafts",
      mode === "read" ? "readonly" : "readwrite",
    );
    const store = transaction.objectStore("drafts");
    const request =
      mode === "read"
        ? store.get(key)
        : mode === "delete"
          ? store.delete(key)
          : store.put(value, key);
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = () =>
      reject(
        new Error(
          "Upload progress could not be saved. Download results before leaving.",
        ),
      );
    transaction.onabort = () =>
      reject(
        new Error(
          "Saving upload progress was interrupted. Download results before leaving.",
        ),
      );
  });
}
export const readDraft = (key) => operation("read", key);
export const saveDraft = (key, value) => operation("write", key, value);
export const deleteDraft = (key) => operation("delete", key);
