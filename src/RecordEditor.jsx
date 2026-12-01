import { useEffect, useRef, useState } from "react";
import { collection, getDocs, limit, orderBy, query } from "firebase/firestore";
import { X, LocateFixed, History } from "lucide-react";
import { db } from "./firebase.js";
import { editRecord } from "./record-store.js";
import { lookupLocations } from "./location-client.js";
import { assessLocation } from "./bulk-domain.mjs";

export default function RecordEditor({ record, user, onClose, onSaved }) {
  const dialog = useRef(null);
  const [form, setForm] = useState({ ...record }),
    [busy, setBusy] = useState(false),
    [finding, setFinding] = useState(false),
    [error, setError] = useState(""),
    [location, setLocation] = useState(null),
    [history, setHistory] = useState(null),
    [historyError, setHistoryError] = useState("");
  const locationChanged = ["address", "latitude", "longitude"].some(
    (key) => String(form[key]) !== String(record[key]),
  );
  useEffect(() => {
    const previous = document.activeElement;
    dialog.current.showModal();
    return () => {
      previous?.focus?.();
    };
  }, []);
  function update(event) {
    const { name, value } = event.target;
    setForm((old) => ({ ...old, [name]: value }));
    if (["address", "latitude", "longitude"].includes(name)) setLocation(null);
  }
  async function check() {
    setFinding(true);
    setError("");
    try {
      const [result] = await lookupLocations(user, [form.address]);
      const review = assessLocation(form, result);
      setLocation(review);
      if (review.status === "ready" && review.choice === "geocoded")
        setForm((old) => ({
          ...old,
          latitude: result.latitude,
          longitude: result.longitude,
        }));
    } catch (e) {
      setError(e.message);
    } finally {
      setFinding(false);
    }
  }
  async function save(event) {
    event.preventDefault();
    setError("");
    if (locationChanged && !location) {
      await check();
      return;
    }
    if (locationChanged && location?.status !== "ready") {
      setError(
        "Review the address result and choose a location before saving.",
      );
      return;
    }
    setBusy(true);
    try {
      const after = await editRecord(record, form, user);
      await onSaved({
        ...record,
        ...after,
        revision: (record.revision || 0) + 1,
      });
      onClose();
    } catch (e) {
      setError(
        e.code === "permission-denied"
          ? "You do not have permission to edit this record."
          : e.message,
      );
    } finally {
      setBusy(false);
    }
  }
  async function loadHistory() {
    setHistoryError("");
    setHistory([]);
    try {
      const result = await getDocs(
        query(
          collection(db, "records", record.id, "revisions"),
          orderBy("revision", "desc"),
          limit(10),
        ),
      );
      setHistory(result.docs.map((r) => ({ ...r.data(), id: r.id })));
    } catch {
      setHistoryError("Change history could not be loaded. Please try again.");
    }
  }
  function choose(choice) {
    if (choice === "geocoded")
      setForm((old) => ({
        ...old,
        latitude: location.result.latitude,
        longitude: location.result.longitude,
      }));
    setLocation((old) => ({ ...old, status: "ready", choice }));
  }
  return (
    <dialog
      ref={dialog}
      className="record-editor"
      aria-labelledby="edit-record-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy && !finding) onClose();
      }}
    >
      <div className="editor-heading">
        <div>
          <h2 id="edit-record-title">Edit record</h2>
          <p className="muted">
            Product ID: <strong>{record.project}</strong>
          </p>
        </div>
        <button
          className="icon-button"
          aria-label="Close edit form"
          disabled={busy || finding}
          onClick={onClose}
        >
          <X size={20} />
        </button>
      </div>
      <p className="muted small-text">
        Product ID and the original registration date are preserved. Changes are
        recorded in the history.
      </p>
      {error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}
      <form onSubmit={save}>
        <fieldset disabled={busy || finding} className="editor-fields">
          <div className="field-grid">
            {[
              ["name", "Recipient / household name", 2, 120],
              ["phone", "Phone number", 0, 30],
              ["state", "State / region", 2, 80],
            ].map(([name, label, minLength, maxLength]) => (
              <label key={name}>
                {label}
                <input
                  name={name}
                  value={form[name]}
                  onChange={update}
                  required={minLength > 0}
                  minLength={minLength}
                  maxLength={maxLength}
                  type={name === "phone" ? "tel" : "text"}
                />
              </label>
            ))}
          </div>
          <label>
            Household / delivery address
            <textarea
              name="address"
              value={form.address}
              onChange={update}
              required
              minLength={5}
              maxLength={500}
              rows={3}
            />
          </label>
          <div className="field-grid">
            {[
              ["latitude", 90],
              ["longitude", 180],
            ].map(([key, bound]) => (
              <label key={key}>
                {key === "latitude" ? "Latitude" : "Longitude"}
                <input
                  name={key}
                  type="number"
                  step="any"
                  min={-bound}
                  max={bound}
                  value={form[key]}
                  onChange={update}
                />
              </label>
            ))}
          </div>
          <button
            type="button"
            className="secondary small"
            onClick={check}
            disabled={form.address.trim().length < 5}
          >
            <LocateFixed size={16} />
            Check address and coordinates
          </button>
          {location && (
            <div
              className={`notice ${location.status === "ready" ? "" : "location-warning"}`}
              role="status"
            >
              {location.result && (
                <p>
                  {location.result.formattedAddress}
                  <br />
                  {location.result.latitude}, {location.result.longitude}
                </p>
              )}
              {location.issues.map((issue, i) => (
                <p key={i}>{issue}</p>
              ))}
              {location.status === "ready" ? (
                <p>
                  Location reviewed.{" "}
                  {location.choice === "geocoded"
                    ? "Address coordinates selected."
                    : "Entered coordinates selected."}
                </p>
              ) : (
                <div className="button-row">
                  {form.latitude !== "" && form.longitude !== "" && (
                    <button
                      type="button"
                      className="secondary small"
                      onClick={() => choose("provided")}
                    >
                      Keep entered coordinates
                    </button>
                  )}
                  {location.result && (
                    <button
                      type="button"
                      className="secondary small"
                      onClick={() => choose("geocoded")}
                    >
                      Use address coordinates
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </fieldset>
        <div className="form-submit">
          <button
            type="button"
            className="secondary"
            onClick={onClose}
            disabled={busy || finding}
          >
            Cancel
          </button>
          <button className="primary" disabled={busy || finding}>
            {busy
              ? "Saving…"
              : finding
                ? "Checking…"
                : locationChanged && !location
                  ? "Check location before saving"
                  : "Save changes"}
          </button>
        </div>
      </form>
      <div className="edit-history">
        <button
          type="button"
          className="text-button"
          onClick={loadHistory}
          disabled={busy || finding}
        >
          <History size={16} />
          View recent changes
        </button>
        {historyError && <p role="alert">{historyError}</p>}
        {history && !history.length && !historyError && (
          <p className="muted small-text">No saved changes yet.</p>
        )}
        {history?.map((h) => (
          <details key={h.id}>
            <summary>
              Revision {h.revision} ·{" "}
              {h.at?.toDate?.().toLocaleString() || "Saved"}
            </summary>
            <dl>
              {Object.keys(h.after)
                .filter((key) => h.before[key] !== h.after[key])
                .map((key) => (
                  <div key={key}>
                    <dt>
                      {
                        {
                          name: "Recipient",
                          address: "Address",
                          phone: "Phone",
                          state: "State / region",
                          latitude: "Latitude",
                          longitude: "Longitude",
                        }[key]
                      }
                    </dt>
                    <dd>
                      {String(h.before[key]) || "Blank"} →{" "}
                      {String(h.after[key]) || "Blank"}
                    </dd>
                  </div>
                ))}
            </dl>
          </details>
        ))}
      </div>
    </dialog>
  );
}
