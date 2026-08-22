import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { DogPhoto, Banner, Loading, Empty } from '../components/ui.jsx';

export default function ShelterDashboard() {
  const [state, setState] = useState({ loading: true, data: null, error: '' });
  const [upload, setUpload] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState(null);
  const [sync, setSync] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const fileRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const data = await api.dashboard();
      setState({ loading: false, data, error: '' });
    } catch (err) {
      setState({ loading: false, data: null, error: err.message });
    }
  }, []);

  const loadSync = useCallback(async () => {
    try {
      setSync(await api.rosterSyncStatus());
    } catch {
      setSync(null);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadSync(); }, [loadSync]);

  async function doUpload(file) {
    if (!file) return;
    setUploading(true); setUploadError(null); setUpload(null);
    try {
      const res = await api.uploadRoster(file);
      setUpload(res);
      await load();
    } catch (err) {
      setUploadError(err);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function doSync() {
    setSyncing(true);
    try {
      const res = await api.rosterSyncNow();
      setSync(res);
      if (res.ok) await load();
    } catch (err) {
      setSync({ ok: false, message: err.message, at: new Date().toISOString() });
    } finally {
      setSyncing(false);
    }
  }

  if (state.loading) return <div className="page"><Loading label="Loading your roster" /></div>;
  if (state.error) return <div className="page narrow"><Banner tone="bad">{state.error}</Banner></div>;

  const { dogs, counts, shelter } = state.data;
  const ordered = [...dogs].sort((a, b) => statusRank(a.status) - statusRank(b.status));

  return (
    <div className="page">
      <div className="spread">
        <div>
          <h1 style={{ marginBottom: '.15rem' }}>{shelter.name}</h1>
          <span className="faint">
            {counts.total} dogs · {counts.live} live · {counts.draft} awaiting review
            {counts.adopted ? ` · ${counts.adopted} adopted` : ''}
            {counts.pendingRequests > 0 ? ` · ${counts.pendingRequests} pending request${counts.pendingRequests > 1 ? 's' : ''}` : ''}
          </span>
        </div>
      </div>

      <div className="card" style={{ marginTop: '1rem' }}>
        <h2>Google Sheets sync</h2>
        <p className="muted small">
          Arcade reads your dog roster from Google Sheets
          {sync?.intervalLabel ? ` ${sync.intervalLabel}` : ''}
          . Changes show up on the site shortly after you edit the sheet (usually within that interval).
          New or changed rows land as drafts until you review them; already-reviewed dogs stay untouched.
        </p>
        <div className="row">
          <button type="button" className="btn primary" onClick={doSync} disabled={syncing}>
            {syncing ? 'Syncing…' : 'Sync now'}
          </button>
          {sync?.at && (
            <span className="faint">
              Last sync {new Date(sync.at).toLocaleString()}
              {sync.ok ? ' · ok' : ' · failed'}
            </span>
          )}
        </div>
        {sync?.drivePickerUrl && (
          <div style={{ marginTop: '.85rem' }}>
            <Banner tone="warn">
              Arcade cannot see this spreadsheet yet. Open{' '}
              <a href={sync.drivePickerUrl} target="_blank" rel="noreferrer">Grant Drive Access</a>,
              select the roster sheet, then sync again.
            </Banner>
          </div>
        )}
        {sync && !sync.ok && sync.message && !sync.drivePickerUrl && (
          <div style={{ marginTop: '.85rem' }}>
            <Banner tone="bad">{sync.message}</Banner>
          </div>
        )}
        {sync?.ok && sync.message && (
          <div style={{ marginTop: '.85rem' }}>
            <Banner tone="good">{sync.message}</Banner>
          </div>
        )}
      </div>

      <div className="card" style={{ marginTop: '1rem' }}>
        <h2>Upload a roster file</h2>
        <p className="muted small">
          Optional fallback — .csv or .xlsx, same columns as a PetPoint export. Column names are matched
          loosely. Nothing goes live until you review it.
        </p>

        <div className="row">
          <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls"
            onChange={(e) => doUpload(e.target.files?.[0])} disabled={uploading}
            style={{ maxWidth: 320 }} aria-label="Roster file" />
          {uploading && <span className="spinner" />}
          <a className="btn sm" href="/api/template.csv">Download template</a>
          <a className="btn sm ghost" href="/api/sample-roster.csv">Sample roster</a>
        </div>

        {uploadError && (
          <div style={{ marginTop: '.9rem' }}>
            <Banner tone="bad">
              <strong>{uploadError.message}</strong>
              {Array.isArray(uploadError.details) && uploadError.details.length > 0 && (
                <ul style={{ margin: '.5rem 0 0', paddingLeft: '1.1rem' }}>
                  {uploadError.details.map((d, i) => (
                    <li key={i} className="small">{d.row ? `Row ${d.row}: ` : ''}{d.message}</li>
                  ))}
                </ul>
              )}
            </Banner>
          </div>
        )}

        {upload && <UploadReport report={upload} />}
      </div>

      <h2 style={{ marginTop: '1.6rem' }}>Dogs</h2>

      {counts.total === 0 ? (
        <Empty glyph="○" title="No dogs uploaded yet">
          Sync from Google Sheets or upload a spreadsheet above. Until then, adopters see an empty listing —
          not a broken page.
        </Empty>
      ) : (
        <div className="dog-grid">
          {ordered.map((d) => <DogTile key={d.id} dog={d} onChanged={load} />)}
        </div>
      )}
    </div>
  );
}

function statusRank(status) {
  if (status === 'live') return 0;
  if (status === 'draft') return 1;
  if (status === 'adopted') return 2;
  return 3;
}

function statusBadge(status) {
  if (status === 'live') return { tone: 'good', label: 'Live' };
  if (status === 'adopted') return { tone: 'accent', label: 'Adopted' };
  return { tone: 'warn', label: 'Draft' };
}

function UploadReport({ report }) {
  return (
    <div style={{ marginTop: '.9rem' }} className="stack">
      <Banner tone="good">
        Imported <strong>{report.imported}</strong> of {report.totalRows} rows. They are saved as
        drafts — review each extracted profile before publishing.
      </Banner>

      {report.warnings?.length > 0 && (
        <Banner tone="warn">
          <strong>{report.warnings.length} warning{report.warnings.length > 1 ? 's' : ''}:</strong>
          <ul style={{ margin: '.4rem 0 0', paddingLeft: '1.1rem' }}>
            {report.warnings.map((w, i) => <li key={i} className="small">{w.row ? `Row ${w.row}: ` : ''}{w.message}</li>)}
          </ul>
        </Banner>
      )}

      {report.parseErrors?.length > 0 && (
        <Banner tone="bad">
          <strong>{report.parseErrors.length} row{report.parseErrors.length > 1 ? 's' : ''} skipped:</strong>
          <ul style={{ margin: '.4rem 0 0', paddingLeft: '1.1rem' }}>
            {report.parseErrors.map((e, i) => <li key={i} className="small">{e.row ? `Row ${e.row}: ` : ''}{e.message}</li>)}
          </ul>
        </Banner>
      )}

      {report.skipped?.length > 0 && (
        <Banner tone="info">
          Left untouched: {report.skipped.map((s) => `${s.name} (${s.reason})`).join(', ')}.
        </Banner>
      )}

      {report.unmatchedHeaders?.length > 0 && (
        <p className="faint" style={{ margin: 0 }}>
          Columns we did not recognise and ignored: {report.unmatchedHeaders.join(', ')}.
        </p>
      )}
    </div>
  );
}

function DogTile({ dog, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const tone = dog.unknownCount >= 6 ? 'bad' : dog.unknownCount >= 3 ? 'warn' : 'good';
  const badge = statusBadge(dog.status);
  const adopted = dog.status === 'adopted';

  async function markAdopted() {
    if (!window.confirm(`Mark ${dog.name} as adopted? They’ll leave the adopter deck, and any pending meet requests will be closed.`)) return;
    setBusy(true); setErr('');
    try {
      await api.markAdopted(dog.id);
      await onChanged?.();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className={`dog-tile${adopted ? ' dog-tile-adopted' : ''}`}>
      <div className="dog-tile-photo">
        <DogPhoto src={dog.photo} name={dog.name} />
        <span className={`badge dog-tile-status ${badge.tone}`}>{badge.label}</span>
      </div>
      <div className="dog-tile-body">
        <div className="spread" style={{ gap: '.5rem', alignItems: 'flex-start' }}>
          <div className="grow">
            <h3 className="dog-tile-name">{dog.name}</h3>
            <p className="dog-tile-meta">
              {[dog.breed, dog.age != null ? `${dog.age} yr` : 'age unrecorded', dog.sex].filter(Boolean).join(' · ')}
            </p>
          </div>
          <Link className="btn sm" to={`/shelter/dog/${dog.id}`}>
            {dog.status === 'draft' ? 'Review' : 'Edit'}
          </Link>
        </div>
        <div className="dog-tile-foot">
          <span className={`badge ${tone}`}>
            {dog.unknownCount} of {dog.totalTags} unrecorded
          </span>
          {dog.editCount > 0 && (
            <span className="badge">{dog.editCount} edit{dog.editCount > 1 ? 's' : ''}</span>
          )}
          {!adopted && (
            <button type="button" className="btn sm" onClick={markAdopted} disabled={busy}>
              {busy ? '…' : 'Adopted'}
            </button>
          )}
        </div>
        {err && <p className="small" style={{ color: 'var(--accent-dim)', margin: '.4rem 0 0' }}>{err}</p>}
      </div>
    </article>
  );
}
