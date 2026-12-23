import React from "react";
import { usePrefs } from "../hooks/usePreferences.js";
import { Icon } from "./Icon.jsx";

export function formatShortDay(dayStr, todayStr, intlLocale) {
  if (!dayStr) return "";
  if (dayStr === todayStr) return "Today";
  const [y, m, d] = dayStr.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return new Intl.DateTimeFormat(intlLocale, {
    weekday: "short",
    month: "short",
    day: "numeric"
  }).format(dt);
}

export function TripToolbar({
  role,
  leg,
  setLeg,
  students,
  studentId,
  setStudentId,
  tripsState,
  state,
  onSelectDay
}) {
  const { t, intlLocale } = usePrefs();
  const days = state.upcomingSchoolDays || [];
  const showCurrentInBar =
    state.day && !days.some((d) => d.day === state.day)
      ? [{ day: state.day, label: state.dayStatus?.label || "Selected" }, ...days]
      : days;

  return (
    <div className="toolbar-stack">
      {role !== "admin" && (
        <div className="toolbar">
          <div className="trips" role="group" aria-label="Trip">
            {["pickup", "dropoff"].map((id) => {
              const phase = tripsState?.[id]?.phase;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={leg === id}
                  onClick={() => setLeg(id)}
                >
                  <Icon name={id === "pickup" ? "sun" : "route"} size={16} />
                  <span>{t(id)}</span>
                  {phase === "active" && <span className="tab-dot live" title="Active trip" />}
                  {phase === "ended" && <span className="tab-dot ended" title="Completed" />}
                </button>
              );
            })}
          </div>

          {role === "parent" && students.length > 0 && (
            <div className="family-switcher" role="group" aria-label="Your students">
              <span className="family-label">{t("student")}</span>
              <div className="student-pills">
                {students.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`student-pill ${studentId === s.id ? "active" : ""}`}
                    aria-pressed={studentId === s.id}
                    onClick={() => setStudentId(s.id)}
                  >
                    <span className="mini-avatar">
                      {s.name
                        .split(" ")
                        .map((p) => p[0])
                        .join("")}
                    </span>
                    <span className="student-first">{s.name.split(" ")[0]}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {showCurrentInBar.length > 0 && (
        <div className="calendar-strip" role="group" aria-label="School calendar schedule">
          <span className="family-label">{t("schedule")}</span>
          <div className="day-pills">
            {showCurrentInBar.map((d) => (
              <button
                key={d.day}
                type="button"
                className={`day-pill ${state.day === d.day ? "active" : ""}`}
                aria-pressed={state.day === d.day}
                onClick={() => onSelectDay(d.day)}
              >
                <span>
                  {d.day === state.today ? t("today") : formatShortDay(d.day, state.today, intlLocale)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
