import { NavLink, Outlet } from "react-router-dom";
import { useAuth } from "../auth";

function BrandMark() {
  return (
    <svg className="brand-mark" width="26" height="26" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="4" fill="currentColor" />
      <rect x="6" y="8" width="5" height="16" fill="var(--go-bright)" />
      <rect x="13.5" y="8" width="5" height="16" fill="var(--go-bright)" />
      <rect x="21" y="8" width="5" height="16" fill="none" stroke="var(--nogo-bright)" strokeWidth="1.6" />
    </svg>
  );
}

export function Brand() {
  return (
    <span className="brand">
      <BrandMark />
      <span className="brand-name">Chen-AI</span>
    </span>
  );
}

export function Layout() {
  const { user, logout } = useAuth();
  const linkClass = ({ isActive }: { isActive: boolean }) => (isActive ? "nav-link is-active" : "nav-link");

  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <div className="topbar-inner">
          <NavLink to="/" className="brand-link" aria-label="Chen-AI, tasks">
            <Brand />
          </NavLink>
          <nav className="nav" aria-label="Main">
            <NavLink to="/" end className={linkClass}>
              Tasks
            </NavLink>
            <NavLink to="/spending" className={linkClass}>
              Spending
            </NavLink>
            {user?.role === "admin" && (
              <>
                <NavLink to="/admin/users" className={linkClass}>
                  Users
                </NavLink>
                <NavLink to="/admin/settings" className={linkClass}>
                  Settings
                </NavLink>
              </>
            )}
          </nav>
          <div className="who">
            <span className="who-name" title={user?.role === "admin" ? "Administrator" : "User"}>
              {user?.username}
            </span>
            <button type="button" className="btn btn-small btn-on-dark" onClick={() => void logout()}>
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main id="main" className="main">
        <Outlet />
      </main>
    </div>
  );
}
