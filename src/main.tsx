import { Fragment, StrictMode, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';

// iPhone and iPad zoom in when you tap a text box whose text is under 16px (Reply, search…). Telling them the page
// is already at its largest stops that, and text keeps its usual size; iOS still lets you pinch to zoom.
function noTapZoom(ua = navigator.userAgent, touch = navigator.maxTouchPoints) {
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1);
  const meta = document.querySelector('meta[name="viewport"]');
  if (ios && meta && !/maximum-scale/.test(meta.getAttribute('content') || '')) meta.setAttribute('content', meta.getAttribute('content') + ', maximum-scale=1');
}
noTapZoom();
// the service worker that shows alerts while the app is closed
swRegistration();
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import '@fontsource/montserrat/400.css';
import '@fontsource/montserrat/500.css';
import '@fontsource/montserrat/600.css';
import '@fontsource/montserrat/700.css';
import './styles.css';
import { SECTIONS, ROLE_LABEL, type Role } from '../shared/collections';
import { ago, api, enablePush, isHomeScreenApp, isIOS, swRegistration, loadTheme, logoSrc, noteEmoji, noteGroups, useLogo, useSession, SessionProvider } from './lib';
import { ActionsProvider, useActions } from './actions';
import { Avatar, I, useDismiss } from './ui';
import { SUBPAGES, firstPage, redirectFor, sectionOf, type SubPage } from './nav';
import { Login, Setup, Invite } from './pages/Auth';
import Overview from './pages/Overview';
import Inbox from './pages/Inbox';
import Marketing from './pages/Marketing';
import { CampaignWorkspace } from './pages/Campaigns';
import Commerce from './pages/Commerce';
import Products from './pages/Products';
import { ProductPage, SupplierPage } from './pages/ProductPage';
import Planner, { ProjectOverview } from './pages/Planner';
import Finance from './pages/Finance';
import Settings from './pages/Settings';

const ICON: Record<string, ReactNode> = { overview: I.home, inbox: I.inbox, marketing: I.marketing, commerce: I.commerce, products: I.products, planner: I.planner, finance: I.finance };

function Search({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState<any[]>([]);
  const [sel, setSel] = useState(0);
  const { open } = useActions();
  useEffect(() => {
    if (q.trim().length < 2) { setRes([]); return; }
    const t = setTimeout(() => api(`/search?q=${encodeURIComponent(q)}`).then(r => { setRes(r); setSel(0); }).catch(() => {}), 180);
    return () => clearTimeout(t);
  }, [q]);
  const go = (r: any) => { onClose(); if (r.kind === 'order') window.open(r.link, '_blank', 'noopener'); else open(r.collection, r.id); };
  return <div className="modal-scrim" onClick={onClose}><div className="modal" onClick={e => e.stopPropagation()}>
    <input className="search-input" autoFocus placeholder="Search products, tasks, campaigns, content, manufacturers, documents, orders…" value={q} onChange={e => setQ(e.target.value)}
      onKeyDown={e => { if (e.key === 'ArrowDown') { e.preventDefault(); setSel(s => Math.min(res.length - 1, s + 1)); } if (e.key === 'ArrowUp') { e.preventDefault(); setSel(s => Math.max(0, s - 1)); } if (e.key === 'Enter' && res[sel]) go(res[sel]); if (e.key === 'Escape') onClose(); }} />
    <div className="results">
      {q.trim().length < 2 ? <p className="small muted" style={{ padding: '6px 12px' }}>Type at least two letters. Shopify order numbers work too.</p>
        : !res.length ? <p className="small muted" style={{ padding: '6px 12px' }}>Nothing found for “{q}”.</p>
        : res.map((r, i) => <div key={(r.id || r.title) + i} className={'result' + (i === sel ? ' on' : '')} onMouseEnter={() => setSel(i)} onClick={() => go(r)}>
          <span className="badge" style={{ minWidth: 86, justifyContent: 'center' }}>{r.label}</span>
          <span style={{ flex: 1, minWidth: 0 }}><b>{r.title}</b>{r.sub && <span className="muted small"> · {r.sub}</span>}</span>
          {r.kind === 'order' && I.ext}
        </div>)}
    </div>
  </div></div>;
}

function Bell() {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ items: any[]; unread: number }>({ items: [], unread: 0 });
  const { open: openRec, version } = useActions();
  const { toast } = useSession();
  const nav = useNavigate();
  const { can } = useSession();
  const seenMail = useRef<Set<string> | null>(null);
  // new emails: a toast here and, if you've allowed it, a desktop alert, for each message not seen before
  const announce = (items: any[]) => {
    const mail = items.filter(i => i.kind === 'mail' && !i.read);
    if (seenMail.current) {
      const fresh = mail.filter(i => !seenMail.current!.has(i.key));
      if (fresh.length) {
        toast(`${noteEmoji('mail')} ${fresh.length === 1 ? fresh[0].title : `${fresh.length} new emails`}`);
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') for (const n of fresh.slice(0, 3)) {
          // the same as the alerts that arrive with the app closed: sender and subject, then the first lines
          try { const d = new Notification(n.alert?.title || `${noteEmoji('mail')} ${n.title}`, { body: n.alert?.body || '', tag: n.key, icon: '/apple-touch-icon.png' }); d.onclick = () => { window.focus(); nav(n.link); d.close(); }; } catch { /* not allowed here */ }
        }
      }
    }
    seenMail.current = new Set([...(seenMail.current || []), ...mail.map(i => i.key)]);
  };
  const load = () => api('/notifications').then(d => { announce(d.items); setData(d); }).catch(() => {});
  useEffect(() => { load(); const t = setInterval(load, 5 * 60000); return () => clearInterval(t); }, [version]);
  // the quick check for new mail, every minute while the tab is open
  useEffect(() => {
    if (!can('inbox', 'view')) return;
    const check = () => { if (document.visibilityState === 'hidden') return;
      api('/notifications/mail').then(r => { announce(r.items); setData(d => { const items = [...r.items, ...d.items.filter(i => i.kind !== 'mail')]; return { items, unread: items.filter(i => !i.read).length }; }); }).catch(() => {}); };
    const t = setInterval(check, Number((globalThis as any).__mailCheckMs) || 60000);
    return () => clearInterval(t);
  }, []);
  const [perm, setPerm] = useState(() => typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);
  // alerts on this device: they arrive even with Aṣani HQ closed (phone or computer)
  const allow = async () => {
    try { const st = await enablePush(); setPerm(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission); if (st === 'on') toast('🔔 Alerts are on for this device'); }
    catch { setPerm(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission); }   // alerts while open still work; Settings › Profile shows why the rest didn't
  };
  // a device that already allowed alerts stays signed up (also renews it if the browser changed its address)
  useEffect(() => { if (perm === 'granted' && can('inbox', 'view')) enablePush().catch(() => null); }, []);
  const local = (fn: (i: any) => any, keep = (_: any) => true) => setData(d => { const items = d.items.filter(keep).map(fn); return { items, unread: items.filter(i => !i.read).length }; });
  const send = (path: string, keys?: string[]) => api(path, { method: 'POST', body: keys ? { keys } : {} }).catch((e: any) => { toast(e.message); load(); });
  // opening one marks just that one read
  const go = (n: any) => {
    setOpen(false);
    if (!n.read) { local(i => i.key === n.key ? { ...i, read: true } : i); send('/notifications/read', [n.key]); }
    if (n.collection && n.record_id) openRec(n.collection, n.record_id); else if (n.link) nav(n.link);
  };
  const readAll = () => { local(i => ({ ...i, read: true })); send('/notifications/read'); };
  const clearAll = () => { local(i => i, () => false); send('/notifications/clear'); };
  const groups = noteGroups(data.items);
  const wrap = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), wrap);
  // the list hangs from the bell but always stays on screen: on a phone the bell isn't at the right edge
  const [place, setPlace] = useState({ right: 0, width: 380, maxHeight: 480 });
  useLayoutEffect(() => {
    if (!open) return;
    const fit = () => {
      const r = wrap.current!.getBoundingClientRect(), vw = document.documentElement.clientWidth, gap = 10;
      const width = Math.min(380, vw - gap * 2);
      const boxRight = Math.min(Math.max(r.right, width + gap), vw - gap);
      setPlace({ right: r.right - boxRight, width, maxHeight: Math.max(200, Math.min(480, innerHeight - r.bottom - 16)) });
    };
    fit(); addEventListener('resize', fit); return () => removeEventListener('resize', fit);
  }, [open]);
  return <div style={{ position: 'relative' }} ref={wrap}>
    <button className="icon-btn" onClick={() => setOpen(o => !o)} aria-label="Notifications">{I.bell}{data.unread > 0 && <span className="dot-count">{data.unread > 9 ? '9+' : data.unread}</span>}</button>
    {open && <>
      <div className="pop menu notes" style={{ right: place.right, top: 40, width: place.width, maxHeight: place.maxHeight, overflowY: 'auto' }}>
        <div className="notes-head"><h3>Notifications</h3><span className="spacer" />
          {data.items.length > 0 && <><button className="notes-act" onClick={readAll} disabled={!data.unread}>Read all</button><button className="notes-act" onClick={clearAll}>Clear all</button></>}
          <Link className="notes-act" to="/settings?tab=profile" onClick={() => setOpen(false)} aria-label="Notification preferences" title="Preferences">{I.settings}</Link></div>
        {perm === 'default' && can('inbox', 'view') && <button className="notes-allow small" onClick={allow}>{I.bell}Alert me on this device when new mail arrives, even when Aṣani HQ is closed</button>}
        {perm === 'unsupported' && isIOS() && !isHomeScreenApp() && can('inbox', 'view') && <p className="notes-allow small" style={{ cursor: 'default' }}>{I.bell}For alerts on this iPhone: tap Share, then Add to Home Screen, and open Aṣani HQ from there.</p>}
        {!data.items.length ? <p className="small muted" style={{ padding: '4px 10px 10px' }}>All quiet. Nothing needs you right now.</p> :
          groups.map(g => <div key={g.label} className="notes-group"><div className="notes-day">{g.label}</div>
            {g.items.map(n => <button key={n.key} className={'note' + (n.read ? ' read' : ' unread')} data-key={n.key} onClick={() => go(n)}>
              <span className="note-emoji" aria-hidden="true">{noteEmoji(n.kind)}</span>
              <span className="note-body"><span className="note-title">{n.title}</span>{n.at && n.kind === 'assigned' && <span className="tiny muted">{ago(n.at)}</span>}</span>
              {!n.read && <i className="note-dot" aria-label="Unread" />}
            </button>)}</div>)}
      </div></>}
  </div>;
}

function NewMenu() {
  const [open, setOpen] = useState(false);
  const { create, newEvent } = useActions();
  const { can, me } = useSession();
  const nav = useNavigate();
  const items = [
    { label: 'Task', s: 'planner', go: () => create('tasks', { status: 'not started', assignee: me.user.id }) },
    { label: 'Project', s: 'planner', go: () => create('projects', { status: 'active', owner: me.user.id }) },
    { label: 'Campaign', s: 'marketing', go: () => nav('/marketing/campaigns?new=1') },
    { label: 'Social post', s: 'marketing', go: () => create('posts', { status: 'unscheduled', platform: ['instagram'] }) },
    { label: 'Product', s: 'products', go: () => create('products', { status: 'concept' }) },
    { label: 'Expense', s: 'finance', go: () => create('expenses', { date: new Date().toISOString().slice(0, 10), recurring: 'one-off' }) },
    ...(me.calendarCanWrite ? [{ label: 'Calendar event', s: 'planner', go: () => newEvent() }] : []),
  ].filter(i => can(i.s, 'create'));
  const wrap = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), wrap);
  if (!items.length) return null;
  return <div style={{ position: 'relative' }} ref={wrap}>
    <button className="btn sm" onClick={() => setOpen(o => !o)}>{I.plus}<span className="desk-only">New</span></button>
    {open && <>
      <div className="pop menu" style={{ right: 0, top: 36 }}>{items.map(i => <button key={i.label} onClick={() => { setOpen(false); i.go(); }}>{i.label}</button>)}</div></>}
  </div>;
}

function ProfileMenu() {
  const { me } = useSession();
  const [open, setOpen] = useState(false);
  const logout = async () => { await api('/auth/logout', { method: 'POST' }); location.href = '/login'; };
  const wrap = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), wrap);
  return <div style={{ position: 'relative' }} ref={wrap}>
    <button className="icon-btn" style={{ width: 'auto', padding: 2 }} onClick={() => setOpen(o => !o)} aria-label="Profile and settings"><Avatar name={me.user.name || me.user.email} src={me.user.avatar} /></button>
    {open && <>
      <div className="pop menu" style={{ right: 0, top: 40 }} onClick={() => setOpen(false)}>
        <div style={{ padding: '6px 10px 10px', borderBottom: '1px solid var(--line-2)', marginBottom: 4 }}><b>{me.user.name || me.user.email}</b><div className="tiny muted">{ROLE_LABEL[me.user.role as Role]}</div></div>
        <Link to="/settings?tab=profile">{I.settings} Settings</Link>
        <button onClick={logout}>{I.logout} Sign out</button>
      </div></>}
  </div>;
}

function Shell({ children }: { children: ReactNode }) {
  const { me } = useSession();
  const [nav, setNav] = useState(false);
  const [search, setSearch] = useState(false);
  const loc = useLocation(); const go = useNavigate();
  useEffect(() => setNav(false), [loc.pathname, loc.search]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearch(true); } };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, []);
  const landed = useRef(false);
  useEffect(() => {
    if (landed.current) return; landed.current = true;
    const home = me.user.settings?.home;
    let seen = false; try { seen = !!sessionStorage.getItem('asani:landed'); sessionStorage.setItem('asani:landed', '1'); } catch { /* ignore */ }
    if (home && home !== '/' && loc.pathname === '/' && !seen) go(home, { replace: true });
  }, []);
  const sections = SECTIONS.filter(s => me.access[s.key]?.includes('view'));
  const logo = useLogo('main'), favicon = useLogo('favicon');
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem(SIDEBAR_KEY) === 'collapsed'; } catch { return false; } });
  // one section's menu is open at a time: the one you're in, or the one you last opened
  const here = sectionOf(loc.pathname);
  const [openSec, setOpenSec] = useState<string | null>(here);
  useEffect(() => setOpenSec(here), [loc.pathname]);
  const clickSection = (key: string) => {
    // a folded sidebar has no room for menus, so there a section goes straight to its page
    if (collapsed && window.matchMedia('(min-width: 901px)').matches) { if (here !== key) go(firstPage(key)); return; }
    setOpenSec(o => o === key ? null : key);
  };
  const toggleSide = () => setCollapsed(c => { try { localStorage.setItem(SIDEBAR_KEY, c ? 'open' : 'collapsed'); } catch { /* ok */ } return !c; });
  return <div className={'shell' + (collapsed ? ' collapsed' : '')}>
    {nav && <div className="scrim" onClick={() => setNav(false)} />}
    <nav className={'side' + (nav ? ' open' : '')} aria-label="Main">
      <div className="side-top"><Link to="/" className="brand"><img className="brand-logo" src={logo} alt="Aṣani" /><img className="brand-icon" src={favicon} alt="Aṣani" /></Link>
        <button className="icon-btn side-toggle desk-only" onClick={toggleSide} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>{collapsed ? I.right : I.left}</button></div>
      <div className="nav">{sections.map(s => !SUBPAGES[s.key]
        ? <NavLink key={s.key} to={s.path} end={s.path === '/'} title={s.label}>{ICON[s.key]}<span className="lbl">{s.label}</span></NavLink>
        : <Fragment key={s.key}>
          <a href={firstPage(s.key)} role="button" title={s.label} aria-expanded={openSec === s.key} aria-controls={`menu-${s.key}`}
            className={'nav-cat' + (here === s.key ? ' active' : '') + (openSec === s.key ? ' open' : '')}
            onClick={e => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); clickSection(s.key); }}>
            {ICON[s.key]}<span className="lbl">{s.label}</span><span className="chev">{I.down}</span></a>
          {openSec === s.key && <SubNav section={s.key} pages={SUBPAGES[s.key]} />}
        </Fragment>)}</div>
      <div className="foot nav"><NavLink to="/settings" title="Settings">{I.settings}<span className="lbl">Settings</span></NavLink></div>
    </nav>
    <div className="main">
      <header className="topbar">
        <button className="icon-btn mob-only" onClick={() => setNav(true)} aria-label="Menu">{I.menu}</button>
        {loc.pathname !== '/' && <Link to="/" className="icon-btn mob-only home-btn" aria-label="Back to home" title="Home">{I.home}</Link>}
        <button className="search-trigger" onClick={() => setSearch(true)}>{I.search}<span>Search</span><kbd>⌘K</kbd></button>
        <span className="spacer" />
        <NewMenu /><Bell /><ProfileMenu />
      </header>
      <div className="content"><div key={loc.pathname.split('/').slice(0, 4).join('/')} className="page-fade">{children}</div></div>
    </div>
    {search && <Search onClose={() => setSearch(false)} />}
  </div>;
}

const SIDEBAR_KEY = 'asani.sidebar';

function SubNav({ section, pages }: { section: string; pages: SubPage[] }) {
  return <div className="subnav" id={`menu-${section}`} aria-label="Pages in this section">{pages.map(p =>
    <NavLink key={p.key} to={`/${section}/${p.key}`} className={({ isActive }) => isActive ? 'on' : ''}>{p.label}</NavLink>)}</div>;
}

// /section and /section/<page>; old ?tab= links and moved pages are sent to their new address
function SectionRoute({ section, children }: { section: string; children: ReactNode }) {
  const { sub } = useParams(); const loc = useLocation();
  const to = redirectFor(section, sub, new URLSearchParams(loc.search).get('tab'));
  if (to) {
    const q = new URLSearchParams(loc.search); q.delete('tab');
    const [path, keep] = to.split('?');
    for (const [k, v] of new URLSearchParams(keep || '')) q.set(k, v);
    const qs = q.toString();
    return <Navigate to={path + (qs ? '?' + qs : '')} replace />;
  }
  return <Guard section={section}>{children}</Guard>;
}

function Guard({ section, children }: { section: string; children: ReactNode }) {
  const { me } = useSession();
  if (!me.access[section]?.includes('view')) return <div className="card"><div className="display" style={{ fontSize: 26 }}>Not part of your space yet</div><p className="soft">Ask an admin to add this section to your team.</p></div>;
  return <>{children}</>;
}

function App() {
  return <SessionProvider fallback={<div className="auth" style={{ display: 'grid', placeItems: 'center', gridTemplateColumns: '1fr' }}><img src={logoSrc('main')} alt="Aṣani" style={{ width: 160, opacity: .7 }} /></div>}>
    <ActionsProvider>
      <Shell>
        <Routes>
          <Route path="/" element={<Overview />} />
          <Route path="/inbox" element={<Guard section="inbox"><Inbox /></Guard>} />
          <Route path="/marketing/campaigns/:id/:view?" element={<Guard section="marketing"><CampaignWorkspace /></Guard>} />
          <Route path="/marketing/:sub?" element={<SectionRoute section="marketing"><Marketing /></SectionRoute>} />
          <Route path="/commerce/:sub?" element={<SectionRoute section="commerce"><Commerce /></SectionRoute>} />
          <Route path="/products/products/:id/:view?" element={<Guard section="products"><ProductPage /></Guard>} />
          <Route path="/products/manufacturers/:id" element={<Guard section="products"><SupplierPage /></Guard>} />
          <Route path="/products/:sub?" element={<SectionRoute section="products"><Products /></SectionRoute>} />
          <Route path="/planner/projects/:id" element={<Guard section="planner"><ProjectOverview /></Guard>} />
          <Route path="/planner/:sub?" element={<SectionRoute section="planner"><Planner /></SectionRoute>} />
          <Route path="/finance/:sub?" element={<SectionRoute section="finance"><Finance /></SectionRoute>} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </Shell>
    </ActionsProvider>
  </SessionProvider>;
}

loadTheme();
createRoot(document.getElementById('root')!).render(<StrictMode><BrowserRouter><Routes>
  <Route path="/login" element={<Login />} />
  <Route path="/setup" element={<Setup />} />
  <Route path="/invite/:token" element={<Invite />} />
  <Route path="/*" element={<App />} />
</Routes></BrowserRouter></StrictMode>);
