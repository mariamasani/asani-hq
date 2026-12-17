// Brand & Marketing › Influencer & PR: a light relationship tracker. Table first (sortable, filterable), with the
// board still a click away. Everything else about a contact opens in its own drawer.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { COLLECTION_MAP, CREATOR_STATUS, optionLabel } from '../../shared/collections';
import { fmtDate, money, useSession, useStored } from '../lib';
import { useActions } from '../actions';
import { RecordBoard, RelationName, useRecords, type Rec } from '../records';
import { Empty, I } from '../ui';
import { STATUS_TONE, STEPS, STEP_LABEL, compactNumber, outreach } from '../creators';

const PLATFORMS = COLLECTION_MAP.creators.fields.find(f => f.key === 'platform')!.options!;
type SortKey = 'name' | 'platform' | 'audience' | 'engagement' | 'status' | 'delivered_on';

export function StatusTag({ v }: { v?: string | null }) {
  if (!v) return <span className="muted">–</span>;
  return <span className={'crm-tag ' + (STATUS_TONE[v] || 'neutral')}>{optionLabel(v)}</span>;
}

export default function Creators() {
  const { can } = useSession();
  const { open, create, version } = useActions();
  const { rows, reload } = useRecords('creators');
  useEffect(() => { reload(); }, [version]);
  const [view, setView] = useStored<'table' | 'board'>('asani.creators.view', 'table');
  const [q, setQ] = useState(''), [status, setStatus] = useState(''), [platform, setPlatform] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'name', dir: 1 });
  const all = rows || [];
  const list = useMemo(() => all
    .filter(r => !q || [r.name, r.handle, r.contact, r.notes].some(x => String(x || '').toLowerCase().includes(q.toLowerCase())))
    .filter(r => !status || r.status === status).filter(r => !platform || r.platform === platform)
    .sort((a, b) => {
      const k = sort.key;
      const x = k === 'status' ? CREATOR_STATUS.indexOf(a.status) : a[k], y = k === 'status' ? CREATOR_STATUS.indexOf(b.status) : b[k];
      if (x == null || x === '') return 1; if (y == null || y === '') return -1;
      return (typeof x === 'number' ? x - y : String(x).localeCompare(String(y))) * sort.dir;
    }), [all, q, status, platform, sort]);
  const counts = Object.fromEntries(CREATOR_STATUS.map(s => [s, all.filter(r => r.status === s).length]));
  const Th = ({ k, children, r }: { k: SortKey; children: ReactNode; r?: boolean }) => <th className={r ? 'r' : ''} aria-sort={sort.key === k ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
    <button className="th-sort" onClick={() => setSort({ key: k, dir: sort.key === k ? (sort.dir === 1 ? -1 : 1) : (k === 'audience' || k === 'engagement' ? -1 : 1) })}>{children}{sort.key === k && (sort.dir === 1 ? I.up : I.down)}</button></th>;

  return <div className="stack creators" style={{ gap: 16 }}>
    <div className="crm-pipeline" aria-label="Relationships by status">{CREATOR_STATUS.map(s => <button key={s} className={'crm-stage ' + (STATUS_TONE[s] || 'neutral') + (status === s ? ' on' : '')} onClick={() => setStatus(status === s ? '' : s)}>
      <b className="num">{counts[s]}</b><span>{optionLabel(s)}</span></button>)}</div>
    <div className="row">
      <input className="input" style={{ maxWidth: 260 }} placeholder="Search names, handles, notes" aria-label="Search contacts" value={q} onChange={e => setQ(e.target.value)} />
      <label className="mini-select">Status<select value={status} onChange={e => setStatus(e.target.value)} aria-label="Status filter"><option value="">All</option>{CREATOR_STATUS.map(s => <option key={s} value={s}>{optionLabel(s)}</option>)}</select></label>
      <label className="mini-select">Platform<select value={platform} onChange={e => setPlatform(e.target.value)} aria-label="Platform filter"><option value="">All</option>{PLATFORMS.map(s => <option key={s} value={s}>{optionLabel(s)}</option>)}</select></label>
      <span className="spacer" />
      <div className="seg icon-seg" role="group" aria-label="View">
        <button className={view === 'table' ? 'on' : ''} onClick={() => setView('table')}>{I.list} Table</button>
        <button className={view === 'board' ? 'on' : ''} onClick={() => setView('board')}>{I.grid} Board</button></div>
      {can('marketing', 'create') && <button className="btn" onClick={() => create('creators', { status: 'shortlist' })}>{I.plus} Add contact</button>}
    </div>
    {!rows ? <div className="card muted small">Loading…</div> : !all.length ? <div className="card"><Empty title="No contacts yet">Add the influencers, journalists and creators you’d like to work with.</Empty></div>
      : view === 'board' ? <RecordBoard collection="creators" rows={list} onOpen={r => open('creators', r.id)} onMoved={reload}
        render={r => <div className="row small muted" style={{ gap: 6 }}>{r.handle && <span>{r.handle}</span>}{compactNumber(r.audience) && <span>· {compactNumber(r.audience)}</span>}</div>} />
      : <div className="card flush">{!list.length ? <Empty title="Nothing matches" /> : <div className="table-wrap"><table className="t crm-table">
        <thead><tr><Th k="name">Contact</Th><Th k="platform">Platform</Th><Th k="audience" r>Audience</Th><Th k="engagement" r>Engagement</Th><Th k="status">Status</Th>
          <th>Outreach</th><th>Product sent</th><Th k="delivered_on">Delivery</Th><th>Content</th></tr></thead>
        <tbody>{list.map(r => { const o = outreach(r);
          return <tr key={r.id} className="click" data-id={r.id} onClick={() => open('creators', r.id)}>
            <td><div className="crm-who"><span className="crm-avatar">{(r.name || '?').trim()[0]?.toUpperCase()}</span><div><b>{r.name}</b>
              <div className="tiny muted">{[r.handle, r.contact].filter(Boolean).join(' · ') || '–'}</div></div></div></td>
            <td>{r.platform ? <span className={'plat ' + r.platform}>{optionLabel(r.platform)}</span> : <span className="muted">–</span>}</td>
            <td className="r num">{compactNumber(r.audience) ?? <span className="muted">–</span>}</td>
            <td className="r num">{r.engagement != null ? `${r.engagement}%` : <span className="muted" title="Not known">–</span>}</td>
            <td><StatusTag v={r.status} /></td>
            <td><span className="steps" aria-label={STEPS.map(s => `${STEP_LABEL[s]}: ${o[s] ? 'yes' : 'not yet'}`).join(', ')}>
              {STEPS.map(s => <i key={s} className={o[s] ? 'on' : ''} title={`${STEP_LABEL[s]}: ${o[s] ? 'yes' : 'not yet'}`} />)}</span></td>
            <td className="small">{r.products_sent?.length ? <RelationName collection="products" id={r.products_sent} /> : r.gifting ? r.gifting : <span className="muted">–</span>}</td>
            <td className="small nowrap">{r.delivered_on ? fmtDate(r.delivered_on) : <span className="muted">–</span>}</td>
            <td onClick={e => e.stopPropagation()}>{r.content_link ? <a className="crm-link" href={r.content_link} target="_blank" rel="noreferrer">View {I.ext}</a>
              : r.status === 'posted' ? <span className="small">Posted</span> : r.status === 'no post' ? <span className="small muted">No post</span> : <span className="muted">–</span>}</td>
          </tr>; })}</tbody></table></div>}</div>}
    {all.length > 0 && <p className="tiny muted" style={{ margin: 0 }}>Outreach dots: contacted · agreed · product sent · delivered · content live. Open a contact for cost, deliverables, campaign and notes{all.some(r => r.cost) ? ` · total cost so far ${money(all.reduce((a, r) => a + (Number(r.cost) || 0), 0))}` : ''}.</p>}
  </div>;
}
