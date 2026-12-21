import React from "react";
import { usePrefs } from "../hooks/usePreferences.js";
import { Icon } from "./Icon.jsx";

export function Header({
  user,
  activeTripLabel,
  unreadCount,
  onLogout,
  onOpenSettings,
  settingsBtnRef
}) {
  const { t } = usePrefs();
  const roleLabel =
    user?.role === "admin"
      ? t("roleAdmin")
      : user?.role === "driver"
      ? t("roleDriver")
      : t("roleParent");

  return (
    <header className="site-head">
      <div className="head-inner">
        <div className="brand">
          <span className="brand-icon">
            <Icon name="van" size={22} />
          </span>
          <div className="brand-text">
            <span className="brand-name">VanSaathi</span>
            <small>{t("brandSub")}</small>
          </div>
        </div>
        <div className="head-badges">
          {activeTripLabel && (
            <span className="status-chip live">
              <span className="pulse-dot" />
              {activeTripLabel} {t("live")}
            </span>
          )}
          {unreadCount > 0 && (
            <span className="status-chip notice">
              <Icon name="bell" size={14} />
              {t("newBadge", { count: unreadCount })}
            </span>
          )}
          {user && (
            <div className="user-menu">
              <span className="user-pill">
                <strong>{user.name}</strong>
                <small>{roleLabel}</small>
              </span>
              {onOpenSettings && (
                <button
                  ref={settingsBtnRef}
                  type="button"
                  className="settings-btn"
                  onClick={onOpenSettings}
                  aria-label={t("settings")}
                  title={t("settings")}
                >
                  <Icon name="settings" size={17} />
                  <span className="settings-btn-label">{t("settings")}</span>
                </button>
              )}
              <button type="button" className="logout-btn" onClick={onLogout}>
                {t("signOut")}
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
