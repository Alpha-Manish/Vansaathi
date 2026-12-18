import React, { useState } from "react";
import { api } from "../api/client.js";
import { formatShortDay } from "./TripToolbar.jsx";
import { HistoryCard } from "./HistoryCard.jsx";
import { PickupPinCard } from "./PickupPinCard.jsx";
import { Icon } from "./Icon.jsx";

const TRIPS = { pickup: "Morning pickup", dropoff: "Afternoon drop-off" };

export function ParentView({ studentId, leg, state, onStateUpdate, onSelectDay, onNotify }) {
  const student = state.students.find((s) => s.id === studentId);
  if (!student) return null;

  const stop = state.stops.find((s) => s.id === student.stop_id);
  const van = state.vans.find((v) => v.id === student.van_id);
  const notices = state.notices[student.id] || {};
  const [selected, setSelected] = useState(Object.keys(notices));
  const [note, setNote] = useState(Object.values(notices)[0]?.note || "");
  const [feedback, setFeedback] = useState("");
  const [saving, setSaving] = useState(false);

  const currentTrip = state.trips[student.van_id]?.[leg] || { phase: "idle", tick: 0 };
  const isSkippingCurrentLeg = Boolean(notices[leg]);
  const isHoliday = state.dayStatus && !state.dayStatus.isSchoolDay;
  const nextDayLabel = state.nextSchoolDay
    ? formatShortDay(state.nextSchoolDay.day, state.today)
    : "";

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    setFeedback("");
    try {
      const next = await api.saveNotice(student.id, selected, note.trim(), state.day);
      onStateUpdate(next);
      const dayLabel = formatShortDay(state.day, state.today);
      const msg = selected.length
        ? `Availability for ${dayLabel} shared with the driver.`
        : `Usual travel restored for ${dayLabel}.`;
      setFeedback(msg);
      onNotify?.(msg);
    } catch (err) {
      setFeedback(err.message || "Could not save availability.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="stack">
      {(isHoliday || currentTrip.phase === "ended") && state.nextSchoolDay && (
        <section className="panel side-panel next-schedule-banner">
          <div>
            <p className="eyebrow">
              {isHoliday ? `NO SCHOOL · ${state.dayStatus.label}` : "TRIP COMPLETE"}
            </p>
            <strong>
              Next scheduled ride: {nextDayLabel}
              {stop ? ` (${leg === "pickup" ? stop.pickup_window : stop.dropoff_window})` : ""}
            </strong>
          </div>
          <button
            type="button"
            className="secondary"
            onClick={() => onSelectDay(state.nextSchoolDay.day)}
          >
            View {nextDayLabel}
          </button>
        </section>
      )}

      <section className="panel side-panel student-card">
        <div className="card-top-row">
          <p className="eyebrow">YOUR STUDENT</p>
          <span
            className={`mini-badge ${
              isHoliday
                ? "done"
                : isSkippingCurrentLeg
                ? "warn"
                : currentTrip.phase === "active"
                ? "live"
                : currentTrip.phase === "ended"
                ? "done"
                : ""
            }`}
          >
            {isHoliday
              ? state.dayStatus.label
              : isSkippingCurrentLeg
              ? `Skipping ${leg}`
              : currentTrip.phase === "active"
              ? "Van on route"
              : currentTrip.phase === "ended"
              ? "Trip complete"
              : "Scheduled"}
          </span>
        </div>

        <div className="profile">
          <span className="avatar">
            {student.name
              .split(" ")
              .map((s) => s[0])
              .join("")}
          </span>
          <div>
            <h2>{student.name}</h2>
            <p>
              {state.school.name} · {van?.code || "Assigned Van"}
            </p>
          </div>
        </div>

        {stop && (
          <div className="stop-line">
            <Icon name="pin" size={18} />
            <div className="stop-details">
              <strong>{stop.name}</strong>
              <div className="schedule-chips">
                <span className={`schedule-chip ${leg === "pickup" ? "current" : ""}`}>
                  <Icon name="sun" size={13} /> Pickup {stop.pickup_window}
                </span>
                <span className={`schedule-chip ${leg === "dropoff" ? "current" : ""}`}>
                  <Icon name="route" size={13} /> Drop-off {stop.dropoff_window}
                </span>
              </div>
            </div>
          </div>
        )}
      </section>

      <section id="change-of-plans" tabIndex={-1} className="panel side-panel">
        <p className="eyebrow">{formatShortDay(state.day, state.today).toUpperCase()}</p>
        <h2>Change of plans?</h2>
        <p className="sub">
          {isHoliday
            ? `No van service on ${formatShortDay(state.day, state.today)} (${state.dayStatus.label}).`
            : `Tell the driver which trip your student will miss on ${formatShortDay(state.day, state.today)}.`}
        </p>

        <form className="notice-form" onSubmit={save}>
          {Object.entries(TRIPS).map(([tripLeg]) => {
            const checked = selected.includes(tripLeg);
            const savedNotice = notices[tripLeg];
            return (
              <label className={`check-row ${checked ? "checked" : ""}`} key={tripLeg}>
                <input
                  type="checkbox"
                  disabled={isHoliday}
                  checked={checked}
                  onChange={(e) => {
                    setFeedback("");
                    setSelected(
                      e.target.checked
                        ? [...selected, tripLeg]
                        : selected.filter((l) => l !== tripLeg)
                    );
                  }}
                />
                <span>
                  Skip {tripLeg === "pickup" ? "morning pickup" : "afternoon drop-off"}
                  {savedNotice && (
                    <small className={savedNotice.seen != null ? "seen" : "pending"}>
                      {savedNotice.seen != null ? "✓ Seen by driver" : "⏳ Waiting for driver"}
                    </small>
                  )}
                </span>
                <Icon name={tripLeg === "pickup" ? "sun" : "route"} size={18} />
              </label>
            );
          })}

          <div className="note-head">
            <label className="note-label" htmlFor="notice">
              Note <span>(optional)</span>
            </label>
            <span className="char-count">{note.length}/160</span>
          </div>
          <textarea
            id="notice"
            disabled={isHoliday}
            maxLength={160}
            value={note}
            onChange={(e) => {
              setFeedback("");
              setNote(e.target.value);
            }}
            placeholder="e.g. We’ll handle pickup today."
            rows={2}
          />

          <button className="primary" type="submit" disabled={saving || isHoliday}>
            <span>{saving ? "Saving..." : "Save availability"}</span>
            <Icon name="arrow" size={18} />
          </button>

          {feedback && (
            <div className="feedback" role="status">
              <Icon name="check" size={16} />
              <span>{feedback}</span>
            </div>
          )}
        </form>
      </section>

      <PickupPinCard student={student} stop={stop} school={state.school} state={state} onStateUpdate={onStateUpdate} />
      <HistoryCard today={state.today} refreshKey={`${state.day}-${Object.keys(notices).length}`} />
    </div>
  );
}
