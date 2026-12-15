import { useState } from "react";
import type { FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { ApiFailure, errorMessage } from "../api";
import { useAuth } from "../auth";
import { Glyph } from "../components/Glyph";
import { Brand } from "../components/Layout";
import { Loading } from "../components/States";

function loginError(error: unknown): string {
  if (error instanceof ApiFailure) {
    if (error.status === 401) return "That username and password do not match. Check both and try again.";
    if (error.status === 429) return "Too many tries. Wait a minute, then sign in again.";
  }
  return errorMessage(error);
}

export function LoginPage() {
  const { user, loading, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const from = (location.state as { from?: string } | null)?.from;
  const target = from && from.startsWith("/") && !from.startsWith("/login") ? from : "/";

  if (loading) {
    return (
      <div className="boot">
        <Loading label="Checking your session" />
      </div>
    );
  }
  if (user) return <Navigate to={target} replace />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      // Pasted passwords often carry a stray space or line break.
      await login(username.trim(), password.trim());
      navigate(target, { replace: true });
    } catch (failure) {
      setError(loginError(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <section className="login-bench" aria-hidden="true">
        <div className="login-bench-inner">
          <p className="login-kicker">Test bench for Realm tasks</p>
          <p className="login-thesis">Find the faults before the reviewer does.</p>
          <div className="login-rig">
            <div className="dim dim-on-dark">
              <span className="dim-label">Realm's ladder, weakest model to strongest</span>
            </div>
            <div className="login-slots">
              {Array.from({ length: 8 }, (_, index) => (
                <span key={index} className="login-slot" style={{ animationDelay: `${index * 70}ms` }} />
              ))}
            </div>
            <div className="login-checks">
              <span>The solution must score 1</span>
              <span>Doing nothing must score 0</span>
            </div>
          </div>
        </div>
      </section>

      <main className="login-form-side">
        <form className="login-form" onSubmit={submit} noValidate>
          <Brand />
          <h1 className="h1">Sign in</h1>

          <div className="field">
            <label htmlFor="username">Username</label>
            <input
              id="username"
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              autoFocus
              required
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
          </div>

          <div className="field">
            <div className="field-top">
              <label htmlFor="password">Password</label>
              <button type="button" className="btn-link" aria-pressed={show} onClick={() => setShow(!show)}>
                {show ? "Hide" : "Show"}
              </button>
            </div>
            <input
              id="password"
              name="password"
              className="input-mono"
              type={show ? "text" : "password"}
              autoComplete="current-password"
              spellCheck={false}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <p className="hint">Paste the 24 character password you were given.</p>
          </div>

          {error && (
            <div className="note note-error" role="alert">
              <Glyph name="bang" />
              <p>{error}</p>
            </div>
          )}

          <button type="submit" className="btn btn-primary btn-wide" disabled={busy || !username.trim() || !password}>
            {busy ? "Signing in" : "Sign in"}
          </button>

          <p className="login-foot">Accounts are issued by the administrator. Ask them for one.</p>
        </form>
      </main>
    </div>
  );
}
