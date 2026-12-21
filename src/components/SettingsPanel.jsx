import React, { useEffect, useRef } from "react";
import { LOCALES } from "../i18n/translations.js";
import { usePrefs } from "../hooks/usePreferences.js";
import { Icon } from "./Icon.jsx";

export function SettingsPanel({ open, user, onClose, onLogout, returnFocusRef }) {
  const { prefs, setPref, t } = usePrefs();
  const closeBtnRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    closeBtnRef.current?.focus();

    function onKeyDown(e) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      returnFocusRef?.current?.focus();
    };
  }, [open, onClose, returnFocusRef]);

  if (!open || !user) return null;

  const roleLabel =
    user.role === "admin"
      ? t("roleAdmin")
      : user.role === "driver"
      ? t("roleDriver")
      : t("roleParent");

  const helpItems =
    user.role === "admin"
      ? [t("helpAdmin1"), t("helpAdmin2"), t("helpAdmin3")]
      : user.role === "driver"
      ? [t("helpDriver1"), t("helpDriver2"), t("helpDriver3")]
      : [t("helpParent1"), t("helpParent2"), t("helpParent3")];

  return (
    <div className="modal-backdrop settings-backdrop" role="presentation" onClick={onClose}>
      <div
        className="settings-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-dialog-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="settings-head">
          <div>
            <h2 id="settings-dialog-title">{t("settingsTitle")}</h2>
            <p className="sub">{t("settingsSub")}</p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="icon-close-btn"
            onClick={onClose}
            aria-label={t("close")}
          >
            <Icon name="x" size={18} />
          </button>
        </div>

        <div className="settings-body">
          {/* 1. Language */}
          <section className="settings-section">
            <h3>{t("tabLanguage")}</h3>
            <p className="sub">{t("languageDesc")}</p>
            <div className="settings-seg" role="group" aria-label={t("tabLanguage")}>
              {Object.entries(LOCALES).map(([code, meta]) => (
                <button
                  key={code}
                  type="button"
                  aria-pressed={prefs.lang === code}
                  onClick={() => setPref("lang", code)}
                >
                  {meta.label}
                </button>
              ))}
            </div>
          </section>

          {/* 2. Appearance */}
          <section className="settings-section">
            <h3>{t("tabAppearance")}</h3>
            <div className="settings-seg" role="group" aria-label={t("tabAppearance")}>
              {["system", "light", "dark"].map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={prefs.theme === mode}
                  onClick={() => setPref("theme", mode)}
                >
                  {mode === "system"
                    ? t("themeSystem")
                    : mode === "light"
                    ? t("themeLight")
                    : t("themeDark")}
                </button>
              ))}
            </div>

            <label className="settings-toggle">
              <span>
                <strong>{t("reduceMotion")}</strong>
                <small>{t("reduceMotionDesc")}</small>
              </span>
              <input
                type="checkbox"
                checked={prefs.reduceMotion}
                onChange={(e) => setPref("reduceMotion", e.target.checked)}
              />
            </label>
          </section>

          {/* 3. My account (read-only) */}
          <section className="settings-section">
            <h3>{t("tabAccount")}</h3>
            <dl className="account-meta">
              <div>
                <dt>{t("accountName")}</dt>
                <dd>{user.name}</dd>
              </div>
              <div>
                <dt>{t("accountEmail")}</dt>
                <dd>{user.email}</dd>
              </div>
              <div>
                <dt>{t("accountRole")}</dt>
                <dd>{roleLabel}</dd>
              </div>
            </dl>
            <button
              type="button"
              className="btn-ghost settings-logout-btn"
              onClick={() => {
                onClose();
                onLogout();
              }}
            >
              {t("signOut")}
            </button>
          </section>

          {/* 4. Location & privacy */}
          <section className="settings-section">
            <h3>{t("tabPrivacy")}</h3>
            <div className="privacy-card">
              <strong>{t("privacyDriverTitle")}</strong>
              <p>{t("privacyDriverBody")}</p>
            </div>
            <div className="privacy-card">
              <strong>{t("privacyFamilyTitle")}</strong>
              <p>{t("privacyFamilyBody")}</p>
            </div>
            <p className="sub">{t("privacySettingsNote")}</p>
          </section>

          {/* 5. Role-specific Help */}
          <section className="settings-section">
            <h3>{t("tabHelp")}</h3>
            <ul className="help-list">
              {helpItems.map((tip) => (
                <li key={tip}>{tip}</li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
