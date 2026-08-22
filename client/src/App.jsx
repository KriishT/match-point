import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { BrowserRouter, Routes, Route, Link, NavLink, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { api, auth } from './api.js';
import { Loading } from './components/ui.jsx';

import Landing from './pages/Landing.jsx';
import AdopterAuth from './pages/AdopterAuth.jsx';
import Deck from './pages/Deck.jsx';
import DogChat from './pages/DogChat.jsx';
import MyRequests from './pages/MyRequests.jsx';
import AdopterProfile from './pages/AdopterProfile.jsx';
import ShelterLogin from './pages/ShelterLogin.jsx';
import ShelterDashboard from './pages/ShelterDashboard.jsx';
import ShelterDogReview from './pages/ShelterDogReview.jsx';
import ShelterQueue from './pages/ShelterQueue.jsx';

const SessionContext = createContext(null);
export const useSession = () => useContext(SessionContext);

function AppHeader({ deckCount }) {
  const { role, profile, shelter, signOut } = useSession();
  const firstName = profile?.name ? profile.name.split(' ')[0] : null;

  let greeting = null;
  if (role === 'adopter' && firstName) {
    const n = typeof deckCount === 'number' ? deckCount : null;
    greeting = n == null
      ? `Hey ${firstName}`
      : `Hey ${firstName} — ${n} pup${n === 1 ? '' : 's'} waiting`;
  } else if (role === 'shelter' && shelter?.name) {
    greeting = shelter.name;
  }

  return (
    <header className="app-header">
      <div className="app-header-inner">
        <div className="brand-block">
          <Link to="/" className="brand">
            <span className="brand-mark" aria-hidden="true">🐾</span>
            Match Point
          </Link>
          {greeting && <p className="app-greeting">{greeting}</p>}
        </div>
        <nav className="top-nav" aria-label="Main">
          {role === 'adopter' && (
            <>
              <NavLink to="/browse" className={({ isActive }) => `navlink ${isActive ? 'active' : ''}`}>Browse</NavLink>
              <NavLink to="/requests" className={({ isActive }) => `navlink ${isActive ? 'active' : ''}`}>My requests</NavLink>
              <NavLink to="/profile" className={({ isActive }) => `navlink ${isActive ? 'active' : ''}`}>Profile</NavLink>
            </>
          )}
          {role === 'shelter' && (
            <>
              <NavLink to="/shelter" end className={({ isActive }) => `navlink ${isActive ? 'active' : ''}`}>Dogs</NavLink>
              <NavLink to="/shelter/queue" className={({ isActive }) => `navlink ${isActive ? 'active' : ''}`}>Requests</NavLink>
            </>
          )}
          {!role && (
            <>
              <NavLink to="/adopter" className={({ isActive }) => `navlink ${isActive ? 'active' : ''}`}>Adopters</NavLink>
              <NavLink to="/shelter/login" className={({ isActive }) => `navlink ${isActive ? 'active' : ''}`}>Shelter staff</NavLink>
            </>
          )}
          {role && (
            <button type="button" className="btn ghost sm" onClick={signOut}>Sign out</button>
          )}
        </nav>
      </div>
    </header>
  );
}

function RequireRole({ role, children }) {
  const session = useSession();
  if (session.loading) return <Loading label="Checking your session" />;
  if (session.role !== role) {
    return <Navigate to={role === 'shelter' ? '/shelter/login' : '/adopter'} replace />;
  }
  return children;
}

function SessionProvider({ children }) {
  const [state, setState] = useState({ loading: true, role: null, profile: null, shelter: null });

  const refresh = useCallback(async () => {
    if (!auth.token) { setState({ loading: false, role: null, profile: null, shelter: null }); return; }
    try {
      const me = await api.me();
      setState({ loading: false, role: me.role, profile: me.profile || null, shelter: me.shelter || null });
    } catch {
      auth.clear();
      setState({ loading: false, role: null, profile: null, shelter: null });
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const signIn = useCallback((res) => {
    auth.set({ token: res.token, role: res.role });
    setState({ loading: false, role: res.role, profile: res.profile || null, shelter: res.shelter || null });
  }, []);

  const signOut = useCallback(async () => {
    try { await api.logout(); } catch { /* token may already be dead */ }
    auth.clear();
    setState({ loading: false, role: null, profile: null, shelter: null });
    window.location.assign('/');
  }, []);

  const value = { ...state, refresh, signIn, signOut, setProfile: (p) => setState((s) => ({ ...s, profile: p })) };
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

function Shell() {
  const { loading, role } = useSession();
  const location = useLocation();
  const [deckCount, setDeckCount] = useState(null);

  useEffect(() => {
    if (role !== 'adopter') { setDeckCount(null); return; }
    let cancelled = false;
    api.deck().then((d) => {
      if (!cancelled) setDeckCount((d.cards || []).length);
    }).catch(() => {
      if (!cancelled) setDeckCount(null);
    });
    return () => { cancelled = true; };
  }, [role, location.pathname]);

  return (
    <div className="app">
      <AppHeader deckCount={deckCount} />
      <div className="app-body">
        {loading ? <Loading label="Starting up" /> : (
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/adopter" element={<AdopterAuth />} />
            <Route path="/browse" element={<RequireRole role="adopter"><Deck /></RequireRole>} />
            <Route path="/dog/:dogId" element={<RequireRole role="adopter"><DogChat /></RequireRole>} />
            <Route path="/requests" element={<RequireRole role="adopter"><MyRequests /></RequireRole>} />
            <Route path="/profile" element={<RequireRole role="adopter"><AdopterProfile /></RequireRole>} />
            <Route path="/shelter/login" element={<ShelterLogin />} />
            <Route path="/shelter" element={<RequireRole role="shelter"><ShelterDashboard /></RequireRole>} />
            <Route path="/shelter/dog/:dogId" element={<RequireRole role="shelter"><ShelterDogReview /></RequireRole>} />
            <Route path="/shelter/queue" element={<RequireRole role="shelter"><ShelterQueue /></RequireRole>} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        )}
      </div>
    </div>
  );
}

function NotFound() {
  const nav = useNavigate();
  return (
    <div className="page narrow">
      <div className="empty">
        <span className="glyph">?</span>
        <h3>That page does not exist</h3>
        <button className="btn primary" style={{ marginTop: '1rem' }} onClick={() => nav('/')}>Back to start</button>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <SessionProvider><Shell /></SessionProvider>
    </BrowserRouter>
  );
}
