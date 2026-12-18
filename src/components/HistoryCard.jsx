import React, { useEffect, useState } from "react";
import { api } from "../api/client.js";
import { formatShortDay } from "./TripToolbar.jsx";
import { Icon } from "./Icon.jsx";

export function HistoryCard({ today, refreshKey }) {
  const [tab, setTab] = useState("trips");
  const [data, setData] = useState({ trips: [], notices: [] });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api
      .history()
      .then((res) => {
        if (active) setData(res);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshKey]);

  return (
    <section className="panel side-panel">
      <div className="list-head top">
        <div>
          <p className="eyebrow">HISTORY</p>
          <h2>Previous records</h2>
        </div>
        <div className="history-tabs" role="group" aria-label="Record type">
          <button
            type="button"
            className={`day-pill ${tab === "trips" ? "active" : ""}`}
            onClick={() => setTab("trips")}
          >
            Trips ({data.trips.length})
          </button>
          <button
            type="button"
            className={`day-pill ${tab === "notices" ? "active" : ""}`}
            onClick={() => setTab("notices")}
          >
            Notices ({data.notices.length})
          </button>
        </div>
      </div>

      {loading ? (
        <p className="sub">Loading history...</p>
      ) : tab === "trips" ? (
        data.trips.length === 0 ? (
          <div className="empty-state">
            <Icon name="route" size={20} />
            <p>No completed trips recorded yet.</p>
          </div>
        ) : (
          <ul className="updates">
            {data.trips.map((t, i) => (
              <li key={`${t.van_id}-${t.day}-${t.leg}-${i}`}>
                <div>
                  <strong>
                    {t.van_code} · {t.leg === "pickup" ? "Morning pickup" : "Afternoon drop-off"}
                  </strong>
                  <small>{formatShortDay(t.day, today)}</small>
                </div>
                <span className="mini-badge done">
                  {t.phase === "ended" ? "Completed" : t.phase}
                </span>
              </li>
            ))}
          </ul>
        )
      ) : data.notices.length === 0 ? (
        <div className="empty-state">
          <Icon name="chat" size={20} />
          <p>No previous skip notices recorded yet.</p>
        </div>
      ) : (
        <ul className="updates">
          {data.notices.map((n, i) => (
            <li key={`${n.student_id}-${n.day}-${n.leg}-${i}`}>
              <div>
                <strong>{n.student_name}</strong>
                <small>
                  {formatShortDay(n.day, today)} · Skipping{" "}
                  {n.leg === "pickup" ? "morning pickup" : "afternoon drop-off"}
                </small>
                {n.note && <p>{n.note}</p>}
              </div>
              <span className={n.seen_at != null ? "seen" : "mini-badge warn"}>
                {n.seen_at != null ? "✓ Seen" : "Pending"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
