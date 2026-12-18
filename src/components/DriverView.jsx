import React, { useState } from "react";
import { api } from "../api/client.js";
import { useDriverGps } from "../hooks/useDriverGps.js";
import { computeRouteStops } from "../domain/transport.js";
import { formatShortDay } from "./TripToolbar.jsx";
import { HistoryCard } from "./HistoryCard.jsx";
import { Icon } from "./Icon.jsx";

const TRIPS = { pickup: "Morning pickup", dropoff: "Afternoon drop-off" };

export function DriverView({ vanId, trip, state, onStateUpdate, onSelectDay, onNotify }) {
  const [busy, setBusy] = useState(false);
  const vanTrips = state.trips[vanId] || {
    pickup: { phase: "idle", tick: 0 },
    dropoff: { phase: "idle", tick: 0 }
  };
  const current = vanTrips[trip];
  const activeLeg = Object.keys(vanTrips).find((leg) => vanTrips[leg].phase === "active");
  const gps = useDriverGps(vanId, activeLeg, vanTrips[activeLeg]?.updated, state.gpsMode === "live");
  const vanStops = state.stops.filter((s) => s.van_id === vanId);
  const vanStudents = state.students.filter((s) => s.van_id === vanId);
  const stops = computeRouteStops(vanStops, vanStudents, state.notices, trip);

  const otherActive = Object.entries(vanTrips).some(
    ([leg, t]) => leg !== trip && t.phase === "active"
  );

  const notices = vanStudents.flatMap((student) =>
    Object.entries(state.notices[student.id] || {}).map(([leg, entry]) => ({
      student,
      leg,
      entry
    }))
  );
  const pendingNotices = notices.filter((n) => n.entry.seen == null);
  const pending = pendingNotices.length;

  async function handleTrip(action) {
    setBusy(true);
    if (action === "end") gps.stop();
    try {
      const next =
        action === "start" ? await api.startTrip(vanId, trip) : await api.endTrip(vanId, trip);
      onStateUpdate(next);
      onNotify?.(`${TRIPS[trip]} ${action === "start" ? "started" : "completed"}.`);
    } catch (err) {
      onNotify?.(err.message || "Could not update trip.");
    } finally {
      setBusy(false);
    }
  }

  async function markSeen(items, msg) {
    setBusy(true);
    try {
      const next = await api.markSeen(items, state.day);
      onStateUpdate(next);
      onNotify?.(msg);
    } catch (err) {
      onNotify?.(err.message || "Could not acknowledge notice.");
    } finally {
      setBusy(false);
    }
  }

  const isToday = state.day === state.today;
  const isHoliday = state.dayStatus && !state.dayStatus.isSchoolDay;
  const nextDayLabel = state.nextSchoolDay
    ? formatShortDay(state.nextSchoolDay.day, state.today)
    : "";
  const currentSegment = state.gpsMode === "simulated" && current.phase === "active" ? Math.floor(current.tick / 9) : -1;

  return (
    <div className="stack">
      {(isHoliday || current.phase === "ended") && state.nextSchoolDay && (
        <section className="panel side-panel next-schedule-banner">
          <div>
            <p className="eyebrow">
              {isHoliday ? `NO SCHOOL · ${state.dayStatus.label}` : "TRIP COMPLETE"}
            </p>
            <strong>Next scheduled route: {nextDayLabel}</strong>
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

      <section className="panel side-panel driver-controls-card">
        <div className="card-top-row">
          <p className="eyebrow">DRIVER CONTROLS</p>
          <span
            className={`mini-badge ${
              current.phase === "active"
                ? "live"
                : current.phase === "ended"
                ? "done"
                : ""
            }`}
          >
            {current.phase === "active"
              ? "Active"
              : current.phase === "ended"
              ? "Ended"
              : "Standby"}
          </span>
        </div>
        <h2>{TRIPS[trip]}</h2>
        <p className="sub">Operate trip controls only while safely parked.</p>
        {activeLeg && state.gpsMode === "live" && (
          <div>
            <p className="sub" role="status">{gps.message || "Location is not shared yet. Keep this page open while sharing."}</p>
            {(!gps.requested || gps.retryable) && (
              <button type="button" className="secondary" onClick={gps.start}>
                {gps.retryable ? "Retry location" : "Share driver location"}
              </button>
            )}
          </div>
        )}

        <div className="trip-controls">
          {current.phase === "active" ? (
            <button
              className="primary danger"
              type="button"
              disabled={busy}
              onClick={() => handleTrip("end")}
            >
              <Icon name="stop" size={16} />
              <span>End trip</span>
            </button>
          ) : (
            <button
              className="primary"
              type="button"
              disabled={
                busy ||
                !isToday ||
                isHoliday ||
                current.phase === "ended" ||
                otherActive ||
                !stops.length
              }
              onClick={() => handleTrip("start")}
            >
              <Icon name={current.phase === "ended" ? "check" : "play"} size={16} />
              <span>
                {isHoliday
                  ? `Holiday (${state.dayStatus.label})`
                  : !isToday
                  ? `Scheduled ${formatShortDay(state.day, state.today)}`
                  : current.phase === "ended"
                  ? "Trip ended"
                  : "Start trip"}
              </span>
            </button>
          )}
          {otherActive && (
            <small className="control-hint">
              <Icon name="alert" size={14} /> End the other trip before starting this one.
            </small>
          )}
        </div>
      </section>

      <section className="panel side-panel">
        <div className="list-head top">
          <div>
            <p className="eyebrow">PARENT MESSAGES</p>
            <h2>Updates</h2>
          </div>
          <div className="list-head-actions">
            {pending > 1 && (
              <button
                type="button"
                className="text-btn"
                disabled={busy}
                onClick={() =>
                  markSeen(
                    pendingNotices.map((n) => ({ studentId: n.student.id, leg: n.leg })),
                    "All parent updates marked as seen."
                  )
                }
              >
                Mark all seen
              </button>
            )}
            <span className={`pill ${pending > 0 ? "notice" : ""}`}>{pending} new</span>
          </div>
        </div>

        {notices.length === 0 ? (
          <div className="empty-state">
            <Icon name="chat" size={20} />
            <p>No parent skip notices for today.</p>
          </div>
        ) : (
          <ul className="updates">
            {notices.map(({ student, leg, entry }) => (
              <li key={student.id + leg} className={entry.seen == null ? "unread" : ""}>
                <div>
                  <strong>{student.name}</strong>
                  <small>Skipping {TRIPS[leg].toLowerCase()}</small>
                  {entry.note && <p>{entry.note}</p>}
                </div>
                {entry.seen != null ? (
                  <span className="seen">
                    <Icon name="check" size={14} /> Seen
                  </span>
                ) : (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      markSeen(
                        [{ studentId: student.id, leg }],
                        `Acknowledged ${student.name}'s update.`
                      )
                    }
                  >
                    Mark seen
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel side-panel" aria-label="Suggested route">
        <div className="list-head">
          <div>
            <p className="eyebrow">ROUTE PLAN</p>
            <h2>Suggested stops</h2>
          </div>
          <span className="pill">
            {stops.length} {stops.length === 1 ? "stop" : "stops"}
          </span>
        </div>

        {stops.length > 0 ? (
          <ol className="stops">
            {stops.map((s, idx) => {
              const stepIdx = trip === "pickup" ? idx : idx + 1;
              const isDone =
                current.phase === "ended" ||
                (current.phase === "active" && currentSegment > stepIdx);
              const isCurrent = current.phase === "active" && currentSegment === stepIdx;
              const timeWindow = trip === "pickup" ? s.pickup_window : s.dropoff_window;
              return (
                <li
                  key={s.id}
                  className={isDone ? "stop-done" : isCurrent ? "stop-current" : ""}
                >
                  <div className="stop-info">
                    <strong>{s.name}</strong>
                    <small>{timeWindow}</small>
                  </div>
                  <div className="rider-chips">
                    {s.riders.map((id) => (
                      <span key={id} className="rider-chip">
                        {vanStudents.find((st) => st.id === id)?.name.split(" ")[0]}
                      </span>
                    ))}
                  </div>
                </li>
              );
            })}
          </ol>
        ) : (
          <div className="empty-state">
            <Icon name="route" size={20} />
            <p>Everyone has skipped this trip.</p>
          </div>
        )}
      </section>

      <HistoryCard today={state.today} refreshKey={`${state.day}-${current.phase}-${pending}`} />
    </div>
  );
}
