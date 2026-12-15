import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, fmtDate, money, pct, useApi, useSession, int, logoSrc } from '../lib';
import { useActions } from '../actions';
import { CalNav, Calendar, type CalItem } from '../calendar';
import { CollectionView, RecordBoard, RecordTable, useRecords, type Rec } from '../records';
import { Empty, I, Kpi, NotConnected, Seg, Status, Tabs, embedUrl } from '../ui';

export default function Marketing() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'content';
  return <>
    <div className="page-head"><div><div className="eyebrow">Brand & Marketing</div><h1>The Aṣani world</h1>
      <p>Brand library, social content, ideas, campaigns, email and SMS, and the people you work with.</p></div></div>
    <Tabs value={tab} onChange={t => setParams({ tab: t })} items={[
      { key: 'content', label: 'Social content' }, { key: 'grid', label: 'Instagram grid' }, { key: 'ideas', label: 'Ideas' },
      { key: 'campaigns', label: 'Campaigns' }, { key: 'email', label: 'Email & SMS' }, { key: 'creators', label: 'Influencer & PR' }, { key: 'library', label: 'Brand library' },
    ]} />
    {tab === 'library' && <Library />}
    {tab === 'content' && <Content />}
    {tab === 'grid' && <Grid />}
    {tab === 'ideas' && <Ideas />}
    {tab === 'campaigns' && <CollectionView collection="campaigns" defaults={{ status: 'planning', make_tasks: true }}
      intro="Open a campaign to see its posts, email and SMS sends, creators, expenses and tasks together. Tick “create the key tasks” and the Planner fills itself in." />}
    {tab === 'email' && <Email />}
    {tab === 'creators' && <CollectionView collection="creators" board defaults={{ status: 'shortlist' }} intro="Who you’ve contacted, what you sent, what it cost and what they posted." />}
  </>;
}

const LIB_TYPES = ['brand strategy', 'brand guidelines', 'logo files', 'typography', 'colour palette', 'brand messaging', 'photography', 'packaging designs', 'creative assets'];
function Library() {
  const { can } = useSession();
  const { open, create, version } = useActions();
  const { rows, reload } = useRecords('library');
  const [type, setType] = useState('');
  useEffect(() => { reload(); }, [version]);
  const list = (rows || []).filter(r => !type || r.type === type);
  return <>
    <div className="row" style={{ marginBottom: 16 }}>
      <div className="chips"><button className={'chip' + (!type ? ' on' : '')} onClick={() => setType('')}>All</button>
        {LIB_TYPES.map(t => <button key={t} className={'chip' + (type === t ? ' on' : '')} onClick={() => setType(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}</div>
      <span className="spacer" />{can('marketing', 'create') && <button className="btn" onClick={() => create('library', { type: type || null })}>{I.plus} Add</button>}
    </div>
    <p className="small muted" style={{ marginTop: -6 }}>Files live in Google Drive. Paste the link here and it previews inside Aṣani HQ.</p>
    {!rows ? <p className="small muted">Loading…</p> : !list.length ? <div className="card"><Empty title="Nothing here yet">Add your brand strategy, guidelines and logo folder from Drive.</Empty></div> :
      <div className="grid g4">{list.map(r => <div key={r.id} className="card flush" style={{ cursor: 'pointer' }} onClick={() => open('library', r.id)}>
        <div style={{ aspectRatio: '16 / 10', background: r.thumb && !embedUrl(r.thumb) ? `center / cover url("${r.thumb}")` : 'var(--powder-50)', display: 'grid', placeItems: 'center', borderBottom: '1px solid var(--line-2)' }}>
          {!(r.thumb && !embedUrl(r.thumb)) && <img src={logoSrc('main')} alt="" style={{ width: '38%', opacity: .35 }} />}</div>
        <div style={{ padding: 14 }}><div className="eyebrow">{r.type || 'brand'}</div><div className="strong" style={{ marginTop: 4 }}>{r.title}</div>
          <div className="tiny muted" style={{ marginTop: 6 }}>{embedUrl(r.link) ? 'Previews from Drive' : r.link ? 'External link' : 'Notes only'}</div></div>
      </div>)}</div>}
  </>;
}

function Content() {
  const { can } = useSession();
  const { open, create, version } = useActions();
  const { rows, reload } = useRecords('posts');
  const [mode, setMode] = useState<'calendar' | 'table' | 'board'>('calendar');
  const [anchor, setAnchor] = useState(new Date());
  useEffect(() => { reload(); }, [version]);
  const items: CalItem[] = useMemo(() => (rows || []).filter(r => r.date).map(r => ({ id: r.id, collection: 'posts', source: 'hq', title: r.title, start: r.date,
    category: 'content', status: r.status, done: r.status === 'published' })), [rows]);
  const slot = (day: string, hour?: number) => { if (!can('marketing', 'create')) return; const d = new Date(day + 'T00:00:00'); d.setHours(hour ?? 18, 0, 0, 0); create('posts', { status: 'planned', platform: ['instagram'], date: d.toISOString() }); };
  return <div className="stack" style={{ gap: 14 }}>
    <div className="row">{mode === 'calendar' && <CalNav view="month" anchor={anchor} setAnchor={setAnchor} />}<span className="spacer" />
      <Seg value={mode} onChange={setMode} items={[{ key: 'calendar', label: 'Calendar' }, { key: 'table', label: 'Table' }, { key: 'board', label: 'Board' }]} />
      {can('marketing', 'create') && <button className="btn" onClick={() => create('posts', { status: 'idea', platform: ['instagram'] })}>{I.plus} New post</button>}</div>
    {!rows ? <p className="small muted">Loading…</p>
      : mode === 'calendar' ? <div className="card"><Calendar view="month" anchor={anchor} items={items} onItem={i => open('posts', i.id)} onSlot={slot} onMoved={reload} />
        <p className="tiny muted" style={{ marginTop: 10 }}>Drag a post to another day to reschedule it. Scheduled posts also show in the Planner.</p></div>
      : mode === 'table' ? <RecordTable collection="posts" rows={rows} onOpen={r => open('posts', r.id)} />
      : <RecordBoard collection="posts" rows={rows} onOpen={r => open('posts', r.id)} onMoved={reload} />}
  </div>;
}

function Grid() {
  const { rows, reload } = useRecords('posts');
  const { open, version } = useActions();
  const { toast, can } = useSession();
  const [drafts, setDrafts] = useState(true);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  useEffect(() => { reload(); }, [version]);
  const posts = (rows || []).filter(r => (r.platform || []).includes('instagram') && !['story'].includes(r.format) && (drafts || ['scheduled', 'published', 'awaiting approval'].includes(r.status)))
    .sort((a, b) => String(b.date || '9999').localeCompare(String(a.date || '9999')));
  // dropping one planned post on another swaps their dates, so the feed order changes
  const swap = async (a: Rec, b: Rec) => {
    if (a.id === b.id) return;
    if (a.status === 'published' || b.status === 'published') { toast('Published posts stay where they are'); return; }
    await Promise.all([api(`/records/posts/${a.id}`, { method: 'PATCH', body: { date: b.date || null } }), api(`/records/posts/${b.id}`, { method: 'PATCH', body: { date: a.date || null } })]);
    toast('Swapped'); reload();
  };
  return <div className="grid g2 top">
    <div className="card">
      <div className="card-head"><h2>Feed preview</h2><label className="check small"><input type="checkbox" checked={drafts} onChange={e => setDrafts(e.target.checked)} />Include ideas + drafts</label></div>
      {!posts.length ? <Empty title="No Instagram posts yet">Plan posts with a cover image to see the grid.</Empty> :
        <div className="ig">{posts.map(p => <div key={p.id} className={'cell' + (p.image ? '' : ' ph') + (over === p.id ? ' over' : '') + (p.status === 'published' ? ' live' : '')}
          draggable={p.status !== 'published' && can('marketing', 'edit', p._created_by)} onDragStart={() => setDrag(p.id)} onDragOver={e => { e.preventDefault(); setOver(p.id); }}
          onDragLeave={() => setOver(null)} onDrop={() => { setOver(null); const a = posts.find(x => x.id === drag); if (a) swap(a, p); }} onClick={() => open('posts', p.id)}>
          {p.image && !embedUrl(p.image) ? <img src={p.image} alt="" /> : <span>{p.title}</span>}
          <span className="lbl">{p.date ? fmtDate(p.date) : 'No date'} · {p.status}</span>
        </div>)}</div>}
    </div>
    <div className="card quiet"><h2>How it works</h2>
      <p className="small soft">Newest sits top left, like your profile. Drag one planned post onto another to swap their dates and see how the feed flows. Published posts are fixed.</p>
      <p className="small soft">Add a cover image to a post (upload or paste a link) to see it here. Stories and posts not tagged Instagram are left out.</p></div>
  </div>;
}

function Ideas() {
  const { toast, can } = useSession();
  const { open, version, bump } = useActions();
  const [day, setDay] = useState('');
  const toPost = async (r: Rec) => { const res = await api(`/records/ideas/${r.id}/convert`, { body: { date: day ? new Date(day + 'T18:00:00').toISOString() : null } }); toast('Now in the content calendar'); bump(); open('posts', res.id); };
  return <div key={version}><CollectionView collection="ideas" board defaults={{ status: 'new', type: 'content idea' }}
    intro="Hooks, concepts, references, UGC ideas and trends. When one’s ready, open it and turn it into a post."
    extra={r => can('marketing', 'create') && r.status !== 'scheduled' ? <div className="notice row">
      <span style={{ flex: 1 }}>Ready to use this one?</span><input type="date" className="input" style={{ width: 150, height: 30 }} value={day} onChange={e => setDay(e.target.value)} />
      <button className="btn sm" onClick={() => toPost(r)}>Turn into a post</button></div> : null} /></div>;
}

function Email() {
  const k = useApi<any>('/marketing/klaviyo');
  const [mode, setMode] = useState<'performance' | 'plan'>('performance');
  const d = k.data;
  return <div className="stack" style={{ gap: 16 }}>
    <div className="row"><Seg value={mode} onChange={setMode} items={[{ key: 'performance', label: 'Klaviyo performance' }, { key: 'plan', label: 'Send plan' }]} /><span className="spacer" />
      {mode === 'performance' && d?.connected && <><span className="tiny muted">{d._cachedAt ? `Updated ${new Date(d._cachedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : ''}</span>
        <button className="btn ghost sm" onClick={() => k.reload('?refresh=1')}>{I.refresh} Refresh</button></>}</div>
    {mode === 'plan' ? <CollectionView collection="crm" board defaults={{ status: 'planning', channel: 'email' }} intro="Plan sends here, build and send them in Klaviyo. Paste the Klaviyo campaign ID on a send to pull its results." />
      : k.error ? <div className="error">{k.error}</div> : !d ? <p className="small muted">Loading Klaviyo…</p> : d.connected === false ? <NotConnected what="Klaviyo" /> : d.error ? <div className="error">{d.error}</div> : <>
        {d.reportError && <div className="notice">{d.reportError}</div>}
        <div className="grid g4">
          <Kpi label="Campaign revenue · 90 days" value={money(d.totals.campaignRevenue)} sub={`${d.totals.sends} sends`} />
          <Kpi label="Flow revenue · 90 days" value={money(d.totals.flowRevenue)} sub="Automations" />
          <Kpi label="Email open rate" value={pct(d.totals.email.open)} sub={`${pct(d.totals.email.click)} click · ${pct(d.totals.email.conversion)} convert`} />
          <Kpi label="Unsubscribe rate" value={pct(d.totals.email.unsub, 2)} sub={`SMS ${pct(d.totals.sms.unsub, 2)}`} />
        </div>
        <div className="card flush"><div className="card-head" style={{ padding: '16px 18px 0' }}><h2>Campaigns</h2></div><div className="table-wrap"><table className="t">
          <thead><tr><th>Campaign</th><th>Sent</th><th className="r">Recipients</th><th className="r">Open</th><th className="r">Click</th><th className="r">Conversion</th><th className="r">Unsub</th><th className="r">Revenue</th></tr></thead>
          <tbody>{d.campaigns.map((c: any) => <tr key={c.id}><td><b>{c.name}</b><div className="tiny muted">{c.channel.toUpperCase()} · {c.status}</div></td><td className="small">{c.sendTime ? fmtDate(c.sendTime) : '–'}</td>
            <td className="r num">{int(c.recipients)}</td><td className="r num">{c.channel === 'sms' ? '–' : pct(c.open_rate)}</td><td className="r num">{pct(c.click_rate)}</td><td className="r num">{pct(c.conversion_rate)}</td>
            <td className="r num">{pct(c.unsubscribe_rate, 2)}</td><td className="r num">{c.conversion_value != null ? money(c.conversion_value) : '–'}</td></tr>)}</tbody></table></div></div>
        <div className="card flush"><div className="card-head" style={{ padding: '16px 18px 0' }}><h2>Automated flows · last 90 days</h2></div>
          {!d.flows.length ? <p className="small muted" style={{ padding: '0 18px 16px' }}>No flow activity in the last 90 days.</p> : <div className="table-wrap"><table className="t">
          <thead><tr><th>Flow</th><th className="r">Recipients</th><th className="r">Open</th><th className="r">Click</th><th className="r">Conversion</th><th className="r">Unsub</th><th className="r">Revenue</th></tr></thead>
          <tbody>{d.flows.map((f: any) => <tr key={f.id}><td><b>{f.name}</b></td><td className="r num">{int(f.recipients)}</td><td className="r num">{pct(f.open_rate)}</td><td className="r num">{pct(f.click_rate)}</td>
            <td className="r num">{pct(f.conversion_rate)}</td><td className="r num">{pct(f.unsubscribe_rate, 2)}</td><td className="r num">{money(f.revenue)}</td></tr>)}</tbody></table></div>}</div>
      </>}
  </div>;
}
