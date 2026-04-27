import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import { useEffect, useMemo, useState } from "react";
import type { User } from "firebase/auth";
import { logout, readWebConfig, watchAuth, type FirebaseWebConfig } from "./lib/firebase";
import { SessionProvider, useSession } from "./SessionContext";
import LoginPage from "./pages/LoginPage";
import ChatPage from "./pages/ChatPage";
import UsagePage from "./pages/UsagePage";
import AdminPage from "./pages/AdminPage";

function AuthedChrome({ cfg, user }: { cfg: FirebaseWebConfig; user: User }) {
  const { session, loading, error } = useSession();
  const role = session?.me.role;

  return (
    <>
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" />
          <span>Gemini Lab Chat</span>
        </div>
        <div className="row" style={{ gap: 14 }}>
          <nav className="nav">
            <NavLink end to="/">
              Chat
            </NavLink>
            <NavLink to="/usage">Usage</NavLink>
            {!loading && role === "admin" ? <NavLink to="/admin">Admin</NavLink> : null}
          </nav>
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <span
              className="muted"
              style={{
                maxWidth: 220,
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {user.email}
            </span>
            <button className="btn" type="button" onClick={() => void logout(cfg)}>
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main className="layout-main">
        {loading ? (
          <div className="muted">Loading…</div>
        ) : error || !session ? (
          <div className="card">
            <p style={{ color: "var(--danger)" }}>Could not load session: {error ?? "unknown"}</p>
          </div>
        ) : (
          <Routes>
            <Route path="/" element={<ChatPage cfg={cfg} user={user} />} />
            <Route path="/usage" element={<UsagePage cfg={cfg} user={user} />} />
            <Route path="/admin" element={<AdminPage cfg={cfg} user={user} />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        )}
      </main>
    </>
  );
}

export default function App() {
  const cfg = useMemo(() => readWebConfig(), []);
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!cfg) {
      setReady(true);
      return;
    }
    return watchAuth(cfg, (u) => {
      setUser(u);
      setReady(true);
    });
  }, [cfg]);

  if (!cfg) {
    return (
      <div className="shell">
        <div className="layout-main">
          <div className="card">
            <h1 className="h1">Missing Firebase (client)</h1>
            <p className="muted">
              Add <code>VITE_FIREBASE_*</code> to <code>.env</code> at the repo root (see <code>.env.example</code>),
              then run <code>npm run build</code>.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="shell">
        <div className="layout-main">
          <div className="muted">Starting…</div>
        </div>
      </div>
    );
  }

  return (
    <div className="shell">
      {!user ? (
        <>
          <header className="topbar">
            <div className="brand">
              <span className="brand-mark" />
              <span>Gemini Lab Chat</span>
            </div>
            <span className="muted">Sign in to continue</span>
          </header>
          <main className="layout-main">
            <Routes>
              <Route
                path="/login"
                element={user ? <Navigate to="/" replace /> : <LoginPage cfg={cfg} />}
              />
              <Route path="*" element={<Navigate to="/login" replace />} />
            </Routes>
          </main>
        </>
      ) : (
        <SessionProvider user={user}>
          <AuthedChrome cfg={cfg} user={user} />
        </SessionProvider>
      )}
    </div>
  );
}
