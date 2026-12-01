import { parseWorkbook } from "./bulk-workbook.mjs";
self.onmessage = async ({ data }) => {
  try {
    self.postMessage({ rows: await parseWorkbook(data) });
  } catch (error) {
    self.postMessage({
      error:
        error.message ||
        "This workbook could not be read. Save it as .xlsx using the template.",
    });
  }
};
