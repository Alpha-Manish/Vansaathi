import { useEffect, useReducer } from "react";
import { initialState, localDay, transition } from "../domain/transport.js";
const KEY = "vansaathi-demo-v1";
function restore() {
  try {
    const data = JSON.parse(localStorage.getItem(KEY));
    if (data?.day === localDay() && data.trips?.pickup && data.trips?.dropoff && data.notices) return data;
  } catch {}
  return initialState(localDay());
}
export function useDemo() {
  const [state, dispatch] = useReducer((state, action) => {
    if (action.type === "reset" || action.type === "rollover") return initialState(localDay());
    return transition(state.day === localDay() ? state : initialState(localDay()), action);
  }, null, restore);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} }, [state]);
  const active = Object.keys(state.trips).find(leg => state.trips[leg].phase === "active");
  useEffect(() => {
    const timer = setInterval(() => {
      if (state.day !== localDay()) dispatch({ type: "rollover" });
      else if (active) dispatch({ type: "tick", trip: active, now: Date.now() });
    }, 2200);
    return () => clearInterval(timer);
  }, [active, state.day]);
  return [state, dispatch];
}