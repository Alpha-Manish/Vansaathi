import React, { lazy, Suspense, useCallback, useState } from "react";
import { api } from "../api/client.js";

const PinMap = lazy(() => import("./GoogleMapCanvas.jsx").then(m => ({default: m.GoogleMapCanvas})));
const EMPTY = [];

export function PickupPinCard({ student, stop, school, state, onStateUpdate }) {
  const current = state.pickupSuggestions?.[student.id];
  const key = import.meta.env.VITE_GOOGLE_MAPS_API_KEY?.trim();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({lat: "", lng: ""});
  const [landmark, setLandmark] = useState("");
  const [mapError, setMapError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const pick = useCallback(({lat, lng}) => {
    setDraft({lat: lat.toFixed(5), lng: lng.toFixed(5)});
    setMessage("Pin selected. Review it before sending.");
  }, []);
  const valid = String(draft.lat).trim() !== "" && String(draft.lng).trim() !== "" &&
    Number.isFinite(Number(draft.lat)) && Math.abs(Number(draft.lat)) <= 90 &&
    Number.isFinite(Number(draft.lng)) && Math.abs(Number(draft.lng)) <= 180;
  const point = valid ? {lat: Number(draft.lat), lng: Number(draft.lng)} : null;
  const center = stop ? {...stop, name: "Current stop: " + stop.name} : school;

  function edit() {
    setDraft(current ? {lat: String(current.lat), lng: String(current.lng)} : {lat: "", lng: ""});
    setLandmark(current?.landmark || "");
    setMessage("");
    setOpen(true);
  }
  function usePhone() {
    if (!window.isSecureContext || !navigator.geolocation) {
      setMessage("Device location is unavailable. Tap the map or enter coordinates instead.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(({coords}) => {
      pick({lat: coords.latitude, lng: coords.longitude});
      setLocating(false);
    }, () => {
      setMessage("Could not use device location. Tap the map or enter coordinates instead.");
      setLocating(false);
    }, {enableHighAccuracy: true, maximumAge: 0, timeout: 8000});
  }
  async function submit(event) {
    event.preventDefault();
    if (!point || busy || locating) return;
    setBusy(true);
    try {
      onStateUpdate(await api.submitPickupPin(student.id, {...point, landmark}, state.day));
      setOpen(false);
      setMessage("Sent to the school. Your assigned pickup stop has not changed.");
    } catch (err) {
      setMessage(err.message || "Could not send the suggestion.");
    } finally { setBusy(false); }
  }
  async function withdraw() {
    setBusy(true);
    try {
      onStateUpdate(await api.removePickupPin(student.id, state.day, current.createdAt));
      setOpen(false);
      setMessage("Suggestion withdrawn.");
    } catch (err) {
      setMessage(err.message || "Could not withdraw the suggestion.");
    } finally { setBusy(false); }
  }

  return <section className="panel side-panel" aria-label="Pickup pin suggestion">
    <p className="eyebrow">OPTIONAL</p>
    <h2>Suggest a pickup spot</h2>
    <p className="sub">Your school can review the suggestion. It won’t change your stop or the van’s route. Pending suggestions expire after 7 days.</p>
    {current && <p className="sub"><strong>Pending school review</strong>{current.landmark ? ` · ${current.landmark}` : ""}</p>}
    {!open && <div className="trip-controls">
      <button type="button" className="secondary" onClick={edit} disabled={busy}>{current ? "Edit suggestion" : "Choose a pickup pin"}</button>
      {current && <button type="button" className="text-btn" onClick={withdraw} disabled={busy}>Withdraw suggestion</button>}
    </div>}
    {open && <form className="notice-form" onSubmit={submit}>
      {key && !mapError ? <div>
        <p className="sub">Tap the map to place the suggestion, or enter coordinates below.</p>
        <div className="map" aria-label="Pickup pin map">
          <Suspense fallback={<p>Loading pickup map…</p>}>
            <PinMap apiKey={key} school={center} visibleStops={EMPTY} points={EMPTY}
              marker={point} markerTitle="Suggested pickup spot" onPick={pick} onError={setMapError} />
          </Suspense>
        </div>
      </div> : <p className="sub">Map unavailable. You can still enter coordinates or use device location.</p>}
      <button type="button" className="secondary" onClick={usePhone} disabled={locating || busy}>
        {locating ? "Getting location…" : "Use my location once"}
      </button>
      <p className="sub">Nothing is sent until you choose Send suggestion. You can continue without granting location access.</p>
      <label>Latitude <input type="number" step="any" min="-90" max="90" required value={draft.lat}
        onChange={e => setDraft({...draft, lat: e.target.value})} /></label>
      <label>Longitude <input type="number" step="any" min="-180" max="180" required value={draft.lng}
        onChange={e => setDraft({...draft, lng: e.target.value})} /></label>
      <label>Nearby landmark (optional) <input type="text" maxLength={120} value={landmark}
        placeholder="e.g. Main gate" onChange={e => setLandmark(e.target.value)} /></label>
      <div className="trip-controls">
        <button type="submit" className="primary" disabled={!valid || busy || locating}>Send suggestion</button>
        <button type="button" className="secondary" disabled={busy || locating} onClick={() => {setOpen(false);setMessage("");}}>Cancel</button>
      </div>
    </form>}
    {message && <p className="sub" role="status">{message}</p>}
  </section>;
}
