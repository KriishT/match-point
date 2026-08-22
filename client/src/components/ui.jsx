import React, { useState } from 'react';

/**
 * Image that degrades to a drawn placeholder instead of a broken-image icon.
 *
 * Pass `size` for a fixed square thumbnail. The wrapper owns the dimensions and
 * clips, and the image fills it -- without that, a large source image ignores
 * the wrapper and blows out the layout around it.
 */
export function DogPhoto({ src, name, size, className = 'dogphoto', style }) {
  const [failed, setFailed] = useState(false);
  React.useEffect(() => { setFailed(false); }, [src]);
  const showFallback = !src || failed;

  if (size) {
    return (
      <div
        className="thumb"
        style={{ width: size, height: size, position: 'relative', overflow: 'hidden', flexShrink: 0, ...style }}
      >
        {showFallback ? (
          <div className="photo-fallback" style={{ fontSize: '.6rem' }}>
            <span className="glyph" style={{ fontSize: size * 0.5, marginBottom: 0 }} aria-hidden="true">&#128021;</span>
          </div>
        ) : (
          <img
            src={src}
            alt={name || 'Dog'}
            loading="lazy"
            onError={() => setFailed(true)}
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
          />
        )}
      </div>
    );
  }

  return (
    <div style={{ position: 'relative', ...style }}>
      {showFallback ? (
        <div className={className} style={{ position: 'relative' }}>
          <div className="photo-fallback">
            <span className="glyph" aria-hidden="true">&#128021;</span>
            <span>No photo on file</span>
          </div>
        </div>
      ) : (
        <img
          className={className}
          src={src}
          alt={name || 'Dog'}
          loading="lazy"
          onError={() => setFailed(true)}
        />
      )}
    </div>
  );
}

export function ScoreNumber({ score }) {
  const tone = score >= 75 ? 'high' : score >= 50 ? 'mid' : 'low';
  return <span className={`score-num ${tone}`}>{score}%</span>;
}

export function ConfidenceBar({ confidence, label }) {
  const pct = Math.round((confidence || 0) * 100);
  const color = label === 'high' ? 'var(--good)' : label === 'medium' ? 'var(--warn)' : 'var(--bad)';
  return (
    <div style={{ minWidth: 130 }}>
      <div className="faint" style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 3 }}>
        <span>Profile completeness</span><span>{pct}%</span>
      </div>
      <div className="confbar"><i style={{ width: `${Math.max(pct, 3)}%`, background: color }} /></div>
    </div>
  );
}

/** Reasons list. Unknowns get their own visual treatment -- they are not bad news. */
export function Reasons({ items, limit }) {
  const list = limit ? items.slice(0, limit) : items;
  if (!list.length) return null;
  return (
    <div className="score-reasons">
      {list.map((r, i) => {
        const tone = r.tone || (r.kind === 'match' ? 'good' : r.kind === 'unknown' ? 'unknown' : 'bad');
        const mark = tone === 'good' ? '✓' : tone === 'unknown' ? '?' : '✕';
        return (
          <div className={`reason ${tone}`} key={i}>
            <span className="mark" aria-hidden="true">{mark}</span>
            <span>{r.text}</span>
          </div>
        );
      })}
    </div>
  );
}

const TAG_LABELS = {
  good_with_cats: 'Cats',
  good_with_dogs: 'Other dogs',
  good_with_kids: 'Kids',
  house_trained: 'House-trained',
  leash_reactive: 'Leash reactive',
  resource_guarding: 'Resource guarding',
  energy_level: 'Energy',
  medical_flags: 'Medical flags',
};

const NEGATIVE_TAGS = new Set(['leash_reactive', 'resource_guarding', 'medical_flags']);

export function tagDisplay(key, tag) {
  const v = tag?.value;
  if (v === 'unknown') return { text: 'Not recorded', cls: 'unk' };
  if (key === 'energy_level') return { text: String(v).replace(/^\w/, (c) => c.toUpperCase()), cls: 'yes' };
  if (key === 'medical_flags') {
    if (v === true) return { text: (tag.details || []).length ? `${tag.details.length} flag${tag.details.length > 1 ? 's' : ''}` : 'Yes', cls: 'concern' };
    return { text: 'None known', cls: 'yes' };
  }
  const isGoodNews = NEGATIVE_TAGS.has(key) ? v === false : v === true;
  return { text: v === true ? 'Yes' : 'No', cls: isGoodNews ? 'yes' : 'no' };
}

export function TagGrid({ tags, keys }) {
  const list = keys || Object.keys(TAG_LABELS);
  return (
    <div className="taggrid">
      {list.map((key) => {
        const tag = tags?.[key];
        const d = tagDisplay(key, tag);
        return (
          <div className={`tagchip ${d.cls}`} key={key} title={tag?.evidence?.[0] || 'No supporting note'}>
            <span className="k">{TAG_LABELS[key] || key}</span>
            <span className="v">{d.text}</span>
          </div>
        );
      })}
    </div>
  );
}

export function Banner({ tone = 'info', icon, children }) {
  const glyph = icon || { info: 'i', good: '✓', warn: '!', bad: '✕' }[tone] || 'i';
  return (
    <div className={`banner ${tone}`}>
      <span className="ico" aria-hidden="true">{glyph}</span>
      <div className="grow">{children}</div>
    </div>
  );
}

export function Loading({ label = 'Loading' }) {
  return <div className="loading"><span className="spinner" /> {label}...</div>;
}

export function Empty({ glyph = '∅', title, children }) {
  return (
    <div className="empty">
      <span className="glyph" aria-hidden="true">{glyph}</span>
      <h3>{title}</h3>
      <div className="small">{children}</div>
    </div>
  );
}

/** Renders **bold** spans and newlines from assistant text. */
export function RichText({ text }) {
  const parts = String(text || '').split(/(\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith('**') && p.endsWith('**')
          ? <strong key={i}>{p.slice(2, -2)}</strong>
          : <React.Fragment key={i}>{p}</React.Fragment>,
      )}
    </>
  );
}

export function Field({ label, hint, error, children }) {
  const autoId = React.useId();

  // Wire the label to its control so clicking the label focuses the input and
  // screen readers announce the two together. Only native form elements get an
  // id -- pointing htmlFor at a custom component would create a dangling label.
  const only = React.Children.count(children) === 1 ? React.Children.only(children) : null;
  const isNativeControl = only && React.isValidElement(only) && typeof only.type === 'string'
    && ['input', 'select', 'textarea'].includes(only.type);

  const controlId = isNativeControl ? (only.props.id || autoId) : null;
  const described = error ? `${autoId}-err` : hint ? `${autoId}-hint` : undefined;

  const child = isNativeControl
    ? React.cloneElement(only, {
        id: controlId,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': described,
      })
    : children;

  return (
    <div className="field">
      {label && (controlId ? <label htmlFor={controlId}>{label}</label> : <label>{label}</label>)}
      {child}
      {hint && !error && <span className="hint" id={`${autoId}-hint`}>{hint}</span>}
      {error && <span className="error-text" id={`${autoId}-err`}>{error}</span>}
    </div>
  );
}

export function ChoiceRow({ options, value, onChange, name }) {
  return (
    <div className="choice-row" role="radiogroup" aria-label={name}>
      {options.map((o) => (
        <button
          type="button"
          key={o.value}
          role="radio"
          aria-checked={value === o.value}
          className={`choice ${value === o.value ? 'on' : ''}`}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
