import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  const [salt, keyHex] = String(stored || "").split(":");
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, "hex");
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function localDay(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function parseLocalDay(dayStr) {
  const [y, m, d] = String(dayStr || "").split("-").map(Number);
  if (!y || !m || !d) return new Date();
  return new Date(y, m - 1, d);
}

export function addDays(dayStr, offset) {
  const dt = parseLocalDay(dayStr);
  dt.setDate(dt.getDate() + offset);
  return localDay(dt);
}

export function createDatabase(dbPath = ":memory:") {
  if (dbPath !== ":memory:") {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");

  db.exec(`
    CREATE TABLE IF NOT EXISTS schools (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      x REAL NOT NULL,
      y REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin', 'driver', 'parent')),
      name TEXT NOT NULL,
      school_id TEXT NOT NULL REFERENCES schools(id)
    );

    CREATE TABLE IF NOT EXISTS vans (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      school_id TEXT NOT NULL REFERENCES schools(id),
      driver_id TEXT REFERENCES users(id),
      capacity INTEGER NOT NULL DEFAULT 16
    );

    CREATE TABLE IF NOT EXISTS stops (
      id TEXT PRIMARY KEY,
      van_id TEXT NOT NULL REFERENCES vans(id),
      seq INTEGER NOT NULL,
      name TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      x REAL NOT NULL,
      y REAL NOT NULL,
      pickup_window TEXT NOT NULL,
      dropoff_window TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS students (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      parent_id TEXT NOT NULL REFERENCES users(id),
      van_id TEXT NOT NULL REFERENCES vans(id),
      stop_id TEXT NOT NULL REFERENCES stops(id)
    );

    CREATE TABLE IF NOT EXISTS trips (
      van_id TEXT NOT NULL REFERENCES vans(id),
      day TEXT NOT NULL,
      leg TEXT NOT NULL CHECK(leg IN ('pickup', 'dropoff')),
      phase TEXT NOT NULL DEFAULT 'idle' CHECK(phase IN ('idle', 'active', 'ended')),
      tick INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER,
      school_arrived_at INTEGER,
      PRIMARY KEY (van_id, day, leg)
    );

    CREATE TABLE IF NOT EXISTS stop_arrivals (
      van_id TEXT NOT NULL,
      day TEXT NOT NULL,
      leg TEXT NOT NULL CHECK(leg IN ('pickup', 'dropoff')),
      stop_id TEXT NOT NULL REFERENCES stops(id),
      arrived_at INTEGER NOT NULL,
      arrived_by TEXT NOT NULL REFERENCES users(id),
      PRIMARY KEY (van_id, day, leg, stop_id),
      FOREIGN KEY (van_id, day, leg) REFERENCES trips(van_id, day, leg)
    );

    CREATE TABLE IF NOT EXISTS rider_trip_statuses (
      van_id TEXT NOT NULL,
      day TEXT NOT NULL,
      leg TEXT NOT NULL CHECK(leg IN ('pickup', 'dropoff')),
      student_id TEXT NOT NULL REFERENCES students(id),
      status TEXT NOT NULL CHECK(
        (leg = 'pickup' AND status IN ('picked_up', 'not_picked_up')) OR
        (leg = 'dropoff' AND status IN ('boarded', 'not_boarded', 'dropped_off', 'unable_to_drop_off'))
      ),
      reason TEXT NOT NULL DEFAULT '',
      boarded_at INTEGER,
      recorded_at INTEGER NOT NULL,
      recorded_by TEXT NOT NULL REFERENCES users(id),
      PRIMARY KEY (van_id, day, leg, student_id),
      FOREIGN KEY (van_id, day, leg) REFERENCES trips(van_id, day, leg)
    );

    CREATE TABLE IF NOT EXISTS pickup_suggestions (
      student_id TEXT PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
      lat REAL NOT NULL CHECK(lat BETWEEN -90 AND 90),
      lng REAL NOT NULL CHECK(lng BETWEEN -180 AND 180),
      landmark TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notices (
      student_id TEXT NOT NULL REFERENCES students(id),
      day TEXT NOT NULL,
      leg TEXT NOT NULL CHECK(leg IN ('pickup', 'dropoff')),
      note TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      seen_at INTEGER,
      seen_by TEXT REFERENCES users(id),
      PRIMARY KEY (student_id, day, leg)
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS school_calendar (
      school_id TEXT NOT NULL REFERENCES schools(id),
      day TEXT NOT NULL,
      is_holiday INTEGER NOT NULL DEFAULT 1,
      label TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (school_id, day)
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      school_id TEXT NOT NULL REFERENCES schools(id),
      recipient_id TEXT NOT NULL REFERENCES users(id),
      event_type TEXT NOT NULL,
      ref_key TEXT NOT NULL,
      student_id TEXT REFERENCES students(id),
      van_id TEXT REFERENCES vans(id),
      leg TEXT,
      day TEXT,
      params_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      read_at INTEGER,
      UNIQUE(recipient_id, ref_key)
    );
  `);

  // Safe migrations for existing SQLite databases
  try {
    db.exec("ALTER TABLE trips ADD COLUMN school_arrived_at INTEGER;");
  } catch {}
  const rtsSql = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'rider_trip_statuses'")
    .get()?.sql || "";
  if (rtsSql && (!rtsSql.includes("not_picked_up") || !rtsSql.includes("unable_to_drop_off") || !rtsSql.includes("not_boarded"))) {
    const hasReason = rtsSql.includes("reason");
    const hasBoardedAt = rtsSql.includes("boarded_at");
    db.exec(`
      CREATE TABLE rider_trip_statuses_new (
        van_id TEXT NOT NULL,
        day TEXT NOT NULL,
        leg TEXT NOT NULL CHECK(leg IN ('pickup', 'dropoff')),
        student_id TEXT NOT NULL REFERENCES students(id),
        status TEXT NOT NULL CHECK(
          (leg = 'pickup' AND status IN ('picked_up', 'not_picked_up')) OR
          (leg = 'dropoff' AND status IN ('boarded', 'not_boarded', 'dropped_off', 'unable_to_drop_off'))
        ),
        reason TEXT NOT NULL DEFAULT '',
        boarded_at INTEGER,
        recorded_at INTEGER NOT NULL,
        recorded_by TEXT NOT NULL REFERENCES users(id),
        PRIMARY KEY (van_id, day, leg, student_id),
        FOREIGN KEY (van_id, day, leg) REFERENCES trips(van_id, day, leg)
      );
      INSERT INTO rider_trip_statuses_new (van_id, day, leg, student_id, status, reason, boarded_at, recorded_at, recorded_by)
      SELECT van_id, day, leg, student_id, status, ${hasReason ? "reason" : "''"}, ${hasBoardedAt ? "boarded_at" : "NULL"}, recorded_at, recorded_by
      FROM rider_trip_statuses;
      DROP TABLE rider_trip_statuses;
      ALTER TABLE rider_trip_statuses_new RENAME TO rider_trip_statuses;
    `);
  }

  seedIfEmpty(db);
  return db;
}

function seedIfEmpty(db) {
  const count = db.prepare("SELECT COUNT(*) as c FROM schools").get().c;
  if (count > 0) return;

  const insertSchool = db.prepare(
    "INSERT INTO schools (id, name, lat, lng, x, y) VALUES (?, ?, ?, ?, ?, ?)"
  );
  insertSchool.run("riverbend", "Riverbend School", 19.076, 72.8777, 531, 94);

  const demoPass = hashPassword("vansaathi123");
  const insertUser = db.prepare(
    "INSERT INTO users (id, email, password_hash, role, name, school_id) VALUES (?, ?, ?, ?, ?, ?)"
  );
  insertUser.run("admin-1", "admin@vansaathi.demo", demoPass, "admin", "Priya Nair", "riverbend");
  insertUser.run("driver-1", "driver@vansaathi.demo", demoPass, "driver", "Ramesh Verma", "riverbend");
  insertUser.run("driver-2", "driver2@vansaathi.demo", demoPass, "driver", "Suresh Yadav", "riverbend");
  insertUser.run("parent-1", "mehta@vansaathi.demo", demoPass, "parent", "Ananya Mehta", "riverbend");
  insertUser.run("parent-2", "shah@vansaathi.demo", demoPass, "parent", "Vikram Shah", "riverbend");
  insertUser.run("parent-3", "rao@vansaathi.demo", demoPass, "parent", "Kavita Rao", "riverbend");

  const insertVan = db.prepare(
    "INSERT INTO vans (id, code, school_id, driver_id, capacity) VALUES (?, ?, ?, ?, ?)"
  );
  insertVan.run("vs-01", "Van VS-01", "riverbend", "driver-1", 16);
  insertVan.run("vs-02", "Van VS-02", "riverbend", "driver-2", 12);

  const insertStop = db.prepare(
    "INSERT INTO stops (id, van_id, seq, name, lat, lng, x, y, pickup_window, dropoff_window) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  );
  insertStop.run("cedar", "vs-01", 1, "Cedar Court", 19.062, 72.851, 82, 284, "7:25–7:30 AM", "3:45–3:50 PM");
  insertStop.run("lake", "vs-01", 2, "Lakeview Gate", 19.068, 72.861, 230, 226, "7:35–7:40 AM", "3:35–3:40 PM");
  insertStop.run("park", "vs-01", 3, "Park Junction", 19.072, 72.869, 365, 152, "7:45–7:50 AM", "3:25–3:30 PM");
  insertStop.run("oak", "vs-02", 1, "Oakridge Plaza", 19.084, 72.856, 130, 140, "7:30–7:35 AM", "3:40–3:45 PM");
  insertStop.run("maple", "vs-02", 2, "Maple Avenue", 19.081, 72.868, 320, 115, "7:40–7:45 AM", "3:30–3:35 PM");

  const insertStudent = db.prepare(
    "INSERT INTO students (id, name, parent_id, van_id, stop_id) VALUES (?, ?, ?, ?, ?)"
  );
  insertStudent.run("tara", "Tara Mehta", "parent-1", "vs-01", "cedar");
  insertStudent.run("arav", "Arav Shah", "parent-2", "vs-01", "cedar");
  insertStudent.run("nina", "Nina Rao", "parent-3", "vs-01", "lake");
  insertStudent.run("kabir", "Kabir Patel", "parent-1", "vs-01", "park");
  insertStudent.run("rohan", "Rohan Shah", "parent-2", "vs-02", "oak");

  const insertCal = db.prepare(
    "INSERT INTO school_calendar (school_id, day, is_holiday, label) VALUES (?, ?, ?, ?)"
  );
  insertCal.run("riverbend", "2026-12-25", 1, "Christmas Holiday");
  insertCal.run("riverbend", "2027-01-01", 1, "New Year Holiday");
}

export function getDayStatus(db, schoolId, day) {
  const override = db
    .prepare("SELECT is_holiday, label FROM school_calendar WHERE school_id = ? AND day = ?")
    .get(schoolId, day);
  if (override) {
    const isHoliday = Boolean(override.is_holiday);
    return {
      day,
      isSchoolDay: !isHoliday,
      label: override.label || (isHoliday ? "School Holiday" : "Special School Day"),
      isOverride: true
    };
  }
  const dow = parseLocalDay(day).getDay();
  const isWeekend = dow === 0 || dow === 6;
  return {
    day,
    isSchoolDay: !isWeekend,
    label: isWeekend ? "Weekend" : "Regular School Day",
    isOverride: false
  };
}

export function getNextSchoolDay(db, schoolId, afterDay = localDay()) {
  for (let i = 1; i <= 30; i += 1) {
    const candidate = addDays(afterDay, i);
    const status = getDayStatus(db, schoolId, candidate);
    if (status.isSchoolDay) return status;
  }
  return { day: addDays(afterDay, 1), isSchoolDay: true, label: "School Day", isOverride: false };
}

export function getUpcomingSchoolDays(db, schoolId, fromDay = localDay(), count = 5) {
  const days = [];
  for (let i = 0; i <= 30 && days.length < count; i += 1) {
    const candidate = addDays(fromDay, i);
    const status = getDayStatus(db, schoolId, candidate);
    if (status.isSchoolDay) days.push(status);
  }
  return days;
}

export function ensureTodayTrips(db, day = localDay()) {
  const vans = db.prepare("SELECT id FROM vans").all();
  const insertTrip = db.prepare(
    "INSERT OR IGNORE INTO trips (van_id, day, leg, phase, tick, updated_at) VALUES (?, ?, ?, 'idle', 0, NULL)"
  );
  for (const van of vans) {
    insertTrip.run(van.id, day, "pickup");
    insertTrip.run(van.id, day, "dropoff");
  }
}
