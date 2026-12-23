async function request(path, options = {}) {
  const res = await fetch(path, {
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  me: () => request("/api/auth/me"),
  login: (email, password) =>
    request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password })
    }),
  logout: () => request("/api/auth/logout", { method: "POST" }),
  state: (day) => request(day ? `/api/state?day=${encodeURIComponent(day)}` : "/api/state"),
  saveNotice: (studentId, skips, note, day) =>
    request("/api/notices", {
      method: "POST",
      body: JSON.stringify({ studentId, skips, note, day })
    }),
  markSeen: (items, day) =>
    request("/api/notices/seen", {
      method: "POST",
      body: JSON.stringify({ items, day })
    }),
  startTrip: (vanId, leg) =>
    request(`/api/trips/${encodeURIComponent(vanId)}/start`, {
      method: "POST",
      body: JSON.stringify({ leg })
    }),
  endTrip: (vanId, leg) =>
    request(`/api/trips/${encodeURIComponent(vanId)}/end`, {
      method: "POST",
      body: JSON.stringify({ leg })
    }),
  undoStart: (vanId, leg) =>
    request(`/api/trips/${encodeURIComponent(vanId)}/undo-start`, {
      method: "POST",
      body: JSON.stringify({ leg })
    }),
  arriveStop: (vanId, leg, stopId) =>
    request(`/api/trips/${encodeURIComponent(vanId)}/arrive-stop`, {
      method: "POST",
      body: JSON.stringify({ leg, stopId })
    }),
  arriveSchool: (vanId) =>
    request(`/api/trips/${encodeURIComponent(vanId)}/arrive-school`, {
      method: "POST",
      body: JSON.stringify({})
    }),
  recordRiderStatus: (vanId, studentId, day, leg, status, reason = "") =>
    request(`/api/trips/${encodeURIComponent(vanId)}/rider-status`, {
      method: "POST",
      body: JSON.stringify({
        studentId,
        day,
        leg,
        status: status || (leg === "pickup" ? "picked_up" : "dropped_off"),
        ...(reason ? { reason } : {})
      })
    }),
  resolveException: (vanId, studentId, day, reason) =>
    request(`/api/trips/${encodeURIComponent(vanId)}/resolve-exception`, {
      method: "POST",
      body: JSON.stringify({ studentId, day, reason })
    }),
  sendLocation: (vanId, leg, position, tripStartedAt, signal) =>
    request(`/api/trips/${encodeURIComponent(vanId)}/location`, {
      method: "POST",
      body: JSON.stringify({
        leg, lat: position.coords.latitude, lng: position.coords.longitude,
        capturedAt: position.timestamp, tripStartedAt
      }),
      signal
    }),
  history: () => request("/api/history"),
  notifications: () => request("/api/notifications"),
  markNotificationRead: (id) =>
    request(`/api/notifications/${encodeURIComponent(id)}/read`, { method: "POST" }),
  markAllNotificationsRead: () =>
    request("/api/notifications/read-all", { method: "POST" }),
  addFamily: (payload) =>
    request("/api/admin/families", {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  submitPickupPin: (studentId, pin, day) =>
    request(`/api/students/${encodeURIComponent(studentId)}/pickup-pin?day=${encodeURIComponent(day)}`, {
      method: "PUT", body: JSON.stringify(pin)
    }),
  removePickupPin: (studentId, day, version) =>
    request(`/api/students/${encodeURIComponent(studentId)}/pickup-pin?day=${encodeURIComponent(day)}&version=${encodeURIComponent(version)}`, {
      method: "DELETE"
    }),
  addStudent: (payload) =>
    request("/api/admin/students", {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  saveCalendarDay: (payload) =>
    request("/api/admin/calendar", {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  importCalendar: (entries, activeDay) =>
    request("/api/admin/calendar/import", {
      method: "POST",
      body: JSON.stringify({ entries, activeDay })
    }),
  resetDemo: () => request("/api/demo/reset", { method: "POST" })
};
