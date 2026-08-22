import React from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useSession } from '../App.jsx';

export default function Landing() {
  const { role } = useSession();
  if (role === 'adopter') return <Navigate to="/browse" replace />;
  if (role === 'shelter') return <Navigate to="/shelter" replace />;

  return (
    <div className="page narrow">
      <div style={{ padding: '.6rem 0 .2rem' }}>
        <span className="badge accent">AI Valley × Pet Zen Dog-a-thon</span>
        <h1 style={{ fontSize: '2rem', marginTop: '.85rem' }}>
          Match Point
        </h1>
        <p className="muted" style={{ fontSize: '1.05rem', fontWeight: 600 }}>
          See why it might not work, before you fall in love.
        </p>
        <p className="small muted">
          Every adoption app leads with a good photo. Match Point leads with the reason a
          placement might fail — the mismatch, or the thing the shelter simply never
          recorded — and lets you talk it through with an assistant that only knows what
          is actually in that dog&rsquo;s file.
        </p>
      </div>

      <div className="card raised" style={{ marginTop: '.4rem' }}>
        <h3>The rule that makes it work</h3>
        <p className="small muted" style={{ marginBottom: '.7rem' }}>
          If the shelter&rsquo;s notes never mention cats, this app will never tell you the dog
          is fine with cats. It says <em>not recorded</em> and counts that against the
          match. A confidently wrong tag is worse than no data.
        </p>
        <div className="row">
          <span className="badge good">✓ Recorded</span>
          <span className="badge bad">✕ Recorded, and a problem</span>
          <span className="badge unknown">? Nobody has checked</span>
        </div>
      </div>

      <div className="stack" style={{ marginTop: '1.15rem' }}>
        <Link to="/adopter" className="btn primary lg block">I&rsquo;m looking to adopt or foster</Link>
        <Link to="/shelter/login" className="btn lg block">I work at a shelter</Link>
      </div>

      <div className="panel" style={{ marginTop: '1.25rem' }}>
        <div className="faint" style={{ marginBottom: '.4rem', fontWeight: 700 }}>Demo logins</div>
        <div className="kv small">
          <dt>Adopter</dt><dd className="mono">tkriish@gmail.com / demo1234</dd>
          <dt>Shelter</dt><dd className="mono">kriish2205@gmail.com / petzen2026</dd>
        </div>
      </div>
    </div>
  );
}
