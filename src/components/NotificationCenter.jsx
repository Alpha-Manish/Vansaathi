import React, { useEffect, useRef } from "react";
import { usePrefs } from "../hooks/usePreferences.js";
import { Icon } from "./Icon.jsx";

export function NotificationCenter({
  open,
  notifications,
  unreadCount,
  onClose,
  onMarkRead,
  onMarkAllRead,
  returnFocusRef
}) {
  const { t, intlLocale } = usePrefs();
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

  if (!open) return null;

  return (
    <div className="modal-backdrop settings-backdrop" role="presentation" onClick={onClose}>
      <div
        className="settings-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="notif-dialog-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="settings-head">
          <div>
            <h2 id="notif-dialog-title">
              {t("notifications")} {unreadCount > 0 ? `(${unreadCount})` : ""}
            </h2>
            {unreadCount > 0 && (
              <button type="button" className="text-btn" onClick={onMarkAllRead}>
                {t("markAllRead")}
              </button>
            )}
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
          {notifications.length === 0 ? (
            <div className="empty-state">
              <Icon name="bell" size={22} />
              <p>{t("noNotifications")}</p>
            </div>
          ) : (
            <ul className="updates">
              {notifications.map((n) => {
                const msg = t(`notif_${n.eventType}`, {
                  studentName: n.params?.studentName || "",
                  vanCode: n.params?.vanCode || "",
                  reason: n.params?.reason || ""
                });
                const isUnread = n.readAt == null;
                return (
                  <li key={n.id} className={isUnread ? "unread" : ""}>
                    <div>
                      <strong>{msg}</strong>
                      <small>
                        {new Intl.DateTimeFormat(intlLocale, {
                          month: "short",
                          day: "numeric",
                          hour: "numeric",
                          minute: "2-digit"
                        }).format(n.createdAt)}
                        {n.params?.note ? ` · ${n.params.note}` : ""}
                      </small>
                    </div>
                    {isUnread && (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => onMarkRead(n.id)}
                      >
                        {t("markAsRead")}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
