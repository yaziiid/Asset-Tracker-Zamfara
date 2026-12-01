import { useEffect, useRef, useState } from "react";
import {
  Download,
  Upload,
  CheckCircle2,
  LoaderCircle,
  Square,
} from "lucide-react";
import {
  assessLocation,
  MAX_IMPORT_BYTES,
  resolvedImportData,
  reviewCsv,
} from "./bulk-domain.mjs";
import { existingProductIds, importRecord } from "./record-store.js";
import { lookupLocations } from "./location-client.js";
import {
  draftKey,
  restorableDraft,
  readDraft,
  saveDraft,
  deleteDraft,
} from "./import-progress.mjs";

function readExcel(file) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./excel-worker.js", import.meta.url), {
      type: "module",
    });
    const end = (error, rows) => {
      clearTimeout(timer);
      worker.terminate();
      error ? reject(new Error(error)) : resolve(rows);
    };
    const timer = setTimeout(
      () =>
        end(
          "This workbook took too long to read. Copy its values into a fresh template.",
        ),
      20000,
    );
    worker.onmessage = ({ data }) => end(data.error, data.rows);
    worker.onerror = () =>
      end("The Excel file could not be read. Save a fresh copy as .xlsx.");
    file
      .arrayBuffer()
      .then((data) => worker.postMessage(data, [data]))
      .catch(() => end("Cannot read this file."));
  });
}
const wait = (ms, signal) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    const cancel = () => {
      clearTimeout(timer);
      reject(new DOMException("Stopped", "AbortError"));
    };
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) cancel();
  });

export default function BulkImport({ user, onImported, onBusyChange }) {
  const [rows, setRows] = useState([]),
    [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [status, setStatus] = useState(""),
    [fileName, setFileName] = useState(""),
    [confirmed, setConfirmed] = useState(false),
    [restoring, setRestoring] = useState(true),
    [draftSaved, setDraftSaved] = useState(false),
    [draftError, setDraftError] = useState("");
  const rowsRef = useRef(rows),
    control = useRef(null),
    input = useRef(null),
    importId = useRef(crypto.randomUUID());
  rowsRef.current = rows;
  const progressKey = draftKey(
    import.meta.env.VITE_FIREBASE_PROJECT_ID,
    user.uid,
  );
  useEffect(() => {
    let cancelled = false;
    readDraft(progressKey)
      .then(async (saved) => {
        if (cancelled) return;
        const draft = restorableDraft(saved, user.uid);
        if (draft) {
          importId.current = draft.importId;
          setRows(draft.rows);
          setFileName(draft.fileName);
          setStatus(
            "Saved upload restored. Completed rows are kept; review and confirm before continuing.",
          );
        } else if (saved) await deleteDraft(progressKey);
      })
      .catch((e) => {
        if (!cancelled) setDraftError(e.message);
      })
      .finally(() => {
        if (!cancelled) setRestoring(false);
      });
    return () => {
      cancelled = true;
    };
  }, [progressKey, user.uid]);
  useEffect(() => {
    if (restoring || !rows.length) return;
    let cancelled = false;
    setDraftSaved(false);
    const timer = setTimeout(() => {
      const persist = saveDraft(progressKey, {
        version: 1,
        userId: user.uid,
        fileName,
        importId: importId.current,
        rows,
        savedAt: Date.now(),
      });
      persist
        .then(() => {
          if (!cancelled) {
            setDraftSaved(true);
            setDraftError("");
          }
        })
        .catch((e) => {
          if (!cancelled) setDraftError(e.message);
        });
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [rows, fileName, restoring, progressKey, user.uid]);
  async function discardDraft() {
    if (
      !window.confirm(
        "Discard this upload and its saved preview? Records already imported will remain in the database.",
      )
    )
      return;
    try {
      await deleteDraft(progressKey);
      setRows([]);
      setFileName("");
      setConfirmed(false);
      setError("");
      setDraftError("");
      importId.current = crypto.randomUUID();
      setStatus(
        "Upload draft discarded. Imported database records are unchanged.",
      );
    } catch (e) {
      setDraftError(e.message);
    }
  }

  useEffect(() => {
    onBusyChange(Boolean(busy) || restoring);
    return () => onBusyChange(false);
  }, [busy, restoring, onBusyChange]);
  useEffect(() => () => control.current?.abort(), []);
  useEffect(() => {
    const warn = (event) => {
      if (
        busy ||
        (!draftSaved &&
          rows.some((r) => !["imported", "skipped"].includes(r.status)))
      ) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy, rows, draftSaved]);
  function patch(rowNumber, changes) {
    setRows((old) =>
      old.map((row) => (row.row === rowNumber ? { ...row, ...changes } : row)),
    );
    setConfirmed(false);
  }
  async function openFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy("read");
    setError("");
    setStatus("Reading the Excel file and checking Product IDs…");
    setConfirmed(false);
    try {
      if (!/\.xlsx$/i.test(file.name))
        throw new Error(
          "Choose an Excel .xlsx file. Save older .xls files as .xlsx first.",
        );
      if (file.size > MAX_IMPORT_BYTES)
        throw new Error("The file must be 2 MB or smaller.");
      const parsed = await readExcel(file);
      const existing = await existingProductIds(parsed, (checked) =>
        setStatus(`Checking Product IDs: ${checked} of ${parsed.length}…`),
      );
      parsed.forEach((row) => {
        if (existing.has(row.data.project)) {
          row.status = "invalid";
          row.errors.push(
            "Product ID already exists in the database. Nothing will be overwritten.",
          );
        }
      });
      importId.current = crypto.randomUUID();
      setFileName(file.name);
      setRows(parsed);
      setStatus(
        `${parsed.length} rows read. Check locations, then review before importing.`,
      );
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
      event.target.value = "";
    }
  }
  async function checkLocations() {
    setBusy("check");
    setError("");
    setConfirmed(false);
    const controller = new AbortController();
    control.current = controller;
    const pending = rowsRef.current.filter((r) => r.status === "pending");
    try {
      for (let i = 0; i < pending.length; i += 5) {
        if (controller.signal.aborted) break;
        const group = pending.slice(i, i + 5);
        setStatus(
          `Checking addresses ${i + 1}–${Math.min(i + 5, pending.length)} of ${pending.length}…`,
        );
        const started = Date.now();
        const results = await lookupLocations(
          user,
          group.map((r) => r.data.address),
          controller.signal,
          { bulk: true },
        );
        if (!Array.isArray(results) || results.length !== group.length)
          throw new Error(
            "The address service returned an incomplete response. Recheck the remaining rows.",
          );
        setRows((old) =>
          old.map((row) => {
            const index = group.findIndex((g) => g.row === row.row);
            return index === -1
              ? row
              : { ...row, ...assessLocation(row.data, results[index]) };
          }),
        );
        if (i + 5 < pending.length)
          await wait(
            Math.max(0, 3200 - (Date.now() - started)),
            controller.signal,
          );
      }
      setStatus(
        controller.signal.aborted
          ? "Location checks stopped. Completed results are kept."
          : "Location checks finished. Review warnings before importing.",
      );
    } catch (e) {
      e.name === "AbortError"
        ? setStatus("Location checks stopped. Completed results are kept.")
        : setError(e.message);
    } finally {
      setBusy("");
      control.current = null;
    }
  }
  async function save() {
    if (!confirmed || !canImport) return;
    setBusy("save");
    setError("");
    const controller = new AbortController();
    control.current = controller;
    const ready = rowsRef.current.filter((r) =>
      ["ready", "failed"].includes(r.status),
    );
    let saved = 0;
    try {
      for (const row of ready) {
        if (controller.signal.aborted) break;
        setStatus(`Importing ${saved + 1} of ${ready.length}…`);
        try {
          await importRecord(
            resolvedImportData({ ...row, status: "ready" }),
            user,
            importId.current,
            row,
          );
          patch(row.row, { status: "imported", saveError: "" });
          saved++;
        } catch (e) {
          patch(row.row, {
            status: "failed",
            saveError:
              e.code === "permission-denied"
                ? "Access denied. Ask an administrator to check your access."
                : e.message,
          });
          setError(
            "Import paused after a failed row. Completed rows are saved. Review the failure and retry the remaining rows.",
          );
          break;
        }
      }
      setStatus(
        `${saved} ${saved === 1 ? "stove" : "stoves"} saved in this attempt.${controller.signal.aborted ? " Import stopped after the current row." : ""}`,
      );
      if (saved) await onImported();
    } finally {
      setBusy("");
      control.current = null;
      setConfirmed(false);
    }
  }
  function resolve(row, choice) {
    patch(row.row, {
      choice,
      status: choice && row.reason.trim().length >= 5 ? "ready" : "review",
    });
  }
  function report() {
    const url = URL.createObjectURL(
      new Blob([reviewCsv(rows)], { type: "text/csv;charset=utf-8" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "save80-import-results.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const count = (value) => rows.filter((r) => r.status === value).length;
  const unresolved = rows.some(
    (r) => !["ready", "imported", "skipped", "failed"].includes(r.status),
  );
  const canImport =
    rows.some((r) => ["ready", "failed"].includes(r.status)) && !unresolved;
  return (
    <section className="bulk-import" aria-label="Bulk Excel import">
      <div className="page-heading">
        <div>
          <h1>Bulk upload</h1>
          <p className="muted">
            One stove per row. Review the file before adding records.
          </p>
        </div>
        <a
          className="secondary small"
          href="/Save80-Import-Template.xlsx"
          download
        >
          <Download size={17} />
          Download Excel template
        </a>
      </div>
      <div className="import-instructions data-panel">
        <ol>
          <li>
            Fill the Records sheet. Product ID, recipient, phone, state/region
            and full delivery address are mandatory. Product IDs and phones must
            be text.
          </li>
          <li>
            Leave both coordinates blank to find the location from the address.
            If supplied, both latitude and longitude are required.
          </li>
          <li>
            Upload up to 1,000 stoves (.xlsx, maximum 2 MB). Address checks send
            delivery addresses to Google. Review matches over 5 km apart and
            approximate results.
          </li>
        </ol>
        <p className="muted small-text">
          Model is Save80; count is one stove. Registration dates are generated
          when saved and remain hidden in Records. Bulk upload never changes
          existing records.
        </p>
        <input
          ref={input}
          className="sr-only"
          tabIndex={-1}
          aria-label="Excel workbook file"
          type="file"
          accept=".xlsx"
          onChange={openFile}
          disabled={Boolean(busy) || restoring}
        />
        <div className="button-row">
          <button
            className="primary"
            disabled={Boolean(busy) || restoring}
            onClick={() => input.current.click()}
          >
            <Upload size={17} />
            {rows.length ? "Replace file" : "Choose Excel file"}
          </button>
          {fileName && <span className="import-filename">{fileName}</span>}
        </div>
      </div>
      {restoring && (
        <div className="notice" role="status">
          Checking for a saved upload…
        </div>
      )}
      {draftError && (
        <div className="notice error" role="alert">
          {draftError}
        </div>
      )}
      {rows.length > 0 && (
        <div className="draft-status">
          <span role="status">
            {draftSaved
              ? "Progress saved in this browser. Resume within 7 days on this account."
              : "Saving upload progress…"}
          </span>
          <button
            className="text-button"
            disabled={Boolean(busy) || restoring}
            onClick={discardDraft}
          >
            Discard saved upload
          </button>
        </div>
      )}
      {error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}
      {status && (
        <div className="notice" role="status">
          {busy && <LoaderCircle size={17} className="spin" />} {status}
        </div>
      )}
      {rows.length > 0 && (
        <div className="data-panel import-preview">
          <div className="import-summary">
            <span>{rows.length} total</span>
            <span>{count("ready")} ready</span>
            <span>
              {count("review") + count("invalid") + count("failed")} need
              attention
            </span>
            <span>{count("skipped")} skipped</span>
            <span>{count("imported")} imported</span>
          </div>
          <div className="button-row">
            <button
              className="secondary small"
              disabled={Boolean(busy) || !count("pending")}
              onClick={checkLocations}
            >
              Check remaining locations ({count("pending")})
            </button>
            <button
              className="secondary small"
              onClick={report}
              disabled={Boolean(busy) || restoring}
            >
              <Download size={16} />
              Download results
            </button>
            {busy && (
              <button
                className="secondary small"
                disabled={busy === "read"}
                onClick={() => control.current?.abort()}
              >
                <Square size={15} />
                Stop
              </button>
            )}
          </div>
          <p className="muted small-text">
            Scroll horizontally to view every column. Invalid rows must be
            corrected in Excel and reuploaded, or explicitly skipped.
          </p>
          <div
            className="table-scroll"
            role="region"
            aria-label="Excel upload preview"
            tabIndex={0}
          >
            <table className="import-table">
              <thead>
                <tr>
                  {[
                    "Excel row",
                    "Product ID",
                    "Recipient / phone",
                    "Address / region",
                    "Location check",
                    "Action",
                  ].map((h) => (
                    <th key={h} scope="col">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.row}>
                    <td>{row.row}</td>
                    <td>
                      <strong>{String(row.data.project)}</strong>
                      <small className={`import-status status-${row.status}`}>
                        {row.status}
                      </small>
                    </td>
                    <td>
                      {String(row.data.name)}
                      <small>{String(row.data.phone)}</small>
                    </td>
                    <td>
                      {String(row.data.address)}
                      <small>{String(row.data.state)}</small>
                    </td>
                    <td>
                      <ul className="row-errors">
                        {[...row.errors, ...(row.issues || []), row.saveError]
                          .filter(Boolean)
                          .map((v, i) => (
                            <li key={i}>{v}</li>
                          ))}
                      </ul>
                      {row.result && (
                        <div className="location-result">
                          <span>
                            Address result:{" "}
                            {row.result.formattedAddress ||
                              "No formatted address returned"}
                          </span>
                          <small>
                            {row.result.latitude}, {row.result.longitude} ·{" "}
                            {row.result.locationType}
                          </small>
                        </div>
                      )}
                      {row.data.latitude !== "" && (
                        <small>
                          File coordinates: {String(row.data.latitude)},{" "}
                          {String(row.data.longitude)}
                        </small>
                      )}
                      {row.status === "ready" && (
                        <span className="ready-label">
                          <CheckCircle2 size={14} />
                          Ready ·{" "}
                          {row.choice === "provided"
                            ? "file coordinates"
                            : "address coordinates"}
                        </span>
                      )}
                      {row.status === "pending" && (
                        <span>Awaiting address check</span>
                      )}
                    </td>
                    <td>
                      {![
                        "imported",
                        "skipped",
                        "invalid",
                        "pending",
                        "failed",
                      ].includes(row.status) &&
                        Boolean(row.issues?.length) && (
                          <fieldset
                            disabled={Boolean(busy) || restoring}
                            className="location-resolution"
                          >
                            <legend>Choose location for row {row.row}</legend>
                            <select
                              aria-label={`Location choice for row ${row.row}`}
                              value={row.choice}
                              onChange={(e) => resolve(row, e.target.value)}
                            >
                              <option value="">Choose…</option>
                              {row.data.latitude !== "" && (
                                <option value="provided">
                                  Keep file coordinates
                                </option>
                              )}
                              {row.result && (
                                <option value="geocoded">
                                  Use address coordinates
                                </option>
                              )}
                            </select>
                            <label>
                              Review note
                              <input
                                maxLength={300}
                                minLength={5}
                                placeholder="Why is this location correct?"
                                value={row.reason}
                                onChange={(e) =>
                                  patch(row.row, {
                                    reason: e.target.value,
                                    status:
                                      row.choice &&
                                      e.target.value.trim().length >= 5
                                        ? "ready"
                                        : "review",
                                  })
                                }
                              />
                            </label>
                          </fieldset>
                        )}
                      {row.status === "invalid" && !row.errors.length && (
                        <button
                          className="text-button"
                          disabled={Boolean(busy) || restoring}
                          onClick={() => patch(row.row, { status: "pending" })}
                        >
                          Recheck address
                        </button>
                      )}
                      {!["imported", "skipped"].includes(row.status) && (
                        <button
                          className="text-button"
                          disabled={Boolean(busy) || restoring}
                          onClick={() =>
                            patch(row.row, {
                              previousStatus: row.status,
                              status: "skipped",
                            })
                          }
                        >
                          Skip row
                        </button>
                      )}
                      {row.status === "skipped" && (
                        <button
                          className="text-button"
                          disabled={Boolean(busy) || restoring}
                          onClick={() =>
                            patch(row.row, {
                              status: row.previousStatus || "pending",
                            })
                          }
                        >
                          Undo skip
                        </button>
                      )}
                      {row.status === "imported" && (
                        <CheckCircle2 aria-label="Imported" size={18} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="import-confirm">
            <label className="check-label">
              <input
                type="checkbox"
                checked={confirmed}
                disabled={!canImport || Boolean(busy)}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              I have reviewed the locations and {count("skipped")} skipped rows.
              Add {count("ready") + count("failed")} stoves.
            </label>
            <button
              className="primary"
              onClick={save}
              disabled={!canImport || !confirmed || Boolean(busy)}
            >
              {busy === "save" ? "Importing…" : "Import reviewed records"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
