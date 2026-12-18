import React from "react";

const icons = {
  van: "M2 16V7a2 2 0 0 1 2-2h10v11M14 8h4l4 4v4h-2M2 16h2m4 0h8M4 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0m12 0a2 2 0 1 0 4 0 2 2 0 1 0-4 0M5 8h3m2 0h2",
  pin: "M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0zM12 8a2 2 0 1 0 0 4 2 2 0 1 0 0-4",
  person: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m12-13a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  chat: "M21 11.5a7.5 7.5 0 0 1-7.5 7.5H4l1.5-4a7.5 7.5 0 0 1 6-11h2a7.5 7.5 0 0 1 7.5 7.5zM9 11h6",
  check: "m5 12 5 5 9-10",
  clock: "M12 6v6l4 2m6-2a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
  sun: "M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2m-2 5a5 5 0 1 1-10 0 5 5 0 0 1 10 0",
  route: "M7 18h10a4 4 0 0 0 0-8H7a3 3 0 0 1 0-6h5M5 16a2 2 0 1 0 0 4 2 2 0 1 0 0-4M14 2a2 2 0 1 0 0 4 2 2 0 1 0 0-4",
  lock: "M6 11h12a2 2 0 0 1 2 2v7H4v-7a2 2 0 0 1 2-2zm2 0V7a4 4 0 0 1 8 0v4m-4 4v2",
  arrow: "M5 12h14m-6-6 6 6-6 6",
  bell: "M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0",
  refresh: "M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5",
  school: "M3 21h18M5 21V9l7-4 7 4v12M9 21v-6h6v6M10 11h4",
  x: "M18 6 6 18M6 6l12 12",
  alert: "M12 9v4m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z",
  play: "M6 4l14 8-14 8V4z",
  stop: "M6 6h12v12H6z"
};

export function Icon({ name, size = 18, className = "" }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d={icons[name]} />
    </svg>
  );
}
