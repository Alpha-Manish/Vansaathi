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
  leg = "pickup",
  riderStatuses = null,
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
  const maxTicks = Math.max(1, (points.length - 1) * 9);
  const startApproachTick = leg === "pickup" && points.length > 1 ? -5 : 0;

  // Stop the van at the first stop whose riders are not yet confirmed by the driver
  let stopCapTick = maxTicks;
  let waitingStopName = "";
  if (active && showRoute && points.length > 1 && riderStatuses) {
    for (let i = 0; i < points.length; i += 1) {
      const pt = points[i];
      if (!pt.riders || !pt.riders.length) continue;
      const allConfirmed = pt.riders.every((rid) => {
        const st = riderStatuses[rid]?.[leg]?.status;
        if (leg === "pickup") return st === "picked_up" || st === "not_picked_up";
        return st === "dropped_off" || st === "not_boarded";
      });
      if (!allConfirmed) {
        stopCapTick = i * 9;
        waitingStopName = pt.name || "";
        break;
      }
    }
  }

  const [localTick, setLocalTick] = useState(
    active ? Math.min(stopCapTick, Math.max(startApproachTick, trip.tick || startApproachTick)) : startApproachTick
  );

  useEffect(() => {
    if (!active) {
      setLocalTick(startApproachTick);
      return;
    }
    setLocalTick((prev) => {
      if (prev > stopCapTick) return stopCapTick;
      return Math.min(stopCapTick, Math.max(prev, startApproachTick));
    });
  }, [active, stopCapTick, startApproachTick]);

  useEffect(() => {
    if (!active || points.length <= 1 || (!simulated && fix && !stale)) return undefined;
    const id = setInterval(() => {
      setLocalTick((prev) => (prev < stopCapTick ? prev + 1 : stopCapTick));
    }, 900);
    return () => clearInterval(id);
  }, [active, points.length, stopCapTick, simulated, fix, stale]);

  const effectiveTick = Math.min(stopCapTick, localTick);
  const waitingAtStop = active && waitingStopName && effectiveTick >= stopCapTick;

  let marker = null;
  if (active && points.length > 1 && (simulated || !fix || stale)) {
    if (effectiveTick < 0) {
      // Smooth approach driving INTO Stop 1 along the street vector
      const p0 = points[0];
      const p1 = points[1];
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      const len = Math.hypot(dx, dy) || 1;
      const dist = (Math.abs(effectiveTick) / 5) * 52;
      marker = {
        x: Math.max(24, p0.x - (dx / len) * dist),
        y: Math.min(356, p0.y - (dy / len) * dist)
      };
    } else {
      marker = pointAt(points, effectiveTick);
    }
  } else if (active && fix && !stale) {
    marker = fix;
  } else if (active && points.length) {
    marker = points[0];
  }

  // Compute heading angle (degrees) along active route segment so the 3D van faces direction of travel
  let headingDeg = 0;
  if (active && points.length > 1) {
    const segIdx =
      effectiveTick < 0 ? 0 : Math.min(Math.floor(Math.max(0, effectiveTick) / 9), points.length - 2);
    const p1 = points[segIdx];
    const p2 = points[segIdx + 1];
    if (p1 && p2) {
      headingDeg = (Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180) / Math.PI;
    }
  }
  const progress =
    active && points.length > 1
      ? Math.max(0, Math.min(100, Math.round((Math.max(0, effectiveTick) / maxTicks) * 100)))
      : 0;

  const status =
    waitingAtStop
      ? `Stopped · Confirm ${waitingStopName}`
      : active && marker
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

      {active && points.length > 1 && (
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
          preserveAspectRatio="xMidYMid meet"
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
            <rect className="map-land" width="640" height="380" fill="#e8efe7" />
            <path
              className="map-park"
              d="M0 0h181l-1 63-54 28L12 105 0 82Z M400 290l77 15 65 75H416z M266 0h49l22 55-65 32z"
              fill="#cfdfcc"
            />
            <path
              className="map-water"
              d="M565 234c25-10 54-9 75-28v174H557c-14-45-15-120 8-146z"
              fill="#c8e1df"
            />
            <rect width="640" height="380" fill="url(#dots)" opacity=".45" />
            <g className="map-streets" fill="none" strokeLinecap="round">
              {streets.map((d) => (
                <path key={d} d={d} stroke="#f8fbf5" strokeWidth="11" />
              ))}
            </g>

            {showRoute && points.length > 1 && (
              <>
                <polyline
                  className="map-route-casing"
                  points={path}
                  fill="none"
                  stroke="#fff"
                  strokeWidth="10"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                <polyline
                  className="map-route-line"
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
                <circle className="map-stop-dot" r="8" fill="#ffffff" stroke="#226c54" strokeWidth="2.5" />
                <circle className="map-stop-core" r="2.8" fill="#226c54" />
                <g transform="translate(0, 22)">
                  <rect
                    className="map-stop-pill"
                    x="-48"
                    y="-10"
                    width="96"
                    height="18"
                    rx="6"
                    fill="#ffffff"
                    fillOpacity="0.92"
                    stroke="#c8d8ce"
                    strokeWidth="1"
                  />
                  <text
                    className="map-stop-text"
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

            {active && marker && marker.x != null && marker.y != null && (
              <g
                data-testid="van-marker"
                className="van-marker-group"
                style={{
                  transform: `translate(${marker.x}px, ${marker.y}px)`
                }}
              >
                <defs>
                  <linearGradient id="vanBody3d" x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor="#fde047" />
                    <stop offset="55%" stopColor="#f59e0b" />
                    <stop offset="100%" stopColor="#b45309" />
                  </linearGradient>
                  <linearGradient id="vanRoof3d" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#fef9c3" />
                    <stop offset="100%" stopColor="#facc15" />
                  </linearGradient>
                  <linearGradient id="vanGlass3d" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#38bdf8" />
                    <stop offset="100%" stopColor="#0f172a" />
                  </linearGradient>
                </defs>

                {/* Pulsing radar halo */}
                <circle className="van-pulse" r="28" fill="#f59e0b" opacity=".28" />

                {/* 3D rotated top-down/isometric vector school van */}
                <g
                  style={{
                    transform: `rotate(${headingDeg}deg)`,
                    transition: "transform 0.9s ease-out"
                  }}
                >
                  {/* Soft offset ground shadow for 3D elevation */}
                  <rect x="-21" y="-8" width="44" height="23" rx="7" fill="#0f172a" opacity="0.34" />
                  {/* Tires peeking slightly under body */}
                  <rect x="-15" y="-13" width="9" height="4" rx="1.5" fill="#0f172a" />
                  <rect x="6" y="-13" width="9" height="4" rx="1.5" fill="#0f172a" />
                  <rect x="-15" y="9" width="9" height="4" rx="1.5" fill="#0f172a" />
                  <rect x="6" y="9" width="9" height="4" rx="1.5" fill="#0f172a" />
                  {/* Lower extruded 3D chassis */}
                  <rect x="-21" y="-11" width="42" height="22" rx="6" fill="url(#vanBody3d)" stroke="#0f172a" strokeWidth="1.6" />
                  {/* Raised 3D roof panel */}
                  <rect x="-17" y="-8.5" width="31" height="17" rx="4.5" fill="url(#vanRoof3d)" stroke="#ca8a04" strokeWidth="0.9" />
                  {/* Windshield (front, facing +X) */}
                  <path d="M9 -7.5 L15 -6 L15 6 L9 7.5 Z" fill="url(#vanGlass3d)" stroke="#0f172a" strokeWidth="0.8" />
                  {/* Rear window */}
                  <rect x="-19" y="-6.5" width="2.5" height="13" rx="1" fill="#1e293b" opacity="0.8" />
                  {/* Roof AC unit / safety hatch for 3D depth */}
                  <rect x="-9" y="-4" width="8" height="8" rx="2" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="0.8" />
                  <rect x="-7" y="-2" width="4" height="4" rx="1" fill="#cbd5e1" />
                  {/* Headlight beams */}
                  <ellipse cx="22.5" cy="-6" rx="3.2" ry="1.8" fill="#fef08a" opacity="0.95" />
                  <ellipse cx="22.5" cy="6" rx="3.2" ry="1.8" fill="#fef08a" opacity="0.95" />
                  {/* Rear brake lights */}
                  <rect x="-21.8" y="-8" width="1.8" height="4" rx="0.8" fill="#ef4444" />
                  <rect x="-21.8" y="4" width="1.8" height="4" rx="0.8" fill="#ef4444" />
                </g>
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
