import { students, stops, school } from "../data/demo.js";

export function initialState(day) {
  return { day, notices: {}, trips: { pickup: { phase: "idle", tick: 0 }, dropoff: { phase: "idle", tick: 0 } } };
}

export function localDay(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].join("-");
}

export function computeRouteStops(vanStops, vanStudents, notices, trip, riderStatuses = null) {
  const ordered = trip === "pickup" ? vanStops : [...vanStops].reverse();
  return ordered
    .map((stop) => ({
      ...stop,
      riders: vanStudents
        .filter((s) => {
          if ((s.stop_id || s.stop) !== stop.id) return false;
          const st = riderStatuses?.[s.id]?.[trip]?.status;
          if (trip === "dropoff" && (st === "boarded" || st === "unable_to_drop_off")) {
            return true;
          }
          return !notices[s.id]?.[trip];
        })
        .map((s) => s.id)
    }))
    .filter((stop) => stop.riders.length > 0);
}

export function computeRoutePoints(vanStops, vanStudents, schoolObj, notices, trip) {
  const route = computeRouteStops(vanStops, vanStudents, notices, trip);
  if (!route.length) return [];
  return trip === "pickup" ? [...route, schoolObj] : [schoolObj, ...route];
}

export function routeStops(state, trip) {
  return computeRouteStops(stops, students, state.notices, trip);
}

export function routePoints(state, trip) {
  return computeRoutePoints(stops, students, school, state.notices, trip);
}

export function pointAt(points, tick) {
  if (!points.length) return null;
  if (points.length === 1) return points[0];
  const step = Math.min(Math.max(0, tick), (points.length - 1) * 9);
  const i = Math.min(Math.floor(step / 9), points.length - 2);
  const t = Math.min(1, (step - i * 9) / 9);
  const result = {
    x: points[i].x + (points[i + 1].x - points[i].x) * t,
    y: points[i].y + (points[i + 1].y - points[i].y) * t
  };
  if (points[i].lat != null && points[i + 1].lat != null) {
    result.lat = points[i].lat + (points[i + 1].lat - points[i].lat) * t;
  }
  if (points[i].lng != null && points[i + 1].lng != null) {
    result.lng = points[i].lng + (points[i + 1].lng - points[i].lng) * t;
  }
  return result;
}

export function transition(state, action) {
  const { trip, id, now } = action;
  if (action.type === "notice") {
    const notices = { ...(state.notices[id] || {}) };
    for (const leg of ["pickup", "dropoff"]) {
      if (!action.skips.includes(leg)) delete notices[leg];
      else if (!notices[leg] || notices[leg].note !== action.note)
        notices[leg] = { note: action.note, created: now, seen: null };
    }
    return { ...state, notices: { ...state.notices, [id]: notices } };
  }
  if (action.type === "seen") {
    const notice = state.notices[id]?.[trip];
    if (!notice || notice.seen != null) return state;
    return {
      ...state,
      notices: { ...state.notices, [id]: { ...state.notices[id], [trip]: { ...notice, seen: now } } }
    };
  }
  const current = state.trips[trip];
  if (!current) return state;
  let next = current;
  if (
    action.type === "start" &&
    current.phase === "idle" &&
    routeStops(state, trip).length &&
    !Object.values(state.trips).some((t) => t.phase === "active")
  )
    next = { phase: "active", tick: 0, updated: now };
  if (action.type === "tick" && current.phase === "active")
    next = { ...current, tick: current.tick + 1, updated: now };
  if (action.type === "end" && current.phase === "active")
    next = { ...current, phase: "ended", updated: now };
  if (next === current) return state;
  return { ...state, trips: { ...state.trips, [trip]: next } };
}
