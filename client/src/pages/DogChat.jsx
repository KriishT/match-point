import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { DogPhoto, ScoreNumber, Reasons, TagGrid, Banner, Loading, RichText } from '../components/ui.jsx';

const SUGGESTIONS = [
  'Is he safe with my cat?',
  'Any health problems?',
  'How is he on a leash?',
  'Can he be left alone while I work?',
  'What has the shelter not recorded?',
];

export default function DogChat() {
  const { dogId } = useParams();
  const nav = useNavigate();
  const logRef = useRef(null);

  const [state, setState] = useState({ loading: true, error: '', chat: null, dog: null, match: null });
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [requested, setRequested] = useState(null);
  const [reqError, setReqError] = useState('');
  const [showDetail, setShowDetail] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api.openChat(dogId);
      setState({ loading: false, error: '', chat: data.chat, dog: data.dog, match: data.match });
      const mine = await api.myRequests();
      const existing = mine.requests.find((r) => r.dog_id === dogId);
      if (existing) setRequested(existing);
    } catch (err) {
      setState({ loading: false, error: err.message, chat: null, dog: null, match: null });
    }
  }, [dogId]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [state.chat?.messages?.length, sending]);

  async function send(value) {
    const body = (value ?? text).trim();
    if (!body || sending) return;
    setText('');
    setSending(true);
    // Optimistic echo so the conversation feels immediate.
    setState((s) => ({ ...s, chat: { ...s.chat, messages: [...s.chat.messages, { role: 'user', text: body, at: new Date().toISOString() }] } }));
    try {
      const res = await api.sendMessage(dogId, body);
      setState((s) => ({ ...s, chat: res.chat, match: res.match }));
    } catch (err) {
      setState((s) => ({
        ...s,
        chat: { ...s.chat, messages: [...s.chat.messages, { role: 'assistant', text: `Something went wrong sending that: ${err.message}` }] },
      }));
    } finally { setSending(false); }
  }

  async function requestMeet() {
    setReqError('');
    try {
      const res = await api.createRequest(dogId);
      setRequested(res.request);
    } catch (err) {
      setReqError(err.message);
    }
  }

  if (state.loading) return <div className="page"><Loading label="Opening the file" /></div>;
  if (state.error) {
    return (
      <div className="page narrow">
        <Banner tone="bad">{state.error}</Banner>
        <button className="btn" style={{ marginTop: '1rem' }} onClick={() => nav('/browse')}>Back to browsing</button>
      </div>
    );
  }

  const { dog, match, chat } = state;

  return (
    <div className="page chat-page">
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: '1rem' }} className="chat-layout">
        <div className="card chat-card raised" style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="spread" style={{ marginBottom: '.6rem' }}>
            <div className="row" style={{ gap: '.6rem' }}>
              <DogPhoto src={dog.photo} name={dog.name} size={46} />
              <div>
                <h2 style={{ margin: 0 }}>{dog.name}</h2>
                <span className="faint">{[dog.breed, dog.sex, dog.weight ? `${dog.weight} lb` : null].filter(Boolean).join(' · ')}</span>
              </div>
            </div>
            <div className="row" style={{ gap: '.5rem' }}>
              <ScoreNumber score={match.score} />
              <button className="btn sm" onClick={() => setShowDetail((v) => !v)}>
                {showDetail ? 'Hide file' : 'View file'}
              </button>
            </div>
          </div>

          {showDetail && <DogFile dog={dog} match={match} />}

          <div className="chat-shell">
            <div className="chat-log" ref={logRef}>
              {(chat?.messages || []).map((m, i) => (
                <div key={i} className={`bubble ${m.role}`}>
                  <RichText text={m.text} />
                </div>
              ))}
              {sending && (
                <div className="bubble assistant" style={{ display: 'flex', alignItems: 'center', gap: '.5rem' }}>
                  <span className="spinner" /> checking the file…
                </div>
              )}
            </div>

            {!requested && (
              <div className="suggestions">
                {SUGGESTIONS.map((s) => (
                  <button key={s} className="suggestion" onClick={() => send(s)} disabled={sending}>{s}</button>
                ))}
              </div>
            )}

            {reqError && <div style={{ paddingBottom: '.5rem' }}><Banner tone="bad">{reqError}</Banner></div>}

            {requested ? (
              <RequestStatus request={requested} dogName={dog.name} onView={() => nav('/requests')} />
            ) : (
              <>
                <form className="chat-input" onSubmit={(e) => { e.preventDefault(); send(); }}>
                  <input
                    type="text" value={text} placeholder={`Ask about ${dog.name}…`} maxLength={1000}
                    onChange={(e) => setText(e.target.value)} disabled={sending} aria-label="Your question"
                  />
                  <button className="btn primary" disabled={sending || !text.trim()}>Send</button>
                </form>
                <div className="row" style={{ marginTop: '.6rem' }}>
                  <button className="btn good grow" onClick={requestMeet}>Request a meet-and-greet</button>
                </div>
                <p className="faint" style={{ margin: '.5rem 0 0' }}>
                  A request goes to the shelter for a human to review. {dog.name} cannot consent, so nothing is automatic.
                </p>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function RequestStatus({ request, dogName, onView }) {
  const tone = request.status === 'approved' ? 'good' : request.status === 'declined' ? 'bad' : 'info';
  const label = {
    pending: 'Waiting on the shelter',
    approved: 'Approved',
    declined: 'Declined',
  }[request.status] || request.status;

  return (
    <div style={{ paddingTop: '.6rem' }}>
      <Banner tone={tone}>
        <strong>{label}.</strong>{' '}
        {request.status === 'pending' && `Your meet-and-greet request for ${dogName} is in the shelter's queue. You will see the outcome here.`}
        {request.status === 'approved' && `The shelter approved your meet-and-greet with ${dogName}. Check your requests for the scheduled time.`}
        {request.status === 'declined' && `The shelter declined this request.${request.decision_note ? ` They said: "${request.decision_note}"` : ''}`}
        <div style={{ marginTop: '.6rem' }}>
          <button className="btn sm" onClick={onView}>View my requests</button>
        </div>
      </Banner>
    </div>
  );
}

function DogFile({ dog, match }) {
  const hasRawNotes = dog.intake_notes || dog.medical_notes || dog.behavior_notes;
  return (
    <div className="panel" style={{ marginBottom: '.8rem' }}>
      <h3 style={{ fontSize: '.95rem' }}>Health</h3>
      <p className="small muted">{dog.summary.health}</p>
      <h3 style={{ fontSize: '.95rem' }}>Behaviour</h3>
      <p className="small muted">{dog.summary.behavior}</p>

      <div className="banner info" style={{ marginBottom: '.8rem' }}>
        <span className="ico">?</span>
        <div className="grow small">{dog.summary.unknowns}</div>
      </div>

      <h3 style={{ fontSize: '.95rem' }}>Extracted tags</h3>
      <TagGrid tags={dog.tags} />

      <h3 style={{ fontSize: '.95rem', marginTop: '.9rem' }}>Why this score</h3>
      <Reasons items={match.reasons} limit={6} />

      {hasRawNotes && (
        <details className="notes" style={{ marginTop: '.9rem' }}>
          <summary>Read the shelter&rsquo;s original notes, unedited</summary>
          <div className="body">
            {dog.intake_notes && <><strong>Intake.</strong> {dog.intake_notes}{'\n\n'}</>}
            {dog.medical_notes && <><strong>Medical.</strong> {dog.medical_notes}{'\n\n'}</>}
            {dog.behavior_notes && <><strong>Behaviour.</strong> {dog.behavior_notes}</>}
          </div>
        </details>
      )}
    </div>
  );
}
