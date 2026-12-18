import React, { useEffect, useRef } from "react";

let scriptPromise = null;

function loadGoogleMaps(apiKey) {
  if (window.google?.maps) return Promise.resolve(window.google.maps);
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise((resolve, reject) => {
    window.gm_authFailure = () => {
      reject(new Error("Google Maps authentication failed"));
    };
    const script = document.createElement("script");
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}`;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (window.google?.maps) resolve(window.google.maps);
      else reject(new Error("Google Maps SDK unavailable"));
    };
    script.onerror = () => reject(new Error("Failed to load Google Maps script"));
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export function GoogleMapCanvas({ apiKey, school, visibleStops, points, marker, showRoute, onError, onPick, markerTitle = "Van location" }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const layersRef = useRef({ markers: [], polyline: null, vanMarker: null });
  // Equivalent route snapshots need not recreate map layers on each GPS update.
  const routeSignature = JSON.stringify({ school, visibleStops, points, showRoute });
  const markerLat = marker?.lat;
  const markerLng = marker?.lng;
  const hasFramedVan = useRef(false);

  useEffect(() => {
    let cancelled = false;
    loadGoogleMaps(apiKey)
      .then((maps) => {
        if (cancelled || !containerRef.current) return;
        if (!mapRef.current) {
          mapRef.current = new maps.Map(containerRef.current, {
            center: { lat: school.lat, lng: school.lng },
            zoom: 13,
            disableDefaultUI: true,
            zoomControl: true
          });
        }
        const map = mapRef.current;

        for (const m of layersRef.current.markers) m.setMap(null);
        layersRef.current.markers = [];
        if (layersRef.current.polyline) {
          layersRef.current.polyline.setMap(null);
          layersRef.current.polyline = null;
        }
        const bounds = new maps.LatLngBounds();

        const schoolMarker = new maps.Marker({
          position: { lat: school.lat, lng: school.lng },
          map,
          title: school.name,
          label: { text: "S", color: "#fff", fontWeight: "bold" }
        });
        layersRef.current.markers.push(schoolMarker);
        bounds.extend({ lat: school.lat, lng: school.lng });

        for (const stop of visibleStops) {
          if (stop.lat == null || stop.lng == null) continue;
          const m = new maps.Marker({
            position: { lat: stop.lat, lng: stop.lng },
            map,
            title: stop.name
          });
          layersRef.current.markers.push(m);
          bounds.extend({ lat: stop.lat, lng: stop.lng });
        }

        if (showRoute && points.length > 1) {
          const path = points
            .filter((p) => p.lat != null && p.lng != null)
            .map((p) => ({ lat: p.lat, lng: p.lng }));
          if (path.length > 1) {
            layersRef.current.polyline = new maps.Polyline({
              path,
              geodesic: true,
              strokeColor: "#1e6b52",
              strokeOpacity: 0.9,
              strokeWeight: 4,
              map
            });
          }
        }

        if (!bounds.isEmpty()) {
          map.fitBounds(bounds, 48);
        }
      })
      .catch((err) => {
        if (!cancelled) onError?.(err.message);
      });

    return () => {
      cancelled = true;
    };
  }, [apiKey, routeSignature, onError]);

  useEffect(() => {
    let cancelled = false;
    loadGoogleMaps(apiKey).then((maps) => {
      if (cancelled || !mapRef.current) return;
      const layers = layersRef.current;
      if (markerLat == null || markerLng == null) {
        layers.vanMarker?.setMap(null);
        hasFramedVan.current = false;
        return;
      }
      const map = mapRef.current;
      const position = { lat: markerLat, lng: markerLng };
      if (!layers.vanMarker) {
        layers.vanMarker = new maps.Marker({
          title: markerTitle,
          icon: { path: maps.SymbolPath.CIRCLE, scale: 9, fillColor: "#13463c",
            fillOpacity: 1, strokeColor: "#ffffff", strokeWeight: 3 }
        });
      }
      layers.vanMarker.setPosition(position);
      layers.vanMarker.setMap(map);
      if (!hasFramedVan.current) {
        const frame = () => {
          if (cancelled) return;
          const bounds = map.getBounds();
          if (!bounds) return;
          hasFramedVan.current = true;
          if (!bounds.contains(position)) map.panTo(position);
        };
        if (map.getBounds()) frame();
        else maps.event.addListenerOnce(map, "idle", frame);
      }
    }).catch(() => {}); // Map initialization reports errors.
    return () => { cancelled = true; };
  }, [apiKey, routeSignature, markerLat, markerLng, markerTitle]);

  useEffect(() => {
    if (!onPick) return undefined;
    let cancelled = false;
    let listener;
    loadGoogleMaps(apiKey).then(() => {
      if (!cancelled && mapRef.current) {
        listener = mapRef.current.addListener("click", ({ latLng }) => {
          if (latLng) onPick({ lat: latLng.lat(), lng: latLng.lng() });
        });
      }
    }).catch(() => {});
    return () => { cancelled = true; listener?.remove(); };
  }, [apiKey, onPick]);

  return <div ref={containerRef} className="gmap-canvas" aria-label="Google Map trip view" />;
}
