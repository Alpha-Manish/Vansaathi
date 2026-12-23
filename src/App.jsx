import React, { Suspense, lazy, useEffect, useRef, useState } from "react";
import { api } from "./api/client.js";
import { computeRoutePoints, computeRouteStops } from "./domain/transport.js";
import { useTransport } from "./hooks/useTransport.js";
import { PrefsContext, usePrefsState } from "./hooks/usePreferences.js";
import { Header } from "./components/Header.jsx";
import { TripToolbar } from "./components/TripToolbar.jsx";
import { Icon } from "./components/Icon.jsx";
import { RouteMap } from "./components/RouteMap.jsx";
import { LoginView } from "./components/LoginView.jsx";
import { SettingsPanel } from "./components/SettingsPanel.jsx";
import { NotificationCenter } from "./components/NotificationCenter.jsx";
import { ResetModal, Toast } from "./components/FeedbackUI.jsx";

const ParentView = lazy(() =>
  import("./components/ParentView.jsx").then((m) => ({ default: m.ParentView }))
);
const DriverView = lazy(() =>
  import("./components/DriverView.jsx").then((m) => ({ default: m.DriverView }))
);
const AdminView = lazy(() =>
  import("./components/AdminView.jsx").then((m) => ({ default: m.AdminView }))
);

const TRIPS = { pickup: "Morning pickup", dropoff: "Afternoon drop-off" };

export function App() {
  const { user, state, setState, selectDay, loading, error, login, logout } = useTransport();
  const prefsValue = usePrefsState(user?.id);
  const { t, intlLocale } = prefsValue;
  const [leg, setLeg] = useState("pickup");
  const [studentId, setStudentId] = useState("");
  const [selectedVanId, setSelectedVanId] = useState("");
  const [toast, setToast] = useState("");
  const [resetOpen, setResetOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [notifUnread, setNotifUnread] = useState(0);
  const [pickMode, setPickMode] = useState(false);
  const [pickedPoint, setPickedPoint] = useState(null);
  const settingsBtnRef = useRef(null);
  const notifBtnRef = useRef(null);

  useEffect(() => {
    if (!user) {
      setNotifications([]);
      setNotifUnread(0);
      return;
    }
    api
      .notifications()
      .then((res) => {
        setNotifications(res.notifications || []);
        setNotifUnread(res.unreadCount || 0);
      })
      .catch(() => {});
  }, [user, state]);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(""), 3200);
    return () => clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    if (!state) return;
    if (state.students.length && !state.students.some((s) => s.id === studentId)) {
      setStudentId(state.students[0].id);
    }
    if (state.vans.length && !state.vans.some((v) => v.id === selectedVanId)) {
      setSelectedVanId(state.vans[0].id);
    }
  }, [state, studentId, selectedVanId]);

  if (loading) {
    return (
      <>
        <Header user={null} activeTripLabel="" unreadCount={0} />
        <main className="shell loading-shell">
          <div className="panel side-panel">Loading VanSaathi...</div>
        </main>
      </>
    );
  }

  if (!user || !state) {
    return (
      <>
        <Header user={null} activeTripLabel="" unreadCount={0} />
        <main className="shell">
          <LoginView onLogin={login} serverError={error} />
        </main>
      </>
    );
  }

  const activeStudent = state.students.find((s) => s.id === studentId) || state.students[0];
  const activeVanId =
    user.role === "parent" ? activeStudent?.van_id || state.vans[0]?.id : selectedVanId || state.vans[0]?.id;
  const activeVan = state.vans.find((v) => v.id === activeVanId);
  const vanStops = state.stops.filter((s) => s.van_id === activeVanId);
  const vanStudents = state.students.filter((s) => s.van_id === activeVanId);
  const vanTrips = state.trips[activeVanId] || {
    pickup: { phase: "idle", tick: 0 },
    dropoff: { phase: "idle", tick: 0 }
  };
  const current = vanTrips[leg];

  const activeLeg = Object.keys(vanTrips).find((k) => vanTrips[k].phase === "active");
  const unreadCount =
    user.role === "parent"
      ? 0
      : state.students.reduce(
          (sum, s) =>
            sum + Object.values(state.notices[s.id] || {}).filter((n) => n.seen == null).length,
          0
        );

  const range = new Intl.DateTimeFormat(intlLocale, {
    weekday: "long",
    month: "long",
    day: "numeric"
  }).format(new Date());

  const studentStop = activeStudent
    ? state.stops.find((s) => s.id === activeStudent.stop_id)
    : null;
  const visibleStops =
    user.role === "parent"
      ? studentStop
        ? [studentStop]
        : []
      : computeRouteStops(vanStops, vanStudents, state.notices, leg);

  const points = computeRoutePoints(vanStops, vanStudents, state.school, state.notices, leg);

  const map = (
    <RouteMap
      trip={current}
      leg={leg}
      riderStatuses={state.riderStatuses}
      gpsMode={state.gpsMode}
      key={`${activeVanId}:${leg}`}
      points={points}
      visibleStops={visibleStops}
      showRoute={user.role !== "parent"}
      school={state.school}
      vanCode={activeVan?.code || "Van"}
      pickMode={user.role === "admin" && pickMode}
      pickedPoint={user.role === "admin" ? pickedPoint : null}
      onPickPoint={(pt) => {
        setPickedPoint(pt);
        setToast(`Map pin placed (${pt.x}, ${pt.y}).`);
      }}
    />
  );

  async function handleReset() {
    try {
      const next = await api.resetDemo();
      setState(next);
      setResetOpen(false);
      setToast("Demo state reset for today.");
    } catch (err) {
      setToast(err.message || "Could not reset demo.");
    }
  }

  return (
    <PrefsContext.Provider value={prefsValue}>
      <Header
        user={user}
        activeTripLabel={activeLeg ? t(activeLeg) : ""}
        unreadCount={unreadCount}
        notifUnreadCount={notifUnread}
        onLogout={logout}
        onOpenSettings={() => setSettingsOpen(true)}
        settingsBtnRef={settingsBtnRef}
        onOpenNotifications={() => setNotifOpen(true)}
        notifBtnRef={notifBtnRef}
      />

      <main className="shell">
        <div className="hero">
          <div>
            <p className="eyebrow">
              <span /> {activeVan?.code || "FLEET"} · {range}
            </p>
            <h1>
              {user.role === "admin"
                ? t("heroAdminTitle")
                : user.role === "driver"
                ? t("heroDriverTitle")
                : t("heroParentTitle")}
            </h1>
            <p>
              {user.role === "admin"
                ? t("heroAdminSub")
                : user.role === "driver"
                ? t("heroDriverSub")
                : t("heroParentSub")}
            </p>
          </div>
        </div>

        <TripToolbar
          role={user.role}
          leg={leg}
          setLeg={setLeg}
          students={state.students}
          studentId={activeStudent?.id || ""}
          setStudentId={setStudentId}
          tripsState={vanTrips}
          state={state}
          onSelectDay={(day) => selectDay(day).catch((e) => setToast(e.message))}
        />

        {user.role === "parent" && (
          <a className="mobile-plan-link" href="#change-of-plans">
            <Icon name="chat" size={17} />
            <span>{t("mobilePlanLink")}</span>
            <Icon name="arrow" size={15} />
          </a>
        )}

        <div className={`dashboard ${user.role}-dashboard`}>
          <Suspense fallback={<div className="panel side-panel">Loading dashboard...</div>}>
            {user.role === "parent" && activeStudent && (
              <>
                {map}
                <ParentView
                  key={`${activeStudent.id}-${state.day}`}
                  studentId={activeStudent.id}
                  leg={leg}
                  state={state}
                  onStateUpdate={setState}
                  onSelectDay={(day) => selectDay(day).catch((e) => setToast(e.message))}
                  onNotify={setToast}
                />
              </>
            )}
            {user.role === "driver" && activeVanId && (
              <>
                {map}
                <DriverView
                  vanId={activeVanId}
                  trip={leg}
                  state={state}
                  onStateUpdate={setState}
                  onSelectDay={(day) => selectDay(day).catch((e) => setToast(e.message))}
                  onNotify={setToast}
                />
              </>
            )}
            {user.role === "admin" && (
              <>
                {map}
                <AdminView
                  state={state}
                  selectedVanId={activeVanId}
                  onSelectVan={(id) => {
                    setSelectedVanId(id);
                    setPickedPoint(null);
                  }}
                  onStateUpdate={setState}
                  pickMode={pickMode}
                  setPickMode={setPickMode}
                  pickedPoint={pickedPoint}
                  clearPickedPoint={() => setPickedPoint(null)}
                  onNotify={setToast}
                />
              </>
            )}
          </Suspense>
        </div>

        <footer>
          <span>
            <Icon name="lock" size={15} /> {t("footerNote")}
          </span>
          {user.role === "admin" && (
            <button type="button" className="reset" onClick={() => setResetOpen(true)}>
              {t("resetDemo")}
            </button>
          )}
        </footer>
      </main>

      <Toast message={toast} onDismiss={() => setToast("")} />
      <ResetModal
        open={resetOpen}
        onCancel={() => setResetOpen(false)}
        onConfirm={handleReset}
      />
      <SettingsPanel
        open={settingsOpen}
        user={user}
        onClose={() => setSettingsOpen(false)}
        onLogout={logout}
        returnFocusRef={settingsBtnRef}
      />
      <NotificationCenter
        open={notifOpen}
        notifications={notifications}
        unreadCount={notifUnread}
        onClose={() => setNotifOpen(false)}
        returnFocusRef={notifBtnRef}
        onMarkRead={async (id) => {
          const res = await api.markNotificationRead(id).catch(() => null);
          if (res) {
            setNotifications((prev) =>
              prev.map((n) => (n.id === id ? { ...n, readAt: n.readAt ?? Date.now() } : n))
            );
            setNotifUnread(res.unreadCount ?? 0);
          }
        }}
        onMarkAllRead={async () => {
          const res = await api.markAllNotificationsRead().catch(() => null);
          if (res) {
            setNotifications((prev) =>
              prev.map((n) => ({ ...n, readAt: n.readAt ?? Date.now() }))
            );
            setNotifUnread(0);
          }
        }}
      />
    </PrefsContext.Provider>
  );
}
