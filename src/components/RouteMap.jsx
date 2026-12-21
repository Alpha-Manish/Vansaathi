import React, { useEffect, useRef, useState } from "react";
import { school as defaultSchool } from "../data/demo.js";
import { pointAt } from "../domain/transport.js";
import { usePrefs } from "../hooks/usePreferences.js";
import { Icon } from "./Icon.jsx";

const streets = [
  "M-15 260 105 218 192 236 287 170 404 185 537 129 656 140",
  "M-15 310 134 266 220 285 339 216 447 229 570 170 664 185",
  "M-10 370 165 312 276 332 386 273 480 282 670 205",
  "M-15 146 117 116 227 133 335 82 453 97 574 47 655 60",
  "M15 203 132 162 229 179 337 128 450 127 588 84 659 92",
  "M50 -10 62 83 117 116 132 162 105 218 134 266 165 312 178 403",
  "M180 -5 184 77 227 133 229 179 192 236 220 285 276 332 298 410",
  "M318 -5 335 82 337 128 287 170 339 216 386 273 412 410",
  "M444 -5 453 97 450 127 404 185 447 229 480 282 508 401",
  "M565 -5 574 47 588 84 537 129 570 170 601 234 620 403"
];

export const formatTime = (stamp) =>
  stamp == null
    ? ""
    : new Intl.DateTimeFormat(undefined, {
        hour: "numeric",
        minute: "2-digit",
        second: "2-digit"
      }).format(stamp);

export function RouteMap({
  trip,
  gpsMode = "simulated",
  points,
  visibleStops,
  showRoute,
  school = defaultSchool,
  vanCode = "Van VS-01",
  pickMode = false,
  pickedPoint = null,
  onPickPoint = null
}) {
  const { t, intlLocale } = usePrefs();
  const svgRef = useRef(null);
  const active = trip.phase === "active";
  const simulated = gpsMode === "simulated";
  const [expiredAt, setExpiredAt] = useState(null);
  const fix = active && !simulated ? trip.location : null;
  useEffect(() => {
    if (!fix) return;
    const timer = setTimeout(() => setExpiredAt(fix.receivedAt),
      Math.max(0, 20000 - (Date.now() - fix.receivedAt)));
    return () => clearTimeout(timer);
  }, [fix?.receivedAt]);
  const stale = fix && (expiredAt === fix.receivedAt || Date.now() - fix.receivedAt >= 20000);
  const marker = active && simulated ? pointAt(points, trip.tick) : fix && !stale ? fix : null;
  const maxTicks = Math.max(1, (points.length - 1) * 9);
  const progress =
    active && points.length > 1 ? Math.min(100, Math.round((trip.tick / maxTicks) * 100)) : 0;

  const status =
    active && marker
      ? simulated
        ? t("statusInMotion")
        : t("statusLiveGps")
      : active
      ? simulated
        ? t("statusNoStops")
        : stale
        ? t("statusGpsStale")
        : t("statusWaitingGps")
      : trip.phase === "ended"
      ? t("statusComplete")
      : t("statusNotStarted");

  const path = points.map((p) => `${p.x},${p.y}`).join(" ");

  function handleMapClick(e) {
    if (!pickMode || !onPickPoint || !svgRef.current) return;
    const svg = svgRef.current;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const transformed = pt.matrixTransform(ctm.inverse());
    const x = Math.min(616, Math.max(24, Math.round(transformed.x)));
    const y = Math.min(356, Math.max(24, Math.round(transformed.y)));
    onPickPoint({ x, y });
  }

  return (
    <section className="panel map-panel" aria-label="Trip tracking">
      <div className="panel-head">
        <div>
          <p className="eyebrow">{t("journeyEyebrow")}</p>
          <h2>{t("vanLocation")}</h2>
        </div>
        <span className={`pill ${active && marker ? "live" : trip.phase === "ended" ? "done" : ""}`}>
          {active && marker && <i />}
          {status}
        </span>
      </div>

      {simulated && active && points.length > 1 && (
        <div className="map-progress-wrap" aria-label={`Route progress ${progress}%`}>
          <div className="map-progress-bar" style={{ width: `${progress}%` }} />
        </div>
      )}

      <div className={`map ${pickMode ? "pick-mode" : ""}`}>
        <svg
          ref={svgRef}
          onClick={handleMapClick}
          className="map-svg"
          viewBox="0 0 640 380"
          preserveAspectRatio="xMidYMid slice"
          role="img"
          aria-label={
            simulated && active && marker
              ? "Simulated van location on an illustrative map"
              : "Illustrative route map"
          }
        >
            <defs>
              <pattern id="dots" width="11" height="11" patternUnits="userSpaceOnUse">
                <circle cx="2" cy="2" r=".9" fill="#85a49b" opacity=".46" />
              </pattern>
            </defs>
            <rect width="640" height="380" fill="#e8efe7" />
            <path
              d="M0 0h181l-1 63-54 28L12 105 0 82Z M400 290l77 15 65 75H416z M266 0h49l22 55-65 32z"
              fill="#cfdfcc"
            />
            <path
              d="M565 234c25-10 54-9 75-28v174H557c-14-45-15-120 8-146z"
              fill="#c8e1df"
            />
            <rect width="640" height="380" fill="url(#dots)" opacity=".45" />
            <g fill="none" strokeLinecap="round">
              {streets.map((d) => (
                <path key={d} d={d} stroke="#f8fbf5" strokeWidth="11" />
              ))}
            </g>

            {showRoute && points.length > 1 && (
              <>
                <polyline
                  points={path}
                  fill="none"
                  stroke="#fff"
                  strokeWidth="10"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                <polyline
                  points={path}
                  fill="none"
                  stroke="#226c54"
                  strokeWidth="4.5"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  strokeDasharray={active ? undefined : "7 6"}
                />
              </>
            )}

            {visibleStops.map((s) => (
              <g key={s.id} transform={`translate(${s.x} ${s.y})`}>
                <circle r="8" fill="#ffffff" stroke="#226c54" strokeWidth="2.5" />
                <circle r="2.8" fill="#226c54" />
                <g transform="translate(0, 22)">
                  <rect
                    x="-46"
                    y="-10"
                    width="92"
                    height="18"
                    rx="6"
                    fill="#ffffff"
                    fillOpacity="0.92"
                    stroke="#c8d8ce"
                    strokeWidth="1"
                  />
                  <text
                    textAnchor="middle"
                    y="2.5"
                    fontSize="9.5"
                    fontWeight="700"
                    fill="#173331"
                    fontFamily="Inter, system-ui, sans-serif"
                  >
                    {s.name}
                  </text>
                </g>
              </g>
            ))}

            <g transform={`translate(${school.x} ${school.y})`}>
              <circle r="13" fill="#17352f" stroke="#f2f7ef" strokeWidth="2.5" />
              <path d="M-6 -2 0 -6 6 -2M-4 -2v6h8v-6" fill="none" stroke="#fff" strokeWidth="1.5" />
              <g transform="translate(0, -24)">
                <rect x="-50" y="-10" width="100" height="18" rx="6" fill="#17352f" fillOpacity="0.92" />
                <text
                  textAnchor="middle"
                  y="2.5"
                  fontSize="9.5"
                  fontWeight="700"
                  fill="#ffffff"
                  fontFamily="Inter, system-ui, sans-serif"
                >
                  {school.name}
                </text>
              </g>
            </g>

            {simulated && marker && (
              <g
                data-testid="van-marker"
                className="van-marker-group"
                style={{ transform: `translate(${marker.x}px, ${marker.y}px)` }}
              >
                <circle className="van-pulse" r="24" fill="#f59e0b" opacity=".32" />
                <circle r="16" fill="#f59e0b" stroke="#0f172a" strokeWidth="3" />
                <path d="M-8 3v-7h11l4 4v3zM3 -4v4h4" fill="none" stroke="#0f172a" strokeWidth="1.7" />
                <circle cx="-4" cy="4" r="1.8" fill="#0f172a" />
                <circle cx="4" cy="4" r="1.8" fill="#0f172a" />
              </g>
            )}
            {pickedPoint && (
              <g transform={`translate(${pickedPoint.x} ${pickedPoint.y})`}>
                <circle r="18" fill="#1e3a8a" opacity=".2" />
                <circle r="9" fill="#1e3a8a" stroke="#ffffff" strokeWidth="2.5" />
                <circle r="3" fill="#fbbf24" />
              </g>
            )}
          </svg>

        <span className="map-tag">
          {pickMode
            ? "TAP MAP TO PLACE NEW STOP"
            : simulated
            ? "ZERO-COST MAP · SIMULATED ROUTE"
            : "ZERO-COST MAP · LIVE GPS"}
        </span>
        {!active && (
          <div className="map-overlay">
            <Icon name="lock" size={16} />
            <span>
              {trip.phase === "ended"
                ? t("locationEnded")
                : t("locationWaiting")}
            </span>
          </div>
        )}
      </div>

      {!simulated && (
        <p className="sub map-fallback-note">
          This is a route sketch, not a street map. Your stop details and trip actions work without Google Maps.
        </p>
      )}
      <div className="map-foot">
        <span>
          <Icon name="van" size={16} /> {vanCode}
          {simulated && active && points.length > 1 ? ` · ${progress}% complete` : ""}
        </span>
        <span>
          <Icon name="clock" size={16} />
          {fix ? `Last GPS update ${formatTime(fix.capturedAt)}`
            : simulated && active && marker && trip.updated
            ? `Updated ${formatTime(trip.updated)}`
            : "No live position shared"}
        </span>
      </div>
    </section>
  );
}
