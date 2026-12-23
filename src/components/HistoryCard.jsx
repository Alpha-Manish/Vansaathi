import React, { useEffect, useMemo, useState } from "react";
import { api } from "../api/client.js";
import { usePrefs } from "../hooks/usePreferences.js";
import { formatShortDay } from "./TripToolbar.jsx";
import { Icon } from "./Icon.jsx";

function groupByDay(items) {
  const groups = new Map();
  for (const item of items) {
    const key = item.day || "unknown";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return [...groups.entries()];
}

export function HistoryCard({ today, refreshKey }) {
  const { t, intlLocale } = usePrefs();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("trips");
  const [legFilter, setLegFilter] = useState("pickup"); // "pickup" | "dropoff" | "all"
  const [data, setData] = useState({ trips: [], notices: [], outcomes: [] });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api
      .history()
      .then((res) => {
        if (active) {
          setData({
            trips: res.trips || [],
            notices: res.notices || [],
            outcomes: res.outcomes || []
          });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshKey]);

  const byLeg = (list) =>
    legFilter === "all" ? list : list.filter((item) => item.leg === legFilter);

  const trips = useMemo(() => byLeg(data.trips), [data.trips, legFilter]);
  const notices = useMemo(() => byLeg(data.notices), [data.notices, legFilter]);
  const outcomes = useMemo(() => byLeg(data.outcomes), [data.outcomes, legFilter]);

  const totalCount = data.trips.length + data.notices.length + data.outcomes.length;

  const groupedTrips = useMemo(() => groupByDay(trips), [trips]);
  const groupedNotices = useMemo(() => groupByDay(notices), [notices]);
  const groupedOutcomes = useMemo(() => groupByDay(outcomes), [outcomes]);

  const statusLabel = (st) => {
    if (st === "picked_up") return t("pickedUp");
    if (st === "not_picked_up") return t("notPickedUp");
    if (st === "boarded") return t("boarded");
    if (st === "not_boarded") return t("notBoarded");
    if (st === "unable_to_drop_off") return t("unableToDropOff");
    if (st === "dropped_off") return t("droppedOff");
    return st;
  };

  return (
    <section className="panel side-panel admin-full">
      <button
        type="button"
        className="accordion-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <div>
          <p className="eyebrow">HISTORY</p>
          <h2>
            Previous records{" "}
            {totalCount > 0 && <span className="mini-badge">{totalCount}</span>}
          </h2>
        </div>
        <span className="accordion-chevron" aria-hidden="true">
          {open ? "▾" : "▸"}
        </span>
      </button>

      {open && (
        <div className="history-body">
          <div className="history-controls">
            <div className="history-leg-tabs" role="group" aria-label="Filter by Morning or Afternoon">
              <button
                type="button"
                className={`day-pill ${legFilter === "pickup" ? "active" : ""}`}
                onClick={() => setLegFilter("pickup")}
              >
                <Icon name="sun" size={14} /> {t("pickup")}
              </button>
              <button
                type="button"
                className={`day-pill ${legFilter === "dropoff" ? "active" : ""}`}
                onClick={() => setLegFilter("dropoff")}
              >
                <Icon name="route" size={14} /> {t("dropoff")}
              </button>
              <button
                type="button"
                className={`day-pill ${legFilter === "all" ? "active" : ""}`}
                onClick={() => setLegFilter("all")}
              >
                All
              </button>
            </div>

            <div className="history-tabs" role="group" aria-label="Record type">
              <button
                type="button"
                className={`day-pill ${tab === "trips" ? "active" : ""}`}
                onClick={() => setTab("trips")}
              >
                Trips ({trips.length})
              </button>
              <button
                type="button"
                className={`day-pill ${tab === "notices" ? "active" : ""}`}
                onClick={() => setTab("notices")}
              >
                Notices ({notices.length})
              </button>
              <button
                type="button"
                className={`day-pill ${tab === "outcomes" ? "active" : ""}`}
                onClick={() => setTab("outcomes")}
              >
                {t("outcomesTab")} ({outcomes.length})
              </button>
            </div>
          </div>

          {loading ? (
            <p className="sub">Loading history...</p>
          ) : tab === "trips" ? (
            groupedTrips.length === 0 ? (
              <div className="empty-state">
                <Icon name="route" size={20} />
                <p>No completed trips recorded for this filter.</p>
              </div>
            ) : (
              groupedTrips.map(([day, rows]) => (
                <div className="history-group" key={day}>
                  <p className="history-date-label">{formatShortDay(day, today, intlLocale)}</p>
                  <ul className="updates compact-list">
                    {rows.map((tr, i) => (
                      <li key={`${tr.van_id}-${tr.day}-${tr.leg}-${i}`}>
                        <div>
                          <strong>{tr.van_code}</strong>
                          <small>{tr.leg === "pickup" ? t("pickup") : t("dropoff")}</small>
                        </div>
                        <span className="mini-badge done">
                          {tr.phase === "ended" ? t("statusComplete") : tr.phase}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            )
          ) : tab === "outcomes" ? (
            groupedOutcomes.length === 0 ? (
              <div className="empty-state">
                <Icon name="check" size={20} />
                <p>No rider outcomes recorded for this filter.</p>
              </div>
            ) : (
              groupedOutcomes.map(([day, rows]) => (
                <div className="history-group" key={day}>
                  <p className="history-date-label">{formatShortDay(day, today, intlLocale)}</p>
                  <ul className="updates compact-list">
                    {rows.map((o, i) => (
                      <li key={`${o.student_id}-${o.day}-${o.leg}-${i}`}>
                        <div>
                          <strong>{o.student_name}</strong>
                          <small>
                            {o.van_code} · {o.leg === "pickup" ? t("pickup") : t("dropoff")} ·{" "}
                            {new Intl.DateTimeFormat(intlLocale, {
                              hour: "numeric",
                              minute: "2-digit"
                            }).format(o.recorded_at)}
                          </small>
                          {o.reason && <p>{o.reason}</p>}
                        </div>
                        <span
                          className={`mini-badge ${
                            o.status === "unable_to_drop_off" ||
                            o.status === "not_picked_up" ||
                            o.status === "not_boarded"
                              ? "warn"
                              : "live"
                          }`}
                        >
                          {statusLabel(o.status)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            )
          ) : groupedNotices.length === 0 ? (
            <div className="empty-state">
              <Icon name="chat" size={20} />
              <p>No skip notices recorded for this filter.</p>
            </div>
          ) : (
            groupedNotices.map(([day, rows]) => (
              <div className="history-group" key={day}>
                <p className="history-date-label">{formatShortDay(day, today, intlLocale)}</p>
                <ul className="updates compact-list">
                  {rows.map((n, i) => (
                    <li key={`${n.student_id}-${n.day}-${n.leg}-${i}`}>
                      <div>
                        <strong>{n.student_name}</strong>
                        <small>
                          {t("skipping")} {n.leg === "pickup" ? t("pickup") : t("dropoff")}
                        </small>
                        {n.note && <p>{n.note}</p>}
                      </div>
                      <span className={n.seen_at != null ? "seen" : "mini-badge warn"}>
                        {n.seen_at != null
                          ? `✓ ${t("acknowledged")}`
                          : t("pendingCount", { count: 1 })}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </div>
      )}
    </section>
  );
}
