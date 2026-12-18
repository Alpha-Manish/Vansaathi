import { useEffect, useState } from "react";
import { api } from "../api/client.js";

export function useDriverGps(vanId, leg, startedAt, live) {
  const tripKey = live && leg && startedAt ? [vanId, leg, startedAt].join(":") : null;
  const [attempt, setAttempt] = useState(null);
  const requested = Boolean(tripKey && attempt?.key === tripKey);
  const [status, setStatus] = useState({});

  useEffect(() => {
    if (!requested) return;
    const update = (message, retryable = false) => setStatus({ attempt, message, retryable });
    if (!window.isSecureContext || !navigator.geolocation) {
      update("Location is unavailable here. Use HTTPS or localhost and try again.", true);
      return;
    }

    let watch;
    let inFlight;
    let generation = 0;
    let lastSend = -Infinity;
    let disposed = false;
    const clear = () => {
      generation++;
      if (watch !== undefined) navigator.geolocation.clearWatch(watch);
      watch = undefined;
      inFlight?.abort();
      inFlight = undefined;
    };
    const start = () => {
      if (disposed || document.hidden || watch !== undefined) return;
      const run = ++generation;
      update("Waiting for your GPS location.");
      watch = navigator.geolocation.watchPosition(async (p) => {
        const now = performance.now();
        if (disposed || run !== generation || document.hidden || inFlight || now - lastSend < 4000) return;
        lastSend = now;
        const controller = new AbortController();
        inFlight = controller;
        const timeout = setTimeout(() => controller.abort(), 10000);
        try {
          await api.sendLocation(vanId, leg, p, startedAt, controller.signal);
          if (!disposed && run === generation) update("Sharing location. Keep this page open.");
        } catch (err) {
          if (!disposed && run === generation && err.status !== 429) {
            if ([401, 403, 409].includes(err.status)) {
              clear();
              update("Sharing stopped. Check the active trip and try again.", true);
            } else {
              update("Location could not be sent. Check your connection and retry if needed.", true);
            }
          }
        } finally {
          clearTimeout(timeout);
          if (inFlight === controller) inFlight = undefined;
        }
      }, (err) => {
        if (disposed || run !== generation) return;
        if (err.code === 1) {
          clear();
          update("Location permission denied. Allow location in browser settings, then retry.", true);
        } else {
          update("GPS signal unavailable. Move to an open area and try again.", true);
        }
      }, { enableHighAccuracy: true, maximumAge: 0, timeout: 12000 });
    };
    const visibility = () => {
      if (document.hidden) {
        clear();
        update("Location paused while this page is in the background.");
      } else {
        start();
      }
    };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", clear);
    window.addEventListener("pageshow", start);
    visibility();
    return () => {
      disposed = true;
      clear();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", clear);
      window.removeEventListener("pageshow", start);
    };
  }, [attempt, requested, vanId, leg, startedAt]);

  return {
    requested,
    message: requested && status.attempt === attempt ? status.message : "",
    retryable: requested && status.attempt === attempt && status.retryable,
    start: () => { if (tripKey) setAttempt({ key: tripKey }); },
    stop: () => setAttempt(null)
  };
}
