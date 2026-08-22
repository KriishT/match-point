import React, { useState } from 'react';
import { useNavigate, Navigate } from 'react-router-dom';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { Field, Banner } from '../components/ui.jsx';

export default function ShelterLogin() {
  const { role, signIn } = useSession();
  const nav = useNavigate();
  const [email, setEmail] = useState('kriish2205@gmail.com');
  const [password, setPassword] = useState('petzen2026');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (role === 'shelter') return <Navigate to="/shelter" replace />;
  if (role === 'adopter') return <Navigate to="/browse" replace />;

  async function submit(e) {
    e.preventDefault();
    setError(''); setBusy(true);
    try {
      signIn(await api.shelterLogin({ email, password }));
      nav('/shelter');
    } catch (err) {
      setError(err.message);
    } finally { setBusy(false); }
  }

  return (
    <div className="page narrow">
      <form className="card" onSubmit={submit} style={{ marginTop: '1.5rem' }}>
        <h1>Shelter staff</h1>
        <p className="muted small">One login per shelter, not per dog.</p>
        {error && <div style={{ margin: '.8rem 0' }}><Banner tone="bad">{error}</Banner></div>}
        <Field label="Shelter email">
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required />
        </Field>
        <Field label="Password">
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </Field>
        <button className="btn primary block" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  );
}
