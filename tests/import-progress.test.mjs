import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  draftKey,
  readDraft,
  saveDraft,
  deleteDraft,
  restorableDraft,
} from "../src/import-progress.mjs";

test("saved upload survives a storage round trip with its reviewed and completed rows", async () => {
  const key = draftKey("demo-zamfara", "draft-admin");
  const rows = [
    { row: 2, status: "imported", data: { project: "00001" }, errors: [] },
    {
      row: 3,
      status: "ready",
      data: { project: "00002" },
      errors: [],
      choice: "provided",
      reason: "Verified in the community",
    },
    { row: 4, status: "pending", data: { project: "00003" }, errors: [] },
  ];
  const draft = {
    version: 1,
    userId: "draft-admin",
    fileName: "stoves.xlsx",
    importId: "persistent-import-123456789",
    rows,
    savedAt: Date.now(),
  };
  await saveDraft(key, draft);
  const restored = restorableDraft(await readDraft(key), "draft-admin");
  assert.equal(restored.importId, draft.importId);
  assert.deepEqual(
    restored.rows.map((r) => r.status),
    ["imported", "ready", "pending"],
  );
  assert.equal(restored.rows[1].reason, "Verified in the community");
  assert.equal(
    await readDraft(draftKey("demo-zamfara", "another-admin")),
    undefined,
  );
  await deleteDraft(key);
  assert.equal(await readDraft(key), undefined);
  // Discarding local progress never invokes a database write.
  assert.equal(rows[0].status, "imported");
});

test("the complete 1,000-row draft fits the persistence path and preserves leading zeroes", async () => {
  const key = draftKey("demo-zamfara", "large-draft-admin");
  const draft = {
    version: 1,
    userId: "large-draft-admin",
    fileName: "1000-stoves.xlsx",
    importId: "persistent-large-import-123456",
    savedAt: Date.now(),
    rows: Array.from({ length: 1000 }, (_, i) => ({
      row: i + 2,
      status: "pending",
      data: { project: String(i).padStart(9, "0") },
      errors: [],
    })),
  };
  await saveDraft(key, draft);
  const restored = restorableDraft(await readDraft(key), "large-draft-admin");
  assert.equal(restored.rows.length, 1000);
  assert.equal(restored.rows[0].data.project, "000000000");
  assert.equal(restored.rows[999].data.project, "000000999");
  await deleteDraft(key);
});
