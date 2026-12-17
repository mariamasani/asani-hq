// Brand & Marketing › Brand Library: a tidy brand folder. Search, filter by category, folders inside a category,
// open or download, edit, move, remove.
import { useEffect, useMemo, useState } from 'react';
import { LIBRARY_CATEGORIES } from '../../shared/collections';
import { api, ago, useApi, useSession, useStored } from '../lib';
import { useActions } from '../actions';
import { useRecords, type Rec } from '../records';
import { Empty, I, MoreMenu } from '../ui';
import { thumbUrl } from '../studio';
import { categoryLabel, fileKind } from '../library';

const FOLDER_ICON = <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>;
type Folder = { category: string; name: string; count: number };
const same = (a?: string | null, b?: string | null) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
const FILE_ICON = <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></svg>;

export default function Library() {
  const { can, toast } = useSession();
  const { open, create, version } = useActions();
  const { rows, reload, setRows } = useRecords('library');
  useEffect(() => { reload(); }, [version]);
  const [q, setQ] = useState(''), [cat, setCatRaw] = useState(''), [folder, setFolder] = useState<string | null>(null);
  const setCat = (c: string) => { setCatRaw(c); setFolder(null); };
  const [view, setView] = useStored<'list' | 'cards'>('asani.library.view', 'list');
  const fold = useApi<{ folders: Folder[] }>('/library/folders', [version, rows?.length]);
  const [dialog, setDialog] = useState<null | { kind: 'new' } | { kind: 'rename'; f: Folder } | { kind: 'move'; r: Rec }>(null);
  const all = rows || [];
  // inside a category (and not searching), files sit in their folders; everywhere else the list is flat
  const browsing = !!cat && !q;
  const folders = (fold.data?.folders || []).filter(f => f.category === cat);
  const list = useMemo(() => all.filter(r => !cat || r.type === cat)
    .filter(r => !browsing || (folder ? same(r.folder, folder) : !r.folder))
    .filter(r => !q || [r.title, r.notes, r.type, r.folder].some(x => String(x || '').toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => String(b._updated_at || '').localeCompare(String(a._updated_at || ''))), [all, q, cat, folder, browsing]);
  const counts = (c: string) => all.filter(r => r.type === c).length;
  const where = (r: Rec) => r.type ? categoryLabel(r.type) + (r.folder ? ` › ${r.folder}` : '') : null;
  const afterFolders = (res: { folders: Folder[] }) => { fold.reload(); reload(); return res; };
  const saveFolder = async (name: string) => {
    if (!dialog) return;
    try {
      if (dialog.kind === 'new') { afterFolders(await api('/library/folders', { body: { category: cat, name } })); toast('Folder added'); }
      if (dialog.kind === 'rename') { afterFolders(await api('/library/folders', { method: 'PATCH', body: { category: dialog.f.category, name: dialog.f.name, to: name } })); if (same(folder, dialog.f.name)) setFolder(name); toast('Folder renamed'); }
      if (dialog.kind === 'move') { await api(`/records/library/${dialog.r.id}`, { method: 'PATCH', body: { folder: name || null } }); reload(); fold.reload(); toast(name ? `Moved to ${name}` : `Moved to the top of ${categoryLabel(dialog.r.type)}`); }
      setDialog(null);
    } catch (e: any) { toast(e.message); }
  };
  const removeFolder = async (f: Folder) => {
    if (!confirm(`Remove the folder “${f.name}”?${f.count ? ` Its ${f.count} file${f.count === 1 ? '' : 's'} stay in ${categoryLabel(f.category)}, at the top.` : ''}`)) return;
    try { afterFolders(await api('/library/folders', { method: 'DELETE', body: { category: f.category, name: f.name } })); if (same(folder, f.name)) setFolder(null); toast('Folder removed'); } catch (e: any) { toast(e.message); }
  };
  const remove = async (r: Rec) => {
    if (!confirm(`Remove “${r.title}” from the library? An admin can restore it.`)) return;
    try { await api(`/records/library/${r.id}`, { method: 'DELETE' }); setRows(rs => (rs || []).filter(x => x.id !== r.id)); toast('Removed'); } catch (e: any) { toast(e.message); }
  };
  const actions = (r: Rec) => <MoreMenu label={`More options for ${r.title}`} items={[
    { label: 'Edit details', onClick: () => open('library', r.id) },
    ...(r.type && can('marketing', 'edit', r._created_by) ? [{ label: 'Move to folder', onClick: () => setDialog({ kind: 'move', r }) }] : []),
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
      {browsing && !folder && can('marketing', 'create') && <button className="btn ghost" onClick={() => setDialog({ kind: 'new' })}>{I.plus} New folder</button>}
      {can('marketing', 'create') && <button className="btn" onClick={() => create('library', { type: cat || null, folder: browsing ? folder : null })}>{I.plus} Add file</button>}
    </div>
    <div className="lib-cats" role="group" aria-label="Categories">
      <button className={'lib-cat' + (!cat ? ' on' : '')} onClick={() => setCat('')}>All <span>{all.length}</span></button>
      {LIBRARY_CATEGORIES.map(c => <button key={c} className={'lib-cat' + (cat === c ? ' on' : '')} onClick={() => setCat(cat === c ? '' : c)}>{categoryLabel(c)}{counts(c) ? <span>{counts(c)}</span> : null}</button>)}
    </div>
    {browsing && <div className="lib-crumbs" aria-label="Where you are">
      {folder ? <><button className="linkish" onClick={() => setFolder(null)}>{categoryLabel(cat)}</button><span aria-hidden="true">›</span><b>{folder}</b></> : <b>{categoryLabel(cat)}</b>}
    </div>}
    {browsing && !folder && folders.length > 0 && <div className="lib-folders">{folders.map(f => <div key={f.name} className="lib-folder" data-folder={f.name}
      role="button" tabIndex={0} onClick={() => setFolder(f.name)} onKeyDown={e => { if (e.key === 'Enter') setFolder(f.name); }}>
      <span className="lib-folder-ic">{FOLDER_ICON}</span>
      <span className="lib-folder-main"><b>{f.name}</b><span className="tiny muted">{f.count ? `${f.count} file${f.count === 1 ? '' : 's'}` : 'Empty'}</span></span>
      <span onClick={e => e.stopPropagation()}><MoreMenu label={`More options for the folder ${f.name}`} items={[
        ...(can('marketing', 'edit') ? [{ label: 'Rename', onClick: () => setDialog({ kind: 'rename', f }) }] : []),
        ...(can('marketing', 'delete') ? [{ label: 'Remove folder', onClick: () => removeFolder(f), danger: true }] : []),
      ]} /></span>
    </div>)}</div>}
    {dialog && <FolderDialog
      title={dialog.kind === 'new' ? `New folder in ${categoryLabel(cat)}` : dialog.kind === 'rename' ? 'Rename folder' : `Move “${dialog.r.title}”`}
      initial={dialog.kind === 'rename' ? dialog.f.name : dialog.kind === 'move' ? dialog.r.folder || '' : ''}
      choices={dialog.kind === 'move' ? (fold.data?.folders || []).filter(f => f.category === dialog.r.type).map(f => f.name) : undefined}
      top={dialog.kind === 'move' ? `Top of ${categoryLabel(dialog.r.type)}` : undefined}
      onSave={saveFolder} onClose={() => setDialog(null)} />}
    {!rows ? <p className="small muted">Loading…</p> : !list.length ? (browsing && (folder || folders.length) ? <p className="small muted lib-empty-folder">{folder ? 'Nothing in this folder yet. Add a file, or move one here from its menu.' : 'No loose files here; they’re all in folders.'}</p>
      : <div className="card"><Empty title={all.length ? 'Nothing matches' : 'Your brand folder is empty'}>
      {all.length ? 'Try another search or category.' : 'Add your brand guidelines, logos, fonts and photography, as files or Google Drive links.'}</Empty></div>)
    : view === 'list' ? <div className="card flush lib-list">{list.map(r => { const k = fileKind(r.link);
      return <div key={r.id} className="lib-row" data-id={r.id} onClick={() => open('library', r.id)}>
        <Thumb r={r} />
        <div className="lib-main"><b className="lib-name">{r.title}</b>{r.notes && <span className="tiny muted lib-desc">{String(r.notes).split('\n')[0]}</span>}</div>
        <span className="lib-type">{k.label}</span>
        <span className="lib-catname">{where(r) || <span className="muted">No category</span>}</span>
        <span className="tiny muted lib-when">{r._updated_at ? `Updated ${ago(r._updated_at)}` : ''}</span>
        {openDl(r)}{actions(r)}
      </div>; })}</div>
    : <div className="lib-cards">{list.map(r => { const k = fileKind(r.link);
      return <article key={r.id} className="lib-card" data-id={r.id} onClick={() => open('library', r.id)}>
        <Thumb r={r} big />
        <div className="lib-card-body"><b className="lib-name">{r.title}</b>
          <span className="tiny muted">{[k.label, where(r)].filter(Boolean).join(' · ')}</span>
          <div className="row nowrap" style={{ gap: 6, marginTop: 6 }}>{openDl(r)}<span className="spacer" />{actions(r)}</div></div>
      </article>; })}</div>}
  </div>;
}

// naming a folder, or choosing one to move a file into
function FolderDialog({ title, initial, choices, top, onSave, onClose }: { title: string; initial: string; choices?: string[]; top?: string; onSave: (name: string) => void; onClose: () => void }) {
  const [v, setV] = useState(initial);
  return <div className="modal-scrim" onClick={onClose}><form className="modal folder-dialog" role="dialog" aria-label={title} onClick={e => e.stopPropagation()}
    onSubmit={e => { e.preventDefault(); if (choices || v.trim()) onSave(v.trim()); }}>
    <h3 style={{ margin: 0 }}>{title}</h3>
    {choices ? <select className="select input" aria-label="Folder" value={v} onChange={e => setV(e.target.value)}>
      <option value="">{top}</option>{choices.map(c => <option key={c} value={c}>{c}</option>)}</select>
      : <input className="input" autoFocus aria-label="Folder name" placeholder="Folder name" maxLength={60} value={v} onChange={e => setV(e.target.value)} />}
    {choices && !choices.length && <p className="tiny muted" style={{ margin: 0 }}>No folders in this category yet. Open the category and add one with “New folder”.</p>}
    <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" type="submit">{choices ? 'Move' : 'Save'}</button></div>
  </form></div>;
}
