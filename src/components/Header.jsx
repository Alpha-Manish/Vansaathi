import React from "react";
import { Icon } from "./Icon.jsx";

export function Header({ user, activeTripLabel, unreadCount, onLogout }) {
  return (
    <header className="site-head">
      <div className="head-inner">
        <div className="brand">
          <span className="brand-icon">
            <Icon name="van" size={22} />
          </span>
          <div className="brand-text">
            <span className="brand-name">VanSaathi</span>
            <small>SCHOOL TRANSPORT PLATFORM</small>
          </div>
        </div>
        <div className="head-badges">
          {activeTripLabel && (
            <span className="status-chip live">
              <span className="pulse-dot" />
              {activeTripLabel} live
            </span>
          )}
          {unreadCount > 0 && (
            <span className="status-chip notice">
              <Icon name="bell" size={14} />
              {unreadCount} new
            </span>
          )}
          {user && (
            <div className="user-menu">
              <span className="user-pill">
                <strong>{user.name}</strong>
                <small>{user.role}</small>
              </span>
              <button type="button" className="logout-btn" onClick={onLogout}>
                Sign out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
