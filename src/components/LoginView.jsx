import React, { useState } from "react";
import { Icon } from "./Icon.jsx";

const DEMO_ACCOUNTS = [
  {
    label: "Family Member",
    sub: "Ananya Mehta · Tara & Kabir",
    email: "mehta@vansaathi.demo",
    icon: "person"
  },
  {
    label: "Van Driver",
    sub: "Ramesh Verma · Van VS-01",
    email: "driver@vansaathi.demo",
    icon: "van"
  },
  {
    label: "School Admin",
    sub: "Priya Nair · Fleet Manager",
    email: "admin@vansaathi.demo",
    icon: "school"
  }
];

export function LoginView({ onLogin, serverError }) {
  const [email, setEmail] = useState("mehta@vansaathi.demo");
  const [password, setPassword] = useState("vansaathi123");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      await onLogin(email, password);
    } catch (err) {
      setError(err.message || "Unable to sign in");
    } finally {
      setSubmitting(false);
    }
  }

  async function quickLogin(demoEmail) {
    setEmail(demoEmail);
    setPassword("vansaathi123");
    setError("");
    setSubmitting(true);
    try {
      await onLogin(demoEmail, "vansaathi123");
    } catch (err) {
      setError(err.message || "Unable to sign in");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="login-shell">
      <div className="login-hero">
        <span className="brand-icon lg">
          <Icon name="van" size={28} />
        </span>
        <p className="eyebrow">
          <span /> VANSAATHI FLEET PLATFORM
        </p>
        <h1>School transport, synchronized in real time.</h1>
        <p className="sub">
          Secure role-based portals for families, van drivers, and school transport coordinators.
        </p>
      </div>

      <div className="panel login-card">
        <h2>Sign in to your portal</h2>
        <p className="sub">Use your school-issued credentials or pick a demo account below.</p>

        {(error || serverError) && (
          <div className="error-banner" role="alert">
            <Icon name="alert" size={16} />
            <span>{error || serverError}</span>
          </div>
        )}

        <form className="login-form" onSubmit={handleSubmit}>
          <label className="field-label" htmlFor="login-email">
            Email address
          </label>
          <input
            id="login-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@school.edu"
          />

          <label className="field-label" htmlFor="login-password">
            Password
          </label>
          <input
            id="login-password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />

          <button className="primary" type="submit" disabled={submitting}>
            <span>{submitting ? "Signing in..." : "Sign in"}</span>
            <Icon name="arrow" size={18} />
          </button>
        </form>

        <div className="demo-divider">
          <span>Quick demo sign-in</span>
        </div>

        <div className="demo-accounts">
          {DEMO_ACCOUNTS.map((acc) => (
            <button
              key={acc.email}
              type="button"
              className="demo-account-btn"
              disabled={submitting}
              onClick={() => quickLogin(acc.email)}
            >
              <span className="mini-avatar">
                <Icon name={acc.icon} size={15} />
              </span>
              <span className="demo-account-text">
                <strong>{acc.label}</strong>
                <small>{acc.sub}</small>
              </span>
              <Icon name="arrow" size={15} />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
