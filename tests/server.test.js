import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server/index.js";

async function startTestServer() {
  const app = createApp({ dbPath: ":memory:", enableTicker: false });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return { app, baseUrl };
}

async function loginAs(baseUrl, email, password = "vansaathi123") {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password })
  });
  assert.equal(res.status, 200);
  const cookie = res.headers.get("set-cookie").split(";")[0];
  const body = await res.json();
  return { cookie, user: body.user };
}

test("unauthenticated requests are rejected with 401", async () => {
  const { app, baseUrl } = await startTestServer();
  try {
    const res = await fetch(`${baseUrl}/api/state`);
    assert.equal(res.status, 401);
  } finally {
    await app.close();
  }
});

test("separate parent and driver sessions synchronize skip notice and acknowledgment", async () => {
  const { app, baseUrl } = await startTestServer();
  try {
    const parent = await loginAs(baseUrl, "mehta@vansaathi.demo");
    const driver = await loginAs(baseUrl, "driver@vansaathi.demo");

    assert.equal(parent.user.role, "parent");
    assert.equal(driver.user.role, "driver");

    // Parent marks Tara's pickup as skipped (dropoff stays unskipped)
    const noticeRes = await fetch(`${baseUrl}/api/notices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: parent.cookie },
      body: JSON.stringify({ studentId: "tara", skips: ["pickup"], note: "Family drop-off" })
    });
    assert.equal(noticeRes.status, 200);
    const parentState = await noticeRes.json();
    assert.equal(parentState.notices.tara.pickup.note, "Family drop-off");
    assert.equal(parentState.notices.tara.pickup.seen, null);
    assert.equal(parentState.notices.tara.dropoff, undefined);

    // Driver sees the notice and marks it seen
    const driverStateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: driver.cookie }
    });
    const driverState = await driverStateRes.json();
    assert.equal(driverState.notices.tara.pickup.seen, null);

    const seenRes = await fetch(`${baseUrl}/api/notices/seen`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: driver.cookie },
      body: JSON.stringify({ items: [{ studentId: "tara", leg: "pickup" }] })
    });
    assert.equal(seenRes.status, 200);

    // Parent sees the driver's acknowledgment
    const parentRefresh = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: parent.cookie }
    });
    const refreshed = await parentRefresh.json();
    assert.ok(typeof refreshed.notices.tara.pickup.seen === "number");
    assert.equal(refreshed.notices.tara.dropoff, undefined);
  } finally {
    await app.close();
  }
});

test("role-based access control prevents parent from starting trips or adding students", async () => {
  const { app, baseUrl } = await startTestServer();
  try {
    const parent = await loginAs(baseUrl, "mehta@vansaathi.demo");
    const tripRes = await fetch(`${baseUrl}/api/trips/vs-01/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: parent.cookie },
      body: JSON.stringify({ leg: "pickup" })
    });
    assert.equal(tripRes.status, 403);

    const adminRes = await fetch(`${baseUrl}/api/admin/students`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: parent.cookie },
      body: JSON.stringify({ name: "Test", vanId: "vs-01", stopId: "cedar" })
    });
    assert.equal(adminRes.status, 403);
  } finally {
    await app.close();
  }
});

test("admin can view fleet and enroll a new student, driver can start and end trip", async () => {
  const { app, baseUrl } = await startTestServer();
  try {
    const admin = await loginAs(baseUrl, "admin@vansaathi.demo");
    const addRes = await fetch(`${baseUrl}/api/admin/students`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: admin.cookie },
      body: JSON.stringify({ name: "Maya Kapoor", vanId: "vs-01", stopId: "lake" })
    });
    assert.equal(addRes.status, 201);
    const adminState = await addRes.json();
    assert.equal(adminState.vans.length, 2);
    assert.ok(adminState.students.some((s) => s.name === "Maya Kapoor"));

    const driver = await loginAs(baseUrl, "driver@vansaathi.demo");
    const startRes = await fetch(`${baseUrl}/api/trips/vs-01/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: driver.cookie },
      body: JSON.stringify({ leg: "pickup" })
    });
    assert.equal(startRes.status, 200);
    const started = await startRes.json();
    assert.equal(started.trips["vs-01"].pickup.phase, "active");

    const endRes = await fetch(`${baseUrl}/api/trips/vs-01/end`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: driver.cookie },
      body: JSON.stringify({ leg: "pickup" })
    });
    assert.equal(endRes.status, 200);
    const ended = await endRes.json();
    assert.equal(ended.trips["vs-01"].pickup.phase, "ended");
  } finally {
    await app.close();
  }
});


test("rider outcomes stay private, trip-specific, and idempotent", async () => {
  const { app, baseUrl } = await startTestServer();
  try {
    const [parent, otherFamily, driver, otherDriver, admin] = await Promise.all([
      loginAs(baseUrl, "mehta@vansaathi.demo"), loginAs(baseUrl, "shah@vansaathi.demo"),
      loginAs(baseUrl, "driver@vansaathi.demo"), loginAs(baseUrl, "driver2@vansaathi.demo"),
      loginAs(baseUrl, "admin@vansaathi.demo")
    ]);
    const headers = (who) => ({ "Content-Type": "application/json", ...(who ? { Cookie: who.cookie } : {}) });
    const post = (who, route, body) => fetch(baseUrl + route, {
      method: "POST", headers: headers(who), body: JSON.stringify(body)
    });
    const read = async (who) => (await fetch(baseUrl + "/api/state", { headers: headers(who) })).json();
    const day = (await read(parent)).today;
    await post(admin, "/api/admin/calendar", { day, isHoliday: false, label: "QA working day" });
    const route = "/api/trips/vs-01";
    const write = (who, extra = {}) => post(who, route + "/rider-status",
      { day, studentId: "tara", leg: "pickup", status: "picked_up", ...extra });
    assert.equal((await write(null)).status, 401);
    for (const who of [parent, otherDriver, admin]) assert.equal((await write(who)).status, 403);
    assert.equal((await write(driver)).status, 409);
    assert.equal((await post(otherFamily, "/api/notices", { studentId: "arav", skips: ["pickup"], day })).status, 200);
    assert.equal((await post(driver, route + "/start", { leg: "pickup" })).status, 200);
    assert.equal((await write(driver, { studentId: "arav" })).status, 409);
    assert.equal((await write(driver, { studentId: "rohan" })).status, 404);
    assert.equal((await write(driver, { status: "dropped_off" })).status, 400);
    assert.equal((await write(driver, { day: "1999-01-01" })).status, 409);
    assert.equal((await write(driver)).status, 200);
    const first = (await read(parent)).riderStatuses.tara.pickup;
    assert.equal(first.status, "picked_up");
    assert.ok(Number.isSafeInteger(first.recordedAt));
    assert.deepEqual(Object.keys(first).sort(), ["recordedAt", "status"]);
    assert.equal((await write(driver)).status, 200);
    assert.deepEqual((await read(parent)).riderStatuses.tara.pickup, first);
    assert.equal((await read(otherFamily)).riderStatuses.tara, undefined);
    assert.equal((await read(otherDriver)).riderStatuses.tara, undefined);
    assert.equal((await read(admin)).riderStatuses.tara.pickup.status, "picked_up");
    assert.equal(app.db.prepare("SELECT recorded_by FROM rider_trip_statuses").get().recorded_by, driver.user.id);
    assert.equal((await post(driver, route + "/end", { leg: "pickup" })).status, 200);
    assert.equal((await write(driver)).status, 409);
    assert.equal((await post(driver, route + "/start", { leg: "dropoff" })).status, 200);
    assert.equal((await write(driver, { leg: "dropoff", status: "boarded" })).status, 200);
    assert.equal((await post(driver, route + "/arrive-stop", { leg: "dropoff", stopId: "cedar" })).status, 200);
    assert.equal((await write(driver, { leg: "dropoff", status: "dropped_off" })).status, 200);
    const both = (await read(parent)).riderStatuses.tara;
    assert.deepEqual(both.pickup, first);
    assert.equal(both.dropoff.status, "dropped_off");
    assert.equal((await post(admin, "/api/demo/reset", {})).status, 200);
    assert.equal((await read(parent)).riderStatuses.tara, undefined);
  } finally {
    await app.close();
  }
});

test("driver GPS is scoped to the assigned active trip and cleared on end or reset", async () => {
  const { app, baseUrl } = await startTestServer();
  try {
    const [parent, driver, otherDriver, admin] = await Promise.all([
      loginAs(baseUrl, "mehta@vansaathi.demo"), loginAs(baseUrl, "driver@vansaathi.demo"),
      loginAs(baseUrl, "driver2@vansaathi.demo"), loginAs(baseUrl, "admin@vansaathi.demo")
    ]);
    const post = (who, route, body) => fetch(baseUrl + route, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(who ? { Cookie: who.cookie } : {}) },
      body: JSON.stringify(body)
    });
    const read = async (who) => (await fetch(baseUrl + "/api/state", {
      headers: { Cookie: who.cookie }
    })).json();
    const route = "/api/trips/vs-01";
    const sample = () => ({ leg: "pickup", lat: 19.071, lng: 72.862, capturedAt: Date.now() });
    const loc = (who, payload) => post(who, route + "/location", payload);
    assert.equal((await loc(null, sample())).status, 401);
    for (const who of [parent, otherDriver, admin]) assert.equal((await loc(who, sample())).status, 403);
    assert.equal((await loc(driver, { ...sample(), tripStartedAt: Date.now() })).status, 409);
    const start = async () => {
      const res = await post(driver, route + "/start", { leg: "pickup" });
      assert.equal(res.status, 200);
      const st = await res.json();
      assert.equal(st.gpsMode, "live");
      return st.trips["vs-01"].pickup.updated;
    };
    const tripStartedAt = await start();
    for (const bad of [{ lat: "19.071" }, { lng: 181 }, { leg: "bogus" }, { capturedAt: Date.now() - 100000 }]) {
      assert.equal((await loc(driver, { ...sample(), tripStartedAt, ...bad })).status, 400);
    }
    assert.equal((await loc(driver, { ...sample(), tripStartedAt, leg: "dropoff" })).status, 409);
    assert.equal((await loc(driver, { ...sample(), tripStartedAt: tripStartedAt - 1 })).status, 409);
    const fix = { ...sample(), tripStartedAt };
    assert.equal((await loc(driver, fix)).status, 200);
    assert.equal((await loc(driver, fix)).status, 429);
    assert.equal((await read(parent)).trips["vs-01"].pickup.location.lat, 19.071);
    assert.equal((await read(admin)).trips["vs-01"].pickup.location.lng, 72.862);
    assert.equal((await read(otherDriver)).trips["vs-01"], undefined);
    assert.equal(app.db.prepare("PRAGMA table_info(trips)").all().some(c => ["lat", "lng"].includes(c.name)), false);
    assert.equal((await post(parent, "/api/demo/reset", {})).status, 403);
    assert.equal((await post(driver, route + "/end", { leg: "pickup" })).status, 200);
    assert.equal((await read(parent)).trips["vs-01"].pickup.location, null);
    assert.equal((await loc(driver, { ...sample(), tripStartedAt })).status, 409);

    assert.equal((await post(admin, "/api/demo/reset", {})).status, 200);
    const restarted = await start();
    assert.equal((await read(parent)).trips["vs-01"].pickup.location, null);
    assert.equal((await loc(driver, { ...sample(), tripStartedAt: restarted })).status, 200);
    assert.equal((await post(admin, "/api/demo/reset", {})).status, 200);
    assert.equal((await read(parent)).trips["vs-01"].pickup.location, null);
  } finally {
    await app.close();
  }
});


test("school calendar manages holidays, upcoming school days, and next-day skip notices", async () => {
  const { app, baseUrl } = await startTestServer();
  try {
    const admin = await loginAs(baseUrl, "admin@vansaathi.demo");
    const parent = await loginAs(baseUrl, "mehta@vansaathi.demo");
    const driver = await loginAs(baseUrl, "driver@vansaathi.demo");

    // Fetch initial state and verify upcoming school days & nextSchoolDay
    const stateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: parent.cookie }
    });
    assert.equal(stateRes.status, 200);
    const st = await stateRes.json();
    assert.ok(Array.isArray(st.upcomingSchoolDays) && st.upcomingSchoolDays.length >= 1);
    assert.ok(st.nextSchoolDay?.day);

    // Parent schedules a skip for the next school day (isolated from today)
    const nextDay = st.nextSchoolDay.day;
    const noticeRes = await fetch(`${baseUrl}/api/notices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: parent.cookie },
      body: JSON.stringify({ studentId: "tara", skips: ["pickup"], note: "Out of town", day: nextDay })
    });
    assert.equal(noticeRes.status, 200);
    const nextState = await noticeRes.json();
    assert.equal(nextState.day, nextDay);
    assert.equal(nextState.notices.tara.pickup.note, "Out of town");

    const todayRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: parent.cookie }
    });
    const todayState = await todayRes.json();
    assert.equal(todayState.notices.tara, undefined);

    // Admin marks today as a holiday; driver cannot start trip on a holiday
    const calRes = await fetch(`${baseUrl}/api/admin/calendar`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: admin.cookie },
      body: JSON.stringify({ day: st.today, isHoliday: true, label: "Snow Day", activeDay: st.today })
    });
    assert.equal(calRes.status, 200);
    const calState = await calRes.json();
    assert.equal(calState.dayStatus.isSchoolDay, false);
    assert.equal(calState.dayStatus.label, "Snow Day");

    const startHolidayRes = await fetch(`${baseUrl}/api/trips/vs-01/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: driver.cookie },
      body: JSON.stringify({ leg: "pickup" })
    });
    assert.equal(startHolidayRes.status, 409);
  } finally {
    await app.close();
  }
});


test("admin can add new family members and students, and history preserves completed trips and notices", async () => {
  const { app, baseUrl } = await startTestServer();
  try {
    const admin = await loginAs(baseUrl, "admin@vansaathi.demo");

    // Admin adds a new family member
    const famRes = await fetch(`${baseUrl}/api/admin/families`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: admin.cookie },
      body: JSON.stringify({ name: "Neha Kapoor", email: "neha@vansaathi.demo" })
    });
    assert.equal(famRes.status, 201);
    const famData = await famRes.json();
    assert.ok(famData.familyId);
    assert.ok(famData.state.parents.some((p) => p.email === "neha@vansaathi.demo"));

    // Admin assigns a new student to that family member
    const stuRes = await fetch(`${baseUrl}/api/admin/students`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: admin.cookie },
      body: JSON.stringify({
        name: "Maya Kapoor",
        vanId: "vs-01",
        stopId: "lake",
        parentId: famData.familyId
      })
    });
    assert.equal(stuRes.status, 201);

    // New family member logs in and sees Maya Kapoor
    const neha = await loginAs(baseUrl, "neha@vansaathi.demo");
    const nehaStateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: neha.cookie }
    });
    const nehaState = await nehaStateRes.json();
    assert.equal(nehaState.students.length, 1);
    assert.equal(nehaState.students[0].name, "Maya Kapoor");

    // Maya skips pickup, driver completes trip, history records both
    await fetch(`${baseUrl}/api/notices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: neha.cookie },
      body: JSON.stringify({ studentId: nehaState.students[0].id, skips: ["pickup"], note: "Doctor visit" })
    });

    const driver = await loginAs(baseUrl, "driver@vansaathi.demo");
    await fetch(`${baseUrl}/api/trips/vs-01/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: driver.cookie },
      body: JSON.stringify({ leg: "pickup" })
    });
    await fetch(`${baseUrl}/api/trips/vs-01/end`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: driver.cookie },
      body: JSON.stringify({ leg: "pickup" })
    });

    const histRes = await fetch(`${baseUrl}/api/history`, {
      headers: { Cookie: neha.cookie }
    });
    assert.equal(histRes.status, 200);
    const hist = await histRes.json();
    assert.ok(hist.trips.some((t) => t.van_id === "vs-01" && t.phase === "ended"));
    assert.ok(hist.notices.some((n) => n.student_name === "Maya Kapoor" && n.note === "Doctor visit"));
  } finally {
    await app.close();
  }
});

test("pickup suggestions protect family ownership and never rewrite the route", async () => {
  const { app, baseUrl } = await startTestServer();
  try {
    const [owner, other, driver, admin] = await Promise.all([
      loginAs(baseUrl, "mehta@vansaathi.demo"), loginAs(baseUrl, "shah@vansaathi.demo"),
      loginAs(baseUrl, "driver@vansaathi.demo"), loginAs(baseUrl, "admin@vansaathi.demo")
    ]);
    const call = (who, method, route, body) => fetch(baseUrl + route, {
      method, headers: { "Content-Type": "application/json", ...(who ? { Cookie: who.cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const route = "/api/students/tara/pickup-pin";
    const point = {lat: 19.066489, lng: 72.854113, landmark: "Main gate"};
    const state = async who => (await call(who, "GET", "/api/state")).json();
    const before = await state(driver);
    assert.equal((await call(null, "PUT", route, point)).status, 401);
    assert.equal((await call(other, "PUT", route, point)).status, 404);
    assert.equal((await call(driver, "PUT", route, point)).status, 403);
    assert.equal((await call(admin, "PUT", route, point)).status, 403);
    assert.equal((await call(owner, "PUT", route, {...point, lat: 91})).status, 400);
    assert.equal((await call(owner, "PUT", route, {...point, lat: "19"})).status, 400);
    assert.equal((await call(owner, "PUT", route, point)).status, 200);
    const pin = (await state(admin)).pickupSuggestions.tara;
    assert.equal(pin.landmark, "Main gate");
    assert.equal(pin.lat, 19.06649);
    assert.deepEqual((await state(owner)).pickupSuggestions.tara, pin);
    assert.deepEqual((await state(other)).pickupSuggestions, {});
    const after = await state(driver);
    assert.deepEqual(after.pickupSuggestions, {});
    assert.deepEqual(after.stops, before.stops);
    assert.deepEqual(after.students, before.students);
    assert.equal((await call(other, "DELETE", route + "?version=" + pin.createdAt)).status, 404);
    assert.equal((await call(admin, "DELETE", route + "?version=" + (pin.createdAt - 1))).status, 409);
    assert.equal((await call(owner, "DELETE", route + "?version=" + pin.createdAt)).status, 200);
    assert.deepEqual((await state(admin)).pickupSuggestions, {});
    await call(owner, "PUT", route, point);
    const pending = (await state(admin)).pickupSuggestions.tara;
    assert.equal((await call(admin, "DELETE", route + "?version=" + pending.createdAt)).status, 200);
    await call(owner, "PUT", route, point);
    app.db.prepare("UPDATE pickup_suggestions SET created_at = 1").run();
    assert.deepEqual((await state(owner)).pickupSuggestions, {});
  } finally { await app.close(); }
});


test("admin can enroll a student with a new map/manual stop and guaranteed login account on the van route", async () => {
  const { app, baseUrl } = await startTestServer();
  try {
    const admin = await loginAs(baseUrl, "admin@vansaathi.demo");
    const addRes = await fetch(`${baseUrl}/api/admin/students`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: admin.cookie },
      body: JSON.stringify({
        name: "Aarav Singh",
        vanId: "vs-01",
        account: { email: "aarav.singh@vansaathi.demo" },
        newStop: { name: "14 Lotus Enclave", x: 185, y: 210, pickupWindow: "7:52–7:56 AM", dropoffWindow: "3:18–3:22 PM" }
      })
    });
    assert.equal(addRes.status, 201);
    const adminState = await addRes.json();

    const newStop = adminState.stops.find((s) => s.name === "14 Lotus Enclave");
    assert.ok(newStop);
    assert.equal(newStop.van_id, "vs-01");
    assert.equal(newStop.x, 185);
    assert.equal(newStop.y, 210);

    const newStudent = adminState.students.find((s) => s.name === "Aarav Singh");
    assert.ok(newStudent);
    assert.equal(newStudent.stop_id, newStop.id);

    // New student/family account can log in and see their assigned stop on the route
    const studentUser = await loginAs(baseUrl, "aarav.singh@vansaathi.demo");
    const stRes = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: studentUser.cookie } });
    const st = await stRes.json();
    assert.equal(st.students.length, 1);
    assert.equal(st.students[0].name, "Aarav Singh");
    assert.equal(st.stops.find((s) => s.id === st.students[0].stop_id).name, "14 Lotus Enclave");
  } finally {
    await app.close();
  }
});


test("admin can bulk-upload an academic calendar and non-admins are blocked", async () => {
  const { app, baseUrl } = await startTestServer();
  try {
    const parent = await loginAs(baseUrl, "mehta@vansaathi.demo");
    const admin = await loginAs(baseUrl, "admin@vansaathi.demo");

    const entries = [
      { day: "2027-01-26", isHoliday: true, label: "Republic Day" },
      { day: "2027-01-30", isHoliday: false, label: "Saturday Half-Day" }
    ];

    const forbidden = await fetch(`${baseUrl}/api/admin/calendar/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: parent.cookie },
      body: JSON.stringify({ entries })
    });
    assert.equal(forbidden.status, 403);

    const okRes = await fetch(`${baseUrl}/api/admin/calendar/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: admin.cookie },
      body: JSON.stringify({ entries, activeDay: "2027-01-26" })
    });
    assert.equal(okRes.status, 200);
    const data = await okRes.json();
    assert.equal(data.importedCount, 2);
    assert.equal(data.state.dayStatus.isSchoolDay, false);
    assert.equal(data.state.dayStatus.label, "Republic Day");
    assert.ok(data.state.calendarOverrides.some((o) => o.day === "2027-01-30" && !o.isHoliday));
  } finally {
    await app.close();
  }
});


test("skip acknowledgment is assigned-driver-only, idempotent, revision-bound, and isolated per child/trip", async () => {
  const { app, baseUrl } = await startTestServer();
  try {
    const parent1 = await loginAs(baseUrl, "mehta@vansaathi.demo");
    const parent2 = await loginAs(baseUrl, "shah@vansaathi.demo");
    const driver1 = await loginAs(baseUrl, "driver@vansaathi.demo");
    const driver2 = await loginAs(baseUrl, "driver2@vansaathi.demo");
    const admin = await loginAs(baseUrl, "admin@vansaathi.demo");

    // Two students at the same stop (cedar): Tara skips pickup+dropoff, Arav skips pickup
    await fetch(`${baseUrl}/api/notices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: parent1.cookie },
      body: JSON.stringify({ studentId: "tara", skips: ["pickup", "dropoff"], note: "Morning trip" })
    });
    const aravRes = await fetch(`${baseUrl}/api/notices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: parent2.cookie },
      body: JSON.stringify({ studentId: "arav", skips: ["pickup"], note: "Arav away" })
    });
    assert.equal(aravRes.status, 200);

    const dState = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: driver1.cookie } })).json();
    const initialRev = dState.notices.tara.pickup.created;

    // Non-assigned driver, parent, and admin are blocked (403)
    for (const denied of [parent1, driver2, admin]) {
      const r = await fetch(`${baseUrl}/api/notices/seen`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: denied.cookie },
        body: JSON.stringify({ items: [{ studentId: "tara", leg: "pickup", createdAt: initialRev }] })
      });
      assert.equal(r.status, 403);
    }

    // Assigned driver acknowledges Tara's pickup
    const ack1 = await fetch(`${baseUrl}/api/notices/seen`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: driver1.cookie },
      body: JSON.stringify({ items: [{ studentId: "tara", leg: "pickup", createdAt: initialRev }] })
    });
    assert.equal(ack1.status, 200);
    const ackState1 = await ack1.json();
    const firstSeenAt = ackState1.notices.tara.pickup.seen;
    assert.equal(typeof firstSeenAt, "number");
    // Isolation: Tara dropoff and Arav pickup remain unacknowledged
    assert.equal(ackState1.notices.tara.dropoff.seen, null);
    assert.equal(ackState1.notices.arav.pickup.seen, null);

    // Duplicate tap is idempotent and keeps original timestamp
    const ackDup = await fetch(`${baseUrl}/api/notices/seen`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: driver1.cookie },
      body: JSON.stringify({ items: [{ studentId: "tara", leg: "pickup", createdAt: initialRev }] })
    });
    assert.equal(ackDup.status, 200);
    const ackDupState = await ackDup.json();
    assert.equal(ackDupState.notices.tara.pickup.seen, firstSeenAt);

    // Parent edits Tara's pickup note -> new revision, acknowledgment cleared
    const editRes = await fetch(`${baseUrl}/api/notices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: parent1.cookie },
      body: JSON.stringify({ studentId: "tara", skips: ["pickup", "dropoff"], note: "Updated note" })
    });
    assert.equal(editRes.status, 200);
    const editState = await editRes.json();
    const newRev = editState.notices.tara.pickup.created;
    assert.ok(newRev > initialRev);
    assert.equal(editState.notices.tara.pickup.seen, null);

    // Stale acknowledgment using old revision is rejected (409)
    const staleAck = await fetch(`${baseUrl}/api/notices/seen`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: driver1.cookie },
      body: JSON.stringify({ items: [{ studentId: "tara", leg: "pickup", createdAt: initialRev }] })
    });
    assert.equal(staleAck.status, 409);

    // Fresh acknowledgment with latest revision succeeds
    const freshAck = await fetch(`${baseUrl}/api/notices/seen`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: driver1.cookie },
      body: JSON.stringify({ items: [{ studentId: "tara", leg: "pickup", createdAt: newRev }] })
    });
    assert.equal(freshAck.status, 200);
    const freshState = await freshAck.json();
    assert.equal(typeof freshState.notices.tara.pickup.seen, "number");
  } finally {
    await app.close();
  }
});


test("morning pickup supports undo-start, stop arrival, individual outcomes, and scoped school arrival", async () => {
  const { app, baseUrl } = await startTestServer();
  try {
    const driver = await loginAs(baseUrl, "driver@vansaathi.demo");
    const parentMehta = await loginAs(baseUrl, "mehta@vansaathi.demo"); // Tara & Kabir
    const parentShah = await loginAs(baseUrl, "shah@vansaathi.demo");   // Arav
    const parentRao = await loginAs(baseUrl, "rao@vansaathi.demo");     // Nina

    const post = (who, route, body = {}) =>
      fetch(baseUrl + route, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: who.cookie },
        body: JSON.stringify(body)
      });

    // Parent Rao skips Nina and driver acknowledges before starting
    await post(parentRao, "/api/notices", { studentId: "nina", skips: ["pickup"], note: "Family ride" });
    const d0 = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: driver.cookie } })).json();
    await post(driver, "/api/notices/seen", {
      items: [{ studentId: "nina", leg: "pickup", createdAt: d0.notices.nina.pickup.created }]
    });

    // Accidental start -> undo-start -> preserves skip & ack, returns to idle
    const start1 = await post(driver, "/api/trips/vs-01/start", { leg: "pickup" });
    assert.equal(start1.status, 200);
    const startState1 = await start1.json();
    assert.equal(startState1.trips["vs-01"].pickup.canUndoStart, true);

    const undoRes = await post(driver, "/api/trips/vs-01/undo-start", { leg: "pickup" });
    assert.equal(undoRes.status, 200);
    const undoState = await undoRes.json();
    assert.equal(undoState.trips["vs-01"].pickup.phase, "idle");
    assert.ok(typeof undoState.notices.nina.pickup.seen === "number");

    // Start again -> arrive at Cedar Court -> undo-start is now blocked (409)
    await post(driver, "/api/trips/vs-01/start", { leg: "pickup" });
    const arrRes = await post(driver, "/api/trips/vs-01/arrive-stop", { leg: "pickup", stopId: "cedar" });
    assert.equal(arrRes.status, 200);
    const arrState = await arrRes.json();
    assert.ok(typeof arrState.stopArrivals["vs-01"].pickup.cedar === "number");
    assert.equal(arrState.trips["vs-01"].pickup.canUndoStart, false);
    assert.equal((await post(driver, "/api/trips/vs-01/undo-start", { leg: "pickup" })).status, 409);

    // Two children at Cedar Court get different outcomes: Tara picked_up, Arav not_picked_up
    const today = arrState.today;
    assert.equal(
      (await post(driver, "/api/trips/vs-01/rider-status", { studentId: "tara", day: today, leg: "pickup", status: "picked_up" })).status,
      200
    );
    assert.equal(
      (await post(driver, "/api/trips/vs-01/rider-status", { studentId: "arav", day: today, leg: "pickup", status: "not_picked_up" })).status,
      200
    );

    // School arrival blocked while Kabir is still unresolved (409)
    assert.equal((await post(driver, "/api/trips/vs-01/arrive-school")).status, 409);

    // Resolve Kabir -> arrive-school succeeds and is idempotent
    await post(driver, "/api/trips/vs-01/arrive-stop", { leg: "pickup", stopId: "park" });
    await post(driver, "/api/trips/vs-01/rider-status", { studentId: "kabir", day: today, leg: "pickup", status: "picked_up" });

    const school1 = await post(driver, "/api/trips/vs-01/arrive-school");
    assert.equal(school1.status, 200);
    const schoolState1 = await school1.json();
    const arrivedTs = schoolState1.trips["vs-01"].pickup.schoolArrivedAt;
    assert.equal(typeof arrivedTs, "number");

    const schoolDup = await (await post(driver, "/api/trips/vs-01/arrive-school")).json();
    assert.equal(schoolDup.trips["vs-01"].pickup.schoolArrivedAt, arrivedTs);

    // Eligible family (Mehta: Tara & Kabir picked_up) sees school arrival
    const mehtaState = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: parentMehta.cookie } })).json();
    assert.equal(mehtaState.trips["vs-01"].pickup.schoolArrivedAt, arrivedTs);

    // Ineligible families (Shah: Arav not_picked_up; Rao: Nina skipped) do NOT receive school arrival
    const shahState = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: parentShah.cookie } })).json();
    assert.equal(shahState.trips["vs-01"].pickup.schoolArrivedAt, null);
    assert.equal(shahState.riderStatuses.arav.pickup.status, "not_picked_up");

    const raoState = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: parentRao.cookie } })).json();
    assert.equal(raoState.trips["vs-01"].pickup.schoolArrivedAt, null);
  } finally {
    await app.close();
  }
});


test("afternoon drop-off enforces boarding, stop arrival, unable reason, unresolved end guard, idempotency, and scoped history", async () => {
  const { app, baseUrl } = await startTestServer();
  try {
    const driver = await loginAs(baseUrl, "driver@vansaathi.demo");
    const parentMehta = await loginAs(baseUrl, "mehta@vansaathi.demo"); // Tara & Kabir
    const parentShah = await loginAs(baseUrl, "shah@vansaathi.demo");   // Arav
    const parentRao = await loginAs(baseUrl, "rao@vansaathi.demo");     // Nina

    const post = (who, route, body = {}) =>
      fetch(baseUrl + route, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: who.cookie },
        body: JSON.stringify(body)
      });

    // Nina skips afternoon drop-off
    await post(parentRao, "/api/notices", { studentId: "nina", skips: ["dropoff"], note: "Early pickup" });

    // Start drop-off trip
    const started = await post(driver, "/api/trips/vs-01/start", { leg: "dropoff" });
    assert.equal(started.status, 200);
    const today = (await started.json()).today;

    // Cannot drop off without boarding first (409)
    assert.equal(
      (await post(driver, "/api/trips/vs-01/rider-status", { studentId: "tara", day: today, leg: "dropoff", status: "dropped_off" })).status,
      409
    );

    // Confirm boarding for Tara, Arav, and Kabir (idempotent duplicate tap)
    const b1 = await post(driver, "/api/trips/vs-01/rider-status", { studentId: "tara", day: today, leg: "dropoff", status: "boarded" });
    assert.equal(b1.status, 200);
    const tBoardedAt = (await b1.json()).riderStatuses.tara.dropoff.recordedAt;
    const bDup = await post(driver, "/api/trips/vs-01/rider-status", { studentId: "tara", day: today, leg: "dropoff", status: "boarded" });
    assert.equal(bDup.status, 200);
    assert.equal((await bDup.json()).riderStatuses.tara.dropoff.recordedAt, tBoardedAt);

    await post(driver, "/api/trips/vs-01/rider-status", { studentId: "arav", day: today, leg: "dropoff", status: "boarded" });
    await post(driver, "/api/trips/vs-01/rider-status", { studentId: "kabir", day: today, leg: "dropoff", status: "boarded" });

    // Cannot drop off before recording stop arrival (409)
    assert.equal(
      (await post(driver, "/api/trips/vs-01/rider-status", { studentId: "tara", day: today, leg: "dropoff", status: "dropped_off" })).status,
      409
    );

    // Arrive at shared stop (cedar)
    assert.equal((await post(driver, "/api/trips/vs-01/arrive-stop", { leg: "dropoff", stopId: "cedar" })).status, 200);

    // Unable to drop off requires a reason (400)
    assert.equal(
      (await post(driver, "/api/trips/vs-01/rider-status", { studentId: "arav", day: today, leg: "dropoff", status: "unable_to_drop_off", reason: "  " })).status,
      400
    );

    // Shared stop outcomes: Tara dropped_off, Arav unable_to_drop_off with reason
    assert.equal(
      (await post(driver, "/api/trips/vs-01/rider-status", { studentId: "tara", day: today, leg: "dropoff", status: "dropped_off" })).status,
      200
    );
    assert.equal(
      (await post(driver, "/api/trips/vs-01/rider-status", { studentId: "arav", day: today, leg: "dropoff", status: "unable_to_drop_off", reason: "No guardian at stop" })).status,
      200
    );

    // Final outcome cannot be overwritten (409)
    assert.equal(
      (await post(driver, "/api/trips/vs-01/rider-status", { studentId: "arav", day: today, leg: "dropoff", status: "dropped_off" })).status,
      409
    );

    // Ending trip is blocked while Kabir is unresolved and while Arav has an unresolved exception (409)
    assert.equal((await post(driver, "/api/trips/vs-01/end", { leg: "dropoff" })).status, 409);

    // Resolve Kabir at Park Junction -> still blocked because Arav is unable_to_drop_off (409)
    await post(driver, "/api/trips/vs-01/arrive-stop", { leg: "dropoff", stopId: "park" });
    await post(driver, "/api/trips/vs-01/rider-status", { studentId: "kabir", day: today, leg: "dropoff", status: "dropped_off" });
    assert.equal((await post(driver, "/api/trips/vs-01/end", { leg: "dropoff" })).status, 409);

    // Explicitly resolve Arav's exception with safe handover -> end trip succeeds
    assert.equal(
      (await post(driver, "/api/trips/vs-01/resolve-exception", { studentId: "arav", day: today, reason: "Parent collected at school office" })).status,
      200
    );
    const ended = await post(driver, "/api/trips/vs-01/end", { leg: "dropoff" });
    assert.equal(ended.status, 200);
    assert.equal((await ended.json()).trips["vs-01"].dropoff.phase, "ended");

    // History is saved and strictly family-scoped
    const shahHist = await (await fetch(`${baseUrl}/api/history`, { headers: { Cookie: parentShah.cookie } })).json();
    assert.equal(shahHist.outcomes.length, 1);
    assert.equal(shahHist.outcomes[0].student_id, "arav");
    assert.equal(shahHist.outcomes[0].status, "dropped_off");
    assert.equal(shahHist.outcomes[0].reason, "Safe handover: Parent collected at school office");

    const mehtaHist = await (await fetch(`${baseUrl}/api/history`, { headers: { Cookie: parentMehta.cookie } })).json();
    assert.ok(mehtaHist.outcomes.every((o) => o.student_id === "tara" || o.student_id === "kabir"));
  } finally {
    await app.close();
  }
});

test("Phase 1.1: late skip rejected after boarding, not_boarded resolves cleanly, exception alerts scoped, and concurrent requests safe", async () => {
  const { app, baseUrl } = await startTestServer();
  try {
    const driver = await loginAs(baseUrl, "driver@vansaathi.demo");
    const otherDriver = await loginAs(baseUrl, "driver2@vansaathi.demo");
    const admin = await loginAs(baseUrl, "admin@vansaathi.demo");
    const parentMehta = await loginAs(baseUrl, "mehta@vansaathi.demo"); // Tara & Kabir
    const parentShah = await loginAs(baseUrl, "shah@vansaathi.demo");   // Arav
    const parentRao = await loginAs(baseUrl, "rao@vansaathi.demo");     // Nina

    const post = (who, route, body = {}) =>
      fetch(baseUrl + route, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: who.cookie },
        body: JSON.stringify(body)
      });
    const read = async (who) => (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: who.cookie } })).json();

    const today = (await (await post(driver, "/api/trips/vs-01/start", { leg: "dropoff" })).json()).today;

    // Concurrent boarding requests for Tara should both resolve cleanly without corruption
    const [c1, c2] = await Promise.all([
      post(driver, "/api/trips/vs-01/rider-status", { studentId: "tara", day: today, leg: "dropoff", status: "boarded" }),
      post(driver, "/api/trips/vs-01/rider-status", { studentId: "tara", day: today, leg: "dropoff", status: "boarded" })
    ]);
    assert.equal(c1.status, 200);
    assert.equal(c2.status, 200);

    // Late skip after boarding is rejected (409)
    assert.equal(
      (await post(parentMehta, "/api/notices", { studentId: "tara", skips: ["dropoff"], note: "Too late" })).status,
      409
    );

    // not_boarded requires a reason (400), then counts as resolved without false boarding
    assert.equal(
      (await post(driver, "/api/trips/vs-01/rider-status", { studentId: "nina", day: today, leg: "dropoff", status: "not_boarded", reason: "" })).status,
      400
    );
    assert.equal(
      (await post(driver, "/api/trips/vs-01/rider-status", { studentId: "nina", day: today, leg: "dropoff", status: "not_boarded", reason: "Absent at school" })).status,
      200
    );

    // Board Kabir & Arav, mark Kabir dropped_off and Arav unable_to_drop_off
    await post(driver, "/api/trips/vs-01/rider-status", { studentId: "arav", day: today, leg: "dropoff", status: "boarded" });
    await post(driver, "/api/trips/vs-01/rider-status", { studentId: "kabir", day: today, leg: "dropoff", status: "boarded" });
    await post(driver, "/api/trips/vs-01/arrive-stop", { leg: "dropoff", stopId: "cedar" });
    await post(driver, "/api/trips/vs-01/arrive-stop", { leg: "dropoff", stopId: "park" });

    // Concurrent conflicting resolution attempts on Tara: exactly one succeeds (200) and the other either matches or gets 409
    const [t1, t2] = await Promise.all([
      post(driver, "/api/trips/vs-01/rider-status", { studentId: "tara", day: today, leg: "dropoff", status: "dropped_off" }),
      post(driver, "/api/trips/vs-01/rider-status", { studentId: "tara", day: today, leg: "dropoff", status: "unable_to_drop_off", reason: "Race test" })
    ]);
    assert.ok([t1.status, t2.status].includes(200));
    const taraFinal = (await read(parentMehta)).riderStatuses.tara.dropoff.status;
    if (taraFinal === "unable_to_drop_off") {
      await post(admin, "/api/trips/vs-01/resolve-exception", { studentId: "tara", day: today, reason: "Resolved race" });
    }

    await post(driver, "/api/trips/vs-01/rider-status", { studentId: "kabir", day: today, leg: "dropoff", status: "dropped_off" });
    await post(driver, "/api/trips/vs-01/rider-status", { studentId: "arav", day: today, leg: "dropoff", status: "unable_to_drop_off", reason: "Gate locked" });

    // Exception is visible to owning family (Shah) and admin, NOT to unrelated family (Rao)
    assert.equal((await read(parentShah)).exceptions.length, 1);
    assert.equal((await read(admin)).exceptions.length, 1);
    assert.equal((await read(parentRao)).exceptions.length, 0);

    // Parent and unassigned driver cannot resolve exception (403)
    assert.equal((await post(parentShah, "/api/trips/vs-01/resolve-exception", { studentId: "arav", day: today, reason: "Nope" })).status, 403);
    assert.equal((await post(otherDriver, "/api/trips/vs-01/resolve-exception", { studentId: "arav", day: today, reason: "Nope" })).status, 403);

    // Trip end blocked while Arav's exception is open (409)
    assert.equal((await post(driver, "/api/trips/vs-01/end", { leg: "dropoff" })).status, 409);

    // Admin resolves exception with safe handover -> trip ends cleanly (Nina not_boarded did not require false boarding)
    assert.equal(
      (await post(admin, "/api/trips/vs-01/resolve-exception", { studentId: "arav", day: today, reason: "Handed to guardian" })).status,
      200
    );
    assert.equal((await read(admin)).exceptions.length, 0);
    assert.equal((await post(driver, "/api/trips/vs-01/end", { leg: "dropoff" })).status, 200);
  } finally {
    await app.close();
  }
});


test("notification center persists events per recipient, deduplicates, isolates access, and supports read/read-all", async () => {
  const { app, baseUrl } = await startTestServer();
  try {
    const parentMehta = await loginAs(baseUrl, "mehta@vansaathi.demo"); // Tara & Kabir
    const parentRao = await loginAs(baseUrl, "rao@vansaathi.demo");     // Nina
    const driver = await loginAs(baseUrl, "driver@vansaathi.demo");
    const admin = await loginAs(baseUrl, "admin@vansaathi.demo");

    const post = (who, route, body = {}) =>
      fetch(baseUrl + route, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(who ? { Cookie: who.cookie } : {}) },
        body: JSON.stringify(body)
      });
    const getNotifs = async (who) =>
      (await fetch(`${baseUrl}/api/notifications`, { headers: { Cookie: who.cookie } })).json();

    // Unauthenticated rejected (401)
    assert.equal((await fetch(`${baseUrl}/api/notifications`)).status, 401);

    // Skip created -> updated -> acknowledged -> cancelled
    await post(parentRao, "/api/notices", { studentId: "nina", skips: ["pickup"], note: "v1" });
    await post(parentRao, "/api/notices", { studentId: "nina", skips: ["pickup"], note: "v2" });
    const dState = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: driver.cookie } })).json();
    const rev = dState.notices.nina.pickup.created;
    await post(driver, "/api/notices/seen", { items: [{ studentId: "nina", leg: "pickup", createdAt: rev }] });
    // Duplicate ack must not duplicate notification
    await post(driver, "/api/notices/seen", { items: [{ studentId: "nina", leg: "pickup", createdAt: rev }] });

    const raoNotifs = await getNotifs(parentRao);
    assert.equal(raoNotifs.notifications.filter((n) => n.eventType === "skip_acknowledged").length, 1);

    await post(parentRao, "/api/notices", { studentId: "nina", skips: [], note: "" });
    const driverNotifs = await getNotifs(driver);
    const driverTypes = driverNotifs.notifications.map((n) => n.eventType);
    assert.ok(driverTypes.includes("skip_created"));
    assert.ok(driverTypes.includes("skip_updated"));
    assert.ok(driverTypes.includes("skip_cancelled"));

    // Admin adds a student -> driver gets route_student_added
    await post(admin, "/api/admin/students", { name: "Dev Joshi", vanId: "vs-01", stopId: "park" });
    assert.ok((await getNotifs(driver)).notifications.some((n) => n.eventType === "route_student_added"));

    // Unauthorized cross-user mark-as-read returns 404
    const raoNotifId = raoNotifs.notifications[0].id;
    assert.equal((await post(parentMehta, `/api/notifications/${raoNotifId}/read`)).status, 404);

    // Trip started + afternoon drop-off exception notifies owning family & admin
    const startRes = await post(driver, "/api/trips/vs-01/start", { leg: "dropoff" });
    const today = (await startRes.json()).today;
    await post(driver, "/api/trips/vs-01/rider-status", { studentId: "tara", day: today, leg: "dropoff", status: "boarded" });
    await post(driver, "/api/trips/vs-01/arrive-stop", { leg: "dropoff", stopId: "cedar" });
    await post(driver, "/api/trips/vs-01/rider-status", { studentId: "tara", day: today, leg: "dropoff", status: "unable_to_drop_off", reason: "No answer" });

    const mehtaTypes = (await getNotifs(parentMehta)).notifications.map((n) => n.eventType);
    assert.ok(mehtaTypes.includes("trip_started"));
    assert.ok(mehtaTypes.includes("rider_boarded"));
    assert.ok(mehtaTypes.includes("handover_unsuccessful"));

    // Admin received exception alert
    assert.ok((await getNotifs(admin)).notifications.some((n) => n.eventType === "admin_handover_exception"));

    // Mark single as read -> unread count drops; mark-all-read -> 0
    const before = await getNotifs(parentMehta);
    assert.ok(before.unreadCount >= 3);
    const readOne = await (await post(parentMehta, `/api/notifications/${before.notifications[0].id}/read`)).json();
    assert.equal(readOne.unreadCount, before.unreadCount - 1);
    const readAll = await (await post(parentMehta, "/api/notifications/read-all")).json();
    assert.equal(readAll.unreadCount, 0);

    // Persistence across fresh login
    const relogin = await loginAs(baseUrl, "mehta@vansaathi.demo");
    const afterRelogin = await getNotifs(relogin);
    assert.equal(afterRelogin.unreadCount, 0);
    assert.ok(afterRelogin.notifications.length >= 3);
  } finally {
    await app.close();
  }
});
