import {
  collection,
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "./firebase.js";
import { normalizeRecord, productDocumentId } from "./domain.mjs";

export const editableFields = [
  "name",
  "address",
  "phone",
  "state",
  "latitude",
  "longitude",
];
export const editableData = (record) =>
  Object.fromEntries(editableFields.map((key) => [key, record[key]]));

export async function existingProductIds(rows, onProgress = () => {}) {
  const found = new Set();
  for (let offset = 0; offset < rows.length; offset += 10) {
    await Promise.all(
      rows.slice(offset, offset + 10).map(async (row) => {
        if (row.errors.length) return;
        if (
          (
            await getDoc(
              doc(db, "records", await productDocumentId(row.data.project)),
            )
          ).exists()
        )
          found.add(row.data.project);
      }),
    );
    onProgress(Math.min(offset + 10, rows.length));
  }
  return found;
}

export async function importRecord(input, user, importId, provenance) {
  const record = { ...normalizeRecord(input), assetCount: 1 };
  const reference = doc(db, "records", await productDocumentId(record.project));
  return runTransaction(db, async (transaction) => {
    const current = await transaction.get(reference);
    if (current.exists()) {
      const data = current.data();
      if (
        data.importId === importId &&
        data.createdBy === user.uid &&
        editableFields.every((key) => data[key] === record[key])
      )
        return;
      throw new Error("Product ID already exists. Nothing was overwritten.");
    }
    transaction.set(reference, {
      ...record,
      source: "excel",
      importId,
      importNote: provenance.reason || "",
      locationSource: provenance.choice,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
    });
  });
}

export async function editRecord(original, input, user) {
  const normalized = normalizeRecord({
    ...input,
    project: original.project,
    assetCount: 1,
  });
  const after = editableData(normalized);
  const reference = doc(db, "records", original.id);
  const audit = doc(collection(reference, "revisions"));
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists())
      throw new Error("This record no longer exists. Refresh Records.");
    const current = snapshot.data();
    if (
      (current.revision || 0) !== (original.revision || 0) ||
      current.project !== original.project ||
      editableFields.some((key) => current[key] !== original[key])
    )
      throw new Error(
        "Someone changed this record while you were editing. Close this form, refresh Records and try again.",
      );
    const revision = (current.revision || 0) + 1;
    transaction.update(reference, {
      ...after,
      revision,
      latestRevision: audit.id,
      updatedAt: serverTimestamp(),
      updatedBy: user.uid,
    });
    transaction.set(audit, {
      before: editableData(current),
      after,
      revision,
      actor: user.uid,
      at: serverTimestamp(),
    });
  });
  return after;
}
