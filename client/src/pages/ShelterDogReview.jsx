import React, { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { api } from '../api.js';
import { DogPhoto, Banner, Loading } from '../components/ui.jsx';

const BOOL_TAGS = [
  ['good_with_cats', 'Good with cats'],
  ['good_with_dogs', 'Good with other dogs'],
  ['good_with_kids', 'Good with children'],
  ['house_trained', 'House-trained'],
  ['leash_reactive', 'Leash reactive'],
  ['resource_guarding', 'Resource guarding'],
];

export default function ShelterDogReview() {
  const { dogId } = useParams();
  const nav = useNavigate();
  const [dog, setDog] = useState(null);
  const [tags, setTags] = useState({});
  const [summary, setSummary] = useState({ health: '', behavior: '' });
  const [state, setState] = useState({ loading: true, error: '' });
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.shelterDog(dogId)
      .then(({ dog: d }) => {
        setDog(d);
        setTags(Object.fromEntries(Object.entries(d.tags).map(([k, v]) => [k, v.value])));
        setSummary({ health: d.summary.health, behavior: d.summary.behavior });
        setState({ loading: false, error: '' });
      })
      .catch((e) => setState({ loading: false, error: e.message }));
  }, [dogId]);

  async function save({ publish } = {}) {
    setBusy(true); setStatus('');
    try {
      const res = await api.updateDog(dogId, { tags, summary });
      setDog(res.dog);
      if (publish !== undefined) {
        const pub = await api.publishDog(dogId, publish);
        setDog((d) => ({ ...d, status: pub.dog.status, reviewed: true }));
        setStatus(publish ? 'Published. Adopters can see this listing now.' : 'Unpublished. Hidden from adopters.');
      } else {
        setStatus('Saved.');
      }
    } catch (err) {
      setStatus('');
      setState((s) => ({ ...s, error: err.message }));
    } finally { setBusy(false); }
  }

  async function regenerate() {
    setBusy(true);
    try {
      const res = await api.updateDog(dogId, { tags, regenerate_summary: true });
      setDog(res.dog);
      setSummary({ health: res.dog.summary.health, behavior: res.dog.summary.behavior });
      setStatus('Summary rewritten from the current tags.');
    } catch (err) {
      setState((s) => ({ ...s, error: err.message }));
    } finally { setBusy(false); }
  }

  async function markAdopted() {
    if (!window.confirm(`Mark ${dog.name} as adopted? They’ll leave the adopter deck, and any pending meet requests will be closed.`)) return;
    setBusy(true); setStatus('');
    try {
      const res = await api.markAdopted(dogId);
      setDog(res.dog);
      setStatus(res.message || 'Marked adopted.');
    } catch (err) {
      setState((s) => ({ ...s, error: err.message }));
    } finally { setBusy(false); }
  }

  if (state.loading) return <div className="page"><Loading label="Loading the extracted profile" /></div>;
  if (state.error && !dog) return <div className="page narrow"><Banner tone="bad">{state.error}</Banner></div>;

  const unknownCount = Object.values(tags).filter((v) => v === 'unknown').length;

  return (
    <div className="page">
      <Link to="/shelter" className="btn ghost sm">&larr; All dogs</Link>

      <div className="spread" style={{ marginTop: '.6rem' }}>
        <div className="row">
          <DogPhoto src={dog.photo} name={dog.name} size={56} />
          <div>
            <h1 style={{ margin: 0 }}>{dog.name}</h1>
            <span className="faint">{[dog.breed, dog.sex, dog.weight ? `${dog.weight} lb` : null, dog.intake_date ? `intake ${dog.intake_date}` : null].filter(Boolean).join(' · ')}</span>
          </div>
        </div>
        <span className={`badge ${dog.status === 'live' ? 'good' : dog.status === 'adopted' ? 'accent' : 'warn'}`}>
          {dog.status === 'live' ? 'Live' : dog.status === 'adopted' ? 'Adopted' : 'Draft'}
        </span>
      </div>

      {status && <div style={{ marginTop: '1rem' }}><Banner tone="good">{status}</Banner></div>}
      {state.error && <div style={{ marginTop: '1rem' }}><Banner tone="bad">{state.error}</Banner></div>}
      {dog.status === 'adopted' && dog.adopted_at && (
        <div style={{ marginTop: '1rem' }}>
          <Banner tone="info">
            Marked adopted {new Date(dog.adopted_at).toLocaleString()}. Hidden from adopters.
            Publish again if they return to the roster.
          </Banner>
        </div>
      )}

      <div style={{ marginTop: '1rem' }}>
        <Banner tone={unknownCount > 4 ? 'warn' : 'info'}>
          <strong>{unknownCount} of {Object.keys(tags).length} tags are unrecorded.</strong>{' '}
          The extractor only marks a tag yes or no when the notes actually say so — it never
          infers from breed or from silence. Correct anything it got wrong, and fill in what
          you know from meeting this dog.
        </Banner>
      </div>

      <div className="card" style={{ marginTop: '1rem' }}>
        <h2>Extracted tags</h2>
        <p className="muted small">Each tag shows the sentence it came from, so you can check its work.</p>

        {BOOL_TAGS.map(([key, label]) => (
          <TagEditor key={key} tagKey={key} label={label} value={tags[key]} tag={dog.tags[key]}
            onChange={(v) => setTags((t) => ({ ...t, [key]: v }))}
            options={[{ v: true, l: 'Yes' }, { v: false, l: 'No' }, { v: 'unknown', l: 'Not recorded' }]} />
        ))}

        <TagEditor tagKey="energy_level" label="Energy level" value={tags.energy_level} tag={dog.tags.energy_level}
          onChange={(v) => setTags((t) => ({ ...t, energy_level: v }))}
          options={[{ v: 'low', l: 'Low' }, { v: 'moderate', l: 'Moderate' }, { v: 'high', l: 'High' }, { v: 'unknown', l: 'Not recorded' }]} />

        <TagEditor tagKey="medical_flags" label="Medical flags" value={tags.medical_flags} tag={dog.tags.medical_flags}
          onChange={(v) => setTags((t) => ({ ...t, medical_flags: v }))}
          options={[{ v: true, l: 'Has flags' }, { v: false, l: 'None known' }, { v: 'unknown', l: 'Not recorded' }]}
          extra={dog.tags.medical_flags?.details?.length
            ? <span className="faint">Detected: {dog.tags.medical_flags.details.join(', ')}</span>
            : null} />
      </div>

      <div className="card" style={{ marginTop: '1rem' }}>
        <div className="spread">
          <h2 style={{ margin: 0 }}>Adopter-facing summary</h2>
          <button className="btn sm" onClick={regenerate} disabled={busy}>Rewrite from tags</button>
        </div>
        <p className="muted small">This is what adopters read instead of raw vet records.</p>

        <div className="field">
          <label>Health</label>
          <textarea value={summary.health} maxLength={1500} onChange={(e) => setSummary((s) => ({ ...s, health: e.target.value }))} />
        </div>
        <div className="field">
          <label>Behaviour</label>
          <textarea value={summary.behavior} maxLength={1500} onChange={(e) => setSummary((s) => ({ ...s, behavior: e.target.value }))} />
        </div>

        <details className="notes">
          <summary>Original notes from your spreadsheet (never edited)</summary>
          <div className="body">
            {dog.intake_notes ? <><strong>Intake.</strong> {dog.intake_notes}{'\n\n'}</> : null}
            {dog.medical_notes ? <><strong>Medical.</strong> {dog.medical_notes}{'\n\n'}</> : null}
            {dog.behavior_notes ? <><strong>Behaviour.</strong> {dog.behavior_notes}</> : null}
            {!dog.intake_notes && !dog.medical_notes && !dog.behavior_notes ? 'This row arrived with no notes at all.' : null}
          </div>
        </details>
      </div>

      {dog.edits?.length > 0 && (
        <div className="card" style={{ marginTop: '1rem' }}>
          <h3>Edit history</h3>
          <div className="table-scroll">
            <table>
              <thead><tr><th>Field</th><th>From</th><th>To</th><th>When</th><th>By</th></tr></thead>
              <tbody>
                {dog.edits.slice().reverse().map((e, i) => (
                  <tr key={i}>
                    <td className="mono">{e.field}</td>
                    <td>{String(e.from ?? '—')}</td>
                    <td>{String(e.to ?? '—')}</td>
                    <td className="faint">{new Date(e.at).toLocaleString()}</td>
                    <td className="faint">{e.by}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="row" style={{ marginTop: '1.2rem' }}>
        <button className="btn" onClick={() => save()} disabled={busy}>Save changes</button>
        {dog.status !== 'adopted' && (
          <button className="btn" onClick={markAdopted} disabled={busy}>Mark adopted</button>
        )}
        <div className="grow" />
        {dog.status === 'live' && (
          <button className="btn danger" onClick={() => save({ publish: false })} disabled={busy}>Unpublish</button>
        )}
        {dog.status === 'draft' && (
          <button className="btn good" onClick={() => save({ publish: true })} disabled={busy}>Save &amp; publish</button>
        )}
        {dog.status === 'adopted' && (
          <button className="btn good" onClick={() => save({ publish: true })} disabled={busy}>Return to live roster</button>
        )}
      </div>
    </div>
  );
}

function TagEditor({ label, value, tag, options, onChange, extra, tagKey }) {
  const edited = tag?.editedByStaff;
  return (
    <div data-tag={tagKey} style={{ padding: '.7rem 0', borderTop: '1px solid var(--border)' }}>
      <div className="spread" style={{ marginBottom: '.45rem' }}>
        <strong style={{ fontSize: '.9rem' }}>
          {label} {edited && <span className="badge accent">edited by staff</span>}
        </strong>
      </div>
      <div className="choice-row">
        {options.map((o) => (
          <button type="button" key={String(o.v)}
            className={`choice ${value === o.v ? 'on' : ''}`}
            onClick={() => onChange(o.v)}>{o.l}</button>
        ))}
      </div>
      {extra && <div style={{ marginTop: '.4rem' }}>{extra}</div>}
      <div className="faint" style={{ marginTop: '.4rem' }}>
        {tag?.evidence?.length
          ? <>From the notes: &ldquo;{tag.evidence[0]}&rdquo;</>
          : tag?.mentioned
            ? 'The notes touch on this but do not settle it.'
            : 'Nothing in the notes mentions this.'}
      </div>
    </div>
  );
}
