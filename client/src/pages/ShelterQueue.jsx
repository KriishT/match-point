import React, { useEffect, useState, useCallback } from 'react';
import { api } from '../api.js';
import { DogPhoto, Banner, Loading, Empty } from '../components/ui.jsx';

const EXPERIENCE = { first_time: 'First-time owner', some: 'Some experience', experienced: 'Experienced' };

/** Default proposed slot: three days out at 10:00, which staff can change. */
function defaultSlot() {
  const d = new Date();
  d.setDate(d.getDate() + 3);
  d.setHours(10, 0, 0, 0);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function ShelterQueue() {
  const [state, setState] = useState({ loading: true, requests: [], error: '' });
  const [arcade, setArcade] = useState(null);
  // Approving moves the card out of the pending list, which would unmount the
  // component holding the integration result. Keep it here so staff actually
  // see whether Calendar and Sheets succeeded -- and any authorization link.
  const [outcome, setOutcome] = useState(null);

  const load = useCallback(async () => {
    try {
      const d = await api.shelterRequests();
      setState({ loading: false, requests: d.requests, error: '' });
    } catch (err) {
      setState({ loading: false, requests: [], error: err.message });
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { api.arcadeHealth().then(setArcade).catch(() => setArcade(null)); }, []);

  if (state.loading) return <div className="page"><Loading label="Loading the queue" /></div>;
  if (state.error) return <div className="page narrow"><Banner tone="bad">{state.error}</Banner></div>;

  const pending = state.requests.filter((r) => r.status === 'pending');
  const decided = state.requests.filter((r) => r.status !== 'pending');

  return (
    <div className="page">
      <h1>Meet-and-greet requests</h1>
      <p className="muted small">
        Approval is the only thing in this app that creates a calendar event or writes to your roster sheet.
      </p>

      {arcade && !arcade.configured && (
        <div style={{ marginTop: '1rem' }}>
          <Banner tone="warn">
            <strong>Arcade is not configured.</strong> You can still approve requests — the adopter
            is notified and the decision is recorded — but the Google Calendar event and the Sheets
            row will be <em>simulated</em> and labelled as such rather than silently faked.
          </Banner>
        </div>
      )}

      {outcome && (
        <div className="card" style={{ marginTop: '1rem' }}>
          <div className="spread">
            <h3 style={{ margin: 0 }}>
              {outcome.adopter} &rarr; {outcome.dog}: approved
            </h3>
            <button className="btn ghost sm" onClick={() => setOutcome(null)}>Dismiss</button>
          </div>
          <IntegrationResult integration={outcome.integration} />
        </div>
      )}

      {pending.length === 0 ? (
        <Empty glyph="○" title="Nothing waiting">Approved and declined requests stay below for your records.</Empty>
      ) : (
        <div className="list" style={{ marginTop: '1rem' }}>
          {pending.map((r) => (
            <RequestCard
              key={r.id}
              request={r}
              onDone={load}
              onApproved={(integration) => setOutcome({
                integration,
                dog: r.dog?.name || 'dog',
                adopter: r.adopter?.name || 'adopter',
              })}
            />
          ))}
        </div>
      )}

      {decided.length > 0 && (
        <>
          <h2 style={{ marginTop: '2rem' }}>Decided</h2>
          <div className="list">
            {decided.map((r) => <DecidedCard key={r.id} request={r} />)}
          </div>
        </>
      )}
    </div>
  );
}

function RequestCard({ request: r, onDone, onApproved }) {
  const [when, setWhen] = useState(defaultSlot());
  const [location, setLocation] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  async function approve() {
    setBusy(true); setError('');
    try {
      const res = await api.approve(r.id, { starts_at: when ? new Date(when).toISOString() : null, location, note });
      setResult(res.integration);
      onApproved?.(res.integration);
      await onDone();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  async function decline() {
    setBusy(true); setError('');
    try {
      await api.decline(r.id, note);
      await onDone();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  const a = r.adopter || {};

  return (
    <div className="card">
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <DogPhoto src={r.dog?.photo} name={r.dog?.name} size={52} />
        <div className="grow">
          <div className="spread">
            <h3 style={{ margin: 0 }}>{a.name} &rarr; {r.dog?.name}</h3>
            <span className={`badge ${r.score >= 75 ? 'good' : r.score >= 50 ? 'warn' : 'bad'}`}>
              {r.score}% · {r.confidence} confidence
            </span>
          </div>
          <span className="faint">Requested {new Date(r.created_at).toLocaleString()}</span>
        </div>
      </div>

      <div style={{ marginTop: '.9rem', display: 'grid', gap: '.9rem', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
        <div className="panel">
          <h4 style={{ margin: '0 0 .4rem', fontSize: '.85rem' }}>The adopter</h4>
          <dl className="kv">
            <dt>Email</dt><dd className="mono small">{a.email}</dd>
            <dt>Home</dt><dd>{a.housing === 'apartment' ? `Apartment, floor ${a.floor ?? '?'}` : 'House'}{a.yard ? ', has a yard' : ', no yard'}</dd>
            <dt>Away</dt><dd>{a.hours_away} hours a typical day</dd>
            <dt>Experience</dt><dd>{EXPERIENCE[a.experience] || a.experience}</dd>
            <dt>Activity</dt><dd style={{ textTransform: 'capitalize' }}>{a.activity}</dd>
            <dt>Pets</dt><dd>{a.pets?.length ? a.pets.map((p) => `${p.species}${p.note ? ` (${p.note})` : ''}`).join(', ') : 'None'}</dd>
            <dt>Children</dt><dd>{a.has_kids ? (a.kids?.length ? a.kids.map((k) => `${k.age} yr`).join(', ') : 'Yes') : 'None'}</dd>
            <dt>Dealbreakers</dt><dd>{a.dealbreakers || 'None stated'}</dd>
          </dl>
        </div>

        <div className="panel">
          <h4 style={{ margin: '0 0 .4rem', fontSize: '.85rem' }}>What came up in chat</h4>
          <p className="small muted" style={{ marginBottom: '.5rem' }}>{r.chat_summary || 'No chat recorded.'}</p>
          {r.concerns?.length > 0 && (
            <>
              <h4 style={{ margin: '.6rem 0 .3rem', fontSize: '.85rem' }}>Open questions for this pairing</h4>
              <ul style={{ margin: 0, paddingLeft: '1.1rem' }}>
                {r.concerns.map((c, i) => <li key={i} className="small">{c}</li>)}
              </ul>
            </>
          )}
          {r.note && <p className="small" style={{ marginTop: '.6rem' }}><em>Adopter note:</em> {r.note}</p>}
        </div>
      </div>

      {error && <div style={{ marginTop: '.8rem' }}><Banner tone="bad">{error}</Banner></div>}
      {result && <IntegrationResult integration={result} />}

      {!result && (
        <>
          <div className="row" style={{ marginTop: '.9rem', alignItems: 'flex-end' }}>
            <div className="field grow" style={{ marginBottom: 0, minWidth: 200 }}>
              <label>Proposed time</label>
              <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
            </div>
            <div className="field grow" style={{ marginBottom: 0, minWidth: 200 }}>
              <label>Location</label>
              <input type="text" value={location} placeholder="Shelter address" onChange={(e) => setLocation(e.target.value)} />
            </div>
          </div>
          <div className="field" style={{ marginTop: '.7rem' }}>
            <label>Note to the adopter (sent either way)</label>
            <input type="text" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Bring your cat's vet records, or why you're declining" />
          </div>
          <div className="row">
            <button className="btn danger" onClick={decline} disabled={busy}>Decline</button>
            <div className="grow" />
            <button className="btn good" onClick={approve} disabled={busy}>
              {busy ? 'Working…' : 'Approve & schedule'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function IntegrationResult({ integration }) {
  const { calendar, sheets } = integration;
  return (
    <div className="stack" style={{ marginTop: '.9rem' }}>
      <IntegrationLine label="Google Calendar" result={calendar} />
      {sheets && <IntegrationLine label="Google Sheets roster" result={sheets} />}
    </div>
  );
}

function IntegrationLine({ label, result }) {
  if (!result) return null;
  const skipped = result.mode === 'skipped';
  const tone = skipped ? 'info' : result.ok ? 'good' : result.needsAuth ? 'warn' : result.mode === 'simulated' ? 'info' : 'bad';
  const status = skipped
    ? 'skipped'
    : result.ok
      ? 'created'
      : result.mode === 'simulated'
        ? 'simulated (not real)'
        : 'failed';
  return (
    <Banner tone={tone}>
      <strong>{label}: {status}.</strong>{' '}
      {result.message}
      {result.eventLink && <> <a href={result.eventLink} target="_blank" rel="noreferrer">Open the event</a>.</>}
      {result.needsAuth && result.authUrl && (
        <div style={{ marginTop: '.5rem' }}>
          <a className="btn sm" href={result.authUrl} target="_blank" rel="noreferrer">Authorize Google access</a>
        </div>
      )}
      {result.warnings?.length > 0 && (
        <ul style={{ margin: '.4rem 0 0', paddingLeft: '1.1rem' }}>
          {result.warnings.map((w, i) => <li key={i} className="small">{w}</li>)}
        </ul>
      )}
    </Banner>
  );
}

function DecidedCard({ request: r }) {
  const tone = r.status === 'approved' ? 'good' : 'bad';
  return (
    <div className="listrow">
      <DogPhoto src={r.dog?.photo} name={r.dog?.name} size={40} />
      <div className="grow">
        <div className="row" style={{ gap: '.5rem' }}>
          <strong>{r.adopter?.name} &rarr; {r.dog?.name}</strong>
          <span className={`badge ${tone}`}>{r.status}</span>
          {r.integration?.calendar && (
            <span className={`badge ${r.integration.calendar.ok ? 'good' : 'warn'}`}>
              calendar {r.integration.calendar.ok ? 'created' : r.integration.calendar.mode || 'failed'}
            </span>
          )}
          {r.integration?.sheets && r.integration.sheets.mode !== 'skipped' && (
            <span className={`badge ${r.integration.sheets.ok ? 'good' : 'warn'}`}>
              sheet {r.integration.sheets.ok ? 'updated' : r.integration.sheets.mode || 'failed'}
            </span>
          )}
        </div>
        <span className="faint">
          {r.decided_at ? new Date(r.decided_at).toLocaleString() : ''}
          {r.decision_note ? ` · "${r.decision_note}"` : ''}
        </span>
      </div>
    </div>
  );
}
