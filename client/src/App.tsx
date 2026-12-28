import { useEffect, useState } from 'react';
import { BrowserRouter, Link, NavLink, Route, Routes } from 'react-router-dom';
import { api, ApiError, type Me, setUnauthorizedHandler } from './api';
import { ErrorMessage, Spinner } from './components/ui';
import { HistoryDetailPage, HistoryPage } from './pages/HistoryPage';
import { LoginPage } from './pages/LoginPage';
import { PullPage } from './pages/PullPage';
import { PullsPage } from './pages/PullsPage';
import { ReposPage } from './pages/ReposPage';

type AuthState = { status: 'loading' } | { status: 'signed-out' } | { status: 'signed-in'; me: Me } | { status: 'error'; error: Error };

export function App() {
  const [auth, setAuth] = useState<AuthState>({ status: 'loading' });
  const [loginError] = useState(() => new URLSearchParams(window.location.search).get('login_error'));

  useEffect(() => {
    setUnauthorizedHandler(() => setAuth({ status: 'signed-out' }));
    // Remove ?login_error=… from the address bar after reading it.
    if (loginError) window.history.replaceState(null, '', window.location.pathname);
    api
      .me()
      .then((me) => setAuth({ status: 'signed-in', me }))
      .catch((e: Error) => setAuth(e instanceof ApiError && e.status === 401 ? { status: 'signed-out' } : { status: 'error', error: e }));
  }, [loginError]);

  async function logout() {
    await api.logout().catch(() => undefined);
    setAuth({ status: 'signed-out' });
    window.history.replaceState(null, '', '/');
  }

  if (auth.status === 'loading') return <Spinner />;
  if (auth.status === 'error') return <ErrorMessage error={auth.error} onRetry={() => window.location.reload()} />;
  if (auth.status === 'signed-out') return <LoginPage loginError={loginError} />;

  return (
    <BrowserRouter>
      <header className="topbar">
        <Link to="/" className="brand">
          PR Explainer
        </Link>
        <nav>
          <NavLink to="/" end>
            Repositories
          </NavLink>
          <NavLink to="/history">History</NavLink>
        </nav>
        <div className="user">
          {auth.me.avatarUrl && <img src={auth.me.avatarUrl} alt="" width={28} height={28} />}
          <span>{auth.me.login}</span>
          <button className="btn btn-small btn-secondary" onClick={logout}>
            Sign out
          </button>
        </div>
      </header>
      <Routes>
        <Route path="/" element={<ReposPage />} />
        <Route path="/repos/:owner/:repo" element={<PullsPage />} />
        <Route path="/repos/:owner/:repo/pulls/:number" element={<PullPage />} />
        <Route path="/history" element={<HistoryPage />} />
        <Route path="/history/:id" element={<HistoryDetailPage />} />
        <Route
          path="*"
          element={
            <main className="page">
              <h1>Page not found</h1>
              <Link to="/">Go home</Link>
            </main>
          }
        />
      </Routes>
    </BrowserRouter>
  );
}
