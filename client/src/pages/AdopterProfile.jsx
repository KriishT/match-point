import React, { useState } from 'react';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { Field, ChoiceRow, Banner } from '../components/ui.jsx';
import ProfileFields, { validateProfileClient } from '../components/ProfileFields.jsx';

export default function AdopterProfile() {
  const { profile, setProfile } = useSession();
  const [form, setForm] = useState({
    ...profile,
    floor: profile?.floor ?? '',
    hours_away: profile?.hours_away ?? '',
    pets: profile?.pets || [],
    kids: profile?.kids || [],
  });
  const [errors, setErrors] = useState({});
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const set = (patch) => { setForm((f) => ({ ...f, ...patch })); setStatus(''); };

  async function save(e) {
    e.preventDefault();
    setError(''); setStatus('');

    const e2 = validateProfileClient(form);
    if (form.housing === 'apartment' && (form.floor === '' || Number.isNaN(Number(form.floor)))) e2.floor = 'Enter your floor number.';
    const h = Number(form.hours_away);
    if (form.hours_away === '' || !Number.isFinite(h) || h < 0 || h > 24) e2.hours_away = 'Enter hours away between 0 and 24.';
    setErrors(e2);
    if (Object.keys(e2).length) return;

    setBusy(true);
    try {
      const payload = {
        ...form,
        floor: form.housing === 'apartment' ? Number(form.floor) : null,
        hours_away: Number(form.hours_away),
        kids: form.has_kids ? form.kids.filter((k) => k.age !== '').map((k) => ({ age: Number(k.age) })) : [],
      };
      const res = await api.updateProfile(payload);
      setProfile(res.profile);
      setStatus('Saved. Your matches have been rescored.');
    } catch (err) {
      setErrors(err.fields || {});
      setError(err.message);
    } finally { setBusy(false); }
  }

  return (
    <form className="page narrow" onSubmit={save}>
      <h1>Your profile</h1>
      <p className="muted small">
        This is what every compatibility score is measured against. Changing it rescores every dog immediately.
      </p>

      {status && <div style={{ margin: '.8rem 0' }}><Banner tone="good">{status}</Banner></div>}
      {error && <div style={{ margin: '.8rem 0' }}><Banner tone="bad">{error}</Banner></div>}

      <div className="card" style={{ marginTop: '1rem' }}>
        <h2>Your home</h2>
        <Field label="House or apartment" error={errors.housing}>
          <ChoiceRow name="housing" value={form.housing} onChange={(v) => set({ housing: v })}
            options={[{ value: 'house', label: 'House' }, { value: 'apartment', label: 'Apartment' }]} />
        </Field>

        {form.housing === 'apartment' && (
          <Field label="Floor" hint="0 for ground floor." error={errors.floor}>
            <input type="number" min="0" max="100" className={errors.floor ? 'invalid' : ''}
              value={form.floor} onChange={(e) => set({ floor: e.target.value })} />
          </Field>
        )}

        <Field>
          <label className="check">
            <input type="checkbox" checked={!!form.yard} onChange={(e) => set({ yard: e.target.checked })} />
            I have access to a private yard or garden
          </label>
        </Field>

        <Field label="Hours away from home on a typical day" error={errors.hours_away}>
          <input type="number" min="0" max="24" className={errors.hours_away ? 'invalid' : ''}
            value={form.hours_away} onChange={(e) => set({ hours_away: e.target.value })} />
        </Field>
      </div>

      <div className="card" style={{ marginTop: '1rem' }}>
        <h2>Your household</h2>
        <ProfileFields form={form} set={set} errors={errors} />
      </div>

      <button className="btn primary block lg" style={{ marginTop: '1rem' }} disabled={busy}>
        {busy ? 'Saving…' : 'Save profile'}
      </button>
    </form>
  );
}
