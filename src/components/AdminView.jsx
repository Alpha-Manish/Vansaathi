import React, { useState } from "react";
import { api } from "../api/client.js";
import { usePrefs } from "../hooks/usePreferences.js";
import { formatShortDay } from "./TripToolbar.jsx";
import { HistoryCard } from "./HistoryCard.jsx";
import { Icon } from "./Icon.jsx";

function parseAcademicCalendarFile(text, fileName = "") {
  const trimmed = String(text || "").trim();
  if (!trimmed) return [];
  if (fileName.toLowerCase().endsWith(".json") || trimmed.startsWith("[")) {
    const parsed = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((row) => ({
      day: String(row.day || row.date || "").trim(),
      isHoliday: row.isHoliday !== undefined ? Boolean(row.isHoliday) : String(row.type || "holiday").toLowerCase() !== "school",
      label: String(row.label || row.reason || "").trim()
    }));
  }

  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const entries = [];
  for (let i = 0; i < lines.length; i += 1) {
    const parts = lines[i].split(",").map((p) => p.trim().replace(/^"|"$/g, ""));
    if (i === 0 && !/^\d{4}-\d{2}-\d{2}$/.test(parts[0])) continue; // skip header row
    const day = parts[0] || "";
    const rawType = String(parts[1] || "holiday").toLowerCase();
    const isHoliday = !["school", "working", "open", "false", "0"].includes(rawType);
    const label = parts.slice(2).join(", ").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      entries.push({ day, isHoliday, label });
    }
  }
  return entries;
}

export function AdminView({
  state,
  selectedVanId,
  onSelectVan,
  onStateUpdate,
  pickMode,
  setPickMode,
  pickedPoint,
  clearPickedPoint,
  onNotify
}) {
  const { t, intlLocale } = usePrefs();
  const [resolveTarget, setResolveTarget] = useState(null);
  const [resolveReason, setResolveReason] = useState("");
  const [resolving, setResolving] = useState(false);
  const [studentFormOpen, setStudentFormOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [name, setName] = useState("");
  const [accountMode, setAccountMode] = useState("new"); // "new" | "existing"
  const [accountEmail, setAccountEmail] = useState("");
  const [accountPass, setAccountPass] = useState("");
  const [parentId, setParentId] = useState(state.parents?.[0]?.id || "parent-1");

  const [addressMode, setAddressMode] = useState("existing"); // "existing" | "manual" | "map"
  const [stopId, setStopId] = useState(
    state.stops.find((s) => s.van_id === selectedVanId)?.id || ""
  );
  const [newStopName, setNewStopName] = useState("");
  const [pickupWin, setPickupWin] = useState("7:50–7:55 AM");
  const [dropoffWin, setDropoffWin] = useState("3:20–3:25 PM");
  const [adding, setAdding] = useState(false);

  const [calDate, setCalDate] = useState(state.day || state.today || "");
  const [calHoliday, setCalHoliday] = useState(true);
  const [calLabel, setCalLabel] = useState("");
  const [savingCal, setSavingCal] = useState(false);
  const [uploadingCal, setUploadingCal] = useState(false);

  const vanStops = state.stops.filter((s) => s.van_id === selectedVanId);
  const effectiveStopId = vanStops.some((s) => s.id === stopId) ? stopId : vanStops[0]?.id || "";
  const parents = state.parents || [];
  const effectiveParentId = parents.some((p) => p.id === parentId)
    ? parentId
    : parents[0]?.id || "parent-1";

  function switchAddressMode(mode) {
    setAddressMode(mode);
    setPickMode?.(mode === "map");
    if (mode !== "map") clearPickedPoint?.();
  }

  async function handleAddStudent(e) {
    e.preventDefault();
    if (!name.trim()) return;
    if (accountMode === "new" && !accountEmail.trim()) return;
    if (addressMode !== "existing" && !newStopName.trim()) return;
    if (addressMode === "map" && !pickedPoint) {
      onNotify?.("Tap anywhere on the map to place the student’s stop pin.");
      return;
    }

    setAdding(true);
    try {
      const payload = {
        name: name.trim(),
        vanId: selectedVanId,
        activeDay: state.day
      };

      if (accountMode === "new") {
        payload.account = {
          name: `${name.trim()} Family`,
          email: accountEmail.trim(),
          password: accountPass.trim() || "vansaathi123"
        };
      } else {
        payload.parentId = effectiveParentId;
      }

      if (addressMode === "existing") {
        payload.stopId = effectiveStopId;
      } else {
        payload.newStop = {
          name: newStopName.trim(),
          pickupWindow: pickupWin.trim() || "7:50–7:55 AM",
          dropoffWindow: dropoffWin.trim() || "3:20–3:25 PM",
          ...(addressMode === "map" && pickedPoint ? { x: pickedPoint.x, y: pickedPoint.y } : {})
        };
      }

      const next = await api.addStudent(payload);
      onStateUpdate(next);
      const createdMsg =
        accountMode === "new"
          ? `Added ${name.trim()} to route with account ${accountEmail.trim()}.`
          : `Added ${name.trim()} to route.`;
      setName("");
      setAccountEmail("");
      setAccountPass("");
      setNewStopName("");
      setPickMode?.(false);
      clearPickedPoint?.();
      if (addressMode !== "existing") setAddressMode("existing");
      onNotify?.(createdMsg);
    } catch (err) {
      onNotify?.(err.message || "Could not add student.");
    } finally {
      setAdding(false);
    }
  }

  async function handleSaveCalendar(e) {
    e.preventDefault();
    if (!calDate) return;
    setSavingCal(true);
    try {
      const next = await api.saveCalendarDay({
        day: calDate,
        isHoliday: calHoliday,
        label: calLabel.trim(),
        activeDay: state.day
      });
      onStateUpdate(next);
      setCalLabel("");
      onNotify?.(
        `Saved ${formatShortDay(calDate, state.today)} as ${
          calHoliday ? "School Holiday" : "School Day"
        }.`
      );
    } catch (err) {
      onNotify?.(err.message || "Could not update school calendar.");
    } finally {
      setSavingCal(false);
    }
  }

  async function handleRemoveOverride(day) {
    try {
      const next = await api.saveCalendarDay({ day, clear: true, activeDay: state.day });
      onStateUpdate(next);
      onNotify?.(`Restored default schedule for ${formatShortDay(day, state.today)}.`);
    } catch (err) {
      onNotify?.(err.message || "Could not remove calendar entry.");
    }
  }

  async function handleUploadCalendar(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadingCal(true);
    try {
      const text = await file.text();
      const entries = parseAcademicCalendarFile(text, file.name);
      if (!entries.length) {
        onNotify?.("No valid YYYY-MM-DD entries found. Use CSV (date,type,label) or JSON.");
        return;
      }
      const res = await api.importCalendar(entries, state.day);
      onStateUpdate(res.state);
      onNotify?.(`Imported ${res.importedCount} academic calendar entries.`);
    } catch (err) {
      onNotify?.(err.message || "Could not import academic calendar file.");
    } finally {
      setUploadingCal(false);
    }
  }

  function downloadSampleCsv() {
    const csv = [
      "date,type,label",
      "2026-12-25,holiday,Christmas Holiday",
      "2026-12-26,school,Saturday Half-Day",
      "2027-01-26,holiday,Republic Day"
    ].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "academic-calendar-sample.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleResolveAdminException(ex) {
    if (!resolveReason.trim()) return;
    setResolving(true);
    try {
      const next = await api.resolveException(ex.vanId, ex.studentId, state.day, resolveReason.trim());
      onStateUpdate(next);
      setResolveTarget(null);
      setResolveReason("");
      onNotify?.(`${t("droppedOff")}: ${ex.studentName}.`);
    } catch (err) {
      onNotify?.(err.message || "Could not resolve drop-off exception.");
    } finally {
      setResolving(false);
    }
  }

  return (
    <div className="stack admin-grid">
      {(state.exceptions || []).length > 0 && (
        <section className="panel side-panel admin-full" aria-label={t("dropoffExceptionTitle")}>
          <p className="eyebrow">ALERT</p>
          <h2>{t("dropoffExceptionTitle")} ({state.exceptions.length})</h2>
          <ul className="updates">
            {state.exceptions.map((ex) => (
              <li key={ex.studentId} className="unread">
                <div style={{ width: "100%" }}>
                  <strong>{ex.studentName}</strong>
                  <small>
                    {ex.vanCode} ·{" "}
                    {new Intl.DateTimeFormat(intlLocale, {
                      hour: "numeric",
                      minute: "2-digit"
                    }).format(ex.recordedAt)}
                  </small>
                  {ex.reason && <p>{ex.reason}</p>}
                  {resolveTarget === ex.studentId ? (
                    <div className="unable-form">
                      <input
                        type="text"
                        maxLength={160}
                        value={resolveReason}
                        onChange={(e) => setResolveReason(e.target.value)}
                        placeholder={t("safeHandoverPlaceholder")}
                      />
                      <button
                        type="button"
                        className="secondary"
                        disabled={resolving || !resolveReason.trim()}
                        onClick={() => handleResolveAdminException(ex)}
                      >
                        {t("saveReason")}
                      </button>
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={resolving}
                        onClick={() => {
                          setResolveTarget(null);
                          setResolveReason("");
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="secondary"
                      style={{ marginTop: "8px" }}
                      onClick={() => {
                        setResolveTarget(ex.studentId);
                        setResolveReason("");
                      }}
                    >
                      {t("resolveSafeHandover")}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="panel side-panel">
        <p className="eyebrow">FLEET OVERVIEW</p>
        <h2>School Vans ({state.vans.length})</h2>
        <p className="sub">Select a van to inspect its live map, riders, and notices.</p>

        <div className="fleet-list">
          {state.vans.map((van) => {
            const trips = state.trips[van.id] || {};
            const activeLeg =
              trips.pickup?.phase === "active"
                ? "Morning active"
                : trips.dropoff?.phase === "active"
                ? "Afternoon active"
                : "Standby";
            const riderCount = state.students.filter((s) => s.van_id === van.id).length;
            const driver = state.drivers.find((d) => d.id === van.driver_id);

            return (
              <button
                key={van.id}
                type="button"
                className={`fleet-card ${selectedVanId === van.id ? "active" : ""}`}
                onClick={() => onSelectVan(van.id)}
              >
                <div>
                  <strong>{van.code}</strong>
                  <small>
                    {driver ? driver.name : "Unassigned"} · {riderCount}/{van.capacity} riders
                  </small>
                </div>
                <span className={`mini-badge ${activeLeg !== "Standby" ? "live" : ""}`}>
                  {activeLeg}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="panel side-panel">
        <button
          type="button"
          className="accordion-toggle"
          aria-expanded={studentFormOpen}
          onClick={() => {
            const nextOpen = !studentFormOpen;
            setStudentFormOpen(nextOpen);
            if (!nextOpen) {
              setPickMode?.(false);
              clearPickedPoint?.();
            }
          }}
        >
          <div>
            <p className="eyebrow">ENROLLMENT & ROUTE</p>
            <h2>Add student to {state.vans.find((v) => v.id === selectedVanId)?.code}</h2>
          </div>
          <span className="accordion-chevron" aria-hidden="true">
            {studentFormOpen ? "▾" : "▸"}
          </span>
        </button>

        {studentFormOpen && (
          <>
            <p className="sub">
              Every student gets a sign-in account and is added directly to the van’s route.
            </p>

            <form className="admin-form" onSubmit={handleAddStudent}>
          <label className="field-label" htmlFor="new-student-name">
            Student name
          </label>
          <input
            id="new-student-name"
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Maya Kapoor"
          />

          <span className="field-label">Student / family account</span>
          <div className="mode-tabs" role="group" aria-label="Account mode">
            <button
              type="button"
              className={`day-pill ${accountMode === "new" ? "active" : ""}`}
              onClick={() => setAccountMode("new")}
            >
              Create new account
            </button>
            <button
              type="button"
              className={`day-pill ${accountMode === "existing" ? "active" : ""}`}
              onClick={() => setAccountMode("existing")}
            >
              Existing family ({parents.length})
            </button>
          </div>

          {accountMode === "new" ? (
            <>
              <label className="field-label" htmlFor="new-acc-email">
                Account email
              </label>
              <input
                id="new-acc-email"
                type="email"
                required
                value={accountEmail}
                onChange={(e) => setAccountEmail(e.target.value)}
                placeholder="maya.family@vansaathi.demo"
              />
              <label className="field-label" htmlFor="new-acc-pass">
                Password <span>(defaults to vansaathi123)</span>
              </label>
              <input
                id="new-acc-pass"
                type="password"
                value={accountPass}
                onChange={(e) => setAccountPass(e.target.value)}
                placeholder="Optional custom password"
              />
            </>
          ) : (
            <>
              <label className="field-label" htmlFor="new-student-parent">
                Select family account
              </label>
              <select
                id="new-student-parent"
                value={effectiveParentId}
                onChange={(e) => setParentId(e.target.value)}
              >
                {parents.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.email})
                  </option>
                ))}
              </select>
            </>
          )}

          <span className="field-label">Pickup & drop-off address</span>
          <div className="mode-tabs" role="group" aria-label="Address mode">
            <button
              type="button"
              className={`day-pill ${addressMode === "existing" ? "active" : ""}`}
              onClick={() => switchAddressMode("existing")}
            >
              Existing stop
            </button>
            <button
              type="button"
              className={`day-pill ${addressMode === "manual" ? "active" : ""}`}
              onClick={() => switchAddressMode("manual")}
            >
              Manual address
            </button>
            <button
              type="button"
              className={`day-pill ${addressMode === "map" ? "active" : ""}`}
              onClick={() => switchAddressMode("map")}
            >
              Pick on map
            </button>
          </div>

          {addressMode === "existing" ? (
            <>
              <label className="field-label" htmlFor="new-student-stop">
                Assigned route stop
              </label>
              <select
                id="new-student-stop"
                value={effectiveStopId}
                onChange={(e) => setStopId(e.target.value)}
              >
                {vanStops.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.pickup_window})
                  </option>
                ))}
              </select>
            </>
          ) : (
            <>
              <label className="field-label" htmlFor="new-stop-name">
                {addressMode === "map" ? "Stop / landmark name" : "Manual street address"}
              </label>
              <input
                id="new-stop-name"
                type="text"
                required
                value={newStopName}
                onChange={(e) => setNewStopName(e.target.value)}
                placeholder="e.g. 14 Lotus Enclave, Sector 4"
              />
              {addressMode === "map" && (
                <div className={`map-pick-status ${pickedPoint ? "ready" : ""}`}>
                  <Icon name="pin" size={15} />
                  <span>
                    {pickedPoint
                      ? `Map pin placed at (${pickedPoint.x}, ${pickedPoint.y})`
                      : "Tap anywhere on the Van location map to place this stop."}
                  </span>
                </div>
              )}
              <div className="two-col-fields">
                <div>
                  <label className="field-label" htmlFor="new-stop-pickup">
                    Pickup window
                  </label>
                  <input
                    id="new-stop-pickup"
                    type="text"
                    value={pickupWin}
                    onChange={(e) => setPickupWin(e.target.value)}
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="new-stop-dropoff">
                    Drop-off window
                  </label>
                  <input
                    id="new-stop-dropoff"
                    type="text"
                    value={dropoffWin}
                    onChange={(e) => setDropoffWin(e.target.value)}
                  />
                </div>
              </div>
            </>
          )}

          <button className="primary" type="submit" disabled={adding || !name.trim()}>
            <Icon name="person" size={16} />
            <span>{adding ? "Adding..." : "Add student & update route"}</span>
          </button>
        </form>
          </>
        )}
      </section>

      <section className="panel side-panel">
        <button
          type="button"
          className="accordion-toggle"
          aria-expanded={calendarOpen}
          onClick={() => setCalendarOpen((v) => !v)}
        >
          <div>
            <p className="eyebrow">SCHOOL CALENDAR</p>
            <h2>
              Schedule & Holidays{" "}
              {(state.calendarOverrides || []).length > 0 && (
                <span className="mini-badge">{state.calendarOverrides.length}</span>
              )}
            </h2>
          </div>
          <span className="accordion-chevron" aria-hidden="true">
            {calendarOpen ? "▾" : "▸"}
          </span>
        </button>

        {calendarOpen && (
          <>
            <p className="sub">
              Weekdays run automatically. Add holidays or special school days below.
            </p>

            <form className="admin-form" onSubmit={handleSaveCalendar}>
          <label className="field-label" htmlFor="cal-date">
            Date
          </label>
          <input
            id="cal-date"
            type="date"
            required
            value={calDate}
            onChange={(e) => setCalDate(e.target.value)}
          />

          <label className="field-label" htmlFor="cal-type">
            Day type
          </label>
          <select
            id="cal-type"
            value={calHoliday ? "holiday" : "school"}
            onChange={(e) => setCalHoliday(e.target.value === "holiday")}
          >
            <option value="holiday">School Holiday (No van service)</option>
            <option value="school">Working School Day (Van runs)</option>
          </select>

          <label className="field-label" htmlFor="cal-label">
            Reason / Label
          </label>
          <input
            id="cal-label"
            type="text"
            maxLength={60}
            value={calLabel}
            onChange={(e) => setCalLabel(e.target.value)}
            placeholder="e.g. Winter Break or Saturday Half-Day"
          />

          <button className="primary" type="submit" disabled={savingCal || !calDate}>
            <Icon name="clock" size={16} />
            <span>{savingCal ? "Saving..." : "Update school calendar"}</span>
          </button>
        </form>

        <div className="upload-box">
          <div className="upload-box-head">
            <strong>Upload academic calendar</strong>
            <button type="button" className="text-btn" onClick={downloadSampleCsv}>
              Sample CSV
            </button>
          </div>
          <p className="sub">Import bulk holidays & working days from a CSV or JSON file.</p>
          <label className="upload-label" htmlFor="cal-upload">
            <span>{uploadingCal ? "Uploading..." : "Choose CSV or JSON file"}</span>
            <input
              id="cal-upload"
              type="file"
              accept=".csv,.json,text/csv,application/json"
              disabled={uploadingCal}
              onChange={handleUploadCalendar}
            />
          </label>
        </div>

        {(state.calendarOverrides || []).length > 0 && (
          <ul className="updates cal-overrides">
            {state.calendarOverrides.map((ov) => (
              <li key={ov.day}>
                <div>
                  <strong>{formatShortDay(ov.day, state.today)}</strong>
                  <small>
                    {ov.isHoliday ? "Holiday" : "Working Day"}
                    {ov.label ? ` · ${ov.label}` : ""}
                  </small>
                </div>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => handleRemoveOverride(ov.day)}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
          </>
        )}
      </section>

      <HistoryCard today={state.today} refreshKey={`${state.day}-${state.students.length}`} />
    </div>
  );
}
