import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import ExcelJS from "exceljs";
import { parseWorkbook, checkXlsxArchive } from "../src/bulk-workbook.mjs";
import {
  draftKey,
  restorableDraft,
  DRAFT_LIFETIME_MS,
} from "../src/import-progress.mjs";
import { lookupLocations } from "../src/location-client.js";
import {
  IMPORT_HEADERS,
  validateImportRows,
  assessLocation,
  resolvedImportData,
  distanceKm,
  reviewCsv,
} from "../src/bulk-domain.mjs";
const values = [
  "000042",
  "Test household",
  "+234 800 000 0000",
  "Kaduna",
  "Test community, Kaduna, Nigeria",
  "",
  "",
];
const precise = {
  latitude: 10.5,
  longitude: 7.4,
  locationType: "ROOFTOP",
  partialMatch: false,
};
test("bulk schema preserves exact identifiers and phone text, requires all five text fields", () => {
  const [row] = validateImportRows([IMPORT_HEADERS, values]);
  assert.equal(row.data.project, "000042");
  assert.equal(row.errors.length, 0);
  for (let i = 0; i < 5; i++) {
    const altered = [...values];
    altered[i] = "";
    assert.ok(validateImportRows([IMPORT_HEADERS, altered])[0].errors.length);
  }
  for (const i of [0, 2]) {
    const altered = [...values];
    altered[i] = 42;
    assert.match(
      validateImportRows([IMPORT_HEADERS, altered])[0].errors.join(" "),
      /must be text/,
    );
  }
});
test("coordinates must be a complete valid pair; zero is a valid coordinate", () => {
  for (const coords of [
    ["1", ""],
    [91, 7],
    [1, -181],
    ["Infinity", 7],
    ["0x10", 7],
  ])
    assert.ok(
      validateImportRows([
        IMPORT_HEADERS,
        [...values.slice(0, 5), ...coords],
      ])[0].errors.length,
    );
  assert.equal(
    validateImportRows([IMPORT_HEADERS, [...values.slice(0, 5), 0, 0]])[0]
      .errors.length,
    0,
  );
});
test("duplicate file IDs, wrong headers and oversized imports are rejected", () => {
  assert.ok(
    validateImportRows([IMPORT_HEADERS, values, values]).every((r) =>
      r.errors.some((e) => e.includes("repeated")),
    ),
  );
  assert.throws(
    () => validateImportRows([["Wrong header"], values]),
    /headings/,
  );
  assert.throws(
    () => validateImportRows([IMPORT_HEADERS, ...Array(1001).fill(values)]),
    /1000/,
  );
});
test("precise, approximate, missing and distant locations have distinct review outcomes", () => {
  const [row] = validateImportRows([IMPORT_HEADERS, values]);
  const assessment = assessLocation(row.data, precise);
  assert.equal(assessment.status, "ready");
  assert.equal(assessment.choice, "geocoded");
  assert.equal(resolvedImportData({ ...row, ...assessment }).latitude, 10.5);
  assert.equal(
    assessLocation(row.data, { ...precise, locationType: "APPROXIMATE" })
      .status,
    "review",
  );
  assert.equal(
    assessLocation(row.data, { ...precise, partialMatch: true }).status,
    "review",
  );
  assert.equal(
    assessLocation(row.data, { error: "No match" }).status,
    "invalid",
  );
  const provided = { ...row.data, latitude: 0, longitude: 0 };
  assert.equal(assessLocation(provided, precise).status, "review");
  assert.equal(
    assessLocation({ ...row.data, ...precise }, precise).choice,
    "provided",
  );
  assert.equal(
    assessLocation(provided, { error: "No match" }).status,
    "review",
  );
  assert.throws(() => resolvedImportData(row), /Resolve/);
  assert.ok(
    distanceKm({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 1 }) >
      111,
  );
});
test("xlsx template has exact headers and text formats; formulas cannot be silently imported", async () => {
  const bytes = await fs.readFile("public/Save80-Import-Template.xlsx");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes);
  const sheet = wb.getWorksheet("Records");
  assert.deepEqual(sheet.getRow(1).values.slice(1), IMPORT_HEADERS);
  assert.equal(sheet.getCell("A2").numFmt, "@");
  sheet.getRow(2).values = values;
  const buffer = await wb.xlsx.writeBuffer();
  const parsed = await parseWorkbook(
    buffer.buffer.slice(
      buffer.byteOffset,
      buffer.byteOffset + buffer.byteLength,
    ),
  );
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].errors.length, 0);
  sheet.getCell("B2").value = {
    formula: '"Test household"',
    result: "Test household",
  };
  const formula = await wb.xlsx.writeBuffer();
  assert.ok(
    (
      await parseWorkbook(
        formula.buffer.slice(
          formula.byteOffset,
          formula.byteOffset + formula.byteLength,
        ),
      )
    )[0].errors.some((e) => e.includes("formulas")),
  );
});
test("malformed archives and formula-like result cells are handled safely", () => {
  assert.throws(() => checkXlsxArchive(new ArrayBuffer(30)), /valid/);
  const csv = reviewCsv([
    {
      row: 2,
      data: { project: "=2+2" },
      status: "invalid",
      errors: ["bad"],
      reason: "",
    },
  ]);
  assert.ok(csv.includes("'=2+2"));
});
test("single-row bulk checks keep admin batching and lookup failures remain reviewable", async () => {
  const originalFetch = globalThis.fetch;
  try {
    let sent;
    globalThis.fetch = async (_url, options) => {
      sent = JSON.parse(options.body);
      return Response.json({ results: [{ error: "No address match" }] });
    };
    const user = { getIdToken: async () => "local-test-token" };
    const result = await lookupLocations(user, ["Test address"], undefined, {
      bulk: true,
    });
    assert.deepEqual(sent, { addresses: ["Test address"] });
    assert.equal(result[0].error, "No address match");
    globalThis.fetch = async () =>
      Response.json({ error: "Service unavailable" }, { status: 503 });
    assert.equal(
      (await lookupLocations(user, ["Test address"]))[0].error,
      "Service unavailable",
    );
    globalThis.fetch = async () =>
      Response.json({ error: "Denied" }, { status: 403 });
    await assert.rejects(
      () => lookupLocations(user, ["Test address"]),
      /Denied/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a full 1,000-row upload preserves all IDs and rejects row 1,001", async () => {
  const matrix = [
    IMPORT_HEADERS,
    ...Array.from({ length: 1000 }, (_, i) => [
      String(i).padStart(9, "0"),
      ...values.slice(1),
    ]),
  ];
  const prepared = validateImportRows(matrix);
  assert.equal(prepared.length, 1000);
  assert.equal(prepared[999].data.project, "000000999");
  assert.ok(prepared.every((r) => !r.errors.length));
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("Records");
  matrix.forEach((r) => sheet.addRow(r));
  const buffer = await wb.xlsx.writeBuffer();
  const parsed = await parseWorkbook(
    buffer.buffer.slice(
      buffer.byteOffset,
      buffer.byteOffset + buffer.byteLength,
    ),
  );
  assert.equal(parsed.length, 1000);
  assert.ok(parsed.every((r) => !r.errors.length));
  assert.throws(
    () => validateImportRows([...matrix, ["another-id", ...values.slice(1)]]),
    /1000/,
  );
});
test("saved progress is scoped to account/project and retains the idempotent import identity", () => {
  const now = Date.now(),
    rows = validateImportRows([IMPORT_HEADERS, values]);
  rows[0].status = "imported";
  const draft = {
    version: 1,
    userId: "admin-a",
    importId: "abcdefghijklmnopqrst",
    fileName: "stoves.xlsx",
    rows,
    savedAt: now,
  };
  assert.notEqual(draftKey("p", "admin-a"), draftKey("p", "admin-b"));
  assert.notEqual(draftKey("p", "admin-a"), draftKey("q", "admin-a"));
  assert.equal(restorableDraft(draft, "admin-a", now).importId, draft.importId);
  assert.equal(
    restorableDraft(draft, "admin-a", now).rows[0].status,
    "imported",
  );
  assert.equal(restorableDraft(draft, "admin-b", now), null);
  assert.equal(
    restorableDraft(draft, "admin-a", now + DRAFT_LIFETIME_MS + 1),
    null,
  );
  assert.equal(restorableDraft({ ...draft, version: 2 }, "admin-a", now), null);
});
