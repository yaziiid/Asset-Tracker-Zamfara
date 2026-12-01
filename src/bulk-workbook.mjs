import ExcelJS from "exceljs";
import { MAX_IMPORT_BYTES, validateImportRows } from "./bulk-domain.mjs";

// Bound decompressed content before handing the file to the XLSX reader.
export function checkXlsxArchive(buffer) {
  if (buffer.byteLength > MAX_IMPORT_BYTES)
    throw new Error("The Excel file must be 2 MB or smaller.");
  const view = new DataView(buffer);
  let end = -1;
  for (
    let p = view.byteLength - 22;
    p >= Math.max(0, view.byteLength - 65557);
    p--
  ) {
    if (view.getUint32(p, true) === 0x06054b50) {
      end = p;
      break;
    }
  }
  if (end < 0)
    throw new Error("Choose a valid .xlsx file saved from the template.");
  const count = view.getUint16(end + 10, true);
  let cursor = view.getUint32(end + 16, true),
    size = 0;
  if (count > 1000 || !count)
    throw new Error(
      "This workbook is too complex. Copy the data into a fresh template.",
    );
  for (let n = 0; n < count; n++) {
    if (
      cursor + 46 > view.byteLength ||
      view.getUint32(cursor, true) !== 0x02014b50
    )
      throw new Error("Invalid Excel archive.");
    size += view.getUint32(cursor + 24, true);
    if (size > 20 * 1024 * 1024)
      throw new Error(
        "The expanded workbook is too large. Use a fresh template with up to 1,000 stoves.",
      );
    cursor +=
      46 +
      view.getUint16(cursor + 28, true) +
      view.getUint16(cursor + 30, true) +
      view.getUint16(cursor + 32, true);
  }
}

export async function parseWorkbook(buffer) {
  checkXlsxArchive(buffer);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet("Records");
  if (!sheet)
    throw new Error(
      "The workbook needs a sheet named Records. Download the template.",
    );
  if (sheet.rowCount > 5000 || sheet.columnCount > 7)
    throw new Error(
      "Keep the seven template columns and at most 1,000 completed rows.",
    );
  const matrix = [];
  const cellErrors = new Map();
  for (let r = 1; r <= sheet.rowCount; r++) {
    const values = [];
    for (let c = 1; c <= 7; c++) {
      const value = sheet.getRow(r).getCell(c).value;
      if (value !== null && typeof value === "object") {
        if (!cellErrors.has(r)) cellErrors.set(r, []);
        cellErrors
          .get(r)
          .push(
            `Column ${c}: use plain text or numbers, without formulas, links or dates.`,
          );
        values.push("[unsupported cell]");
      } else values.push(value ?? "");
    }
    matrix.push(values);
  }
  const rows = validateImportRows(matrix);
  for (const row of rows)
    if (cellErrors.has(row.row)) {
      row.errors.push(...cellErrors.get(row.row));
      row.status = "invalid";
    }
  return rows;
}
