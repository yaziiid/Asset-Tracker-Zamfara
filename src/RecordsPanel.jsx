import { useEffect, useState } from "react";
import {
  Pencil,
  Upload,
  ClipboardList,
  Download,
  LoaderCircle,
  MapPin,
  Package,
  Plus,
  RefreshCw,
} from "lucide-react";
import RecordFilters from "./RecordFilters.jsx";
import { validMapPoints } from "./ui-preferences.mjs";
export default function RecordsPanel({
  records,
  totalRecords,
  totalError,
  filtered,
  more,
  loading,
  error,
  load,
  loadMore,
  canWrite,
  onRegister,
  onEdit,
  onImport,
  isAdmin,
  onMap,
  exportCsv,
  search,
  setSearch,
  state,
  setState,
  sort,
  setSort,
}) {
  const [tablePage, setTablePage] = useState(0);
  useEffect(() => setTablePage(0), [search, state, sort]);
  useEffect(
    () =>
      setTablePage((p) =>
        Math.min(p, Math.max(0, Math.ceil(filtered.length / 25) - 1)),
      ),
    [filtered.length],
  );
  const pageRecords = filtered.slice(tablePage * 25, tablePage * 25 + 25);
  const regions = new Set(
    records
      .map((r) =>
        String(r.state ?? "")
          .trim()
          .toLocaleLowerCase(),
      )
      .filter(Boolean),
  ).size;
  return (
    <section className="records-page">
      <div className="page-heading">
        <h1>Records</h1>
        <div className="button-row">
          {isAdmin && (
            <button className="secondary" onClick={onImport}>
              <Upload size={18} />
              Bulk upload
            </button>
          )}
          {canWrite && (
            <button className="primary" onClick={onRegister}>
              <Plus size={18} />
              Register stove
            </button>
          )}
        </div>
      </div>
      <div className="stats">
        <article>
          <div className="stat-label">
            STOVES REGISTERED
            <Package size={18} />
          </div>
          <strong aria-label="Total registered stoves" aria-live="polite">
            {totalRecords == null ? "—" : totalRecords.toLocaleString()}
          </strong>
          <span>All registered stoves</span>
        </article>
        <article>
          <div className="stat-label">
            STATES / REGIONS
            <ClipboardList size={18} />
          </div>
          <strong>{regions.toLocaleString()}</strong>
          <span>Where registered stoves are located</span>
        </article>
        <article>
          <div className="stat-label">
            LOCATIONS MAPPED
            <MapPin size={18} />
          </div>
          <strong>{validMapPoints(records).length.toLocaleString()}</strong>
          <span>Records with coordinates</span>
        </article>
      </div>
      {totalError && (
        <div className="notice error" role="alert">
          {totalError}
        </div>
      )}
      {error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}
      <div className="data-panel">
        <div className="records-tools">
          <RecordFilters
            {...{ records, search, setSearch, state, setState, sort, setSort }}
          />
          <div className="button-row">
            <button
              className="secondary small"
              onClick={() => load()}
              disabled={loading}
            >
              <RefreshCw size={16} />
              Refresh
            </button>
            <button
              className="secondary small"
              disabled={!filtered.length}
              onClick={exportCsv}
            >
              <Download size={16} />
              Export CSV
            </button>
          </div>
        </div>
        {loading && !records.length ? (
          <div className="empty">
            <LoaderCircle className="spin" />
            Loading records…
          </div>
        ) : (
          <>
            <p className="table-hint muted small-text">
              Select a row to open its stove on the map. Scroll horizontally for
              all columns.
            </p>
            <div
              className="table-scroll records-table-scroll"
              role="region"
              aria-label="Stove records table"
              tabIndex={0}
            >
              <table className={`records-table ${canWrite ? "has-edit" : ""}`}>
                <thead>
                  <tr>
                    {[
                      "Product ID",
                      "Recipient",
                      "Phone",
                      "Address",
                      "State / region",
                      "Latitude",
                      "Longitude",
                      "Model",
                      "Date",
                      ...(canWrite ? ["Edit"] : []),
                    ].map((label) => (
                      <th key={label} scope="col">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {pageRecords.map((r) => (
                    <tr
                      key={r.id}
                      className="record-row"
                      tabIndex={0}
                      aria-label={`Open stove ${r.project} on map`}
                      onClick={() => onMap(r.id)}
                      onKeyDown={(event) => {
                        if (
                          event.target === event.currentTarget &&
                          ["Enter", " "].includes(event.key)
                        ) {
                          event.preventDefault();
                          onMap(r.id);
                        }
                      }}
                    >
                      <td>
                        <strong>{r.project}</strong>
                      </td>
                      <td>{r.name}</td>
                      <td>{r.phone || "—"}</td>
                      <td>{r.address}</td>
                      <td>{r.state}</td>
                      <td>{r.latitude}</td>
                      <td>{r.longitude}</td>
                      <td>Save80</td>
                      <td aria-label="Date not displayed" />
                      {canWrite && (
                        <td>
                          <button
                            className="secondary small"
                            aria-label={`Edit ${r.project}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              onEdit(r);
                            }}
                          >
                            <Pencil size={15} />
                            Edit
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!filtered.length && (
              <div className="empty">
                <ClipboardList size={28} />
                <strong>
                  {error
                    ? "Records could not be loaded"
                    : "No records to display"}
                </strong>
                <span>
                  {error
                    ? "Use Refresh to try again."
                    : "Register a stove or adjust your search."}
                </span>
              </div>
            )}
            <div className="pagination">
              <span>
                {filtered.length ? tablePage * 25 + 1 : 0}–
                {Math.min((tablePage + 1) * 25, filtered.length)} of{" "}
                {filtered.length} loaded records
              </span>
              <div className="button-row">
                <button
                  className="secondary small"
                  disabled={tablePage === 0}
                  onClick={() => setTablePage((p) => p - 1)}
                >
                  Previous
                </button>
                <button
                  className="secondary small"
                  disabled={(tablePage + 1) * 25 >= filtered.length}
                  onClick={() => setTablePage((p) => p + 1)}
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
        {more && (
          <div className="load-more">
            <p className="muted small-text">
              Search, totals and export cover loaded records.
            </p>
            <button className="secondary" disabled={loading} onClick={loadMore}>
              {loading ? "Loading…" : "Load older records"}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
