import React from "react";
import { Icon } from "./Icon.jsx";

export function Toast({ message, onDismiss }) {
  if (!message) return null;
  return (
    <div className="toast" role="status" aria-live="polite">
      <Icon name="check" size={16} />
      <span>{message}</span>
      <button type="button" className="toast-close" onClick={onDismiss} aria-label="Dismiss notification">
        <Icon name="x" size={14} />
      </button>
    </div>
  );
}

export function ResetModal({ open, onCancel, onConfirm }) {
  if (!open) return null;
  return (
    <div className="modal-backdrop" role="presentation" onClick={onCancel}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="reset-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-icon">
          <Icon name="refresh" size={20} />
        </div>
        <h3 id="reset-modal-title">Reset demo data?</h3>
        <p>
          This will clear all saved skip notices, driver acknowledgments, and active or completed trip progress for today.
        </p>
        <div className="modal-actions">
          <button type="button" className="btn-ghost" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="primary" onClick={onConfirm}>
            Reset demo
          </button>
        </div>
      </div>
    </div>
  );
}
