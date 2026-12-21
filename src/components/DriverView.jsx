import React, { useState } from "react";
import { api } from "../api/client.js";
import { useDriverGps } from "../hooks/useDriverGps.js";
import { usePrefs } from "../hooks/usePreferences.js";
import { computeRouteStops } from "../domain/transport.js";
import { formatShortDay } from "./TripToolbar.jsx";
import { HistoryCard } from "./HistoryCard.jsx";
import { Icon } from "./Icon.jsx";

export function DriverView({ vanId, trip, state, onStateUpdate, onSelectDay, onNotify }) {
  const { t, intlLocale } = usePrefs();
  const TRIPS = { pickup: t("pickup"), dropoff: t("dropoff") };
  const [busy, setBusy] = useState(false);
  const [confirmRider, setConfirmRider] = useState(null);
  const [confirmUndo, setConfirmUndo] = useState(false);
  const outcomeLabel = trip === "pickup" ? t("pickedUp") : t("droppedOff");
  const confirmKey = `${vanId}:${state.day}:${trip}`;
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

  const notices = vanStudents
    .flatMap((student) =>
      Object.entries(state.notices[student.id] || {}).map(([leg, entry]) => ({
        student,
        leg,
        entry
      }))
    )
    .sort((a, b) => {
      const aPending = a.entry.seen == null ? 0 : 1;
      const bPending = b.entry.seen == null ? 0 : 1;
      if (aPending !== bPending) return aPending - bPending;
      return (b.entry.created || 0) - (a.entry.created || 0);
    });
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

  async function recordRiderStatus(student, status) {
    const targetStatus = status || (trip === "pickup" ? "picked_up" : "dropped_off");
    setBusy(true);
    try {
      const next = await api.recordRiderStatus(vanId, student.id, state.day, trip, targetStatus);
      onStateUpdate(next);
      setConfirmRider(null);
      const label =
        targetStatus === "not_picked_up" ? t("notPickedUp") : outcomeLabel;
      onNotify?.(`${label}: ${student.name}.`);
    } catch (err) {
      onNotify?.(err.message || "Could not record rider status.");
    } finally {
      setBusy(false);
    }
  }

  async function handleUndoStart() {
    setBusy(true);
    gps.stop();
    try {
      const next = await api.undoStart(vanId, trip);
      onStateUpdate(next);
      setConfirmUndo(false);
      onNotify?.(`${TRIPS[trip]} reset to ${t("statusNotStarted")}.`);
    } catch (err) {
      onNotify?.(err.message || "Could not undo trip start.");
    } finally {
      setBusy(false);
    }
  }

  async function handleArriveStop(stopId, stopName) {
    setBusy(true);
    try {
      const next = await api.arriveStop(vanId, trip, stopId);
      onStateUpdate(next);
      onNotify?.(`${t("arrived")}: ${stopName}.`);
    } catch (err) {
      onNotify?.(err.message || "Could not record stop arrival.");
    } finally {
      setBusy(false);
    }
  }

  async function handleArriveSchool() {
    setBusy(true);
    try {
      const next = await api.arriveSchool(vanId);
      onStateUpdate(next);
      onNotify?.(t("schoolArrivedConfirmed"));
    } catch (err) {
      onNotify?.(err.message || "Could not confirm school arrival.");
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
        <p className="sub">{t("parkedReminder")}</p>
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
            <>
              {isToday && trip === "pickup" && (
                current.schoolArrivedAt ? (
                  <div className="feedback" role="status">
                    <Icon name="school" size={16} />
                    <span>
                      {t("schoolArrivedConfirmed")} ·{" "}
                      {new Intl.DateTimeFormat(intlLocale, {
                        hour: "numeric",
                        minute: "2-digit"
                      }).format(current.schoolArrivedAt)}
                    </span>
                  </div>
                ) : (
                  <button
                    className="secondary"
                    type="button"
                    disabled={busy}
                    onClick={handleArriveSchool}
                  >
                    <Icon name="school" size={16} />
                    <span>{t("arrivedAtSchool")}</span>
                  </button>
                )
              )}

              <button
                className="primary danger"
                type="button"
                disabled={busy}
                onClick={() => handleTrip("end")}
              >
                <Icon name="stop" size={16} />
                <span>{t("endTrip")}</span>
              </button>

              {current.canUndoStart && (
                confirmUndo ? (
                  <div className="undo-confirm-box" role="alertdialog" aria-label={t("undoStart")}>
                    <p className="sub">{t("undoStartConfirm")}</p>
                    <div className="undo-actions">
                      <button
                        type="button"
                        className="primary danger"
                        disabled={busy}
                        onClick={handleUndoStart}
                      >
                        {t("undoStart")}
                      </button>
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={busy}
                        onClick={() => setConfirmUndo(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn-ghost"
                    disabled={busy}
                    onClick={() => setConfirmUndo(true)}
                  >
                    <Icon name="refresh" size={15} />
                    <span>{t("undoStart")}</span>
                  </button>
                )
              )}
            </>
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
                  ? formatShortDay(state.day, state.today, intlLocale)
                  : current.phase === "ended"
                  ? t("tripEnded")
                  : t("startTrip")}
              </span>
            </button>
          )}
          {otherActive && (
            <small className="control-hint">
              <Icon name="alert" size={14} /> End the other trip before starting this one.
            </small>
          )}
          {pending > 0 && (
            <small className="control-hint" role="status">
              <Icon name="alert" size={14} /> {t("reviewPendingReminder", { count: pending })}
            </small>
          )}
        </div>
      </section>

      <section className="panel side-panel">
        <div className="list-head top">
          <div>
            <p className="eyebrow">PARENT MESSAGES</p>
            <h2>{t("updates")}</h2>
          </div>
          <div className="list-head-actions">
            {pending > 1 && (
              <button
                type="button"
                className="text-btn"
                disabled={busy}
                onClick={() =>
                  markSeen(
                    pendingNotices.map((n) => ({
                      studentId: n.student.id,
                      leg: n.leg,
                      createdAt: n.entry.created
                    })),
                    "All parent updates acknowledged."
                  )
                }
              >
                {t("markAllSeen")}
              </button>
            )}
            <span className={`pill ${pending > 0 ? "notice" : ""}`}>
              {t("pendingCount", { count: pending })}
            </span>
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
                  <small>
                    {state.day === state.today
                      ? t("today")
                      : formatShortDay(state.day, state.today, intlLocale)}{" "}
                    · {t("skipping")} {TRIPS[leg]}
                  </small>
                  {entry.note && <p>{entry.note}</p>}
                </div>
                {entry.seen != null ? (
                  <span className="seen">
                    <Icon name="check" size={14} /> {t("acknowledged")} ·{" "}
                    {new Intl.DateTimeFormat(intlLocale, {
                      hour: "numeric",
                      minute: "2-digit"
                    }).format(entry.seen)}
                  </span>
                ) : (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      markSeen(
                        [{ studentId: student.id, leg, createdAt: entry.created }],
                        `${t("acknowledged")}: ${student.name}.`
                      )
                    }
                  >
                    {t("acknowledgeSkip")}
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
              const arrivedAt = state.stopArrivals?.[vanId]?.[trip]?.[s.id];
              return (
                <li
                  key={s.id}
                  className={isDone ? "stop-done" : isCurrent ? "stop-current" : ""}
                >
                  <div className="stop-info">
                    <strong>{s.name}</strong>
                    <small>{timeWindow}</small>
                    {isToday && current.phase === "active" && (
                      <div className="stop-arrive-row">
                        {arrivedAt ? (
                          <span className="mini-badge live">
                            ✓ {t("arrived")} ·{" "}
                            {new Intl.DateTimeFormat(intlLocale, {
                              hour: "numeric",
                              minute: "2-digit"
                            }).format(arrivedAt)}
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy}
                            onClick={() => handleArriveStop(s.id, s.name)}
                          >
                            <Icon name="pin" size={14} />
                            <span>{t("arrivedAtStop")}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="rider-status-list">
                    {s.riders.map((id) => {
                      const student = vanStudents.find((st) => st.id === id);
                      if (!student) return null;
                      const result = state.riderStatuses?.[id]?.[trip];
                      const key = `${confirmKey}:${id}`;
                      const showActions =
                        isToday &&
                        current.phase === "active" &&
                        (trip === "dropoff" || Boolean(arrivedAt));
                      return (
                        <div className="rider-status-row" key={id}>
                          <span className="rider-chip">{student.name}</span>
                          {result ? (
                            <span
                              className={`mini-badge ${
                                result.status === "not_picked_up" ? "warn" : "live"
                              }`}
                            >
                              {result.status === "not_picked_up"
                                ? t("notPickedUp")
                                : result.status === "dropped_off"
                                ? t("droppedOff")
                                : t("pickedUp")}
                            </span>
                          ) : showActions ? (
                            confirmRider === key ? (
                              <>
                                <button
                                  type="button"
                                  className="secondary"
                                  disabled={busy}
                                  aria-label={`Confirm ${outcomeLabel.toLowerCase()}: ${student.name}`}
                                  onClick={() =>
                                    recordRiderStatus(
                                      student,
                                      trip === "pickup" ? "picked_up" : "dropped_off"
                                    )
                                  }
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  className="btn-ghost"
                                  disabled={busy}
                                  onClick={() => setConfirmRider(null)}
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className="secondary"
                                  disabled={busy}
                                  aria-label={`Mark ${student.name} as ${outcomeLabel.toLowerCase()}`}
                                  onClick={() => setConfirmRider(key)}
                                >
                                  {outcomeLabel}
                                </button>
                                {trip === "pickup" && (
                                  <button
                                    type="button"
                                    className="btn-ghost"
                                    disabled={busy}
                                    aria-label={`Mark ${student.name} as not picked up`}
                                    onClick={() => recordRiderStatus(student, "not_picked_up")}
                                  >
                                    {t("notPickedUp")}
                                  </button>
                                )}
                              </>
                            )
                          ) : null}
                        </div>
                      );
                    })}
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
