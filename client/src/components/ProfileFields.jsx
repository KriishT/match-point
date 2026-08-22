import React from 'react';
import { Field, ChoiceRow } from './ui.jsx';

export function emptyProfile() {
  return {
    housing: 'apartment',
    floor: '',
    yard: false,
    hours_away: '',
    pets: [],
    has_kids: false,
    kids: [],
    experience: 'first_time',
    activity: 'moderate',
    dealbreakers: '',
  };
}

/** Client-side checks for the household step. Server re-validates regardless. */
export function validateProfileClient(form) {
  const e = {};
  if (!['first_time', 'some', 'experienced'].includes(form.experience)) e.experience = 'Choose your experience level.';
  if (!['low', 'moderate', 'high'].includes(form.activity)) e.activity = 'Choose an activity level.';
  (form.pets || []).forEach((p, i) => {
    if (!['cat', 'dog', 'other'].includes(p.species)) e[`pets.${i}`] = 'Pick cat, dog or other.';
  });
  if (form.has_kids) {
    (form.kids || []).forEach((k, i) => {
      if (k.age === '' || k.age === null) return; // age is optional
      const n = Number(k.age);
      if (!Number.isFinite(n) || n < 0 || n > 25) e[`kids.${i}`] = 'Enter an age between 0 and 25.';
    });
  }
  if ((form.dealbreakers || '').length > 500) e.dealbreakers = 'Keep dealbreakers under 500 characters.';
  return e;
}

/** The household half of the profile, shared by signup and the edit page. */
export default function ProfileFields({ form, set, errors = {} }) {
  const pets = form.pets || [];
  const kids = form.kids || [];

  const setPet = (i, patch) => set({ pets: pets.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  const setKid = (i, patch) => set({ kids: kids.map((k, j) => (j === i ? { ...k, ...patch } : k)) });

  return (
    <>
      <Field label="Other pets in the home" hint="This is what makes an untested tag matter. If you have a cat, a dog that was never cat-tested is a real risk, not a detail.">
        {pets.length === 0 && <p className="faint" style={{ margin: '.2rem 0 .5rem' }}>No other pets added.</p>}
        {pets.map((p, i) => (
          <div className="row" key={i} style={{ marginBottom: '.5rem', alignItems: 'flex-start' }}>
            <select value={p.species} onChange={(e) => setPet(i, { species: e.target.value })} style={{ maxWidth: 120 }}>
              <option value="cat">Cat</option>
              <option value="dog">Dog</option>
              <option value="other">Other</option>
            </select>
            <input className="grow" type="text" placeholder="Temperament notes (optional)"
              value={p.note} onChange={(e) => setPet(i, { note: e.target.value })} maxLength={300} />
            <button type="button" className="btn ghost sm" onClick={() => set({ pets: pets.filter((_, j) => j !== i) })} aria-label="Remove pet">Remove</button>
          </div>
        ))}
        <button type="button" className="btn sm" onClick={() => set({ pets: [...pets, { species: 'cat', note: '' }] })}>
          + Add a pet
        </button>
      </Field>

      <Field>
        <label className="check">
          <input type="checkbox" checked={form.has_kids}
            onChange={(e) => set({ has_kids: e.target.checked, kids: e.target.checked ? (kids.length ? kids : [{ age: '' }]) : [] })} />
          There are children in the home
        </label>
      </Field>

      {form.has_kids && (
        <Field label="Children's ages" hint="Optional, but age changes the risk a lot — resource guarding matters far more with a toddler.">
          {kids.map((k, i) => (
            <div className="row" key={i} style={{ marginBottom: '.4rem' }}>
              <input type="number" min="0" max="25" placeholder="Age" style={{ maxWidth: 110 }}
                className={errors[`kids.${i}`] ? 'invalid' : ''}
                value={k.age} onChange={(e) => setKid(i, { age: e.target.value })} />
              <button type="button" className="btn ghost sm" onClick={() => set({ kids: kids.filter((_, j) => j !== i) })}>Remove</button>
              {errors[`kids.${i}`] && <span className="error-text">{errors[`kids.${i}`]}</span>}
            </div>
          ))}
          <button type="button" className="btn sm" onClick={() => set({ kids: [...kids, { age: '' }] })}>+ Add a child</button>
        </Field>
      )}

      <Field label="Your experience with dogs" error={errors.experience}>
        <ChoiceRow name="experience" value={form.experience} onChange={(v) => set({ experience: v })}
          options={[
            { value: 'first_time', label: 'First-time' },
            { value: 'some', label: 'Some' },
            { value: 'experienced', label: 'Experienced' },
          ]} />
      </Field>

      <Field label="Activity level you can genuinely offer" error={errors.activity}>
        <ChoiceRow name="activity" value={form.activity} onChange={(v) => set({ activity: v })}
          options={[
            { value: 'low', label: 'Low' },
            { value: 'moderate', label: 'Moderate' },
            { value: 'high', label: 'High' },
          ]} />
      </Field>

      <Field label="Hard dealbreakers"
        hint='Plain English, separated by commas. e.g. "no resource guarding, must be small". We check each one against the shelter&rsquo;s notes and tell you when it cannot be verified.'
        error={errors.dealbreakers}>
        <textarea value={form.dealbreakers} maxLength={500}
          className={errors.dealbreakers ? 'invalid' : ''}
          placeholder="no resource guarding, must be good with cats"
          onChange={(e) => set({ dealbreakers: e.target.value })} />
      </Field>
    </>
  );
}
