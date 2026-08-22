import React, { useState } from 'react';
import { useNavigate, Navigate } from 'react-router-dom';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { Field, ChoiceRow, Banner } from '../components/ui.jsx';
import ProfileFields, { emptyProfile, validateProfileClient } from '../components/ProfileFields.jsx';

export default function AdopterAuth() {
  const { role, signIn } = useSession();
  const nav = useNavigate();
  const [mode, setMode] = useState('signup');

  if (role === 'adopter') return <Navigate to="/browse" replace />;
  if (role === 'shelter') return <Navigate to="/shelter" replace />;

  return (
    <div className="page narrow">
      <div className="row" style={{ marginBottom: '1rem' }}>
        <button className={`choice ${mode === 'signup' ? 'on' : ''}`} onClick={() => setMode('signup')}>Create account</button>
        <button className={`choice ${mode === 'login' ? 'on' : ''}`} onClick={() => setMode('login')}>Sign in</button>
      </div>
      {mode === 'signup'
        ? <SignupWizard onDone={(res) => { signIn(res); nav('/browse'); }} />
        : <LoginForm onDone={(res) => { signIn(res); nav('/browse'); }} />}
    </div>
  );
}

function LoginForm({ onDone }) {
  const [email, setEmail] = useState('tkriish@gmail.com');
  const [password, setPassword] = useState('demo1234');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError(''); setBusy(true);
    try {
      onDone(await api.adopterLogin({ email, password }));
    } catch (err) {
      setError(err.message);
    } finally { setBusy(false); }
  }

  return (
    <form className="card" onSubmit={submit}>
      <h2>Welcome back</h2>
      {error && <div style={{ marginBottom: '.8rem' }}><Banner tone="bad">{error}</Banner></div>}
      <Field label="Email">
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
      </Field>
      <Field label="Password">
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
      </Field>
      <button className="btn primary block" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      <p className="faint" style={{ marginTop: '.7rem', marginBottom: 0 }}>
        Demo account is pre-filled. Priya lives in a 3rd-floor apartment with a cat — which is what makes her matches interesting.
      </p>
    </form>
  );
}

const STEPS = ['Account', 'Your home', 'Your household'];

function SignupWizard({ onDone }) {
  const [step, setStep] = useState(0);
  const [form, setForm] = useState({ name: '', email: '', password: '', ...emptyProfile() });
  const [errors, setErrors] = useState({});
  const [topError, setTopError] = useState('');
  const [busy, setBusy] = useState(false);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  function validateStep(index) {
    const e = {};
    if (index === 0) {
      if (!form.name.trim()) e.name = 'Tell us your name.';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) e.email = 'Enter a valid email address.';
      if (form.password.length < 8) e.password = 'Use at least 8 characters.';
    }
    if (index === 1) {
      if (!['house', 'apartment'].includes(form.housing)) e.housing = 'Choose house or apartment.';
      if (form.housing === 'apartment' && (form.floor === '' || Number.isNaN(Number(form.floor)))) e.floor = 'Enter your floor number (0 for ground).';
      const h = Number(form.hours_away);
      if (form.hours_away === '' || !Number.isFinite(h) || h < 0 || h > 24) e.hours_away = 'Enter hours away between 0 and 24.';
    }
    if (index === 2) {
      Object.assign(e, validateProfileClient(form));
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  function next() {
    setTopError('');
    if (validateStep(step)) setStep((s) => Math.min(s + 1, STEPS.length - 1));
  }

  async function submit(e) {
    e.preventDefault();
    setTopError('');
    // Guard against a submit arriving before the last step. The browser can
    // deliver one if a button's type changes mid-click, and creating the
    // account early would silently save default household answers.
    if (step !== STEPS.length - 1) return;
    if (!validateStep(2)) return;
    setBusy(true);
    try {
      const payload = {
        ...form,
        floor: form.housing === 'apartment' ? Number(form.floor) : null,
        hours_away: Number(form.hours_away),
        kids: form.has_kids ? form.kids.filter((k) => k.age !== '').map((k) => ({ age: Number(k.age) })) : [],
      };
      onDone(await api.adopterSignup(payload));
    } catch (err) {
      setErrors(err.fields || {});
      setTopError(err.message);
      // Send the user back to the step that owns the first failing field.
      const f = err.fields || {};
      if (f.name || f.email || f.password) setStep(0);
      else if (f.housing || f.floor || f.hours_away) setStep(1);
    } finally { setBusy(false); }
  }

  return (
    <form className="card" onSubmit={submit}>
      <div className="stepdots">
        {STEPS.map((_, i) => <span key={i} className={`stepdot ${i <= step ? 'on' : ''}`} />)}
      </div>
      <div className="spread" style={{ marginBottom: '.8rem' }}>
        <h2 style={{ margin: 0 }}>{STEPS[step]}</h2>
        <span className="faint">Step {step + 1} of {STEPS.length}</span>
      </div>

      {topError && <div style={{ marginBottom: '.8rem' }}><Banner tone="bad">{topError}</Banner></div>}

      {step === 0 && (
        <>
          <Field label="Your name" error={errors.name}>
            <input type="text" className={errors.name ? 'invalid' : ''} value={form.name}
              onChange={(e) => set({ name: e.target.value })} autoComplete="name" />
          </Field>
          <Field label="Email" error={errors.email}>
            <input type="email" className={errors.email ? 'invalid' : ''} value={form.email}
              onChange={(e) => set({ email: e.target.value })} autoComplete="email" />
          </Field>
          <Field label="Password" hint="At least 8 characters." error={errors.password}>
            <input type="password" className={errors.password ? 'invalid' : ''} value={form.password}
              onChange={(e) => set({ password: e.target.value })} autoComplete="new-password" />
          </Field>
        </>
      )}

      {step === 1 && (
        <>
          <Field label="Do you live in a house or an apartment?" error={errors.housing}>
            <ChoiceRow name="housing" value={form.housing} onChange={(v) => set({ housing: v })}
              options={[{ value: 'house', label: 'House' }, { value: 'apartment', label: 'Apartment' }]} />
          </Field>

          {form.housing === 'apartment' && (
            <Field label="Which floor?" hint="0 for ground floor." error={errors.floor}>
              <input type="number" min="0" max="100" className={errors.floor ? 'invalid' : ''}
                value={form.floor} onChange={(e) => set({ floor: e.target.value })} />
            </Field>
          )}

          <Field>
            <label className="check">
              <input type="checkbox" checked={form.yard} onChange={(e) => set({ yard: e.target.checked })} />
              I have access to a private yard or garden
            </label>
          </Field>

          <Field label="Hours away from home on a typical day" hint="Be honest — this is one of the biggest predictors of a return."
            error={errors.hours_away}>
            <input type="number" min="0" max="24" step="1" className={errors.hours_away ? 'invalid' : ''}
              value={form.hours_away} onChange={(e) => set({ hours_away: e.target.value })} />
          </Field>
        </>
      )}

      {step === 2 && <ProfileFields form={form} set={set} errors={errors} />}

      <div className="row" style={{ marginTop: '1rem' }}>
        {step > 0 && <button type="button" className="btn" onClick={() => setStep((s) => s - 1)}>Back</button>}
        <div className="grow" />
        {/* Distinct keys matter: without them React reuses one DOM node for
            both buttons, so advancing a step would flip type="button" to
            type="submit" mid-click and the browser would submit the form. */}
        {step < STEPS.length - 1
          ? <button key="next" type="button" className="btn primary" onClick={next}>Continue</button>
          : <button key="create" type="submit" className="btn primary" disabled={busy}>{busy ? 'Creating…' : 'Create account'}</button>}
      </div>
    </form>
  );
}
