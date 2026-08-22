import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { DogPhoto, Banner, Loading, Empty } from '../components/ui.jsx';

const STATUS = {
  pending: { tone: 'warn', label: 'Waiting on the shelter' },
  approved: { tone: 'good', label: 'Approved' },
  declined: { tone: 'bad', label: 'Declined' },
};

export default function MyRequests() {
  const [state, setState] = useState({ loading: true, requests: [], error: '' });

  useEffect(() => {
    api.myRequests()
      .then((d) => setState({ loading: false, requests: d.requests, error: '' }))
      .catch((e) => setState({ loading: false, requests: [], error: e.message }));
  }, []);

  if (state.loading) return <div className="page"><Loading label="Loading your requests" /></div>;
  if (state.error) return <div className="page narrow"><Banner tone="bad">{state.error}</Banner></div>;

  if (!state.requests.length) {
    return (
      <div className="page narrow">
        <Empty glyph="○" title="No requests yet">
          When you ask for a meet-and-greet, it appears here with its status —
          including if the shelter declines.
          <div style={{ marginTop: '1rem' }}><Link className="btn primary" to="/browse">Browse dogs</Link></div>
        </Empty>
      </div>
    );
  }

  return (
    <div className="page narrow">
      <h1>My requests</h1>
      <p className="muted small">Every request is reviewed by a person at the shelter. Nothing is automatic.</p>

      <div className="list" style={{ marginTop: '1rem' }}>
        {state.requests.map((r) => {
          const s = STATUS[r.status] || { tone: 'info', label: r.status };
          const cal = r.integration?.calendar;
          return (
            <div className="card" key={r.id}>
              <div className="row" style={{ alignItems: 'flex-start' }}>
                <DogPhoto src={r.dog?.photo} name={r.dog?.name} size={52} />
                <div className="grow">
                  <div className="spread">
                    <div>
                      <h3 style={{ margin: 0 }}>{r.dog?.name || 'Dog'}</h3>
                      <span className="faint">{r.shelter?.name}</span>
                    </div>
                    <span className={`badge ${s.tone}`}>{s.label}</span>
                  </div>

                  <div className="faint" style={{ marginTop: '.35rem' }}>
                    Asked {new Date(r.created_at).toLocaleDateString()} · matched {r.score}% ({r.confidence} confidence)
                  </div>

                  {r.status === 'declined' && (
                    <div style={{ marginTop: '.6rem' }}>
                      <Banner tone="bad">
                        The shelter declined this request.
                        {r.decision_note ? <> They said: &ldquo;{r.decision_note}&rdquo;</> : ' No reason was given.'}
                        {' '}You can keep browsing — a decline on one dog does not affect your other requests.
                      </Banner>
                    </div>
                  )}

                  {r.status === 'approved' && (
                    <div style={{ marginTop: '.6rem' }} className="stack">
                      <Banner tone="good">
                        Approved. {cal?.proposed?.start
                          ? <>Proposed meet: <strong>{new Date(cal.proposed.start).toLocaleString()}</strong>{cal.proposed.location ? ` at ${cal.proposed.location}` : ''}.</>
                          : 'The shelter will confirm a time with you.'}
                        {r.decision_note ? <> Note from the shelter: &ldquo;{r.decision_note}&rdquo;</> : null}
                      </Banner>

                      {cal?.ok && cal.eventLink && (
                        <a className="btn sm" href={cal.eventLink} target="_blank" rel="noreferrer">Open the calendar invite</a>
                      )}
                      {cal && !cal.ok && (
                        <Banner tone="warn">
                          The shelter approved you, but the calendar invite did not send automatically
                          ({cal.message}). The shelter will be in touch directly — your approval still stands.
                        </Banner>
                      )}
                    </div>
                  )}

                  {r.status === 'pending' && r.concerns?.length > 0 && (
                    <details className="notes" style={{ marginTop: '.6rem' }}>
                      <summary>What the shelter will see</summary>
                      <div className="body">
                        {r.chat_summary}
                        {'\n\n'}Open questions attached: {r.concerns.join('; ')}.
                      </div>
                    </details>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
