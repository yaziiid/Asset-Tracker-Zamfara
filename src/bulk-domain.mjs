export const IMPORT_HEADERS = [
  "Product ID",
  "Recipient name",
  "Phone number",
  "State / region",
  "Delivery address",
  "Latitude",
  "Longitude",
];
export const MAX_IMPORT_ROWS = 1000;
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
export const LOCATION_DISTANCE_KM = 5;
const fields = [
  "project",
  "name",
  "phone",
  "state",
  "address",
  "latitude",
  "longitude",
];

export function validateImportRows(matrix) {
  if (
    !matrix.length ||
    matrix[0].length !== 7 ||
    IMPORT_HEADERS.some((header, i) => matrix[0][i] !== header)
  )
    throw new Error(
      "Use the template's Records sheet and keep all seven column headings unchanged.",
    );
  const rows = [];
  const limits = {
    project: [1, 120],
    name: [2, 120],
    phone: [1, 30],
    state: [2, 80],
    address: [5, 500],
  };
  matrix.slice(1).forEach((values, index) => {
    if (values.every((v) => v === "" || v == null)) return;
    const errors = [];
    const data = Object.fromEntries(
      fields.map((key, i) => [
        key,
        typeof values[i] === "string" ? values[i].trim() : (values[i] ?? ""),
      ]),
    );
    for (const [key, [min, max]] of Object.entries(limits)) {
      if (typeof data[key] !== "string")
        errors.push(
          `${IMPORT_HEADERS[fields.indexOf(key)]} must be text. Format the cell as Text to preserve leading zeroes.`,
        );
      else if (data[key].length < min || data[key].length > max)
        errors.push(
          `${IMPORT_HEADERS[fields.indexOf(key)]} is required (${min}–${max} characters).`,
        );
    }
    const supplied = [data.latitude, data.longitude].map((v) => v !== "");
    if (supplied[0] !== supplied[1])
      errors.push("Enter both latitude and longitude, or leave both blank.");
    if (supplied.some(Boolean)) {
      for (const [key, max] of [
        ["latitude", 90],
        ["longitude", 180],
      ]) {
        const value = data[key];
        const numeric =
          typeof value === "number" ||
          (typeof value === "string" &&
            /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value));
        if (
          !numeric ||
          !Number.isFinite(Number(value)) ||
          Math.abs(Number(value)) > max
        )
          errors.push(`${key} must be between -${max} and ${max}.`);
        else data[key] = Number(value);
      }
    }
    rows.push({
      row: index + 2,
      data,
      errors,
      status: errors.length ? "invalid" : "pending",
      choice: "",
      reason: "",
    });
  });
  if (!rows.length)
    throw new Error(
      "The Records sheet is empty. Add at least one stove beneath the headings.",
    );
  if (rows.length > MAX_IMPORT_ROWS)
    throw new Error(`Upload at most ${MAX_IMPORT_ROWS} stoves at a time.`);
  const counts = new Map();
  rows.forEach((r) =>
    counts.set(r.data.project, (counts.get(r.data.project) || 0) + 1),
  );
  rows.forEach((r) => {
    if (r.data.project && counts.get(r.data.project) > 1) {
      r.errors.push(
        "Product ID is repeated in this file. Correct the file or explicitly skip duplicate rows.",
      );
      r.status = "invalid";
    }
  });
  return rows;
}

export function distanceKm(a, b) {
  const rad = (v) => (v * Math.PI) / 180;
  const deltaLat = rad(b.latitude - a.latitude),
    deltaLng = rad(b.longitude - a.longitude);
  const h =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(rad(a.latitude)) *
      Math.cos(rad(b.latitude)) *
      Math.sin(deltaLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}

export function assessLocation(data, result) {
  const provided =
    data.latitude !== "" &&
    data.latitude != null &&
    data.longitude !== "" &&
    data.longitude != null;
  if (
    result.error ||
    !Number.isFinite(result.latitude) ||
    !Number.isFinite(result.longitude)
  )
    return {
      status: provided ? "review" : "invalid",
      choice: "",
      issues: [
        result.error ||
          "Address could not be located. Correct the address and recheck.",
      ],
      result: null,
      distance: null,
    };
  const distance = provided ? distanceKm(data, result) : null;
  const issues = [];
  if (distance !== null && distance > LOCATION_DISTANCE_KM)
    issues.push(
      `Coordinates are ${distance.toFixed(1)} km from the address result (review threshold: ${LOCATION_DISTANCE_KM} km).`,
    );
  if (
    result.partialMatch ||
    !["ROOFTOP", "RANGE_INTERPOLATED"].includes(result.locationType)
  )
    issues.push(
      "Google returned an approximate or partial address match. Check the community and location before importing.",
    );
  if (result.multipleMatches)
    issues.push(
      "Google found multiple possible addresses. Review the returned address.",
    );
  return {
    status: issues.length ? "review" : "ready",
    choice: issues.length ? "" : provided ? "provided" : "geocoded",
    issues,
    result,
    distance,
  };
}

export function resolvedImportData(row) {
  if (row.status !== "ready" || !["provided", "geocoded"].includes(row.choice))
    throw new Error("Resolve this row's location before importing.");
  return {
    ...row.data,
    ...(row.choice === "geocoded"
      ? { latitude: row.result.latitude, longitude: row.result.longitude }
      : {}),
    assetCount: 1,
  };
}

export function reviewCsv(rows) {
  const cell = (v) =>
    `"${String(v ?? "")
      .replace(/^[\s]*[=+@-]/, "'$&")
      .replaceAll('"', '""')}"`;
  return (
    "\uFEFF" +
    [
      ["Excel row", "Product ID", "Result", "Details"],
      ...rows.map((r) => [
        r.row,
        r.data.project,
        r.status,
        [...r.errors, ...(r.issues || []), r.reason].filter(Boolean).join(" "),
      ]),
    ]
      .map((r) => r.map(cell).join(","))
      .join("\r\n")
  );
}
