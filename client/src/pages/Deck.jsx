import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { DogPhoto, ScoreNumber, Reasons, Banner, Loading, Empty, ConfidenceBar } from '../components/ui.jsx';

export default function Deck() {
  const nav = useNavigate();
  const [state, setState] = useState({ loading: true, data: null, error: '' });
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');

  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true }));
    try {
      const data = await api.deck();
      setState({ loading: false, data, error: '' });
      setIndex(0);
    } catch (err) {
      setState({ loading: false, data: null, error: err.message });
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const cards = state.data?.cards || [];
  const card = cards[index];

  const advance = useCallback(() => {
    setIndex((i) => i + 1);
    setToast('');
  }, []);

  async function swipe(direction) {
    if (!card || busy) return;
    setBusy(true);
    try {
      const res = await api.swipe(card.dog.id, direction);
      if (res.duplicate) setToast(res.message);
      if (direction === 'right') {
        nav(`/dog/${card.dog.id}`);
        return;
      }
      advance();
    } catch (err) {
      setToast(err.message);
    } finally { setBusy(false); }
  }

  if (state.loading) return <div className="page"><Loading label="Scoring dogs against your profile" /></div>;

  if (state.error) {
    return (
      <div className="page narrow">
        <Banner tone="bad">{state.error}</Banner>
        <button className="btn" style={{ marginTop: '1rem' }} onClick={load}>Try again</button>
      </div>
    );
  }

  if (state.data.emptyShelter) {
    return (
      <div className="page narrow">
        <Empty glyph="○" title="No dogs are listed yet">
          The shelter has not published any listings. Once staff upload a roster and review
          the extracted profiles, dogs will appear here.
          <div style={{ marginTop: '1rem' }}><button className="btn" onClick={load}>Check again</button></div>
        </Empty>
      </div>
    );
  }

  if (!card) {
    return (
      <div className="page narrow">
        <Empty glyph="✓" title="That's every dog for now">
          You have been through all {state.data.totalLive} listed {state.data.totalLive === 1 ? 'dog' : 'dogs'}.
          Check your requests, or come back when the shelter adds more.
          <div className="row" style={{ justifyContent: 'center', marginTop: '1rem' }}>
            <button className="btn" onClick={load}>Refresh</button>
            <button className="btn primary" onClick={() => nav('/requests')}>My requests</button>
          </div>
        </Empty>
      </div>
    );
  }

  const { dog, match } = card;
  const remaining = cards.length - index;

  return (
    <div className="page deck-page">
      {state.data.lowMatchWarning && (
        <div style={{ marginBottom: '.85rem' }}>
          <Banner tone="warn">
            <strong>Nothing here is a strong match.</strong> Your best score is {state.data.bestScore}%.
            That is worth knowing rather than scrolling past — you may want to widen your dealbreakers,
            or wait for the shelter to list new dogs.
          </Banner>
        </div>
      )}

      {toast && (
        <div style={{ marginBottom: '.85rem' }}>
          <Banner tone="info">{toast}</Banner>
        </div>
      )}

      <div className="deck-wrap">
        <div className="spread" style={{ marginBottom: '.55rem' }}>
          <span className="badge match">✨ {match.score}% match</span>
          <span className="faint">{remaining} left · {state.data.swipedCount} seen</span>
        </div>

        <article className="dogcard">
          {/* Score and reasons deliberately sit above the photo. */}
          <div className="score-head">
            <div className="score-line">
              <ScoreNumber score={match.score} />
              <span className={`badge ${match.confidenceLabel === 'high' ? 'good' : match.confidenceLabel === 'medium' ? 'warn' : 'bad'}`}>
                {match.confidenceLabel} confidence
              </span>
              {match.unknownCount > 0 && (
                <span className="badge unknown">{match.unknownCount} unrecorded</span>
              )}
            </div>
            <Reasons items={match.topReasons} limit={3} />
          </div>

          <DogPhoto src={dog.photo} name={dog.name} />

          <div className="dogmeta">
            <div className="dogname">
              <h2>{dog.name}</h2>
              <span className="muted small">
                {[dog.breed, dog.age != null ? `${dog.age < 1 ? `${Math.round(dog.age * 12)} mo` : `${dog.age} yr`}` : null,
                  dog.sex, dog.weight ? `${dog.weight} lb` : null].filter(Boolean).join(' · ')}
              </span>
            </div>
            <div style={{ marginTop: '.6rem' }}>
              <ConfidenceBar confidence={dog.confidence} label={match.confidenceLabel} />
            </div>
          </div>
        </article>

        <div className="swipe-fabs">
          <button type="button" className="fab pass" disabled={busy} onClick={() => swipe('left')} aria-label="Pass" title="Pass">
            👎
          </button>
          <button type="button" className="fab info" disabled={busy} onClick={() => nav(`/dog/${dog.id}`)} aria-label="Chat first" title="Chat first">
            💬
          </button>
          <button type="button" className="fab like" disabled={busy} onClick={() => swipe('right')} aria-label="Interested" title="Interested">
            ❤️
          </button>
        </div>
        <p className="swipe-hint">Pass · chat · interested — nothing goes to the shelter yet</p>
      </div>
    </div>
  );
}
