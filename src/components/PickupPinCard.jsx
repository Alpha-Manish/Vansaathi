import React, { lazy, Suspense, useCallback, useState } from "react";
import { api } from "../api/client.js";
import { Icon } from "./Icon.jsx";

const PinMap = lazy(() =>
  import("./GoogleMapCanvas.jsx").then((m) => ({ default: m.GoogleMapCanvas }))
);
const EMPTY = [];

export function PickupPinCard({ student, stop, school, state, onStateUpdate }) {
  const current = state.pickupSuggestions?.[student.id];
  const key = import.meta.env.VITE_GOOGLE_MAPS_API_KEY?.trim();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ lat: "", lng: "" });
  const [landmark, setLandmark] = useState("");
  const [mapError, setMapError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);

  const pick = useCallback(({ lat, lng }) => {
    setDraft({ lat: lat.toFixed(5), lng: lng.toFixed(5) });
    setMessage("Pin selected on map. Add an address or landmark and tap Send suggestion.");
  }, []);

  const hasCustomCoords =
    String(draft.lat).trim() !== "" &&
    String(draft.lng).trim() !== "" &&
    Number.isFinite(Number(draft.lat)) &&
    Math.abs(Number(draft.lat)) <= 90 &&
    Number.isFinite(Number(draft.lng)) &&
    Math.abs(Number(draft.lng)) <= 180;

  const trimmedAddress = landmark.trim();
  const fallbackPoint = stop?.lat != null && stop?.lng != null
    ? { lat: Number(stop.lat), lng: Number(stop.lng) }
    : school?.lat != null && school?.lng != null
    ? { lat: Number(school.lat), lng: Number(school.lng) }
    : null;

  const point = hasCustomCoords
    ? { lat: Number(draft.lat), lng: Number(draft.lng) }
    : trimmedAddress.length >= 3
    ? fallbackPoint
    : null;

  const valid = Boolean(point);
  const center = stop ? { ...stop, name: "Current stop: " + stop.name } : school;

  function edit() {
    setDraft(current ? { lat: String(current.lat), lng: String(current.lng) } : { lat: "", lng: "" });
    setLandmark(current?.landmark || "");
    setMessage("");
    setOpen(true);
  }

  function usePhone() {
    if (!window.isSecureContext || !navigator.geolocation) {
      setMessage("Device location is unavailable. Just type your address or tap the map above.");
      return;
    }
    setLocating(true);
    setMessage("");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        pick({ lat: coords.latitude, lng: coords.longitude });
        setLocating(false);
      },
      () => {
        setMessage("Could not use device location. Just type your address or tap the map instead.");
        setLocating(false);
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 8000 }
    );
  }

  async function submit(event) {
    event.preventDefault();
    if (!point || busy || locating) return;
    setBusy(true);
    try {
      onStateUpdate(
        await api.submitPickupPin(student.id, { ...point, landmark: trimmedAddress }, state.day)
      );
      setOpen(false);
      setMessage("Suggestion sent to the school. Your assigned pickup stop has not changed.");
    } catch (err) {
      setMessage(err.message || "Could not send the suggestion.");
    } finally {
      setBusy(false);
    }
  }

  async function withdraw() {
    setBusy(true);
    try {
      onStateUpdate(await api.removePickupPin(student.id, state.day, current.createdAt));
      setOpen(false);
      setMessage("Suggestion withdrawn.");
    } catch (err) {
      setMessage(err.message || "Could not withdraw the suggestion.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel side-panel" aria-label="Pickup pin suggestion">
      <p className="eyebrow">OPTIONAL</p>
      <h2>Suggest a pickup spot</h2>
      <p className="sub">
        Your school can review your preferred address. It won’t change your stop or the van’s route until approved.
      </p>

      {current && (
        <div className="pin-pending-badge">
          <Icon name="pin" size={15} />
          <span>
            <strong>Pending school review</strong>
            {current.landmark ? ` · ${current.landmark}` : ""}
          </span>
        </div>
      )}

      {!open && (
        <div className="trip-controls">
          <button type="button" className="secondary" onClick={edit} disabled={busy}>
            <Icon name="pin" size={16} />
            <span>{current ? "Edit address / pin" : "Add preferred address"}</span>
          </button>
          {current && (
            <button type="button" className="text-btn" onClick={withdraw} disabled={busy}>
              Withdraw suggestion
            </button>
          )}
        </div>
      )}

      {open && (
        <form className="pin-form" onSubmit={submit}>
          {key && !mapError ? (
            <div className="pin-map-wrap">
              <p className="pin-helper">Tap the map to drop a pin, or simply enter your address below.</p>
              <div className="map" aria-label="Pickup pin map">
                <Suspense fallback={<div className="map-loading">Loading pickup map…</div>}>
                  <PinMap
                    apiKey={key}
                    school={center}
                    visibleStops={EMPTY}
                    points={EMPTY}
                    marker={hasCustomCoords ? { lat: Number(draft.lat), lng: Number(draft.lng) } : null}
                    markerTitle="Suggested pickup spot"
                    onPick={pick}
                    onError={setMapError}
                  />
                </Suspense>
              </div>
            </div>
          ) : (
            <p className="pin-helper">
              Enter your pickup address or landmark below, or use your device location once.
            </p>
          )}

          <button
            type="button"
            className="secondary pin-locate-btn"
            onClick={usePhone}
            disabled={locating || busy}
          >
            <Icon name="pin" size={16} />
            <span>{locating ? "Getting location…" : "Use my location once"}</span>
          </button>

          <p className="pin-privacy">
            Nothing is sent until you tap <strong>Send suggestion</strong>. Location access is optional.
          </p>

          <div className="pin-field">
            <label className="field-label" htmlFor={`pin-address-${student.id}`}>
              Pickup address or landmark
            </label>
            <input
              id={`pin-address-${student.id}`}
              type="text"
              maxLength={120}
              value={landmark}
              placeholder="e.g. Gate 2, Lotus Enclave, near City Park"
              onChange={(e) => setLandmark(e.target.value)}
            />
            <small className="pin-hint">
              {hasCustomCoords
                ? `Map pin set (${draft.lat}, ${draft.lng})`
                : trimmedAddress.length >= 3
                ? "Ready to send with your address."
                : "Type at least 3 characters or drop a pin on the map."}
            </small>
          </div>

          <details className="pin-advanced">
            <summary>Advanced: Enter GPS coordinates manually</summary>
            <div className="pin-coords">
              <div className="pin-field">
                <label className="field-label" htmlFor={`pin-lat-${student.id}`}>
                  Latitude
                </label>
                <input
                  id={`pin-lat-${student.id}`}
                  type="number"
                  step="any"
                  min="-90"
                  max="90"
                  placeholder="e.g. 19.0620"
                  value={draft.lat}
                  onChange={(e) => setDraft({ ...draft, lat: e.target.value })}
                />
              </div>
              <div className="pin-field">
                <label className="field-label" htmlFor={`pin-lng-${student.id}`}>
                  Longitude
                </label>
                <input
                  id={`pin-lng-${student.id}`}
                  type="number"
                  step="any"
                  min="-180"
                  max="180"
                  placeholder="e.g. 72.8510"
                  value={draft.lng}
                  onChange={(e) => setDraft({ ...draft, lng: e.target.value })}
                />
              </div>
            </div>
          </details>

          <div className="pin-actions">
            <button type="submit" className="primary" disabled={!valid || busy || locating}>
              <span>{busy ? "Sending…" : "Send suggestion"}</span>
              <Icon name="arrow" size={16} />
            </button>
            <button
              type="button"
              className="btn-ghost"
              disabled={busy || locating}
              onClick={() => {
                setOpen(false);
                setMessage("");
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {message && (
        <p className="pin-status" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
