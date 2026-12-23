import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createDatabase,
  ensureTodayTrips,
  getDayStatus,
  getNextSchoolDay,
  getUpcomingSchoolDays,
  hashPassword,
  localDay,
  verifyPassword
} from "./db.js";
import { createSession, deleteSession, getSessionUser, sessionCookieHeader } from "./auth.js";
import { EventHub } from "./sse.js";

const PIN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    ...extraHeaders
  });
  res.end(body);
}

async function readJsonBody(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 65536) throw new Error("Payload too large");
  }
  if (!raw.trim()) return {};
  return JSON.parse(raw);
}

function getRouteStopsForVan(db, vanId, day, leg) {
  const stops = db
    .prepare("SELECT * FROM stops WHERE van_id = ? ORDER BY seq ASC")
    .all(vanId);
  const ordered = leg === "pickup" ? stops : [...stops].reverse();
  const students = db.prepare("SELECT * FROM students WHERE van_id = ?").all(vanId);
  const notices = db
    .prepare("SELECT student_id FROM notices WHERE day = ? AND leg = ?")
    .all(day, leg);
  const skippedIds = new Set(notices.map((n) => n.student_id));
  const activeBoardedRows =
    leg === "dropoff"
      ? db
          .prepare(
            "SELECT student_id FROM rider_trip_statuses WHERE van_id = ? AND day = ? AND leg = 'dropoff' AND status IN ('boarded', 'unable_to_drop_off')"
          )
          .all(vanId, day)
      : [];
  const mustShowIds = new Set(activeBoardedRows.map((r) => r.student_id));

  return ordered
    .map((stop) => ({
      ...stop,
      riders: students
        .filter((s) => s.stop_id === stop.id && (mustShowIds.has(s.id) || !skippedIds.has(s.id)))
        .map((s) => s.id)
    }))
    .filter((stop) => stop.riders.length > 0);
}

function addNotification(
  db,
  { schoolId, recipientId, eventType, refKey, studentId = null, vanId = null, leg = null, day = null, params = {} }
) {
  if (!schoolId || !recipientId || !eventType || !refKey) return;
  const id = `ntf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  db.prepare(
    `INSERT OR IGNORE INTO notifications
     (id, school_id, recipient_id, event_type, ref_key, student_id, van_id, leg, day, params_json, created_at, read_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
  ).run(id, schoolId, recipientId, eventType, refKey, studentId, vanId, leg, day, JSON.stringify(params), Date.now());
}

function normalizeDay(dayStr) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(dayStr || "")) ? String(dayStr) : localDay();
}

function buildScopedState(db, user, gpsMode, latestFix, requestedDay) {
  const today = localDay();
  const day = normalizeDay(requestedDay);
  ensureTodayTrips(db, day);
  const school = db
    .prepare("SELECT * FROM schools WHERE id = ?")
    .get(user.school_id);

  let vans;
  let students;
  if (user.role === "admin") {
    vans = db.prepare("SELECT * FROM vans WHERE school_id = ?").all(user.school_id);
    students = db.prepare("SELECT s.* FROM students s JOIN vans v ON v.id = s.van_id WHERE v.school_id = ?").all(user.school_id);
  } else if (user.role === "driver") {
    vans = db.prepare("SELECT * FROM vans WHERE driver_id = ?").all(user.id);
    const vanIds = vans.map((v) => v.id);
    students = vanIds.length
      ? db
          .prepare(`SELECT * FROM students WHERE van_id IN (${vanIds.map(() => "?").join(",")})`)
          .all(...vanIds)
      : [];
  } else {
    students = db.prepare("SELECT * FROM students WHERE parent_id = ?").all(user.id);
    const vanIds = [...new Set(students.map((s) => s.van_id))];
    vans = vanIds.length
      ? db
          .prepare(`SELECT * FROM vans WHERE id IN (${vanIds.map(() => "?").join(",")})`)
          .all(...vanIds)
      : [];
  }

  const vanIds = vans.map((v) => v.id);
  const stops = vanIds.length
    ? db
        .prepare(`SELECT * FROM stops WHERE van_id IN (${vanIds.map(() => "?").join(",")}) ORDER BY seq ASC`)
        .all(...vanIds)
    : [];

  const tripsRows = vanIds.length
    ? db
        .prepare(`SELECT * FROM trips WHERE day = ? AND van_id IN (${vanIds.map(() => "?").join(",")})`)
        .all(day, ...vanIds)
    : [];

  const studentIds = students.map((s) => s.id);
  const noticeRows = studentIds.length
    ? db
        .prepare(`SELECT * FROM notices WHERE day = ? AND student_id IN (${studentIds.map(() => "?").join(",")})`)
        .all(day, ...studentIds)
    : [];

  const tripsByVan = {};
  for (const v of vans) {
    tripsByVan[v.id] = { pickup: { phase: "idle", tick: 0 }, dropoff: { phase: "idle", tick: 0 } };
  }
  for (const row of tripsRows) {
    if (!tripsByVan[row.van_id]) continue;
    tripsByVan[row.van_id][row.leg] = {
      phase: row.phase,
      tick: row.tick,
      updated: row.updated_at,
      location: row.phase === "active" ? latestFix(row.van_id, day, row.leg) : null
    };
  }

  const pinRows = user.role !== "driver" && studentIds.length
    ? db.prepare(`SELECT * FROM pickup_suggestions WHERE created_at > ? AND student_id IN (${studentIds.map(() => "?").join(",")})`)
        .all(Date.now() - PIN_TTL_MS, ...studentIds)
    : [];
  const pickupSuggestions = Object.fromEntries(pinRows.map(({student_id, lat, lng, landmark, created_at}) =>
    [student_id, {lat, lng, landmark, createdAt: created_at}]
  ));
  const noticesByStudent = {};
  for (const row of noticeRows) {
    if (!noticesByStudent[row.student_id]) noticesByStudent[row.student_id] = {};
    noticesByStudent[row.student_id][row.leg] = {
      note: row.note,
      created: row.created_at,
      seen: row.seen_at
    };
  }

  const stopArrivals = Object.create(null);
  if (vanIds.length) {
    const arrRows = db
      .prepare(
        `SELECT van_id, leg, stop_id, arrived_at FROM stop_arrivals WHERE day = ? AND van_id IN (${vanIds.map(() => "?").join(",")})`
      )
      .all(day, ...vanIds);
    for (const row of arrRows) {
      stopArrivals[row.van_id] ??= { pickup: {}, dropoff: {} };
      stopArrivals[row.van_id][row.leg][row.stop_id] = row.arrived_at;
    }
  }

  const riderStatuses = Object.create(null);
  if (studentIds.length) {
    const rows = db.prepare(
      `SELECT r.student_id, r.leg, r.status, r.reason, r.boarded_at, r.recorded_at
       FROM rider_trip_statuses r JOIN students s ON s.id = r.student_id AND s.van_id = r.van_id
       WHERE r.day = ? AND r.student_id IN (${studentIds.map(() => "?").join(",")})`
    ).all(day, ...studentIds);
    for (const row of rows) {
      riderStatuses[row.student_id] ??= {};
      const entry = { status: row.status, recordedAt: row.recorded_at };
      if (row.reason) entry.reason = row.reason;
      if (row.boarded_at != null) entry.boardedAt = row.boarded_at;
      riderStatuses[row.student_id][row.leg] = entry;
    }
  }

  for (const row of tripsRows) {
    if (!tripsByVan[row.van_id]) continue;
    const hasArrival = Boolean(
      db.prepare("SELECT 1 FROM stop_arrivals WHERE van_id = ? AND day = ? AND leg = ?").get(row.van_id, day, row.leg)
    );
    const hasStatus = Boolean(
      db.prepare("SELECT 1 FROM rider_trip_statuses WHERE van_id = ? AND day = ? AND leg = ?").get(row.van_id, day, row.leg)
    );
    const eligibleForSchoolArrival =
      user.role !== "parent" ||
      students.some(
        (s) => s.van_id === row.van_id && riderStatuses[s.id]?.pickup?.status === "picked_up"
      );
    tripsByVan[row.van_id][row.leg] = {
      ...tripsByVan[row.van_id][row.leg],
      canUndoStart: row.phase === "active" && !hasArrival && !hasStatus,
      schoolArrivedAt:
        row.leg === "pickup" && eligibleForSchoolArrival ? row.school_arrived_at || null : null
    };
  }

  const drivers =
    user.role === "admin"
      ? db
          .prepare("SELECT id, name, email FROM users WHERE role = 'driver' AND school_id = ?")
          .all(user.school_id)
      : [];

  const parents =
    user.role === "admin"
      ? db
          .prepare("SELECT id, name, email FROM users WHERE role = 'parent' AND school_id = ? ORDER BY name ASC")
          .all(user.school_id)
      : [];

  const calendarOverrides = db
    .prepare("SELECT day, is_holiday, label FROM school_calendar WHERE school_id = ? ORDER BY day ASC")
    .all(user.school_id)
    .map((r) => ({ day: r.day, isHoliday: Boolean(r.is_holiday), label: r.label }));

  const exceptions = studentIds.length
    ? db
        .prepare(
          `SELECT r.student_id, s.name as student_name, r.van_id, v.code as van_code, s.stop_id, r.reason, r.boarded_at, r.recorded_at
           FROM rider_trip_statuses r
           JOIN students s ON s.id = r.student_id
           JOIN vans v ON v.id = r.van_id
           WHERE r.day = ? AND r.leg = 'dropoff' AND r.status = 'unable_to_drop_off'
             AND r.student_id IN (${studentIds.map(() => "?").join(",")})
           ORDER BY r.recorded_at DESC`
        )
        .all(day, ...studentIds)
        .map((r) => ({
          studentId: r.student_id,
          studentName: r.student_name,
          vanId: r.van_id,
          vanCode: r.van_code,
          stopId: r.stop_id,
          reason: r.reason,
          boardedAt: r.boarded_at,
          recordedAt: r.recorded_at
        }))
    : [];

  return {
    today,
    day,
    dayStatus: getDayStatus(db, user.school_id, day),
    nextSchoolDay: getNextSchoolDay(db, user.school_id, day),
    upcomingSchoolDays: getUpcomingSchoolDays(db, user.school_id, today, 5),
    calendarOverrides,
    exceptions,
    gpsMode,
    school,
    vans,
    stops,
    stopArrivals,
    students,
    trips: tripsByVan,
    notices: noticesByStudent,
    riderStatuses,
    pickupSuggestions,
    drivers,
    parents
  };
}

export function createApp({
  dbPath = resolve(process.cwd(), "data", "vansaathi.db"),
  staticDir = resolve(process.cwd(), "dist"),
  enableTicker = process.env.ENABLE_SIMULATED_TICK === "true"
} = {}) {
  const db = createDatabase(dbPath);
  const hub = new EventHub();
  const removeExpiredPins = db.prepare("DELETE FROM pickup_suggestions WHERE created_at <= ?");
  const prunePins = () => removeExpiredPins.run(Date.now() - PIN_TTL_MS);
  prunePins();
  const pinCleanup = setInterval(prunePins, 60000);
  pinCleanup.unref?.();
  const gpsMode = enableTicker ? "simulated" : "live";
  // Keep only the latest fix in RAM, never in SQLite, logs or event payloads.
  const fixes = new Map();
  const keyFor = (vanId, day, leg) => JSON.stringify([vanId, day, leg]);
  const latestFix = (vanId, day, leg) => {
    const key = keyFor(vanId, day, leg);
    const fix = fixes.get(key);
    if (fix && Date.now() - fix.receivedAt <= 60000) return fix;
    fixes.delete(key);
    return null;
  };
  const cleanup = setInterval(() => {
    const today = localDay();
    for (const [key, fix] of fixes) {
      if (JSON.parse(key)[1] !== today || Date.now() - fix.receivedAt > 60000) fixes.delete(key);
    }
  }, 5000);
  cleanup.unref?.();
  const scopedState = (user, day) => buildScopedState(db, user, gpsMode, latestFix, day);
  const canSeeVan = (user, van) => user && user.school_id === van.school_id &&
    (van.kind === "pickup-suggestion"
      ? user.role === "admin" || (user.role === "parent" && van.parent_id === user.id)
      : (user.role === "admin" || (user.role === "driver" && van.driver_id === user.id) ||
      (user.role === "parent" && Boolean(db.prepare(
        "SELECT 1 FROM students WHERE parent_id = ? AND van_id = ?"
      ).get(user.id, van.id)))));


  let ticker = null;
  if (enableTicker) {
    ticker = setInterval(() => {
      const day = localDay();
      const activeTrips = db
        .prepare("SELECT van_id, leg, tick FROM trips WHERE day = ? AND phase = 'active'")
        .all(day);
      if (!activeTrips.length) return;
      const now = Date.now();
      const updateStmt = db.prepare(
        "UPDATE trips SET tick = tick + 1, updated_at = ? WHERE van_id = ? AND day = ? AND leg = ? AND phase = 'active'"
      );
      for (const t of activeTrips) {
        updateStmt.run(now, t.van_id, day, t.leg);
      }
      hub.broadcast("state_changed", { reason: "tick", day });
    }, 2200);
    ticker.unref?.();
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const path = url.pathname;
    const method = req.method || "GET";

    try {
      if (path === "/api/health" && method === "GET") {
        return sendJson(res, 200, { ok: true, day: localDay() });
      }

      if (path === "/api/auth/login" && method === "POST") {
        const body = await readJsonBody(req);
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");
        const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
        if (!user || !verifyPassword(password, user.password_hash)) {
          return sendJson(res, 401, { error: "Invalid email or password" });
        }
        const { rawToken } = createSession(db, user.id);
        return sendJson(
          res,
          200,
          {
            user: {
              id: user.id,
              email: user.email,
              role: user.role,
              name: user.name,
              school_id: user.school_id
            }
          },
          { "Set-Cookie": sessionCookieHeader(rawToken) }
        );
      }

      if (path === "/api/auth/logout" && method === "POST") {
        deleteSession(db, req);
        return sendJson(res, 200, { ok: true }, { "Set-Cookie": sessionCookieHeader("", true) });
      }

      if (path === "/api/auth/me" && method === "GET") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Not authenticated" });
        return sendJson(res, 200, { user });
      }

      if (path === "/api/events" && method === "GET") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Not authenticated" });
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache",
          Connection: "keep-alive"
        });
        res.write("event: connected\ndata: {}\n\n");
        hub.subscribe(res, (van) => canSeeVan(getSessionUser(db, req), van));
        return;
      }

      if (path === "/api/state" && method === "GET") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Not authenticated" });
        return sendJson(res, 200, scopedState(user, url.searchParams.get("day")));
      }

      if (path === "/api/notifications" && method === "GET") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Not authenticated" });
        const rows = db
          .prepare(
            `SELECT id, event_type, student_id, van_id, leg, day, params_json, created_at, read_at
             FROM notifications
             WHERE recipient_id = ? AND school_id = ?
             ORDER BY created_at DESC
             LIMIT 50`
          )
          .all(user.id, user.school_id);
        const unreadCount = db
          .prepare(
            "SELECT COUNT(*) as c FROM notifications WHERE recipient_id = ? AND school_id = ? AND read_at IS NULL"
          )
          .get(user.id, user.school_id).c;
        const notifications = rows.map((r) => {
          let params = {};
          try {
            params = JSON.parse(r.params_json || "{}");
          } catch {}
          return {
            id: r.id,
            eventType: r.event_type,
            studentId: r.student_id,
            vanId: r.van_id,
            leg: r.leg,
            day: r.day,
            params,
            createdAt: r.created_at,
            readAt: r.read_at
          };
        });
        return sendJson(res, 200, { notifications, unreadCount });
      }

      if (path === "/api/notifications/read-all" && method === "POST") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Not authenticated" });
        db.prepare(
          "UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE recipient_id = ? AND school_id = ? AND read_at IS NULL"
        ).run(Date.now(), user.id, user.school_id);
        return sendJson(res, 200, { ok: true, unreadCount: 0 });
      }

      const readNotifMatch = path.match(/^\/api\/notifications\/([^/]+)\/read$/);
      if (readNotifMatch && method === "POST") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Not authenticated" });
        const notifId = readNotifMatch[1];
        const resUpdate = db
          .prepare(
            "UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE id = ? AND recipient_id = ? AND school_id = ?"
          )
          .run(Date.now(), notifId, user.id, user.school_id);
        if (!resUpdate.changes) {
          return sendJson(res, 404, { error: "Notification not found" });
        }
        const unreadCount = db
          .prepare(
            "SELECT COUNT(*) as c FROM notifications WHERE recipient_id = ? AND school_id = ? AND read_at IS NULL"
          )
          .get(user.id, user.school_id).c;
        return sendJson(res, 200, { ok: true, unreadCount });
      }

      if (path === "/api/history" && method === "GET") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Not authenticated" });
        const today = localDay();
        const base = buildScopedState(db, user, gpsMode, latestFix, today);
        const vanIds = base.vans.map((v) => v.id);
        const studentIds = base.students.map((s) => s.id);

        const pastTrips = vanIds.length
          ? db
              .prepare(
                `SELECT t.van_id, v.code as van_code, t.day, t.leg, t.phase, t.updated_at
                 FROM trips t
                 JOIN vans v ON v.id = t.van_id
                 WHERE t.van_id IN (${vanIds.map(() => "?").join(",")})
                   AND (t.phase = 'ended' OR t.day < ?)
                 ORDER BY t.day DESC, t.updated_at DESC
                 LIMIT 30`
              )
              .all(...vanIds, today)
          : [];

        const pastNotices = studentIds.length
          ? db
              .prepare(
                `SELECT n.student_id, s.name as student_name, n.day, n.leg, n.note, n.created_at, n.seen_at
                 FROM notices n
                 JOIN students s ON s.id = n.student_id
                 WHERE n.student_id IN (${studentIds.map(() => "?").join(",")})
                   AND n.day <= ?
                 ORDER BY n.day DESC, n.created_at DESC
                 LIMIT 30`
              )
              .all(...studentIds, today)
          : [];

        const pastOutcomes = studentIds.length
          ? db
              .prepare(
                `SELECT r.student_id, s.name as student_name, v.code as van_code, r.day, r.leg, r.status, r.reason, r.boarded_at, r.recorded_at
                 FROM rider_trip_statuses r
                 JOIN students s ON s.id = r.student_id
                 JOIN vans v ON v.id = r.van_id
                 WHERE r.student_id IN (${studentIds.map(() => "?").join(",")})
                   AND r.day <= ?
                 ORDER BY r.day DESC, r.recorded_at DESC
                 LIMIT 60`
              )
              .all(...studentIds, today)
          : [];

        return sendJson(res, 200, { trips: pastTrips, notices: pastNotices, outcomes: pastOutcomes });
      }

      const pickupPin = path.match(/^\/api\/students\/([^/]+)\/pickup-pin$/);
      if (pickupPin && (method === "PUT" || method === "DELETE")) {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Not authenticated" });
        if (user.role === "driver" || (method === "PUT" && user.role !== "parent")) {
          return sendJson(res, 403, { error: "Forbidden" });
        }
        const student = db.prepare(
          "SELECT s.id, s.parent_id, v.school_id FROM students s JOIN vans v ON v.id = s.van_id WHERE s.id = ?"
        ).get(pickupPin[1]);
        if (!student || student.school_id !== user.school_id ||
            (user.role === "parent" && student.parent_id !== user.id)) {
          return sendJson(res, 404, { error: "Student not found" });
        }
        if (method === "PUT") {
          if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] || "")) {
            return sendJson(res, 415, { error: "Expected JSON" });
          }
          let body;
          try { body = await readJsonBody(req); } catch {
            return sendJson(res, 400, { error: "Invalid suggestion" });
          }
          const { lat, lng, landmark = "" } = body || {};
          if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180 ||
              typeof landmark !== "string" || landmark.length > 120) {
            return sendJson(res, 400, { error: "Enter valid coordinates and a landmark under 121 characters" });
          }
          if (!getSessionUser(db, req)) return sendJson(res, 401, { error: "Not authenticated" });
          db.prepare(`INSERT INTO pickup_suggestions(student_id, lat, lng, landmark, created_at)
            VALUES (?, ?, ?, ?, ?) ON CONFLICT(student_id) DO UPDATE SET
              lat = excluded.lat, lng = excluded.lng, landmark = excluded.landmark, created_at = excluded.created_at`)
            .run(student.id, Number(lat.toFixed(5)), Number(lng.toFixed(5)), landmark.trim(), Date.now());
        } else {
          const version = Number(url.searchParams.get("version"));
          if (!Number.isSafeInteger(version) || version <= 0) {
            return sendJson(res, 400, { error: "Missing suggestion version" });
          }
          const result = db.prepare("DELETE FROM pickup_suggestions WHERE student_id = ? AND created_at = ?")
            .run(student.id, version);
          if (!result.changes) return sendJson(res, 409, { error: "This suggestion changed. Refresh and try again." });
        }
        hub.broadcast("state_changed", {}, {
          school_id: student.school_id, parent_id: student.parent_id, kind: "pickup-suggestion"
        });
        return sendJson(res, 200, scopedState(user, url.searchParams.get("day")));
      }

      if (path === "/api/notices" && method === "POST") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Not authenticated" });
        const body = await readJsonBody(req);
        const studentId = String(body.studentId || "");
        const skips = Array.isArray(body.skips) ? body.skips : [];
        const note = String(body.note || "").trim().slice(0, 160);

        const student = db.prepare("SELECT * FROM students WHERE id = ?").get(studentId);
        if (!student) return sendJson(res, 404, { error: "Student not found" });
        if (user.role === "parent" && student.parent_id !== user.id) {
          return sendJson(res, 403, { error: "Forbidden" });
        }
        if (user.role === "driver") {
          return sendJson(res, 403, { error: "Drivers cannot create parent notices" });
        }

        const day = normalizeDay(body.day);
        const dropoffStarted = db
          .prepare(
            "SELECT status FROM rider_trip_statuses WHERE van_id = ? AND day = ? AND leg = 'dropoff' AND student_id = ?"
          )
          .get(student.van_id, day, studentId);
        if (dropoffStarted && skips.includes("dropoff")) {
          return sendJson(res, 409, {
            error: "Cannot skip afternoon drop-off after boarding or outcome has been recorded."
          });
        }
        const stuVan = db.prepare("SELECT id, school_id, driver_id, code FROM vans WHERE id = ?").get(student.van_id);
        const now = Date.now();
        for (const leg of ["pickup", "dropoff"]) {
          if (!skips.includes(leg)) {
            const del = db
              .prepare("DELETE FROM notices WHERE student_id = ? AND day = ? AND leg = ?")
              .run(studentId, day, leg);
            if (del.changes && stuVan?.driver_id) {
              addNotification(db, {
                schoolId: stuVan.school_id,
                recipientId: stuVan.driver_id,
                eventType: "skip_cancelled",
                refKey: `skip_del:${studentId}:${day}:${leg}:${now}`,
                studentId,
                vanId: stuVan.id,
                leg,
                day,
                params: { studentName: student.name, leg, day }
              });
            }
          } else {
            const existing = db
              .prepare("SELECT note, created_at, seen_at FROM notices WHERE student_id = ? AND day = ? AND leg = ?")
              .get(studentId, day, leg);
            if (!existing) {
              db.prepare(
                "INSERT INTO notices (student_id, day, leg, note, created_at, seen_at, seen_by) VALUES (?, ?, ?, ?, ?, NULL, NULL)"
              ).run(studentId, day, leg, note, now);
              if (stuVan?.driver_id) {
                addNotification(db, {
                  schoolId: stuVan.school_id,
                  recipientId: stuVan.driver_id,
                  eventType: "skip_created",
                  refKey: `skip_new:${studentId}:${day}:${leg}:${now}`,
                  studentId,
                  vanId: stuVan.id,
                  leg,
                  day,
                  params: { studentName: student.name, leg, day, note }
                });
              }
            } else if (existing.note !== note) {
              const revision = Math.max(now, Number(existing.created_at || 0) + 1);
              db.prepare(
                "UPDATE notices SET note = ?, created_at = ?, seen_at = NULL, seen_by = NULL WHERE student_id = ? AND day = ? AND leg = ?"
              ).run(note, revision, studentId, day, leg);
              if (stuVan?.driver_id) {
                addNotification(db, {
                  schoolId: stuVan.school_id,
                  recipientId: stuVan.driver_id,
                  eventType: "skip_updated",
                  refKey: `skip_upd:${studentId}:${day}:${leg}:${revision}`,
                  studentId,
                  vanId: stuVan.id,
                  leg,
                  day,
                  params: { studentName: student.name, leg, day, note }
                });
              }
            }
          }
        }
        hub.broadcast("state_changed", { reason: "notice", studentId, day });
        return sendJson(res, 200, scopedState(user, day));
      }

      if (path === "/api/notices/seen" && method === "POST") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Not authenticated" });
        if (user.role !== "driver") {
          return sendJson(res, 403, { error: "Only the assigned driver can acknowledge skips" });
        }

        const body = await readJsonBody(req);
        const items = Array.isArray(body.items)
          ? body.items
          : [{ studentId: body.studentId, leg: body.leg, createdAt: body.createdAt }];
        const day = normalizeDay(body.day);
        const now = Date.now();

        for (const item of items) {
          if (item.leg !== "pickup" && item.leg !== "dropoff") {
            return sendJson(res, 400, { error: "Invalid trip leg" });
          }
          const student = db.prepare("SELECT * FROM students WHERE id = ?").get(item.studentId);
          if (!student) {
            return sendJson(res, 404, { error: "Student not found" });
          }
          const van = db
            .prepare("SELECT * FROM vans WHERE id = ? AND driver_id = ? AND school_id = ?")
            .get(student.van_id, user.id, user.school_id);
          if (!van) {
            return sendJson(res, 403, { error: "Only the assigned driver can acknowledge skips" });
          }
          const existing = db
            .prepare("SELECT created_at, seen_at FROM notices WHERE student_id = ? AND day = ? AND leg = ?")
            .get(item.studentId, day, item.leg);
          if (!existing) {
            return sendJson(res, 404, { error: "Skip notice not found" });
          }
          if (
            item.createdAt !== undefined &&
            item.createdAt !== null &&
            existing.created_at !== Number(item.createdAt)
          ) {
            return sendJson(res, 409, {
              error: "This skip notice was updated. Please review the latest version before acknowledging."
            });
          }
          const ackUpdate = db.prepare(
            "UPDATE notices SET seen_at = COALESCE(seen_at, ?), seen_by = COALESCE(seen_by, ?) WHERE student_id = ? AND day = ? AND leg = ? AND created_at = ?"
          ).run(now, user.id, item.studentId, day, item.leg, existing.created_at);
          if (ackUpdate.changes) {
            addNotification(db, {
              schoolId: van.school_id,
              recipientId: student.parent_id,
              eventType: "skip_acknowledged",
              refKey: `skip_ack:${student.id}:${day}:${item.leg}:${existing.created_at}`,
              studentId: student.id,
              vanId: van.id,
              leg: item.leg,
              day,
              params: { studentName: student.name, leg: item.leg, day }
            });
          }
        }

        hub.broadcast("state_changed", { reason: "seen", day });
        return sendJson(res, 200, scopedState(user, day));
      }

      const riderStatusMatch = path.match(/^\/api\/trips\/([^/]+)\/rider-status$/);
      if (riderStatusMatch && method === "POST") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Not authenticated" });
        const vanId = riderStatusMatch[1];
        const van = db.prepare("SELECT * FROM vans WHERE id = ?").get(vanId);
        if (!van || user.role !== "driver" || van.driver_id !== user.id || van.school_id !== user.school_id) {
          return sendJson(res, 403, { error: "Only the assigned driver can record rider status" });
        }
        if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] || "")) {
          return sendJson(res, 415, { error: "Expected JSON" });
        }
        let body;
        try { body = await readJsonBody(req); } catch {
          return sendJson(res, 400, { error: "Invalid rider status request" });
        }
        const { studentId, day, leg, status, reason = "" } = body || {};
        const allowedStatuses =
          leg === "pickup"
            ? ["picked_up", "not_picked_up"]
            : ["boarded", "not_boarded", "dropped_off", "unable_to_drop_off"];
        if (
          typeof studentId !== "string" ||
          !studentId ||
          !["pickup", "dropoff"].includes(leg) ||
          !allowedStatuses.includes(status)
        ) {
          return sendJson(res, 400, { error: "Invalid student, leg or status" });
        }
        const cleanReason = typeof reason === "string" ? reason.trim().slice(0, 160) : "";
        if ((status === "unable_to_drop_off" || status === "not_boarded") && !cleanReason) {
          return sendJson(res, 400, { error: "A reason is required for this status" });
        }
        if (day !== localDay()) return sendJson(res, 409, { error: "Refresh to today's trip first" });
        if (getSessionUser(db, req)?.id !== user.id) {
          return sendJson(res, 401, { error: "Not authenticated" });
        }
        const student = db.prepare("SELECT id, stop_id FROM students WHERE id = ? AND van_id = ?").get(studentId, vanId);
        if (!student) return sendJson(res, 404, { error: "Student is not assigned to this van" });

        const trip = db.prepare("SELECT phase FROM trips WHERE van_id = ? AND day = ? AND leg = ?").get(vanId, day, leg);
        if (trip?.phase !== "active") {
          return sendJson(res, 409, { error: "Rider status can only be recorded during the active trip" });
        }
        const skipped = db.prepare("SELECT 1 FROM notices WHERE student_id = ? AND day = ? AND leg = ?")
          .get(studentId, day, leg);
        if (skipped) return sendJson(res, 409, { error: "This rider has a skip notice for this trip" });

        const existing = db.prepare(
          "SELECT status, boarded_at FROM rider_trip_statuses WHERE van_id = ? AND day = ? AND leg = ? AND student_id = ?"
        ).get(vanId, day, leg, studentId);

        const now = Date.now();
        if (leg === "pickup") {
          if (existing) return sendJson(res, 200, scopedState(user, day));
          db.prepare(
            "INSERT INTO rider_trip_statuses (van_id, day, leg, student_id, status, reason, boarded_at, recorded_at, recorded_by) VALUES (?, ?, ?, ?, ?, '', NULL, ?, ?)"
          ).run(vanId, day, leg, studentId, status, now, user.id);
        } else {
          // Afternoon drop-off transitions: null -> boarded | not_boarded; boarded -> dropped_off | unable_to_drop_off
          if (existing?.status === status) {
            return sendJson(res, 200, scopedState(user, day));
          }
          if (status === "boarded" || status === "not_boarded") {
            if (existing) {
              return sendJson(res, 409, { error: "Cannot change boarding after a status is already recorded" });
            }
            const inserted = db
              .prepare(
                `INSERT OR IGNORE INTO rider_trip_statuses
                 (van_id, day, leg, student_id, status, reason, boarded_at, recorded_at, recorded_by)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .run(
                vanId,
                day,
                leg,
                studentId,
                status,
                status === "not_boarded" ? cleanReason : "",
                status === "boarded" ? now : null,
                now,
                user.id
              );
            if (!inserted.changes) {
              const after = db
                .prepare("SELECT status FROM rider_trip_statuses WHERE van_id = ? AND day = ? AND leg = ? AND student_id = ?")
                .get(vanId, day, leg, studentId);
              if (after?.status === status) return sendJson(res, 200, scopedState(user, day));
              return sendJson(res, 409, { error: "Cannot change boarding after a status is already recorded" });
            }
          } else {
            if (!existing || existing.status !== "boarded") {
              return sendJson(res, 409, {
                error: existing
                  ? existing.status === "unable_to_drop_off"
                    ? "Use safe handover resolution to resolve this drop-off exception"
                    : "A final drop-off outcome is already recorded for this student"
                  : "Confirm student boarding at school before recording drop-off"
              });
            }
            const arrived = db
              .prepare("SELECT 1 FROM stop_arrivals WHERE van_id = ? AND day = ? AND leg = 'dropoff' AND stop_id = ?")
              .get(vanId, day, student.stop_id);
            if (!arrived) {
              return sendJson(res, 409, {
                error: "Record arrival at the student's stop before completing drop-off"
              });
            }
            const updated = db
              .prepare(
                `UPDATE rider_trip_statuses
                 SET status = ?, reason = ?, recorded_at = ?, recorded_by = ?
                 WHERE van_id = ? AND day = ? AND leg = 'dropoff' AND student_id = ? AND status = 'boarded'`
              )
              .run(status, status === "unable_to_drop_off" ? cleanReason : "", now, user.id, vanId, day, studentId);
            if (!updated.changes) {
              const after = db
                .prepare("SELECT status FROM rider_trip_statuses WHERE van_id = ? AND day = ? AND leg = 'dropoff' AND student_id = ?")
                .get(vanId, day, studentId);
              if (after?.status === status) return sendJson(res, 200, scopedState(user, day));
              return sendJson(res, 409, { error: "Status was changed concurrently; please refresh" });
            }
          }
        }
        const studentMeta = db.prepare("SELECT name, parent_id FROM students WHERE id = ?").get(studentId);
        if (studentMeta) {
          if (status === "picked_up") {
            addNotification(db, {
              schoolId: van.school_id,
              recipientId: studentMeta.parent_id,
              eventType: "rider_picked_up",
              refKey: `picked_up:${studentId}:${day}:${leg}`,
              studentId,
              vanId,
              leg,
              day,
              params: { studentName: studentMeta.name, vanCode: van.code, leg, day }
            });
          } else if (status === "boarded") {
            addNotification(db, {
              schoolId: van.school_id,
              recipientId: studentMeta.parent_id,
              eventType: "rider_boarded",
              refKey: `boarded:${studentId}:${day}:${leg}`,
              studentId,
              vanId,
              leg,
              day,
              params: { studentName: studentMeta.name, vanCode: van.code, leg, day }
            });
          } else if (status === "dropped_off") {
            addNotification(db, {
              schoolId: van.school_id,
              recipientId: studentMeta.parent_id,
              eventType: "rider_dropped_off",
              refKey: `dropped_off:${studentId}:${day}:${leg}`,
              studentId,
              vanId,
              leg,
              day,
              params: { studentName: studentMeta.name, vanCode: van.code, leg, day }
            });
          } else if (status === "unable_to_drop_off") {
            addNotification(db, {
              schoolId: van.school_id,
              recipientId: studentMeta.parent_id,
              eventType: "handover_unsuccessful",
              refKey: `unable:${studentId}:${day}:${leg}`,
              studentId,
              vanId,
              leg,
              day,
              params: { studentName: studentMeta.name, vanCode: van.code, reason: cleanReason, leg, day }
            });
            const admins = db
              .prepare("SELECT id FROM users WHERE role = 'admin' AND school_id = ?")
              .all(van.school_id);
            for (const adm of admins) {
              addNotification(db, {
                schoolId: van.school_id,
                recipientId: adm.id,
                eventType: "admin_handover_exception",
                refKey: `admin_unable:${studentId}:${day}:${leg}`,
                studentId,
                vanId,
                leg,
                day,
                params: { studentName: studentMeta.name, vanCode: van.code, reason: cleanReason, leg, day }
              });
            }
          }
        }
        hub.broadcast("state_changed", {}, van);
        return sendJson(res, 200, scopedState(user, day));
      }

      const resolveExMatch = path.match(/^\/api\/trips\/([^/]+)\/resolve-exception$/);
      if (resolveExMatch && method === "POST") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Not authenticated" });
        const vanId = resolveExMatch[1];
        const van = db.prepare("SELECT * FROM vans WHERE id = ?").get(vanId);
        if (
          !van ||
          van.school_id !== user.school_id ||
          user.role === "parent" ||
          (user.role === "driver" && van.driver_id !== user.id)
        ) {
          return sendJson(res, 403, { error: "Only the assigned driver or school admin can resolve drop-off exceptions" });
        }
        const body = await readJsonBody(req);
        const studentId = String(body.studentId || "");
        const day = normalizeDay(body.day);
        const reason = String(body.reason || "").trim().slice(0, 160);
        if (!studentId || !reason) {
          return sendJson(res, 400, { error: "Student and safe handover reason are required" });
        }
        const now = Date.now();
        const result = db
          .prepare(
            `UPDATE rider_trip_statuses
             SET status = 'dropped_off', reason = ?, recorded_at = ?, recorded_by = ?
             WHERE van_id = ? AND day = ? AND leg = 'dropoff' AND student_id = ? AND status = 'unable_to_drop_off'`
          )
          .run(`Safe handover: ${reason}`, now, user.id, vanId, day, studentId);
        if (!result.changes) {
          const cur = db
            .prepare("SELECT status FROM rider_trip_statuses WHERE van_id = ? AND day = ? AND leg = 'dropoff' AND student_id = ?")
            .get(vanId, day, studentId);
          if (cur?.status === "dropped_off") {
            return sendJson(res, 200, scopedState(user, day));
          }
          return sendJson(res, 409, { error: "No unresolved drop-off exception for this student" });
        }
        const resStu = db.prepare("SELECT name, parent_id FROM students WHERE id = ?").get(studentId);
        if (resStu) {
          addNotification(db, {
            schoolId: van.school_id,
            recipientId: resStu.parent_id,
            eventType: "rider_dropped_off",
            refKey: `dropped_off_resolved:${studentId}:${day}`,
            studentId,
            vanId,
            leg: "dropoff",
            day,
            params: { studentName: resStu.name, vanCode: van.code, reason: `Safe handover: ${reason}`, leg: "dropoff", day }
          });
        }
        hub.broadcast("state_changed", { reason: "resolve_exception", vanId, studentId }, van);
        return sendJson(res, 200, scopedState(user, day));
      }

      const undoStartMatch = path.match(/^\/api\/trips\/([^/]+)\/undo-start$/);
      if (undoStartMatch && method === "POST") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Not authenticated" });
        const vanId = undoStartMatch[1];
        const van = db.prepare("SELECT * FROM vans WHERE id = ?").get(vanId);
        if (!van || user.role !== "driver" || van.driver_id !== user.id || van.school_id !== user.school_id) {
          return sendJson(res, 403, { error: "Only the assigned driver can undo trip start" });
        }
        const body = await readJsonBody(req);
        const leg = body.leg;
        if (leg !== "pickup" && leg !== "dropoff") {
          return sendJson(res, 400, { error: "Invalid leg" });
        }
        const day = localDay();
        const current = db.prepare("SELECT phase FROM trips WHERE van_id = ? AND day = ? AND leg = ?").get(vanId, day, leg);
        if (current?.phase !== "active") {
          return sendJson(res, 409, { error: "Trip is not currently active" });
        }
        const hasArrival = db.prepare("SELECT 1 FROM stop_arrivals WHERE van_id = ? AND day = ? AND leg = ?").get(vanId, day, leg);
        const hasStatus = db.prepare("SELECT 1 FROM rider_trip_statuses WHERE van_id = ? AND day = ? AND leg = ?").get(vanId, day, leg);
        if (hasArrival || hasStatus) {
          return sendJson(res, 409, {
            error: "Cannot undo start after a stop arrival or rider update has been recorded."
          });
        }
        db.prepare(
          "UPDATE trips SET phase = 'idle', tick = 0, updated_at = NULL, school_arrived_at = NULL WHERE van_id = ? AND day = ? AND leg = ?"
        ).run(vanId, day, leg);
        fixes.delete(keyFor(vanId, day, leg));
        hub.broadcast("state_changed", { reason: "undo_start", vanId, leg }, van);
        return sendJson(res, 200, scopedState(user, day));
      }

      const arriveStopMatch = path.match(/^\/api\/trips\/([^/]+)\/arrive-stop$/);
      if (arriveStopMatch && method === "POST") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Not authenticated" });
        const vanId = arriveStopMatch[1];
        const van = db.prepare("SELECT * FROM vans WHERE id = ?").get(vanId);
        if (!van || user.role !== "driver" || van.driver_id !== user.id || van.school_id !== user.school_id) {
          return sendJson(res, 403, { error: "Only the assigned driver can record stop arrival" });
        }
        const body = await readJsonBody(req);
        const { leg, stopId } = body || {};
        if (!["pickup", "dropoff"].includes(leg) || !stopId) {
          return sendJson(res, 400, { error: "Invalid stop or leg" });
        }
        const day = localDay();
        const tripRow = db.prepare("SELECT phase FROM trips WHERE van_id = ? AND day = ? AND leg = ?").get(vanId, day, leg);
        if (tripRow?.phase !== "active") {
          return sendJson(res, 409, { error: "Trip is not active" });
        }
        const stopRow = db.prepare("SELECT id FROM stops WHERE id = ? AND van_id = ?").get(stopId, vanId);
        if (!stopRow) return sendJson(res, 404, { error: "Stop not assigned to this van" });

        db.prepare(
          "INSERT OR IGNORE INTO stop_arrivals (van_id, day, leg, stop_id, arrived_at, arrived_by) VALUES (?, ?, ?, ?, ?, ?)"
        ).run(vanId, day, leg, stopId, Date.now(), user.id);
        hub.broadcast("state_changed", { reason: "arrive_stop", vanId, leg, stopId }, van);
        return sendJson(res, 200, scopedState(user, day));
      }

      const arriveSchoolMatch = path.match(/^\/api\/trips\/([^/]+)\/arrive-school$/);
      if (arriveSchoolMatch && method === "POST") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Not authenticated" });
        const vanId = arriveSchoolMatch[1];
        const van = db.prepare("SELECT * FROM vans WHERE id = ?").get(vanId);
        if (!van || user.role !== "driver" || van.driver_id !== user.id || van.school_id !== user.school_id) {
          return sendJson(res, 403, { error: "Only the assigned driver can confirm school arrival" });
        }
        const day = localDay();
        const tripRow = db.prepare("SELECT phase, school_arrived_at FROM trips WHERE van_id = ? AND day = ? AND leg = 'pickup'").get(vanId, day);
        if (tripRow?.phase !== "active") {
          return sendJson(res, 409, { error: "Morning pickup trip must be active" });
        }
        if (tripRow.school_arrived_at != null) {
          return sendJson(res, 200, scopedState(user, day));
        }

        const scheduledStops = getRouteStopsForVan(db, vanId, day, "pickup");
        const scheduledRiders = scheduledStops.flatMap((s) => s.riders);
        const resolvedRows = db
          .prepare("SELECT student_id FROM rider_trip_statuses WHERE van_id = ? AND day = ? AND leg = 'pickup'")
          .all(vanId, day);
        const resolvedIds = new Set(resolvedRows.map((r) => r.student_id));
        const unresolvedCount = scheduledRiders.filter((id) => !resolvedIds.has(id)).length;
        if (unresolvedCount > 0) {
          return sendJson(res, 409, {
            error: `Review ${unresolvedCount} unresolved rider(s) before confirming arrival at school.`,
            unresolvedCount
          });
        }

        db.prepare(
          "UPDATE trips SET school_arrived_at = COALESCE(school_arrived_at, ?) WHERE van_id = ? AND day = ? AND leg = 'pickup'"
        ).run(Date.now(), vanId, day);
        const pickedUpStudents = db
          .prepare(
            `SELECT s.id, s.name, s.parent_id
             FROM rider_trip_statuses r
             JOIN students s ON s.id = r.student_id
             WHERE r.van_id = ? AND r.day = ? AND r.leg = 'pickup' AND r.status = 'picked_up'`
          )
          .all(vanId, day);
        for (const stu of pickedUpStudents) {
          addNotification(db, {
            schoolId: van.school_id,
            recipientId: stu.parent_id,
            eventType: "school_arrived",
            refKey: `school_arrived:${stu.id}:${day}:pickup`,
            studentId: stu.id,
            vanId,
            leg: "pickup",
            day,
            params: { studentName: stu.name, vanCode: van.code, leg: "pickup", day }
          });
        }
        hub.broadcast("state_changed", { reason: "arrive_school", vanId, leg: "pickup" }, van);
        return sendJson(res, 200, scopedState(user, day));
      }

      const locationMatch = path.match(/^\/api\/trips\/([^/]+)\/location$/);
      if (locationMatch && method === "POST") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Not authenticated" });
        const vanId = locationMatch[1];
        const van = db.prepare("SELECT * FROM vans WHERE id = ?").get(vanId);
        if (!van || user.role !== "driver" || van.driver_id !== user.id || van.school_id !== user.school_id) {
          return sendJson(res, 403, { error: "Only the assigned driver can share location" });
        }
        if (enableTicker) return sendJson(res, 409, { error: "Simulated mode does not accept GPS" });
        if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] || "")) {
          return sendJson(res, 415, { error: "Expected JSON" });
        }
        let body;
        try { body = await readJsonBody(req); } catch {
          return sendJson(res, 400, { error: "Invalid location request" });
        }
        const { leg, lat, lng, capturedAt, tripStartedAt } = body || {};
        const now = Date.now();
        if (!["pickup", "dropoff"].includes(leg) ||
            !Number.isFinite(lat) || Math.abs(lat) > 90 ||
            !Number.isFinite(lng) || Math.abs(lng) > 180 ||
            !Number.isSafeInteger(capturedAt) || !Number.isSafeInteger(tripStartedAt) ||
            capturedAt < now - 15000 || capturedAt > now + 5000) {
          return sendJson(res, 400, { error: "Invalid coordinates or GPS timestamp" });
        }
        if (!getSessionUser(db, req)) return sendJson(res, 401, { error: "Not authenticated" });
        const day = localDay();
        const row = db.prepare("SELECT phase, updated_at FROM trips WHERE van_id = ? AND day = ? AND leg = ?").get(vanId, day, leg);
        if (row?.phase !== "active" || row.updated_at !== tripStartedAt || capturedAt < row.updated_at - 5000) {
          return sendJson(res, 409, { error: "Trip is no longer active" });
        }
        const prev = latestFix(vanId, day, leg);
        if (prev && (capturedAt <= prev.capturedAt || now - prev.receivedAt < 3000)) {
          return sendJson(res, 429, { error: "Location update was too soon or out of order" });
        }
        fixes.set(keyFor(vanId, day, leg), { lat, lng, capturedAt, receivedAt: now });
        hub.broadcast("state_changed", {}, van);
        return sendJson(res, 200, { ok: true });
      }

      const tripMatch = path.match(/^\/api\/trips\/([^/]+)\/(start|end)$/);
      if (tripMatch && method === "POST") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Not authenticated" });
        if (user.role === "parent") return sendJson(res, 403, { error: "Forbidden" });

        const [, vanId, action] = tripMatch;
        const van = db.prepare("SELECT * FROM vans WHERE id = ?").get(vanId);
        if (!van) return sendJson(res, 404, { error: "Van not found" });
        if (van.school_id !== user.school_id || (user.role === "driver" && van.driver_id !== user.id)) {
          return sendJson(res, 403, { error: "Forbidden" });
        }

        const body = await readJsonBody(req);
        const leg = body.leg;
        if (leg !== "pickup" && leg !== "dropoff") {
          return sendJson(res, 400, { error: "Invalid leg" });
        }

        const day = localDay();
        ensureTodayTrips(db, day);
        const current = db
          .prepare("SELECT * FROM trips WHERE van_id = ? AND day = ? AND leg = ?")
          .get(vanId, day, leg);

        if (action === "start") {
          const dayStatus = getDayStatus(db, van.school_id, day);
          if (!dayStatus.isSchoolDay) {
            return sendJson(res, 409, { error: `No trips scheduled: ${dayStatus.label}` });
          }
          const otherActive = db
            .prepare("SELECT 1 FROM trips WHERE van_id = ? AND day = ? AND phase = 'active'")
            .get(vanId, day);
          if (current.phase !== "idle" || otherActive) {
            return sendJson(res, 409, { error: "Another trip is active or already ended" });
          }
          const stops = getRouteStopsForVan(db, vanId, day, leg);
          if (!stops.length) {
            return sendJson(res, 409, { error: "No riders scheduled for this trip" });
          }
          db.prepare(
            "UPDATE trips SET phase = 'active', tick = 0, updated_at = ? WHERE van_id = ? AND day = ? AND leg = ?"
          ).run(Date.now(), vanId, day, leg);
          const scheduledIds = new Set(stops.flatMap((s) => s.riders));
          const allVanStudents = db.prepare("SELECT id, name, parent_id FROM students WHERE van_id = ?").all(vanId);
          for (const stu of allVanStudents) {
            if (!scheduledIds.has(stu.id)) continue;
            addNotification(db, {
              schoolId: van.school_id,
              recipientId: stu.parent_id,
              eventType: "trip_started",
              refKey: `trip_started:${vanId}:${stu.id}:${day}:${leg}`,
              studentId: stu.id,
              vanId,
              leg,
              day,
              params: { studentName: stu.name, vanCode: van.code, leg, day }
            });
          }
        } else {
          if (current.phase !== "active") {
            return sendJson(res, 409, { error: "Trip is not active" });
          }
          if (leg === "dropoff") {
            const scheduledStops = getRouteStopsForVan(db, vanId, day, "dropoff");
            const scheduledRiders = scheduledStops.flatMap((s) => s.riders);
            const finalRows = db
              .prepare(
                "SELECT student_id FROM rider_trip_statuses WHERE van_id = ? AND day = ? AND leg = 'dropoff' AND status IN ('dropped_off', 'not_boarded')"
              )
              .all(vanId, day);
            const finalIds = new Set(finalRows.map((r) => r.student_id));
            const unresolvedCount = scheduledRiders.filter((id) => !finalIds.has(id)).length;
            if (unresolvedCount > 0) {
              return sendJson(res, 409, {
                error: `Resolve ${unresolvedCount} pending student(s) (boarded or unable to drop off) before ending the drop-off trip.`,
                unresolvedCount
              });
            }
          }
          db.prepare(
            "UPDATE trips SET phase = 'ended', updated_at = ? WHERE van_id = ? AND day = ? AND leg = ?"
          ).run(Date.now(), vanId, day, leg);
        }

        fixes.delete(keyFor(vanId, day, leg));
        hub.broadcast("state_changed", { reason: action, vanId, leg });
        return sendJson(res, 200, scopedState(user));
      }

      if (path === "/api/admin/families" && method === "POST") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Not authenticated" });
        if (user.role !== "admin") return sendJson(res, 403, { error: "Admin only" });

        const body = await readJsonBody(req);
        const name = String(body.name || "").trim();
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "vansaathi123");
        if (!name || !email || !email.includes("@")) {
          return sendJson(res, 400, { error: "Valid name and email are required" });
        }
        const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
        if (existing) {
          return sendJson(res, 409, { error: "An account with that email already exists" });
        }
        const id = `parent-${Date.now().toString(36)}`;
        db.prepare(
          "INSERT INTO users (id, email, password_hash, role, name, school_id) VALUES (?, ?, ?, 'parent', ?, ?)"
        ).run(id, email, hashPassword(password), name, user.school_id);

        hub.broadcast("state_changed", { reason: "admin_family", id });
        return sendJson(res, 201, { familyId: id, state: scopedState(user, body.activeDay) });
      }

      if (path === "/api/admin/students" && method === "POST") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Not authenticated" });
        if (user.role !== "admin") return sendJson(res, 403, { error: "Admin only" });

        const body = await readJsonBody(req);
        const name = String(body.name || "").trim();
        const vanId = String(body.vanId || "");
        if (!name || !vanId) {
          return sendJson(res, 400, { error: "Missing student name or van" });
        }
        const vanRow = db
          .prepare("SELECT id FROM vans WHERE id = ? AND school_id = ?")
          .get(vanId, user.school_id);
        if (!vanRow) {
          return sendJson(res, 400, { error: "Selected van not found" });
        }

        // Resolve or create student/family account
        let parentId = String(body.parentId || "parent-1");
        if (body.account && typeof body.account === "object") {
          const accEmail = String(body.account.email || "").trim().toLowerCase();
          const accName = String(body.account.name || `${name} Family`).trim();
          const accPass = String(body.account.password || "vansaathi123");
          if (!accEmail || !accEmail.includes("@")) {
            return sendJson(res, 400, { error: "Valid account email is required" });
          }
          const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(accEmail);
          if (existing) {
            return sendJson(res, 409, { error: "An account with that email already exists" });
          }
          parentId = `parent-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
          db.prepare(
            "INSERT INTO users (id, email, password_hash, role, name, school_id) VALUES (?, ?, ?, 'parent', ?, ?)"
          ).run(parentId, accEmail, hashPassword(accPass), accName, user.school_id);
        } else {
          const parentRow = db
            .prepare("SELECT id FROM users WHERE id = ? AND role = 'parent' AND school_id = ?")
            .get(parentId, user.school_id);
          if (!parentRow) {
            return sendJson(res, 400, { error: "Selected family account not found" });
          }
        }

        // Resolve existing stop or create new stop (manual address / map pick) on van route
        let stopId = String(body.stopId || "");
        if (body.newStop && typeof body.newStop === "object") {
          const stopName = String(body.newStop.name || "").trim();
          if (!stopName) {
            return sendJson(res, 400, { error: "Stop or address name is required" });
          }
          const maxSeqRow = db
            .prepare("SELECT COALESCE(MAX(seq), 0) as max_seq FROM stops WHERE van_id = ?")
            .get(vanId);
          const nextSeq = Number(maxSeqRow?.max_seq || 0) + 1;
          const x = Number.isFinite(Number(body.newStop.x))
            ? Math.min(616, Math.max(24, Math.round(Number(body.newStop.x))))
            : Math.min(480, 90 + ((nextSeq * 85) % 390));
          const y = Number.isFinite(Number(body.newStop.y))
            ? Math.min(356, Math.max(24, Math.round(Number(body.newStop.y))))
            : Math.min(320, 110 + ((nextSeq * 55) % 210));
          const lat = 19.055 + (1 - y / 380) * 0.035;
          const lng = 72.845 + (x / 640) * 0.04;
          const pickupWindow = String(body.newStop.pickupWindow || "7:50–7:55 AM").trim();
          const dropoffWindow = String(body.newStop.dropoffWindow || "3:20–3:25 PM").trim();
          stopId = `stop-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
          db.prepare(
            "INSERT INTO stops (id, van_id, seq, name, lat, lng, x, y, pickup_window, dropoff_window) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
          ).run(stopId, vanId, nextSeq, stopName, lat, lng, x, y, pickupWindow, dropoffWindow);
        } else {
          const stopRow = db
            .prepare("SELECT id FROM stops WHERE id = ? AND van_id = ?")
            .get(stopId, vanId);
          if (!stopRow) {
            return sendJson(res, 400, { error: "Selected stop does not belong to van" });
          }
        }

        const id = `stu-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        db.prepare(
          "INSERT INTO students (id, name, parent_id, van_id, stop_id) VALUES (?, ?, ?, ?, ?)"
        ).run(id, name, parentId, vanId, stopId);

        const routeVan = db.prepare("SELECT school_id, driver_id, code FROM vans WHERE id = ?").get(vanId);
        if (routeVan?.driver_id) {
          addNotification(db, {
            schoolId: routeVan.school_id,
            recipientId: routeVan.driver_id,
            eventType: "route_student_added",
            refKey: `route_add:${id}`,
            studentId: id,
            vanId,
            day: localDay(),
            params: { studentName: name, vanCode: routeVan.code }
          });
        }
        hub.broadcast("state_changed", { reason: "admin_student", id, stopId });
        return sendJson(res, 201, scopedState(user, body.activeDay));
      }

      if (path === "/api/admin/calendar" && method === "POST") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Not authenticated" });
        if (user.role !== "admin") return sendJson(res, 403, { error: "Admin only" });

        const body = await readJsonBody(req);
        const calDay = String(body.day || "");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(calDay)) {
          return sendJson(res, 400, { error: "Invalid date format (expected YYYY-MM-DD)" });
        }
        if (body.clear) {
          db.prepare("DELETE FROM school_calendar WHERE school_id = ? AND day = ?").run(
            user.school_id,
            calDay
          );
        } else {
          const isHoliday = body.isHoliday ? 1 : 0;
          const label = String(body.label || "").trim().slice(0, 60);
          db.prepare(
            "INSERT OR REPLACE INTO school_calendar (school_id, day, is_holiday, label) VALUES (?, ?, ?, ?)"
          ).run(user.school_id, calDay, isHoliday, label);
        }

        hub.broadcast("state_changed", { reason: "calendar", day: calDay });
        return sendJson(res, 200, scopedState(user, body.activeDay || calDay));
      }

      if (path === "/api/admin/calendar/import" && method === "POST") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Not authenticated" });
        if (user.role !== "admin") return sendJson(res, 403, { error: "Admin only" });

        const body = await readJsonBody(req);
        const entries = Array.isArray(body.entries) ? body.entries.slice(0, 366) : [];
        const valid = [];
        for (const item of entries) {
          const calDay = String(item?.day || "").trim();
          if (!/^\d{4}-\d{2}-\d{2}$/.test(calDay)) continue;
          const isHoliday = item.isHoliday === false || item.isHoliday === 0 ? 0 : 1;
          const label = String(item.label || "").trim().slice(0, 60);
          valid.push({ day: calDay, isHoliday, label });
        }
        if (!valid.length) {
          return sendJson(res, 400, {
            error: "No valid YYYY-MM-DD calendar entries found in upload"
          });
        }

        const upsert = db.prepare(
          "INSERT OR REPLACE INTO school_calendar (school_id, day, is_holiday, label) VALUES (?, ?, ?, ?)"
        );
        for (const entry of valid) {
          upsert.run(user.school_id, entry.day, entry.isHoliday, entry.label);
        }

        hub.broadcast("state_changed", { reason: "calendar_import", count: valid.length });
        return sendJson(res, 200, {
          importedCount: valid.length,
          state: scopedState(user, body.activeDay)
        });
      }

      if (path === "/api/demo/reset" && method === "POST") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Not authenticated" });
        if (user.role !== "admin") return sendJson(res, 403, { error: "Admin only" });
        const day = localDay();
        db.prepare("DELETE FROM notices WHERE day = ? AND student_id IN (SELECT s.id FROM students s JOIN vans v ON s.van_id = v.id WHERE v.school_id = ?)").run(day, user.school_id);
        db.prepare("DELETE FROM rider_trip_statuses WHERE day = ? AND van_id IN (SELECT id FROM vans WHERE school_id = ?)").run(day, user.school_id);
        db.prepare("DELETE FROM stop_arrivals WHERE day = ? AND van_id IN (SELECT id FROM vans WHERE school_id = ?)").run(day, user.school_id);
        db.prepare("UPDATE trips SET phase = 'idle', tick = 0, updated_at = NULL, school_arrived_at = NULL WHERE day = ? AND van_id IN (SELECT id FROM vans WHERE school_id = ?)").run(day, user.school_id);
        const vans = db.prepare("SELECT id FROM vans WHERE school_id = ?").all(user.school_id);
        for (const { id } of vans) for (const leg of ["pickup", "dropoff"]) fixes.delete(keyFor(id, day, leg));
        hub.broadcast("state_changed", { reason: "reset" });
        return sendJson(res, 200, scopedState(user));
      }

      // Static asset serving (production build)
      if (method === "GET" && !path.startsWith("/api/")) {
        const safePath = path === "/" ? "/index.html" : path;
        let filePath = resolve(staticDir, `.${safePath}`);
        if (!filePath.startsWith(staticDir)) {
          return sendJson(res, 403, { error: "Forbidden" });
        }
        try {
          const info = await stat(filePath);
          if (info.isDirectory()) filePath = join(filePath, "index.html");
          const data = await readFile(filePath);
          const ext = extname(filePath);
          res.writeHead(200, {
            "Content-Type": MIME[ext] || "application/octet-stream",
            "X-Content-Type-Options": "nosniff"
          });
          return res.end(data);
        } catch {
          try {
            const indexHtml = await readFile(join(staticDir, "index.html"));
            res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
            return res.end(indexHtml);
          } catch {
            return sendJson(res, 404, { error: "Not found. Run npm run build first." });
          }
        }
      }

      return sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      return sendJson(res, 500, { error: err?.message || "Internal server error" });
    }
  });

  return {
    server,
    db,
    close: () =>
      new Promise((resolveClose) => {
        if (ticker) clearInterval(ticker);
        clearInterval(cleanup);
        clearInterval(pinCleanup);
        fixes.clear();
        for (const client of hub.clients) {
          try {
            client.end();
          } catch {}
        }
        server.close(() => {
          db.close();
          resolveClose();
        });
      })
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT || 3001);
  const { server } = createApp();
  server.listen(port, () => {
    console.log(`VanSaathi API listening on http://localhost:${port}`);
  });
}
