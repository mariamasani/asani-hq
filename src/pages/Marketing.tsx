import { useEffect, useState } from 'react';
import { optionLabel } from '../../shared/collections';
import { useSub } from '../nav';
import { SectionOverview } from '../ui';
import { fmtDate, money, pct, useApi, useSession, int, logoSrc } from '../lib';
import { useActions } from '../actions';
import { CollectionView, useRecords } from '../records';
import { Empty, I, Kpi, NotConnected, PageHead, Seg, embedUrl } from '../ui';
import ContentStudio from './ContentStudio';

export default function Marketing() {
  const sub = useSub('marketing');
  if (!sub) return <SectionOverview section="marketing" title="Brand & Marketing" />;
  const tab = sub.key;
  return <>
    {tab !== 'content' && <PageHead title={sub.label} />}
    {tab === 'library' && <Library />}
    {tab === 'content' && <ContentStudio />}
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
        {LIB_TYPES.map(t => <button key={t} className={'chip' + (type === t ? ' on' : '')} onClick={() => setType(t)}>{optionLabel(t)}</button>)}</div>
      <span className="spacer" />{can('marketing', 'create') && <button className="btn" onClick={() => create('library', { type: type || null })}>{I.plus} Add</button>}
    </div>
    <p className="small muted" style={{ marginTop: -6 }}>Files live in Google Drive. Paste the link here and it previews inside Aṣani HQ.</p>
    {!rows ? <p className="small muted">Loading…</p> : !list.length ? <div className="card"><Empty title="Nothing here yet">Add your brand strategy, guidelines and logo folder from Drive.</Empty></div> :
      <div className="grid g4">{list.map(r => <div key={r.id} className="card flush" style={{ cursor: 'pointer' }} onClick={() => open('library', r.id)}>
        <div style={{ aspectRatio: '16 / 10', background: r.thumb && !embedUrl(r.thumb) ? `center / cover url("${r.thumb}")` : 'var(--powder-50)', display: 'grid', placeItems: 'center', borderBottom: '1px solid var(--line-2)' }}>
          {!(r.thumb && !embedUrl(r.thumb)) && <img src={logoSrc('main')} alt="" style={{ width: '38%', opacity: .35 }} />}</div>
        <div style={{ padding: 14 }}><div className="eyebrow">{optionLabel(r.type) || 'Brand'}</div><div className="strong" style={{ marginTop: 4 }}>{r.title}</div>
          <div className="tiny muted" style={{ marginTop: 6 }}>{embedUrl(r.link) ? 'Previews from Drive' : r.link ? 'External link' : 'Notes only'}</div></div>
      </div>)}</div>}
  </>;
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
          <tbody>{d.campaigns.map((c: any) => <tr key={c.id}><td><b>{c.name}</b><div className="tiny muted">{c.channel.toUpperCase()} · {optionLabel(c.status)}</div></td><td className="small">{c.sendTime ? fmtDate(c.sendTime) : '–'}</td>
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
