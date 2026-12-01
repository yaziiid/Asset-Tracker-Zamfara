import { after, before, beforeEach, test } from "node:test";
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from "@firebase/rules-unit-testing";
import { productDocumentId } from "../src/domain.mjs";
import { readFile } from "node:fs/promises";
import {
  doc,
  getDoc,
  getDocs,
  getCountFromServer,
  collection,
  query,
  orderBy,
  limit,
  setDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
  writeBatch,
} from "firebase/firestore";
let env;
before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-zamfara",
    firestore: { rules: await readFile("firestore.rules", "utf8") },
  });
});
after(async () => {
  await env?.cleanup();
});
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    for (const role of ["admin", "editor", "viewer"])
      await setDoc(doc(ctx.firestore(), "members", role), { role });
    await setDoc(doc(ctx.firestore(), "records", "old"), {
      name: "Existing project",
      createdAt: new Date(),
      date: "2023-01-01",
    });
  });
});
const db = (uid, verified = true) =>
  env.authenticatedContext(uid, { email_verified: verified }).firestore();
const productKey = await productDocumentId("0001");
const record = (uid) => ({
  name: "Council",
  address: "Gusau, Zamfara",
  phone: "",
  project: "0001",
  state: "Zamfara",
  latitude: 12,
  longitude: 6,
  assetCount: 1,
  date: "2026-10-27",
  createdAt: serverTimestamp(),
  createdBy: uid,
});
test("anonymous, unverified and unapproved accounts cannot read records", async () => {
  for (const store of [
    env.unauthenticatedContext().firestore(),
    db("editor", false),
    db("outsider"),
  ])
    await assertFails(getDoc(doc(store, "records", "old")));
});
test("approved roles can read paginated register; only editors and admins create", async () => {
  for (const role of ["admin", "editor", "viewer"]) {
    await assertSucceeds(
      getDocs(
        query(
          collection(db(role), "records"),
          orderBy("createdAt", "desc"),
          orderBy("__name__", "desc"),
          limit(1000),
        ),
      ),
    );
    const write = setDoc(doc(db(role), "records", productKey), record(role));
    if (role === "viewer") await assertFails(write);
    else await assertSucceeds(write);
    // use a different document for the next role
    await env.withSecurityRulesDisabled((ctx) =>
      deleteDoc(doc(ctx.firestore(), "records", productKey)),
    );
  }
});
test("clients cannot spoof creator or timestamp, store arbitrary fields, or invalid coordinates", async () => {
  for (const changes of [
    { createdBy: "admin" },
    { createdAt: new Date("2020-01-01") },
    { latitude: 91 },
    { longitude: -181 },
    { assetCount: -1 },
    { assetCount: 1.5 },
    { project: 1 },
    { name: "" },
    { secret: "extra" },
  ])
    await assertFails(
      setDoc(doc(db("editor"), "records", productKey), {
        ...record("editor"),
        ...changes,
      }),
    );
});
test("records are append-only", async () => {
  await assertFails(
    updateDoc(doc(db("admin"), "records", "old"), { name: "Changed" }),
  );
  await assertFails(deleteDoc(doc(db("admin"), "records", "old")));
});
test("users can inspect their own access; only admins can grant roles", async () => {
  await assertSucceeds(getDoc(doc(db("outsider"), "members", "outsider")));
  await assertFails(getDoc(doc(db("editor"), "members", "viewer")));
  await assertFails(
    setDoc(doc(db("outsider"), "members", "outsider"), { role: "admin" }),
  );
  await assertFails(
    setDoc(doc(db("editor"), "members", "other"), { role: "admin" }),
  );
  await assertSucceeds(
    setDoc(doc(db("admin"), "members", "other"), { role: "editor" }),
  );
  await assertFails(
    setDoc(doc(db("admin"), "members", "other"), { role: "owner" }),
  );
  await assertFails(
    setDoc(doc(db("admin"), "members", "other"), {
      role: "editor",
      extra: true,
    }),
  );
  await assertFails(
    setDoc(doc(db("admin"), "members", "admin"), { role: "viewer" }),
  );
  await assertFails(deleteDoc(doc(db("admin"), "members", "admin")));
});
test("no public collection listing, unknown paths or orphaned subcollections", async () => {
  await assertFails(
    getDocs(collection(env.unauthenticatedContext().firestore(), "records")),
  );
  await assertFails(
    setDoc(doc(db("admin"), "unknown", "id"), { role: "admin" }),
  );
  await assertFails(
    getDocs(collection(db("admin"), "records", "old", "private")),
  );
});
test("required omissions, oversized text and arbitrary role changes fail", async () => {
  for (const key of Object.keys(record("editor"))) {
    const r = record("editor");
    delete r[key];
    await assertFails(setDoc(doc(db("editor"), "records", productKey), r));
  }
  for (const key of [
    "name",
    "address",
    "phone",
    "project",
    "state",
    "createdBy",
  ])
    await assertFails(
      setDoc(doc(db("editor"), "records", productKey), {
        ...record("editor"),
        [key]: "x".repeat(10000),
      }),
    );
  await assertFails(
    updateDoc(doc(db("viewer"), "members", "viewer"), { role: "admin" }),
  );
  await assertFails(
    updateDoc(doc(db("editor"), "records", "old"), {
      createdBy: "admin",
      createdAt: new Date(),
      name: "x".repeat(10000),
      extra: true,
    }),
  );
});
test("a Product ID can only be created once, including under simultaneous registrations", async () => {
  const results = await Promise.allSettled([
    setDoc(doc(db("editor"), "records", productKey), record("editor")),
    setDoc(doc(db("admin"), "records", productKey), record("admin")),
  ]);
  if (results.filter((result) => result.status === "fulfilled").length !== 1)
    throw new Error("Exactly one duplicate registration must succeed.");
  await assertFails(
    setDoc(doc(db("editor"), "records", "different-id"), record("editor")),
  );
});
test("new stove registrations cannot group multiple stoves behind one Product ID", async () => {
  await assertFails(
    setDoc(doc(db("editor"), "records", productKey), {
      ...record("editor"),
      assetCount: 2,
    }),
  );
});

test("the overall stove count covers records beyond a table query and remains private", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    for (const id of ["count-one", "count-two"])
      await setDoc(doc(ctx.firestore(), "records", id), {
        name: "Count fixture",
        createdAt: new Date(),
      });
  });
  for (const role of ["admin", "editor", "viewer"]) {
    const collectionRef = collection(db(role), "records");
    const page = await getDocs(query(collectionRef, limit(1)));
    const overall = await getCountFromServer(collectionRef);
    if (page.size !== 1 || overall.data().count !== 3)
      throw new Error(
        "Overall count must include every record beyond the one-row page.",
      );
  }
  await assertFails(
    getCountFromServer(
      collection(env.unauthenticatedContext().firestore(), "records"),
    ),
  );
  await assertFails(getCountFromServer(collection(db("outsider"), "records")));
});

const editable = (r) =>
  Object.fromEntries(
    ["name", "address", "phone", "state", "latitude", "longitude"].map(
      (key) => [key, r[key]],
    ),
  );
async function seedEditable() {
  await setDoc(doc(db("editor"), "records", productKey), record("editor"));
  return (await getDoc(doc(db("editor"), "records", productKey))).data();
}
function changeBatch(store, before, changes = {}, auditChanges = {}) {
  const reference = doc(store, "records", productKey),
    auditId = "abcdefghijklmnopqrst";
  const after = {
    ...before,
    name: "Corrected recipient",
    ...changes,
    revision: (before.revision || 0) + 1,
    latestRevision: auditId,
    updatedBy: "editor",
    updatedAt: serverTimestamp(),
  };
  const batch = writeBatch(store);
  batch.set(reference, after);
  batch.set(doc(reference, "revisions", auditId), {
    before: editable(before),
    after: editable(after),
    revision: after.revision,
    actor: "editor",
    at: serverTimestamp(),
    ...auditChanges,
  });
  return batch;
}
test("audited editor correction preserves identity, registration date and creation metadata", async () => {
  const before = await seedEditable();
  await assertSucceeds(changeBatch(db("editor"), before).commit());
  const after = (await getDoc(doc(db("editor"), "records", productKey))).data();
  if (
    after.date !== before.date ||
    !after.createdAt.isEqual(before.createdAt) ||
    after.createdBy !== before.createdBy
  )
    throw new Error("Creation metadata changed");
  await assertSucceeds(
    getDocs(collection(db("viewer"), "records", productKey, "revisions")),
  );
  await assertFails(
    updateDoc(
      doc(
        db("editor"),
        "records",
        productKey,
        "revisions",
        "abcdefghijklmnopqrst",
      ),
      { actor: "admin" },
    ),
  );
  await assertFails(
    deleteDoc(
      doc(
        db("admin"),
        "records",
        productKey,
        "revisions",
        "abcdefghijklmnopqrst",
      ),
    ),
  );
});
test("edits reject missing audits, stale versions and forged before/after history", async () => {
  const before = await seedEditable();
  await assertFails(
    updateDoc(doc(db("editor"), "records", productKey), { name: "No history" }),
  );
  await assertFails(
    changeBatch(
      db("editor"),
      before,
      {},
      { before: { ...editable(before), name: "Forged" } },
    ).commit(),
  );
  await assertFails(
    changeBatch(
      db("editor"),
      before,
      {},
      { after: { ...editable(before), name: "Fake after" } },
    ).commit(),
  );
  await assertFails(
    changeBatch(db("editor"), before, {}, { actor: "admin" }).commit(),
  );
  await assertFails(
    changeBatch(
      db("editor"),
      before,
      {},
      { at: new Date("2020-01-01") },
    ).commit(),
  );
  await assertSucceeds(changeBatch(db("editor"), before).commit());
  await assertFails(changeBatch(db("editor"), before).commit());
});
test("updates validate schema and protect identity and original metadata", async () => {
  const before = await seedEditable();
  for (const changes of [
    { project: "Another ID" },
    { date: "2026-12-01" },
    { createdBy: "admin" },
    { createdAt: new Date("2020-01-01") },
    { assetCount: 2 },
    { latitude: 91 },
    { longitude: -181 },
    { address: "" },
    { name: "x".repeat(10000) },
    { phone: 4 },
    { state: null },
    { extra: true },
  ])
    await assertFails(changeBatch(db("editor"), before, changes).commit());
  const missing = { ...before };
  delete missing.address;
  await assertFails(setDoc(doc(db("editor"), "records", productKey), missing));
});
test("viewers, outsiders and unverified users cannot edit or create orphaned audit entries", async () => {
  const before = await seedEditable();
  for (const store of [
    db("viewer"),
    db("outsider"),
    db("editor", false),
    env.unauthenticatedContext().firestore(),
  ])
    await assertFails(changeBatch(store, before).commit());
  await assertFails(
    setDoc(
      doc(
        db("editor"),
        "records",
        productKey,
        "revisions",
        "abcdefghijklmnopqrst",
      ),
      {
        before: editable(before),
        after: editable(before),
        revision: 1,
        actor: "editor",
        at: serverTimestamp(),
      },
    ),
  );
});
test("Excel provenance requires an administrator and a nonempty phone; duplicates cannot overwrite", async () => {
  const imported = {
    ...record("admin"),
    phone: "+2340000000000",
    source: "excel",
    importId: "12345678901234567890",
    importNote: "",
    locationSource: "geocoded",
  };
  await assertFails(
    setDoc(doc(db("editor"), "records", productKey), {
      ...imported,
      createdBy: "editor",
    }),
  );
  for (const changes of [
    { phone: "" },
    { importId: "short" },
    { source: "other" },
    { importNote: "x".repeat(301) },
    { locationSource: "unknown" },
  ])
    await assertFails(
      setDoc(doc(db("admin"), "records", productKey), {
        ...imported,
        ...changes,
      }),
    );
  await assertSucceeds(
    setDoc(doc(db("admin"), "records", productKey), imported),
  );
  await assertFails(setDoc(doc(db("admin"), "records", productKey), imported));
});
