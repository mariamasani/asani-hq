// Brand & Marketing › Brand Library: a tidy brand folder. Search, filter by category, open or download, edit, remove.
import { useEffect, useMemo, useState } from 'react';
import { LIBRARY_CATEGORIES } from '../../shared/collections';
import { api, ago, useSession, useStored } from '../lib';
import { useActions } from '../actions';
import { useRecords, type Rec } from '../records';
import { Empty, I, MoreMenu } from '../ui';
import { thumbUrl } from '../studio';
import { categoryLabel, fileKind } from '../library';

const FILE_ICON = <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></svg>;

export default function Library() {
  const { can, toast } = useSession();
  const { open, create, version } = useActions();
  const { rows, reload, setRows } = useRecords('library');
  useEffect(() => { reload(); }, [version]);
  const [q, setQ] = useState(''), [cat, setCat] = useState('');
  const [view, setView] = useStored<'list' | 'cards'>('asani.library.view', 'list');
  const all = rows || [];
  const list = useMemo(() => all.filter(r => !cat || r.type === cat)
    .filter(r => !q || [r.title, r.notes, r.type].some(x => String(x || '').toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => String(b._updated_at || '').localeCompare(String(a._updated_at || ''))), [all, q, cat]);
  const counts = (c: string) => all.filter(r => r.type === c).length;
  const remove = async (r: Rec) => {
    if (!confirm(`Remove “${r.title}” from the library? An admin can restore it.`)) return;
    try { await api(`/records/library/${r.id}`, { method: 'DELETE' }); setRows(rs => (rs || []).filter(x => x.id !== r.id)); toast('Removed'); } catch (e: any) { toast(e.message); }
  };
  const actions = (r: Rec) => <MoreMenu label={`More options for ${r.title}`} items={[
    { label: 'Edit details', onClick: () => open('library', r.id) },
    ...(can('marketing', 'delete', r._created_by) ? [{ label: 'Remove', onClick: () => remove(r), danger: true }] : []),
  ]} />;
  const openDl = (r: Rec) => { const k = fileKind(r.link); return r.link ? <span className="lib-acts" onClick={e => e.stopPropagation()}>
    <a className="btn ghost sm" href={r.link} target="_blank" rel="noreferrer">Open {I.ext}</a>
    {k.uploaded && <a className="icon-btn" href={r.link} download aria-label={`Download ${r.title}`} title="Download">{I.download}</a>}
  </span> : <span className="tiny muted">No file yet</span>; };
  const Thumb = ({ r, big }: { r: Rec; big?: boolean }) => { const k = fileKind(r.link); const src = k.image ? thumbUrl(r.link, big ? 600 : 160) : thumbUrl(r.thumb, big ? 600 : 160);
    return <span className={'lib-thumb ' + k.tone + (big ? ' big' : '')}>{src ? <img src={src} alt="" loading="lazy" /> : <>{FILE_ICON}<b>{k.ext && k.uploaded ? k.ext.toUpperCase() : ''}</b></>}</span>; };

  return <div className="stack library" style={{ gap: 16 }}>
    <div className="row lib-bar">
      <div className="lib-search"><span aria-hidden="true">{I.search}</span><input className="input" placeholder="Search the library" aria-label="Search the library" value={q} onChange={e => setQ(e.target.value)} /></div>
      <span className="spacer" />
      <div className="seg icon-seg" role="group" aria-label="View">
        <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}>{I.list} List</button>
        <button className={view === 'cards' ? 'on' : ''} onClick={() => setView('cards')}>{I.grid} Cards</button></div>
      {can('marketing', 'create') && <button className="btn" onClick={() => create('library', { type: cat || null })}>{I.plus} Add file</button>}
    </div>
    <div className="lib-cats" role="group" aria-label="Categories">
      <button className={'lib-cat' + (!cat ? ' on' : '')} onClick={() => setCat('')}>All <span>{all.length}</span></button>
      {LIBRARY_CATEGORIES.map(c => <button key={c} className={'lib-cat' + (cat === c ? ' on' : '')} onClick={() => setCat(cat === c ? '' : c)}>{categoryLabel(c)}{counts(c) ? <span>{counts(c)}</span> : null}</button>)}
    </div>
    {!rows ? <p className="small muted">Loading…</p> : !list.length ? <div className="card"><Empty title={all.length ? 'Nothing matches' : 'Your brand folder is empty'}>
      {all.length ? 'Try another search or category.' : 'Add your brand guidelines, logos, fonts and photography, as files or Google Drive links.'}</Empty></div>
    : view === 'list' ? <div className="card flush lib-list">{list.map(r => { const k = fileKind(r.link);
      return <div key={r.id} className="lib-row" data-id={r.id} onClick={() => open('library', r.id)}>
        <Thumb r={r} />
        <div className="lib-main"><b className="lib-name">{r.title}</b>{r.notes && <span className="tiny muted lib-desc">{String(r.notes).split('\n')[0]}</span>}</div>
        <span className="lib-type">{k.label}</span>
        <span className="lib-catname">{r.type ? categoryLabel(r.type) : <span className="muted">No category</span>}</span>
        <span className="tiny muted lib-when">{r._updated_at ? `Updated ${ago(r._updated_at)}` : ''}</span>
        {openDl(r)}{actions(r)}
      </div>; })}</div>
    : <div className="lib-cards">{list.map(r => { const k = fileKind(r.link);
      return <article key={r.id} className="lib-card" data-id={r.id} onClick={() => open('library', r.id)}>
        <Thumb r={r} big />
        <div className="lib-card-body"><b className="lib-name">{r.title}</b>
          <span className="tiny muted">{[k.label, r.type ? categoryLabel(r.type) : null].filter(Boolean).join(' · ')}</span>
          <div className="row nowrap" style={{ gap: 6, marginTop: 6 }}>{openDl(r)}<span className="spacer" />{actions(r)}</div></div>
      </article>; })}</div>}
  </div>;
}
