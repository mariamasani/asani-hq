import { Fragment, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ACTIONS, ROLES, ROLE_HELP, ROLE_LABEL, SECTIONS, roleLevel, type Role } from '../../shared/collections';
import { api, ago, bumpLogo, disablePush, enablePush, pushState, type PushState, download, fmtDate, rememberTheme, toCsv, useApi, useSession } from '../lib';
import { DEFAULT_THEME, THEME_COLOURS, isHex } from '../../shared/theme';
import { Avatar, Drawer, Empty, I, PageHead, Status, Tabs } from '../ui';
import { settingsPages, useSettingsTab } from '../nav';

export default function Settings() {
  const { me } = useSession();
  const pages = settingsPages(me.perms);
  const [tab, setTab] = useSettingsTab(pages);
  return <>
    <PageHead title="Settings" />
    <Tabs value={tab} onChange={setTab} items={pages} />
    {tab === 'profile' && <Profile />}
    {me.perms.manageUsers && tab === 'people' && <People />}
    {me.perms.manageUsers && tab === 'teams' && <Teams />}
    {me.perms.manageUsers && tab === 'permissions' && <Permissions />}
    {me.perms.manageUsers && tab === 'activity' && <Activity />}
    {me.perms.manageUsers && tab === 'integrations' && <Integrations />}
    {me.perms.manageUsers && tab === 'workspace' && <Workspace />}
    {me.perms.superAdmin && tab === 'brand' && <Brand />}
  </>;
}

// ── profile ──
// sections every team member can open whatever their team: Home, their own Inbox and the Planner
const ALWAYS_OPEN = ['overview', 'inbox', 'planner'];
const NOTIFY = [['assigned', 'Someone assigns me something'], ['due', 'My tasks are due or overdue'], ['compliance', 'Compliance documents are missing or due for review'],
  ['stock', 'Stock needs reordering'], ['mail', 'New email arrives in my Gmail (Inbox)'], ['integrations', 'An integration stops syncing (admins)']];
function Profile() {
  const { me, refresh, toast } = useSession();
  const u = me.user, s = u.settings || {};
  const [p, setP] = useState({ name: u.name, title: u.title });
  const [prefs, setPrefs] = useState({ home: s.home || '/', plannerView: s.plannerView || 'week', density: s.density || 'comfortable', adobeKit: s.adobeKit || '' });
  const [notify, setNotify] = useState<Record<string, boolean>>({ assigned: true, due: true, compliance: true, stock: true, mail: true, integrations: true, ...(s.notify || {}) });
  const [pw, setPw] = useState({ current: '', next: '' });
  const [err, setErr] = useState<string | null>(null);
  const sessions = useApi<any[]>('/me/sessions');
  const save = async () => { await api('/me', { method: 'PATCH', body: { ...p, settings: { ...prefs, notify } } }); try { prefs.adobeKit ? localStorage.setItem('asani:kit', prefs.adobeKit) : localStorage.removeItem('asani:kit'); } catch { /* ok */ } await refresh(); toast('Saved'); };
  const avatar = async (f: File) => { const fd = new FormData(); fd.append('file', f); try { await api('/me/avatar', { form: fd }); await refresh(); toast('Photo updated'); } catch (e: any) { toast(e.message); } };
  const changePw = async () => { setErr(null); try { await api('/me/password', { body: pw }); setPw({ current: '', next: '' }); toast('Password changed. Other devices are signed out.'); } catch (e: any) { setErr(e.message); } };
  return <div className="grid g2 top">
    <div className="stack" style={{ gap: 16 }}>
      <div className="card"><div className="card-head"><h2>Profile</h2></div>
        <div className="row" style={{ marginBottom: 16 }}><Avatar lg name={u.name || u.email} src={u.avatar} /><label className="btn ghost sm">Change photo<input hidden type="file" accept="image/*" onChange={e => e.target.files?.[0] && avatar(e.target.files[0])} /></label></div>
        <div className="form-grid">
          <label className="field">Name<input className="input" value={p.name} onChange={e => setP({ ...p, name: e.target.value })} /></label>
          <label className="field">Job title<input className="input" value={p.title} onChange={e => setP({ ...p, title: e.target.value })} placeholder="Founder" /></label>
          <label className="field wide">Email<input className="input" value={u.email} disabled /></label>
        </div>
        <div className="row" style={{ marginTop: 14, gap: 6 }}><span className="badge ink">{ROLE_LABEL[u.role as Role]}</span>{me.teams.map(t => <span key={t.id} className="badge">{t.name}</span>)}</div>
      </div>
      <div className="card"><div className="card-head"><h2>Display</h2></div>
        <div className="form-grid">
          <label className="field">Open Aṣani HQ on<select className="select input" value={prefs.home} onChange={e => setPrefs({ ...prefs, home: e.target.value })}>
            {SECTIONS.filter(x => me.access[x.key]?.includes('view')).map(x => <option key={x.key} value={x.path}>{x.label}</option>)}</select></label>
          <label className="field">Planner opens in<select className="select input" value={prefs.plannerView} onChange={e => setPrefs({ ...prefs, plannerView: e.target.value })}>
            {['day', 'week', 'month', 'agenda'].map(v => <option key={v} value={v}>{v[0].toUpperCase() + v.slice(1)} view</option>)}</select></label>
          <label className="field">Spacing<select className="select input" value={prefs.density} onChange={e => setPrefs({ ...prefs, density: e.target.value })}><option value="comfortable">Comfortable</option><option value="compact">Compact</option></select></label>
          <label className="field">Adobe Fonts kit ID<input className="input" value={prefs.adobeKit} placeholder="optional" onChange={e => setPrefs({ ...prefs, adobeKit: e.target.value })} /><span className="help">Loads licensed brand fonts from Adobe.</span></label>
        </div></div>
      <div className="card"><div className="card-head"><h2>Notifications</h2></div>
        <p className="small muted" style={{ marginTop: 0 }}>What appears under the bell.</p>
        <div className="stack">{NOTIFY.map(([k, l]) => <label key={k} className="check"><input type="checkbox" checked={notify[k] !== false} onChange={e => setNotify({ ...notify, [k]: e.target.checked })} />{l}</label>)}</div>
        <DeviceAlerts />
      </div>
      <div><button className="btn" onClick={save}>Save profile + preferences</button></div>
    </div>
    <div className="stack" style={{ gap: 16 }}>
      <div className="card"><div className="card-head"><h2>Google Calendar</h2></div>
        {!me.googleAvailable ? <p className="small muted" style={{ margin: 0 }}>Google isn’t set up for Aṣani HQ yet. A super admin adds the keys (see the setup guide).</p>
          : me.calendarConnected ? <div className="row"><span className="badge good">Connected</span><span className="small muted">{me.calendarCanWrite ? 'Meetings show in the Planner and you can add events.' : 'Read-only. Reconnect to add events.'}</span><span className="spacer" />
            {!me.calendarCanWrite && <a className="btn sm" href="/api/auth/google?consent=1">Reconnect</a>}
            <button className="btn ghost sm" onClick={async () => { await api('/me/google/disconnect', { method: 'POST' }); await refresh(); toast('Disconnected'); }}>Disconnect</button></div>
          : <div className="row"><span className="small muted">See meetings next to tasks and add events from the Planner.</span><span className="spacer" /><a className="btn sm" href="/api/auth/google?consent=1">Connect</a></div>}
      </div>
      <div className="card"><div className="card-head"><h2>{u.has_password ? 'Change password' : 'Add a password'}</h2></div>
        {err && <div className="error" style={{ marginBottom: 10 }}>{err}</div>}
        <div className="form-grid">
          {u.has_password && <label className="field">Current password<input className="input" type="password" autoComplete="current-password" value={pw.current} onChange={e => setPw({ ...pw, current: e.target.value })} /></label>}
          <label className="field">New password<input className="input" type="password" autoComplete="new-password" value={pw.next} onChange={e => setPw({ ...pw, next: e.target.value })} /><span className="help">At least 10 characters.</span></label>
        </div><button className="btn sm" style={{ marginTop: 12 }} onClick={changePw}>Update password</button></div>
      <div className="card"><div className="card-head"><h2>Signed in on</h2><button className="btn ghost sm" onClick={async () => { await api('/me/sessions/revoke', { method: 'POST' }); sessions.reload(); toast('Signed out everywhere else'); }}>Sign out other devices</button></div>
        {(sessions.data || []).map((x, i) => <div key={i} className="list-item"><div style={{ flex: 1 }}><b className="small">{device(x.ua)}</b><div className="tiny muted">{x.ip || 'Unknown IP'} · signed in {ago(x.created_at)}</div></div></div>)}</div>
    </div>
  </div>;
}
const device = (ua: string) => /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Browser';

// ── people ──
const assignable = (actor: string) => ROLES.filter(r => actor === 'super_admin' || roleLevel(r) < roleLevel(actor));
function People() {
  const { me, refresh, toast } = useSession();
  const users = useApi<any[]>('/admin/users'), teams = useApi<any[]>('/admin/teams');
  const [edit, setEdit] = useState<any | 'new' | null>(null);
  const [link, setLink] = useState<string | null>(null);
  return <div className="stack" style={{ gap: 14 }}>
    <div className="row"><span className="small soft">Invite someone by email. They join with Google (same email) or set a password from their invite link.</span><span className="spacer" />
      <button className="btn" onClick={() => setEdit('new')}>{I.plus} Invite someone</button></div>
    {link && <div className="card" style={{ background: 'var(--powder-50)' }}><b>Invite link, valid for 7 days</b><p className="small" style={{ wordBreak: 'break-all' }}>{link}</p>
      <div className="row"><button className="btn sm" onClick={() => { navigator.clipboard.writeText(link); toast('Copied'); }}>Copy link</button><button className="btn ghost sm" onClick={() => setLink(null)}>Done</button></div></div>}
    <div className="card flush"><div className="table-wrap"><table className="t">
      <thead><tr><th>Person</th><th>Role</th><th>Teams</th><th>Status</th><th>Last active</th></tr></thead>
      <tbody>{(users.data || []).filter(u => !u.email.includes('#removed')).map(u => <tr key={u.id} className="click" onClick={() => setEdit(u)}>
        <td><div className="row nowrap"><Avatar name={u.name || u.email} src={u.avatar} /><div><b>{u.name || '–'}</b><div className="tiny muted">{u.email}</div></div></div></td>
        <td><span className={'badge ' + (u.role === 'super_admin' ? 'ink' : '')}>{ROLE_LABEL[u.role as Role]}</span></td>
        <td>{u.teams.map((t: string) => <span key={t} className="badge" style={{ marginRight: 4 }}>{teams.data?.find(x => x.id === t)?.name}</span>)}</td>
        <td><Status v={u.status} /></td><td className="small muted">{u.last_login_at ? ago(u.last_login_at) : 'Never'}</td></tr>)}</tbody></table></div></div>
    {edit && <UserDrawer user={edit === 'new' ? null : edit} teams={teams.data || []} meId={me.user.id} actorRole={me.user.role}
      onClose={() => setEdit(null)} onDone={(l?: string) => { users.reload(); refresh(); if (l) setLink(l); }} />}
  </div>;
}

function UserDrawer({ user, teams, meId, actorRole, onClose, onDone }: any) {
  const { toast } = useSession();
  const [f, setF] = useState({ email: user?.email || '', name: user?.name || '', title: user?.title || '', role: user?.role || 'editor', teams: user?.teams || [], status: user?.status || 'invited' });
  const [err, setErr] = useState<string | null>(null);
  const self = user?.id === meId; const roles = assignable(actorRole);
  const save = async () => {
    setErr(null);
    try {
      if (!user) { const r = await api('/admin/users', { body: f }); onDone(r.inviteLink); }
      else { await api(`/admin/users/${user.id}`, { method: 'PATCH', body: self ? { name: f.name, title: f.title, teams: f.teams } : f }); toast('Saved'); onDone(); }
      onClose();
    } catch (e: any) { setErr(e.message); }
  };
  const resend = async () => { try { const r = await api(`/admin/users/${user.id}/invite`, { method: 'POST' }); onDone(r.inviteLink); onClose(); } catch (e: any) { setErr(e.message); } };
  const remove = async () => { if (!confirm(`Remove ${user.email}? They lose access straight away. Their past work and history stay.`)) return;
    try { await api(`/admin/users/${user.id}`, { method: 'DELETE' }); toast('Removed'); onDone(); onClose(); } catch (e: any) { setErr(e.message); } };
  return <Drawer title={user ? user.name || user.email : 'Invite someone'} onClose={onClose} footer={<>
    <button className="btn" onClick={save}>{user ? 'Save' : 'Create invite'}</button><button className="btn ghost" onClick={onClose}>Cancel</button><span className="spacer" />
    {user && !self && <button className="btn danger" onClick={remove}>Remove</button>}</>}>
    {err && <div className="error" style={{ marginBottom: 12 }}>{err}</div>}
    <div className="form-grid">
      <label className="field wide">Email<input className="input" type="email" value={f.email} disabled={!!user} onChange={e => setF({ ...f, email: e.target.value })} /></label>
      <label className="field">Name<input className="input" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></label>
      <label className="field">Job title<input className="input" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></label>
      <label className="field wide">Role<select className="select input" value={f.role} disabled={self} onChange={e => setF({ ...f, role: e.target.value })}>
        {(roles.includes(f.role) ? roles : [f.role, ...roles]).map((r: Role) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select><span className="help">{ROLE_HELP[f.role as Role]}</span></label>
      <div className="field wide">Teams<div className="chips">{teams.map((t: any) => <button key={t.id} type="button" className={'chip' + (f.teams.includes(t.id) ? ' on' : '')}
        onClick={() => setF({ ...f, teams: f.teams.includes(t.id) ? f.teams.filter((x: string) => x !== t.id) : [...f.teams, t.id] })}>{t.name}</button>)}</div>
        <span className="help">Below Admin, teams decide which sections someone can open.</span></div>
      {user && !self && <label className="field wide">Status<select className="select input" value={f.status} onChange={e => setF({ ...f, status: e.target.value })}>
        {f.status === 'invited' && <option value="invited">Invited, not joined yet</option>}<option value="active">Active</option><option value="disabled">Suspended</option></select></label>}
    </div>
    {user && !self && <div className="card quiet" style={{ marginTop: 18, padding: 0 }}><b className="small">Invite or reset password</b><p className="small muted">Makes a fresh link to set a password. Older links stop working.</p><button className="btn ghost sm" onClick={resend}>Make a new link</button></div>}
    {user && <p className="tiny muted" style={{ marginTop: 14 }}>Joined {fmtDate(user.created_at)} · {user.has_google ? 'uses Google sign-in' : user.has_password ? 'uses a password' : 'not signed in yet'}</p>}
  </Drawer>;
}

// ── teams ──
function Teams() {
  const teams = useApi<any[]>('/admin/teams');
  const { dir, refresh, toast } = useSession();
  const [edit, setEdit] = useState<any | 'new' | null>(null);
  return <div className="stack" style={{ gap: 14 }}>
    <div className="row"><span className="small soft">Teams are departments. Each one opens sections for its members, so a content freelancer sees Brand & Marketing without Finance.</span><span className="spacer" />
      <button className="btn" onClick={() => setEdit('new')}>{I.plus} New team</button></div>
    <div className="grid g3">{(teams.data || []).map(t => <div key={t.id} className="card" style={{ cursor: 'pointer' }} onClick={() => setEdit(t)}>
      <h2>{t.name}</h2><p className="small muted" style={{ minHeight: 18, margin: '4px 0 10px' }}>{t.description}</p>
      <div className="chips" style={{ marginBottom: 12 }}>{t.sections.map((s: string) => <span key={s} className="badge">{SECTIONS.find(x => x.key === s)?.label}</span>)}</div>
      <div className="row" style={{ gap: 4 }}>{t.members.length ? t.members.map((m: string) => { const u = dir.users.find(x => x.id === m); return u ? <Avatar key={m} name={u.name} src={u.avatar} /> : null; }) : <span className="tiny muted">No members yet</span>}</div>
    </div>)}</div>
    {edit && <TeamDrawer team={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={() => { teams.reload(); refresh(); toast('Saved'); }} />}
  </div>;
}
function TeamDrawer({ team, onClose, onDone }: any) {
  const { dir } = useSession();
  const [f, setF] = useState({ name: team?.name || '', description: team?.description || '', colour: team?.colour || 'powder', sections: team?.sections || ['overview', 'planner'], members: team?.members || [] });
  const [err, setErr] = useState<string | null>(null);
  const toggle = (k: 'sections' | 'members', v: string) => setF(s => ({ ...s, [k]: s[k].includes(v) ? s[k].filter((x: string) => x !== v) : [...s[k], v] }));
  const save = async () => {
    try { if (team) await api(`/admin/teams/${team.id}`, { method: 'PATCH', body: f });
      else { const r = await api('/admin/teams', { body: f }); if (f.members.length) await api(`/admin/teams/${r.id}`, { method: 'PATCH', body: { members: f.members } }); }
      onDone(); onClose(); } catch (e: any) { setErr(e.message); }
  };
  const del = async () => { if (confirm(`Delete the ${team.name} team? Members keep their accounts.`)) { await api(`/admin/teams/${team.id}`, { method: 'DELETE' }); onDone(); onClose(); } };
  return <Drawer title={team ? team.name : 'New team'} onClose={onClose} footer={<><button className="btn" onClick={save}>Save</button><button className="btn ghost" onClick={onClose}>Cancel</button><span className="spacer" />{team && <button className="btn danger" onClick={del}>Delete team</button>}</>}>
    {err && <div className="error" style={{ marginBottom: 12 }}>{err}</div>}
    <div className="form-grid">
      <label className="field">Team name<input className="input" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="Marketing" /></label>
      <label className="field">What they do<input className="input" value={f.description} onChange={e => setF({ ...f, description: e.target.value })} /></label>
      <div className="field wide">Sections this team can open<div className="stack" style={{ gap: 6 }}>{SECTIONS.map(s => <label key={s.key} className="check"><input type="checkbox" checked={f.sections.includes(s.key)} disabled={ALWAYS_OPEN.includes(s.key)} onChange={() => toggle('sections', s.key)} />{s.label}{ALWAYS_OPEN.includes(s.key) && <span className="tiny muted">always open</span>}</label>)}</div></div>
      <div className="field wide">Members<div className="stack" style={{ gap: 6 }}>{dir.users.map(u => <label key={u.id} className="check"><input type="checkbox" checked={f.members.includes(u.id)} onChange={() => toggle('members', u.id)} /><Avatar name={u.name} src={u.avatar} />{u.name}<span className="tiny muted">{ROLE_LABEL[u.role as Role]}</span></label>)}</div></div>
    </div>
  </Drawer>;
}

// ── permissions matrix ──
function Permissions() {
  const { me, toast, refresh } = useSession();
  const p = useApi<any>('/admin/permissions');
  const [m, setM] = useState<any>(null);
  useEffect(() => { if (p.data) setM(p.data.matrix); }, [p.data]);
  if (!m) return <p className="small muted">Loading…</p>;
  const edit = me.perms.superAdmin;
  const toggle = (r: string, s: string, a: string) => setM((x: any) => {
    const cur: string[] = x[r][s] || []; let next = cur.includes(a) ? cur.filter(y => y !== a) : [...cur, a];
    if (a === 'view' && !next.includes('view')) next = []; if (a !== 'view' && next.includes(a) && !next.includes('view')) next.push('view');
    return { ...x, [r]: { ...x[r], [s]: next } };
  });
  const save = async () => { await api('/admin/permissions', { method: 'PUT', body: m }); await refresh(); toast('Permissions saved'); };
  return <div className="stack" style={{ gap: 14 }}>
    <p className="small soft" style={{ margin: 0 }}>What each role can do in each section. People below Admin are also limited to their teams’ sections. Anyone who can add things can always edit and delete their own.{!edit && ' Only a Super Admin can change this.'}</p>
    <div className="card flush"><div className="table-wrap"><table className="t perm-grid">
      <thead><tr><th>Role</th>{SECTIONS.map(s => <th key={s.key} colSpan={4} style={{ borderLeft: '1px solid var(--line)' }}>{s.label}</th>)}</tr>
        <tr><th />{SECTIONS.map(s => ACTIONS.map((a, i) => <th key={s.key + a} className="tiny" style={{ fontWeight: 500, ...(i === 0 ? { borderLeft: '1px solid var(--line)' } : {}) }}>{a}</th>))}</tr></thead>
      <tbody>{[...ROLES].reverse().map(r => <tr key={r}><td><b>{ROLE_LABEL[r]}</b></td>
        {SECTIONS.map(s => ACTIONS.map((a, i) => <td key={s.key + a} style={i === 0 ? { borderLeft: '1px solid var(--line)' } : undefined}>
          <input type="checkbox" className="tick" style={{ borderRadius: 4 }} checked={(m[r]?.[s.key] || []).includes(a)} disabled={!edit || r === 'super_admin'} onChange={() => toggle(r, s.key, a)} aria-label={`${ROLE_LABEL[r]} ${a} ${s.label}`} />
        </td>))}</tr>)}</tbody></table></div></div>
    {edit && <div className="row"><button className="btn" onClick={save}>Save permissions</button><button className="btn ghost" onClick={() => setM(p.data.defaults)}>Reset to defaults</button></div>}
  </div>;
}

// ── activity log ──
const ACTIONS_LOG = ['create', 'update', 'delete', 'restore', 'invite', 'role_change', 'permission_change', 'suspend', 'reactivate', 'remove', 'login', 'login_failed', 'upload', 'config', 'automation'];
function Activity() {
  const { dir } = useSession();
  const [f, setF] = useState({ actor: '', action: '', q: '' });
  const [rows, setRows] = useState<any[] | null>(null);
  const [more, setMore] = useState(true);
  const [open, setOpen] = useState<number | null>(null);
  const qs = (extra: Record<string, string> = {}) => '?' + new URLSearchParams({ ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), ...extra });
  useEffect(() => { setRows(null); api(`/admin/activity${qs()}`).then(r => { setRows(r); setMore(r.length === 100); }); }, [f]);
  const loadMore = async () => { const r = await api(`/admin/activity${qs({ before: String(rows![rows!.length - 1].id) })}`); setRows([...rows!, ...r]); setMore(r.length === 100); };
  const exportCsv = async () => { const all = await api<any[]>(`/admin/activity${qs({ all: '1' })}`);
    download('asani-activity-log.csv', toCsv([['When', 'Who', 'Action', 'Record type', 'What happened', 'IP'], ...all.map(r => [r.created_at, r.actor_name || r.actor_email || 'system', r.action, r.entity_type, r.summary, r.ip || ''])])); };
  return <div className="card flush">
    <div className="row" style={{ padding: '12px 14px', borderBottom: '1px solid var(--line-2)' }}>
      <input className="input" style={{ maxWidth: 220 }} placeholder="Search" value={f.q} onChange={e => setF({ ...f, q: e.target.value })} />
      <select className="select input" style={{ maxWidth: 170 }} value={f.actor} onChange={e => setF({ ...f, actor: e.target.value })}><option value="">Everyone</option>{dir.users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
      <select className="select input" style={{ maxWidth: 170 }} value={f.action} onChange={e => setF({ ...f, action: e.target.value })}><option value="">All actions</option>{ACTIONS_LOG.map(a => <option key={a} value={a}>{a.replace('_', ' ')}</option>)}</select>
      <span className="spacer" /><span className="tiny muted">Read-only: entries can’t be edited or deleted</span><button className="btn ghost sm" onClick={exportCsv}>Export CSV</button>
    </div>
    {!rows ? <p className="small muted" style={{ padding: 16 }}>Loading…</p> : !rows.length ? <Empty title="Nothing logged yet" /> : <div className="table-wrap"><table className="t">
      <thead><tr><th>When</th><th>Who</th><th>Action</th><th>What happened</th></tr></thead>
      <tbody>{rows.map(r => <Fragment key={r.id}><tr className={r.changes ? 'click' : ''} onClick={() => r.changes && setOpen(open === r.id ? null : r.id)}>
        <td className="small" style={{ whiteSpace: 'nowrap' }}>{fmtDate(r.created_at, true)}</td><td className="small">{r.actor_name || r.actor_email || 'System'}</td>
        <td><span className={'badge ' + (/fail|remove|delete|suspend/.test(r.action) ? 'bad' : /create|invite/.test(r.action) ? 'good' : /permission|role/.test(r.action) ? 'gold' : '')}>{r.action.replace('_', ' ')}</span></td>
        <td>{r.summary}{r.changes && <span className="tiny muted"> · details</span>}</td></tr>
        {open === r.id && <tr><td colSpan={4}><pre className="diff">{JSON.stringify(r.changes, null, 2)}</pre></td></tr>}</Fragment>)}</tbody></table></div>}
    {more && rows && rows.length > 0 && <div style={{ padding: 12 }}><button className="btn ghost sm" onClick={loadMore}>Load older</button></div>}
  </div>;
}

// ── integrations ──
const HOWTO: Record<string, string[]> = {
  shopify: ['In Shopify admin, go to Settings > Apps > Develop apps > Build apps in Dev Dashboard.',
    'Create an app with the Admin API scopes read_orders, read_products and read_inventory (add read_all_orders for more than 60 days of history), then install it on your store.',
    'Copy the Client ID and Client secret from the app settings into the boxes below.'],
  klaviyo: ['In Klaviyo, go to Settings > API keys > Create private API key.', 'Give it read access to Campaigns, Flows and Metrics, then paste it below.'],
  google: ['In console.cloud.google.com, create a project, turn on the Google Calendar API and the Gmail API, and set up the OAuth consent screen (Internal if you use Google Workspace). Add the Gmail scope gmail.modify to the consent screen for the Inbox.',
    'Create credentials > OAuth client ID > Web application, and add the redirect address shown below.', 'Paste the client ID and secret below. Each person then connects their own calendar in Settings > Profile, and their Gmail from the Inbox.',
    'Optional, for instant new-email alerts: in the same project, turn on the Cloud Pub/Sub API. In Pub/Sub › Topics, create a topic (e.g. gmail-asani). On the topic’s Permissions, add the principal gmail-api-push@system.gserviceaccount.com with the role Pub/Sub Publisher.',
    'On that topic, create a subscription: delivery type Push, endpoint the Gmail alerts address shown below. Then paste the topic’s full name (projects/…/topics/gmail-asani) below and save. Turn alerts on in Settings › Profile on each phone or computer.'],
  instagram: ['Your Instagram account needs to be a Business or Creator account (Instagram app > Settings > Account type and tools).',
    'In developers.facebook.com, open your app’s Instagram use case. New apps show “API setup with Unified login” (older apps may still show “API setup with Instagram login”: then use its Instagram app ID and secret, leave Configuration ID empty and skip the next step).',
    'Unified login: first open Use cases › your Instagram use case › Customise › Permissions and features, and press Add next to instagram_manage_insights (it should then say Ready for testing). Then go to Facebook Login for Business › Configurations and create a configuration (or press Edit on yours: the insights permission may only be offered there, not in the Unified login tab). Choose a System-user access token set to never expire, pick your business portfolio and the Instagram account, and tick only instagram_basic and instagram_manage_insights. Copy its Configuration ID.',
    'Under Facebook Login for Business › Settings, add the redirect address shown below to “Valid OAuth redirect URIs”. While the app is in development, the person connecting must have a role on the app (App roles › Roles).',
    'Paste the App ID and App secret (App settings › Basic) and the Configuration ID below and save, then press Connect Instagram and choose the Instagram account. Aṣani HQ only asks to read the profile and insights: it can’t post or schedule anything.'],
};
const KEY_HELP: Record<string, string> = {
  INSTAGRAM_APP_ID: 'Unified login: the App ID in App settings › Basic. Older apps with Instagram login: the Instagram app ID from that setup page.',
  INSTAGRAM_APP_SECRET: 'The secret that goes with the App ID above.',
  INSTAGRAM_CONFIG_ID: 'Needed for Unified login, which is all new Meta apps offer. Leave empty only for an older app using Instagram login. Editing the configuration keeps the same ID: just reconnect.',
};
const IG_MESSAGES: Record<string, [boolean, string]> = {
  connected: [true, 'Instagram is connected. The first sync is running; numbers appear in Content Studio in a minute.'],
  failed: [false, 'The Instagram sign-in didn’t finish. The reason is shown above.'],
  expired: [false, 'That sign-in took too long. Press Connect Instagram again.'],
  cancelled: [false, 'Instagram sign-in was cancelled.'],
  forbidden: [false, 'Only a Super Admin can connect Instagram.'],
  keys: [false, 'Save the Instagram app ID and secret first.'],
};
function Integrations() {
  const list = useApi<any[]>('/admin/integrations');
  const { me } = useSession();
  const keys = useApi<any>(me.perms.superAdmin ? '/admin/integrations/keys' : null);
  const [editing, setEditing] = useState<string | null>(null);
  const [params] = useSearchParams();
  const igMsg = IG_MESSAGES[params.get('instagram') || ''];
  const [msg, setMsg] = useState<Record<string, { ok: boolean; message: string }>>(() => igMsg ? { instagram: { ok: igMsg[0], message: igMsg[1] } } : {});
  const igDisconnect = async () => {
    if (!confirm('Disconnect the Instagram account? The history already synced is kept.')) return;
    await api('/instagram/disconnect', { method: 'POST' }); list.reload();
  };
  const test = async (k: string) => { setMsg(m => ({ ...m, [k]: { ok: true, message: 'Testing…' } })); const r = await api(`/admin/integrations/${k}/test`, { method: 'POST' }); setMsg(m => ({ ...m, [k]: r })); list.reload(); };
  const saved = async (k: string) => { setEditing(null); keys.reload(); await list.reload(); test(k); };
  return <div className="stack" style={{ gap: 14 }}>
    <p className="small soft" style={{ margin: 0 }}>{me.perms.superAdmin
      ? 'Connect each app here. Keys are encrypted before they’re stored and are never shown again in full.'
      : 'Ask a Super Admin to connect or change an integration.'}</p>
    <div className="card flush">{(list.data || []).map(i => <div key={i.key} style={{ borderBottom: '1px solid var(--line-2)' }}>
      <div className="list-item" style={{ padding: '16px 18px', alignItems: 'center', borderBottom: 0 }}>
        <span className="swatch" style={{ width: 10, height: 10, background: i.linkOnly ? 'var(--powder)' : !i.configured ? 'var(--line)' : i.last_error ? 'var(--bad)' : i.last_sync ? 'var(--good)' : 'var(--powder)' }} />
        <div style={{ flex: 1, minWidth: 0 }}><b>{i.name}</b> <span className="small muted">· {i.role}</span>
          <div className="tiny muted">{i.linkOnly ? 'Paste Drive links anywhere in Aṣani HQ; Docs, Sheets, Slides, files and folders preview inline.' : !i.configured ? 'Not connected' : [i.detail, i.last_sync ? `Last sync ${ago(i.last_sync)}` : 'Not synced yet'].filter(Boolean).join(' · ')}</div>
          {i.last_error && <div className="tiny down">Last error {i.last_error_at ? ago(i.last_error_at) : ''}: {i.last_error}</div>}
          {msg[i.key] && <div className={'tiny ' + (msg[i.key].ok ? 'up' : 'down')}>{msg[i.key].message}</div>}
          {i.key === 'instagram' && i.configured && !i.connected && <div className="tiny muted ig-tip">If the sign-in says “Invalid platform app”, your Meta app uses Unified login: add its Configuration ID under Edit keys.</div>}</div>
        {i.key === 'gmail' ? <span className={'badge' + (i.connected ? ' good' : '')}>{i.connected ? 'Your Gmail is connected' : 'Not connected'}</span>
          : i.linkOnly ? <span className="badge blue">Links</span> : i.key === 'instagram' && i.configured && !i.connected ? <span className="badge gold">Keys saved</span> : !i.configured ? <span className="badge">Not connected</span> : <span className={'badge ' + (i.last_error ? 'bad' : 'good')}>{i.last_error ? 'Error' : 'Connected'}</span>}
        {i.key === 'gmail' && i.configured && <a className={'btn sm' + (i.connected ? ' ghost' : '')} href={i.connected ? '/inbox' : '/api/auth/google?consent=1&gmail=1'}>{i.connected ? 'Open Inbox' : 'Connect Gmail'}</a>}
        {!i.linkOnly && i.key !== 'gmail' && i.configured && (i.key !== 'instagram' || i.connected) && <button className="btn ghost sm" onClick={() => test(i.key)}>{i.key === 'instagram' ? 'Sync now' : 'Test'}</button>}
        {i.key === 'instagram' && i.configured && me.perms.superAdmin && <a className={'btn sm' + (i.connected ? ' ghost' : '')} href="/api/instagram/connect">{i.connected ? 'Reconnect' : 'Connect Instagram'}</a>}
        {i.key === 'instagram' && i.connected && me.perms.superAdmin && <button className="btn ghost sm" onClick={igDisconnect}>Disconnect</button>}
        {!i.linkOnly && keys.data?.providers?.[i.key] && <button className={'btn sm' + (i.configured ? ' ghost' : '')} onClick={() => setEditing(editing === i.key ? null : i.key)}>
          {editing === i.key ? 'Close' : i.configured ? 'Edit keys' : 'Connect'}</button>}
      </div>
      {editing === i.key && keys.data && <KeyForm provider={i.key} name={i.name} fields={keys.data.providers[i.key]} redirect={i.key === 'instagram' ? keys.data.instagramRedirect : keys.data.googleRedirect} pushUrl={i.key === 'google' ? keys.data.gmailPushUrl : undefined} onSaved={() => saved(i.key)} />}
    </div>)}</div>
  </div>;
}

function KeyForm({ provider, name, fields, redirect, pushUrl, onSaved }: { provider: string; name: string; fields: any[]; redirect: string; pushUrl?: string; onSaved: () => void }) {
  const { toast } = useSession();
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(fields.map(f => [f.key, f.secret ? '' : f.value])));
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true); setErr(null);
    try { const r = await api(`/admin/integrations/${provider}/keys`, { method: 'PUT', body: { values: vals } }); toast(r.changed?.length ? `${name} keys saved` : 'Nothing changed'); onSaved(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const disconnect = async () => {
    if (!confirm(`Remove the ${name} keys saved here?`)) return;
    await api(`/admin/integrations/${provider}/keys`, { method: 'DELETE' }); toast(`${name} disconnected`); onSaved();
  };
  return <div className="key-form" data-provider={provider}>
    <ol className="small soft">{HOWTO[provider]?.map((s, n) => <li key={n}>{s}</li>)}</ol>
    {(provider === 'google' || provider === 'instagram') && <div className="field">Redirect address to give {provider === 'google' ? 'Google' : 'Meta'}<div className="row nowrap"><input className="input" readOnly value={redirect} onFocus={e => e.target.select()} />
      <button type="button" className="btn ghost sm" onClick={() => { navigator.clipboard?.writeText(redirect); toast('Copied'); }}>Copy</button></div></div>}
    {pushUrl && <div className="field">Gmail alerts address (the Pub/Sub push endpoint). Keep it private: it works like a password.<div className="row nowrap"><input className="input" type="password" readOnly value={pushUrl} onFocus={e => e.target.select()} aria-label="Gmail alerts address" />
      <button type="button" className="btn ghost sm" onClick={() => { navigator.clipboard?.writeText(pushUrl); toast('Copied'); }}>Copy</button></div></div>}
    <div className="form-grid">{fields.map(f => <label key={f.key} className="field">{f.label}{f.required && ' *'}
      <input className="input" type={f.secret ? 'password' : 'text'} autoComplete="off" spellCheck={false} value={vals[f.key] || ''}
        placeholder={f.secret && f.set ? `Saved (${f.value}). Leave blank to keep it.` : f.placeholder} onChange={e => setVals(v => ({ ...v, [f.key]: e.target.value }))} />
      {f.source === 'cloudflare' && <span className="help">Currently set in Cloudflare. Anything you save here takes over.</span>}
      {KEY_HELP[f.key] && <span className="help">{KEY_HELP[f.key]}</span>}
    </label>)}</div>
    {err && <div className="error" style={{ marginTop: 10 }}>{err}</div>}
    <div className="row" style={{ marginTop: 12 }}><button className="btn sm" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save and test'}</button>
      {fields.some(f => f.source === 'settings') && <button className="btn ghost sm" onClick={disconnect}>Disconnect</button>}</div>
  </div>;
}

// alerts on this phone or computer, which arrive even when Aṣani HQ is closed
const PUSH_TEXT: Record<PushState, string> = {
  on: 'On for this device. 💌 New emails and 🙋‍♀️ things assigned to you arrive even when Aṣani HQ is closed.',
  off: 'Off for this device.',
  blocked: 'Blocked in this browser’s settings. Allow notifications for this site there, then come back.',
  'home-screen': 'On iPhone, alerts only work in the Home Screen app: tap Share, then Add to Home Screen, then open Aṣani HQ from there and turn them on.',
  unsupported: 'This browser can’t show alerts.',
};
function DeviceAlerts() {
  const { toast, can } = useSession();
  const [st, setSt] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const gmail = useApi<any>(can('inbox', 'view') ? '/inbox/alerts' : null);
  useEffect(() => { pushState().then(setSt); }, []);
  const run = async (fn: () => Promise<any>) => { setBusy(true); try { await fn(); } catch (e: any) { toast(e.message); } finally { setBusy(false); setSt(await pushState()); gmail.reload(); } };
  const w = gmail.data?.watch;
  const watching = w && !w.error && w.expiration > Date.now();
  return <div className="device-alerts" style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--line-2)' }}>
    <h3 style={{ margin: '0 0 4px' }}>🔔 Alerts on this device</h3>
    <p className="small muted" style={{ margin: '0 0 10px' }} data-push={st || ''}>{st ? PUSH_TEXT[st] : 'Checking…'}</p>
    <div className="row" style={{ gap: 8 }}>
      {(st === 'off') && <button className="btn sm" disabled={busy} onClick={() => run(async () => { if (await enablePush() === 'on') toast('🔔 Alerts are on for this device'); })}>Turn on alerts</button>}
      {st === 'on' && <><button className="btn sm" disabled={busy} onClick={() => run(async () => { await api('/push/test', { method: 'POST' }); toast('Test alert sent'); })}>Send a test alert</button>
        <button className="btn ghost sm" disabled={busy} onClick={() => run(async () => { await disablePush(); toast('Alerts are off for this device'); })}>Turn off</button></>}
    </div>
    {gmail.data && <p className="small" style={{ margin: '12px 0 0' }} data-gmail-alerts={watching ? 'on' : 'off'}>
      {!gmail.data.topic ? <span className="muted">New-email alerts while the app is closed need the Gmail alerts topic in Settings › Integrations › Google (a super admin sets it once).</span>
        : watching ? <><span className="badge good">Gmail is sending new mail instantly</span> <span className="muted tiny">renews by itself</span></>
        : <><span className="badge warn">Gmail isn’t sending new mail yet</span>{w?.error && <span className="small muted"> {w.error}</span>}{' '}
          <button className="btn ghost sm" disabled={busy} onClick={() => run(() => api('/inbox/alerts/start', { method: 'POST' }))}>Start</button></>}
    </p>}
  </div>;
}

// ── workspace ──
function Workspace() {
  const s = useApi<any>('/admin/settings');
  const { refresh, toast } = useSession();
  const [restock, setRestock] = useState<any>(null), [cats, setCats] = useState<any[] | null>(null);
  useEffect(() => { if (s.data) { setRestock(s.data.restock); setCats(s.data.categories); } }, [s.data]);
  if (!restock || !cats) return <p className="small muted">Loading…</p>;
  return <div className="grid g2 top">
    <div className="card"><div className="card-head"><h2>Stock alerts</h2></div>
      <div className="form-grid">
        <label className="field">Default reorder point (units)<input className="input num" type="number" value={restock.lowStockUnits} onChange={e => setRestock({ ...restock, lowStockUnits: Number(e.target.value) })} /><span className="help">Used when a product has no reorder point of its own.</span></label>
        <label className="field">Reorder lead time (days)<input className="input num" type="number" value={restock.leadTimeDays} onChange={e => setRestock({ ...restock, leadTimeDays: Number(e.target.value) })} /><span className="help">From ordering to stock arriving. Flags anything that would run out sooner.</span></label>
      </div><button className="btn sm" style={{ marginTop: 12 }} onClick={async () => { await api('/admin/settings/restock', { method: 'PUT', body: restock }); toast('Saved'); }}>Save</button></div>
    <div className="card"><div className="card-head"><h2>Calendar categories</h2><button className="btn ghost sm" onClick={() => setCats([...cats, { id: 'cat' + Date.now(), label: 'New category', colour: '#BDB5AA' }])}>{I.plus} Add</button></div>
      <div className="stack">{cats.map((c, n) => <div key={c.id} className="row nowrap">
        <input type="color" value={c.colour} onChange={e => setCats(cats.map((x, j) => j === n ? { ...x, colour: e.target.value } : x))} style={{ width: 36, height: 32, border: 0, background: 'none', padding: 0 }} aria-label="Colour" />
        <input className="input" value={c.label} onChange={e => setCats(cats.map((x, j) => j === n ? { ...x, label: e.target.value } : x))} />
        {!['content', 'email', 'campaign', 'launch', 'product', 'meeting', 'admin', 'reminder'].includes(c.id) && <button className="icon-btn" onClick={() => setCats(cats.filter((_, j) => j !== n))} aria-label="Remove">{I.x}</button>}
      </div>)}</div>
      <button className="btn sm" style={{ marginTop: 12 }} onClick={async () => { try { const r = await api<any>('/planner/categories', { method: 'PUT', body: { categories: cats } }); setCats(r.categories); await refresh(); toast('Saved'); } catch (e: any) { toast(e.message); } }}>Save categories</button></div>
    <div className="card spanall quiet" style={{ padding: 0 }}><h2>Backups</h2><p className="small soft">Cloudflare D1 keeps 30 days of point-in-time history automatically (Time Travel), so the database can be rolled back to any minute in the last month. Every table also exports to CSV, and the setup guide has a one-line command for a full download.</p></div>
  </div>;
}

// ── brand (Super Admin) ──
type LogoInfo = { label: string; custom: boolean; name: string | null; size: number | null; updated_at: string | null; url: string };
const LOGO_HELP: Record<string, string> = {
  main: 'Shown at the top of the sidebar and while Aṣani HQ loads. Use a logo that reads well on a light background.',
  light: 'Shown on the sign-in page over the brand colour. A white or light logo works best.',
  favicon: 'The small icon in the browser tab, and in the sidebar when it’s folded to icons. A square image, at least 64 × 64, works best.',
};
function Brand() {
  const s = useApi<Record<string, LogoInfo>>('/admin/brand');
  const { toast } = useSession();
  const [busy, setBusy] = useState<string | null>(null);
  const [v, setV] = useState(0);
  const run = async (slot: string, fn: () => Promise<Record<string, LogoInfo>>, done: string) => {
    setBusy(slot);
    try { s.setData(await fn()); setV(x => x + 1); bumpLogo(); toast(done); }
    catch (e: any) { toast(e.message); }
    finally { setBusy(null); }
  };
  const upload = (slot: string, file?: File | null) => {
    if (!file) return;
    if (file.size > 2_000_000) { toast('The logo must be under 2 MB.'); return; }
    const form = new FormData(); form.append('file', file);
    run(slot, () => api(`/admin/brand/logo/${slot}`, { method: 'PUT', form }), slot === 'favicon' ? 'Favicon updated' : 'Logo updated');
  };
  if (s.error) return <p className="small muted">{s.error}</p>;
  if (!s.data) return <p className="small muted">Loading…</p>;
  return <div className="stack" style={{ gap: 22 }}>
    <ThemeEditor />
    <h2 style={{ marginTop: 8 }}>Logo and favicon</h2>
    <div className="grid g2 top">
    {Object.entries(s.data).map(([slot, l]) => <div key={slot} className="card" data-logo-slot={slot}>
      <div className="card-head"><h2>{l.label}</h2>{l.custom ? <span className="badge good">Uploaded</span> : <span className="badge">Original</span>}</div>
      <div style={{ background: slot === 'light' ? 'var(--powder, #9BBFE2)' : 'var(--powder-50, #F4F8FC)', borderRadius: 10, padding: 24, display: 'grid', placeItems: 'center', minHeight: 120 }}>
        <img src={`${l.url}?v=${v}`} alt={`Current ${l.label.toLowerCase()}`} style={slot === 'favicon' ? { width: 64, height: 64, objectFit: 'contain', borderRadius: 12 } : { maxHeight: 72, maxWidth: '80%' }} />
      </div>
      <p className="small soft" style={{ marginTop: 10 }}>{LOGO_HELP[slot]}</p>
      {l.custom && <p className="tiny muted">{l.name} · uploaded {ago(l.updated_at!)}</p>}
      <div className="row" style={{ marginTop: 12 }}>
        <label className={'btn sm' + (busy ? ' disabled' : '')}>{busy === slot ? 'Uploading…' : slot === 'favicon' ? 'Upload favicon' : 'Upload new logo'}
          <input type="file" accept="image/png,image/jpeg,image/webp" hidden disabled={!!busy} onChange={e => { upload(slot, e.target.files?.[0]); e.target.value = ''; }} /></label>
        {l.custom && <button className="btn ghost sm" disabled={!!busy} onClick={() => { if (confirm(slot === 'favicon' ? 'Go back to the original favicon?' : 'Go back to the original logo?')) run(slot, () => api(`/admin/brand/logo/${slot}`, { method: 'DELETE' }), 'Original logo restored'); }}>Use original</button>}
      </div>
      <p className="tiny muted" style={{ marginTop: 8 }}>PNG, JPG or WebP, under 2 MB. A transparent PNG looks best.</p>
    </div>)}
    </div>
  </div>;
}

// ── colours (Super Admin): each colour with an example of where it shows, and a live preview ──
function ThemeEditor() {
  const { toast } = useSession();
  const [saved, setSaved] = useState<Record<string, string> | null>(null);
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const [text, setText] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<Record<string, string>>('/brand/theme').then(t => { setSaved(t); setDraft(t); setText(t); }).catch(e => toast(e.message)); }, []);
  if (!draft || !saved) return <div className="card"><p className="small muted">Loading colours…</p></div>;
  const set = (k: string, v: string) => { setText(t => ({ ...t, [k]: v })); if (isHex(v)) setDraft(d => ({ ...d!, [k]: v.toUpperCase() })); };
  const setAll = (t: Record<string, string>) => { setDraft(t); setText(t); };
  const changed = THEME_COLOURS.some(c => draft[c.key] !== saved[c.key]);
  const isDefault = THEME_COLOURS.every(c => draft[c.key] === DEFAULT_THEME[c.key]);
  const save = async () => {
    setBusy(true);
    try { const t = await api<Record<string, string>>('/admin/brand/theme', { method: 'PUT', body: draft }); rememberTheme(t); setSaved(t); setAll(t); toast('Colours saved for everyone'); }
    catch (e: any) { toast(e.message); } finally { setBusy(false); }
  };
  const vars = Object.fromEntries(THEME_COLOURS.map(c => ['--' + c.key, draft[c.key]])) as React.CSSProperties;
  return <div className="theme-editor theme-scope" style={vars}>
    <div className="card">
      <div className="card-head"><h2>Colours</h2>{changed ? <span className="badge gold">Not saved yet</span> : <span className="badge">{isDefault ? 'Brand colours' : 'Saved'}</span>}</div>
      <p className="small soft" style={{ marginTop: -6 }}>Pick a colour or type a hex code. The examples and the preview change as you go; nothing changes for anyone else until you save.</p>
      {THEME_COLOURS.map(c => <div key={c.key} className="theme-row" data-theme-key={c.key}>
        <input type="color" aria-label={c.label} value={draft[c.key].toLowerCase()} onChange={e => set(c.key, e.target.value)} />
        <div style={{ minWidth: 0 }}>
          <div className="row nowrap" style={{ gap: 8 }}><b>{c.label}</b>
            <input className={'input hex' + (isHex(text[c.key]) ? '' : ' bad')} aria-label={`${c.label} hex code`} value={text[c.key] ?? ''} onChange={e => set(c.key, e.target.value.trim())} maxLength={7} />
            {draft[c.key] !== DEFAULT_THEME[c.key] && <button className="btn link tiny" onClick={() => set(c.key, DEFAULT_THEME[c.key])}>Brand colour</button>}</div>
          <div className="tiny muted" style={{ marginTop: 4 }}>{c.usedFor}</div>
          {!isHex(text[c.key]) && <div className="tiny" style={{ color: 'var(--bad)', marginTop: 2 }}>Use a hex code like {c.default}</div>}
        </div>
        <ThemeExample k={c.key} />
      </div>)}
      <div className="row" style={{ marginTop: 16 }}>
        <button className="btn" disabled={!changed || busy} onClick={save}>{busy ? 'Saving…' : 'Save colours'}</button>
        <button className="btn ghost" disabled={!changed} onClick={() => setAll(saved)}>Undo changes</button>
        <span className="spacer" />
        <button className="btn ghost" disabled={isDefault} onClick={() => setAll({ ...DEFAULT_THEME })}>Back to brand colours</button>
      </div>
    </div>
    <div className="card theme-preview">
      <div className="card-head"><h2>Preview</h2><span className="tiny muted">How the app looks with these colours</span></div>
      <ThemePreview />
    </div>
  </div>;
}

// a small example of where each colour shows up
function ThemeExample({ k }: { k: string }) {
  const box = (children: React.ReactNode, style: React.CSSProperties = {}) => <div className="theme-example" data-example={k} style={style}>{children}</div>;
  switch (k) {
    case 'sage': return box(<div className="row nowrap" style={{ gap: 6 }}><span className="badge good">Completed</span><span className="tiny soft">Done, healthy</span></div>, { background: 'rgba(255,255,255,.6)' });
    case 'butter': return box(<div className="row nowrap" style={{ gap: 6 }}><span className="badge gold">Planning</span><span className="estimate">estimate</span></div>, { background: 'rgba(255,255,255,.6)' });
    case 'blush': return box(<div className="row nowrap" style={{ gap: 6 }}><span className="badge pink">Idea</span><span className="tiny soft">Labels, sign-in art</span></div>,
      { background: 'rgba(255,255,255,.6)' });
    case 'blush-100': return box(<div style={{ width: '100%' }}><div className="tiny" style={{ padding: '5px 8px', borderRadius: 8, background: 'var(--blush-100)', fontWeight: 600 }}>Selected menu</div>
      <div className="tiny muted" style={{ padding: '4px 8px' }}>Other page</div></div>, { background: 'rgba(255,255,255,.6)' });
    case 'powder': return box(<div style={{ width: '100%' }}><div className="bar-track"><div className="bar-fill" style={{ width: '62%' }} /></div>
      <div className="tiny muted" style={{ marginTop: 6 }}>Progress, focus ring</div></div>, { background: 'rgba(255,255,255,.6)' });
    case 'powder-100': return box(<div className="notice tiny" style={{ padding: '6px 8px' }}>A notice</div>, { background: 'rgba(255,255,255,.6)' });
    case 'ink': return box(<div className="row nowrap" style={{ gap: 6 }}><button className="btn sm" tabIndex={-1}>Save</button><span className="small" style={{ color: 'var(--ink)', fontWeight: 600 }}>Text</span></div>, { background: 'rgba(255,255,255,.6)' });
    default: return null;
  }
}

// the app in miniature, drawn with the colours being edited
function ThemePreview() {
  const [seg, setSeg] = useState('two');
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return <div className="tp">
    <div className="tp-side"><div className="logo">Aṣani</div><span>Home</span><span className="on">Brand &amp; Marketing</span><span>Commerce</span><span>Products</span><span>Planner</span></div>
    <div className="tp-main">
      <div className="row nowrap"><h1>Content Studio</h1><span className="spacer" /><button className="btn sm" tabIndex={-1}>{I.plus} New post</button></div>
      <div className="seg" style={{ alignSelf: 'flex-start' }}>{[['week', 'This week'], ['two', 'Next 2 weeks'], ['month', 'Month']].map(([k, l]) =>
        <button key={k} className={seg === k ? 'on' : ''} onClick={() => setSeg(k)}>{l}</button>)}</div>
      <div className="notice tiny">Shopify isn’t connected. Real numbers appear once it is.</div>
      <div className="grid g3" style={{ gap: 8 }}>{[['Sales', '£4,280'], ['Orders', '126'], ['Returning', '38%']].map(([l, v]) =>
        <div key={l} className="card kpi"><div className="label">{l}</div><div className="value" style={{ fontSize: 18 }}>{v}</div></div>)}</div>
      <div className="card">
        <div className="cal" style={{ fontSize: 10 }}>{days.map(d => <div key={d} className="dow" style={{ padding: '4px 6px' }}>{d}</div>)}
          {days.map((d, n) => <div key={d} className={'day' + (n === 2 ? ' today' : '')} style={{ minHeight: 54, padding: 4 }}><div className="n" style={{ width: 18, height: 18, fontSize: 10 }}>{14 + n}</div>
            {n === 1 && <span className="ev hq" style={{ ['--evc' as any]: 'var(--sage)', ['--evc-bg' as any]: 'color-mix(in srgb, var(--sage) 35%, transparent)' }}><span>Launch</span></span>}
            {n === 4 && <span className="ev hq" style={{ ['--evc' as any]: 'var(--powder)', ['--evc-bg' as any]: 'color-mix(in srgb, var(--powder) 22%, transparent)' }}><span>How to</span></span>}
            {n === 5 && <span className="ev hq" style={{ ['--evc' as any]: 'var(--blush)', ['--evc-bg' as any]: 'color-mix(in srgb, var(--blush) 30%, transparent)' }}><span>Founder</span></span>}</div>)}</div>
      </div>
      <div className="row" style={{ gap: 6 }}><span className="badge">Planned</span><span className="badge blue">Scheduled</span><span className="badge pink">Idea</span><span className="badge gold">Launch</span>
        <span className="chip on">Instagram</span><span className="chip">TikTok</span></div>
      <input className="input" style={{ borderColor: 'var(--powder)', boxShadow: '0 0 0 4px color-mix(in srgb, var(--powder) 30%, transparent)' }} defaultValue="A field you’re typing in" tabIndex={-1} />
    </div>
  </div>;
}
