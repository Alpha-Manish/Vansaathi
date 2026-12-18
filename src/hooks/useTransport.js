import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api/client.js";

export function useTransport() {
  const [user, setUser] = useState(null);
  const [state, setState] = useState(null);
  const [selectedDay, setSelectedDay] = useState("");
  const selectedDayRef = useRef("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  selectedDayRef.current = selectedDay;

  const refreshState = useCallback(async (dayOverride) => {
    const targetDay = dayOverride !== undefined ? dayOverride : selectedDayRef.current;
    const next = await api.state(targetDay || undefined);
    setState(next);
    return next;
  }, []);

  const selectDay = useCallback(async (day) => {
    setSelectedDay(day);
    selectedDayRef.current = day;
    const next = await api.state(day || undefined);
    setState(next);
    return next;
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const { user: me } = await api.me();
        if (!active) return;
        setUser(me);
        const st = await api.state();
        if (!active) return;
        setState(st);
        setSelectedDay(st.day);
      } catch (err) {
        if (!active) return;
        if (err.status !== 401) {
          setError("Backend server unreachable. Start with npm run dev.");
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!user) return undefined;
    const es = new EventSource("/api/events", { withCredentials: true });
    es.addEventListener("state_changed", () => {
      refreshState().catch(() => {});
    });
    return () => {
      es.close();
    };
  }, [user, refreshState]);

  const login = useCallback(async (email, password) => {
    setError("");
    const { user: loggedIn } = await api.login(email, password);
    setUser(loggedIn);
    const st = await api.state();
    setState(st);
    setSelectedDay(st.day);
    return loggedIn;
  }, []);

  const logout = useCallback(async () => {
    await api.logout().catch(() => {});
    setUser(null);
    setState(null);
    setSelectedDay("");
  }, []);

  return {
    user,
    state,
    setState,
    selectedDay,
    selectDay,
    loading,
    error,
    login,
    logout,
    refreshState
  };
}
