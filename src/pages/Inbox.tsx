import React, { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useSearchParams } from 'react-router-dom';
import { api, useApi, useSession } from '../lib';
import { useActions } from '../actions';
import { Composer, type ComposeMode, type SavedDraft, type Sender } from '../compose';
import { Drawer, Empty, I, Loading, NotConnected, PageHead } from '../ui';
import { VIEWS, VIEW_LABEL, CUSTOMER_TAG, BRAND_PINK, TAG_SWATCHES, replyRecipients, domainOf, hasRemoteImages, safeEmailHtml, splitQuoted, textToHtml, type Addr, type Mailbox, type TagRule, type View } from '../../shared/inbox';

// The Inbox: your own Gmail, live. Mailboxes (your main address and aliases like hello@) are told apart
// by who an email was sent to; threads are tagged from the records you keep and your own rules.

type Tag = { tag: string; colour: string; source: 'records' | 'rule' | 'manual' | 'mailbox' };
type Status = { available: boolean; connected: boolean; mailboxes: Mailbox[]; rules: TagRule[]; tags: Tag[]; customMailboxes: boolean; known: number; senders: Sender[]; canSend: boolean; canDelete?: boolean };
type Thread = { id: string; subject: string; snippet: string; date: string; unread: boolean; starred: boolean; trashed?: boolean; count: number; from: Addr[]; to: Addr[]; mailbox: string | null; tags: string[]; auto: string[]; attachments: boolean; priority?: boolean };
type Message = { id: string; from: Addr | null; to: Addr[]; cc: Addr[]; date: string; html: string | null; text: string | null; snippet: string; draft?: boolean; attachments: { id: string; name: string; mime: string; size: number }[] };
type FullThread = Thread & { messages: Message[]; records: { email: string; name: string; tag: string; collection: string; id: string }[] };
type Contact = { email: string; name: string; tags: string[]; last: string | null; threads: number; mailbox: string | null; record: { collection: string; id: string } | null; favourite?: boolean };

const FREEMAIL = /@(gmail|googlemail|outlook|hotmail|live|yahoo|icloud|me|aol|proton|protonmail|btinternet|sky|gmx)\./i;
export const shortDate = (iso: string, now = new Date()) => {
  const d = new Date(iso);
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
};
const who = (a: Addr | null | undefined) => a ? a.name || a.email.split('@')[0] : 'Unknown';
// ── speed: what's been loaded is kept, shown at once and refreshed behind it ──
// Each list (mailbox × view × tag × search) and each opened email is remembered for this visit, so switching
// back is instant; an email is loaded as the pointer rests on it, before the click.
const cache = new Map<string, any>();
const inflight = new Map<string, Promise<any>>();
function fetchOnce<T>(path: string): Promise<T> {
  let p = inflight.get(path);
  if (!p) {
    p = api<T>(path).then(d => { cache.set(path, d); return d; }).finally(() => inflight.delete(path));
    inflight.set(path, p);
  }
  return p;
}
const seen: { history: string | null } = { history: null };
export const SYNC_MS = Number((globalThis as any).__inboxSyncMs) || 60000;
export const prefetch = (path: string) => { if (!cache.has(path) && !inflight.has(path)) fetchOnce(path).catch(() => null); };
export const forget = (prefix: string) => { for (const k of [...cache.keys()]) if (k.startsWith(prefix)) cache.delete(k); };
function useCached<T>(path: string | null, revalidate = true) {
  const [state, setState] = useState<{ path: string | null; data: T | null; error: string | null; loading: boolean }>(() => ({ path, data: path ? cache.get(path) ?? null : null, error: null, loading: !!path }));
  const live = useRef(path); live.current = path;
  const load = useCallback(async (force = false) => {
    if (!path) return;
    const had = cache.get(path);
    setState({ path, data: had ?? null, error: null, loading: true });
    if (had && !force && !revalidate) { setState({ path, data: had, error: null, loading: false }); return; }
    try { const d = force ? await api<T>(path).then(x => { cache.set(path, x); return x; }) : await fetchOnce<T>(path); if (live.current === path) setState({ path, data: d, error: null, loading: false }); }
    catch (e: any) { if (live.current === path) setState(s => ({ ...s, error: had ? null : e.message, loading: false })); }
  }, [path]);
  useEffect(() => { load(); }, [load]);
  const setData = useCallback((f: (d: T | null) => T | null) => setState(s => { const d = f(s.data); if (s.path) cache.set(s.path, d); return { ...s, data: d }; }), []);
  // what this path last loaded, never another email's
  const data = state.path === path ? state.data : (path ? cache.get(path) ?? null : null);
  return { data: data as T | null, error: state.path === path ? state.error : null, loading: state.path === path ? state.loading : true, reload: () => load(true), setData };
}

// a tag's pill is tinted with its colour
const tagStyle = (c: string) => ({ '--tag': c } as React.CSSProperties);
const size = (n: number) => n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB';

export default function Inbox() {
  const status = useApi<Status>('/inbox/status');
  const [params] = useSearchParams();
  if (status.loading && !status.data) return <><PageHead title="Inbox" /><Loading what="your inbox" /></>;
  const s = status.data;
  if (!s?.available) return <><PageHead title="Inbox" /><NotConnected what="Google">Once the Google keys are in Settings, you can connect your Gmail here.</NotConnected></>;
  if (!s.connected) return <><PageHead title="Inbox" /><ConnectGmail denied={params.get('gmail') === 'denied'} /></>;
  return <Mail status={s} reload={() => status.reload()} />;
}

function ConnectGmail({ denied }: { denied: boolean }) {
  return <div className="card ib-connect">
    <span className="ib-connect-icon">{I.inbox}</span>
    <div className="display">Bring your email in</div>
    <p className="soft">Connect your Gmail to read your mail here, with your main address and aliases like hello@ kept apart, and threads tagged
      automatically from the formulators, suppliers and creators you already keep. Read, reply and send from here: everything goes through Gmail and sits in your Sent mail. Delete moves an email to Deleted, where you can restore it for 30 days.</p>
    {denied && <p className="small down">Gmail wasn’t connected: tick the box that lets Aṣani HQ read your email, then try again.</p>}
    <a className="btn" href="/api/auth/google?consent=1&gmail=1">Connect Gmail</a>
  </div>;
}

function Mail({ status, reload }: { status: Status; reload: () => void }) {
  const [params, setParams] = useSearchParams();
  const { toast } = useSession();
  const view = (VIEWS as readonly string[]).includes(params.get('view') || '') ? params.get('view') as View : 'inbox';
  // your main mailbox is where the Inbox opens; All (every mailbox together) is ?mailbox=all
  const primary = status.mailboxes.find(m => m.primary)?.address || null;
  const boxParam = params.get('mailbox');
  const mailbox = boxParam === 'all' ? null : boxParam || primary;
  const tag = params.get('tag'), contact = params.get('contact'), q = params.get('q') || '';
  const open = params.get('t'), panel = params.get('panel');
  const set = (next: Record<string, string | null>, keepThread = false) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) v ? p.set(k, v) : p.delete(k);
    if (!keepThread && !('t' in next)) p.delete('t');
    setParams(p);
  };
  const query = new URLSearchParams({ view, ...(mailbox ? { mailbox } : {}), ...(tag ? { tag } : {}), ...(contact ? { contact } : {}), ...(q ? { q } : {}) }).toString();
  const listPath = panel === 'contacts' ? null : '/inbox/threads?' + query;
  const list = useCached<{ threads: Thread[]; next: string | null; failed?: number }>(listPath);
  // once this list is in, the other mailboxes' lists load quietly, one after another, so switching to them is instant
  useEffect(() => {
    if (!list.data || tag || contact || q) return;
    let stop = false;
    const t = setTimeout(async () => {
      for (const m of [null, ...status.mailboxes.map(b => b.address)]) {
        if (stop || m === mailbox) continue;
        const path = '/inbox/threads?' + new URLSearchParams({ view, ...(m ? { mailbox: m } : {}) });
        if (!cache.has(path)) await fetchOnce(path).catch(() => null);
      }
    }, 400);
    return () => { stop = true; clearTimeout(t); };
  }, [!!list.data, view, mailbox, tag, contact, q]);
  // ── the regular sync: Gmail is asked every minute (and when you come back to the tab) whether anything changed;
  // if it did, the list you're looking at and the open email reload, and the other lists load fresh when you go to them
  const [synced, setSynced] = useState<Date | null>(null);
  const [tick, setTick] = useState(0);
  const listRef = useRef(list); listRef.current = list;
  const pathRef = useRef(listPath); pathRef.current = listPath;
  useEffect(() => {
    let busy = false, last = 0;
    const check = async (force = false) => {
      if (busy || document.visibilityState === 'hidden' || (!force && Date.now() - last < 15000)) return;
      busy = true; last = Date.now();
      try {
        const r = await api<{ historyId: string }>('/inbox/changes');
        if (seen.history && r.historyId !== seen.history) {
          for (const k of [...cache.keys()]) if (k.startsWith('/inbox/threads?') && k !== pathRef.current) cache.delete(k);
          await listRef.current.reload();
          setTick(n => n + 1);
        }
        seen.history = r.historyId; setSynced(new Date());
      } catch { /* tried again next time */ } finally { busy = false; }
    };
    check(true);
    const every = setInterval(() => check(true), SYNC_MS);
    const back = () => check();
    document.addEventListener('visibilitychange', back); window.addEventListener('focus', back);
    return () => { clearInterval(every); document.removeEventListener('visibilitychange', back); window.removeEventListener('focus', back); };
  }, []);
  const refresh = () => { for (const k of [...cache.keys()]) if (k.startsWith('/inbox/threads?') && k !== listPath) cache.delete(k); list.reload(); setTick(n => n + 1); setSynced(new Date()); };
  const hoverTimer = useRef<any>(null);
  const warm = (id: string) => { clearTimeout(hoverTimer.current); hoverTimer.current = setTimeout(() => prefetch('/inbox/threads/' + id), 120); };
  const [more, setMore] = useState<Thread[]>([]); const [next, setNext] = useState<string | null>(null);
  // pages loaded with "Load more" stay when you star or tag something; they go when you change list
  useEffect(() => { setMore([]); }, [listPath]);
  useEffect(() => { if (!more.length) setNext(list.data?.next || null); }, [list.data?.next, listPath]);
  const threads = [...(list.data?.threads || []), ...more].filter((t, i, all) => all.findIndex(x => x.id === t.id) === i);
  const [search, setSearch] = useState(q);
  useEffect(() => setSearch(q), [q]);
  const [settings, setSettings] = useState(false);
  const [railMore, setRailMore] = useState(false);
  const [writing, setWriting] = useState<{ to?: string[]; draft?: SavedDraft } | null>(null);
  // a reply draft opened from Drafts: its conversation opens with the reply ready to carry on
  const [carryOn, setCarryOn] = useState<string | null>(null);
  const openDraft = async (t: Thread) => {
    try {
      const { draftId } = await api(`/inbox/threads/${t.id}/draft`);
      if (!draftId) { toast('That draft isn’t in Gmail any more.'); list.reload(); return; }
      const d: SavedDraft = await api(`/inbox/drafts/${encodeURIComponent(draftId)}`);
      if (d.mode === 'new') setWriting({ draft: d });
      else { setCarryOn(t.id); set({ t: t.id }, true); }
    } catch (e: any) { toast(e.message); }
  };
  const discardDraft = async (t: Thread) => {
    try {
      const { draftId } = await api(`/inbox/threads/${t.id}/draft`);
      if (draftId) await api(`/inbox/drafts/${encodeURIComponent(draftId)}`, { method: 'DELETE' });
      cache.delete('/inbox/threads/' + t.id);
      list.setData(x => x && { ...x, threads: x.threads.filter(y => y.id !== t.id) }); setMore(m => m.filter(y => y.id !== t.id));
      toast('Draft discarded. It’s in Deleted for 30 days.');
    } catch (e: any) { toast(e.message); }
  };
  const self = [...new Set([...status.mailboxes.map(m => m.address), ...status.senders.map(x => x.address)])];
  const colour = (t: string) => status.tags.find(x => x.tag.toLowerCase() === t.toLowerCase())?.colour || BRAND_PINK;
  const loadMore = async () => {
    if (!next) return;
    try { const r = await api('/inbox/threads?' + query + '&page=' + encodeURIComponent(next)); setMore(m => [...m, ...r.threads]); setNext(r.next); } catch (e: any) { toast(e.message); }
  };
  const patch = (id: string, ch: Partial<Thread>) => {
    list.setData(d => d && { ...d, threads: d.threads.map(t => t.id === id ? { ...t, ...ch } : t) });
    setMore(m => m.map(t => t.id === id ? { ...t, ...ch } : t));
  };
  // delete (to Deleted) or restore: the row goes at once, and comes back if Gmail says no
  const remove = async (t: Thread, restore = false) => {
    const before = list.data;
    list.setData(d => d && { ...d, threads: d.threads.filter(x => x.id !== t.id) });
    setMore(m => m.filter(x => x.id !== t.id));
    if (open === t.id) set({ t: null });
    try {
      await api(`/inbox/threads/${t.id}/${restore ? 'restore' : 'trash'}`, { body: { subject: t.subject } });
      // the other lists now differ: they load fresh next time
      for (const k of [...cache.keys()]) if (k.startsWith('/inbox/threads?') && k !== listPath) cache.delete(k);
      cache.delete('/inbox/threads/' + t.id);
      toast(restore ? 'Email restored' : 'Moved to Deleted');
    } catch (e: any) { list.setData(() => before); toast(e.message); }
  };
  const canDelete = status.canDelete !== false;
  const star = async (t: Thread) => {
    patch(t.id, { starred: !t.starred });
    try {
      await api(`/inbox/threads/${t.id}/star`, { body: { starred: !t.starred } });
      // their other emails change too (top priority or not), and so does Contacts
      cache.delete('/inbox/contacts'); list.reload();
      toast(t.starred ? 'No longer a favourite' : 'Favourite: their new emails go to the top of your Inbox');
    } catch (e: any) { patch(t.id, { starred: t.starred }); toast(e.message); }
  };
  const boxLabel = (a: string | null) => status.mailboxes.find(m => m.address === a)?.label || '';
  const aliases = status.mailboxes.some(m => !m.primary);
  const heading = panel === 'contacts' ? 'Contacts' : contact ? `With ${contact}` : tag ? tag : VIEW_LABEL[view];

  return <>
    <PageHead title="Inbox">
      <form className="ib-search" onSubmit={e => { e.preventDefault(); set({ q: search.trim() || null, panel: null }); }}>
        {I.search}<input type="search" placeholder="Search your mail" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search your mail" />
      </form>
      <button className="icon-btn ib-settings" onClick={() => setSettings(true)} aria-label="Tags & mailboxes" title="Tags & mailboxes">{I.settings}</button>
      {status.canSend && <button className="btn sm ib-write" onClick={() => setWriting({})}>{I.edit}Write</button>}
    </PageHead>
    <div className={'ib' + (open ? ' reading' : '')}>
      <aside className={'ib-rail' + (railMore ? ' more' : '')} aria-label="Mailboxes, views and tags">
        <div className="ib-group">
          <div className="ib-lab">Mailboxes</div>
          <button className={'ib-item' + (!mailbox ? ' on' : '')} onClick={() => set({ mailbox: 'all' })}>{I.inbox}<span>All</span></button>
          {status.mailboxes.map(m => <button key={m.address} className={'ib-item' + (mailbox === m.address ? ' on' : '')} onClick={() => set({ mailbox: m.primary ? null : m.address })} title={m.address}>
            <span className={'ib-box-dot' + (m.primary ? '' : ' alias')} /><span>{m.label}<small>{m.address}</small></span></button>)}
          {/* on a phone only the mailboxes show; the arrow opens the views, Contacts and tags */}
          <button className={'ib-item ib-rail-more' + (railMore ? ' open' : '')} onClick={() => setRailMore(o => !o)} aria-expanded={railMore} aria-label={railMore ? 'Fewer filters' : 'More filters'}>
            {(panel || view !== 'inbox' || tag) && !railMore && <span>{heading}</span>}<span className={'ib-chev' + (railMore ? ' open' : '')}>{I.down}</span></button>
        </div>
        <div className="ib-group">
          {/* no Favourites list: your favourite people's new emails sit at the top of the Inbox instead */}
          {VIEWS.filter(v => v !== 'starred').map(v => <button key={v} className={'ib-item' + (view === v && !panel ? ' on' : '')} onClick={() => set({ view: v === 'inbox' ? null : v, panel: null })}>
            {v === 'sent' ? I.send : v === 'all' ? I.stack : v === 'trash' ? I.trash : I.inbox}<span>{VIEW_LABEL[v]}</span></button>)}
          <button className={'ib-item' + (panel === 'contacts' ? ' on' : '')} onClick={() => set({ panel: panel === 'contacts' ? null : 'contacts' })}>{I.users}<span>Contacts</span></button>
        </div>
        <RailTags tags={status.tags} on={tag} pick={t => set({ tag: tag === t ? null : t, panel: null })} />
      </aside>

      {panel === 'contacts' ? <Contacts colour={colour} pick={email => set({ contact: email, panel: null, tag: null })} write={status.canSend ? email => setWriting({ to: [email] }) : undefined} />
        : <section className="ib-list" aria-label="Emails">
          <div className="ib-list-head">
            <h2>{heading}</h2>
            {(tag || contact || q) && <button className="link-btn tiny" onClick={() => set({ tag: null, contact: null, q: null })}>Clear</button>}
            <span className="spacer" />
            {synced && <span className="tiny muted ib-synced" title="New mail is checked for every minute">Updated {synced.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span>}
            <button className={'icon-btn' + (list.loading && list.data ? ' spinning' : '')} onClick={refresh} aria-label="Refresh" title="Refresh">{I.refresh}</button>
          </div>
          {!!list.data?.failed && <div className="ib-failed small">{list.data.failed === 1 ? 'One email' : `${list.data.failed} emails`} couldn’t be loaded from Gmail just now.
            <button className="link-btn small" onClick={() => list.reload()}>Try again</button></div>}
          {view === 'trash' && !panel && <p className="tiny muted ib-bin-note">Deleted emails stay here for 30 days, then Gmail removes them for good. Restore one to put it back.</p>}
          {list.error ? <div className="ib-empty"><p className="small down">{list.error}</p>{/expired|connect/i.test(list.error) && <a className="btn sm" href="/api/auth/google?consent=1&gmail=1">Connect Gmail again</a>}</div>
            : list.loading && !threads.length ? <Loading what="emails" />
            : !threads.length ? <div className="ib-empty"><p className="small muted">{tag ? `Nothing tagged ${tag} here yet.` : q ? 'No emails match that search.' : 'Nothing here.'}</p></div>
            : <ul className="ib-threads">{threads.map(t => {
              const others = [...t.from, ...t.to].filter(a => !status.mailboxes.some(m => m.address === a.email));
              const people = view === 'sent' || view === 'drafts' ? t.to.filter(a => !status.mailboxes.some(m => m.address === a.email)) : t.from.filter(a => !status.mailboxes.some(m => m.address === a.email));
              const names = (people.length ? people : others.length ? others : t.from).slice(0, 3).map(who).join(', ');
              return <li key={t.id} className={'ib-row' + (t.unread ? ' unread' : '') + (t.priority ? ' priority' : '') + (open === t.id ? ' on' : '')} data-thread={t.id} onMouseEnter={() => warm(t.id)} onMouseLeave={() => clearTimeout(hoverTimer.current)}>
                <button className={'ib-star' + (t.starred ? ' on' : '')} onClick={() => star(t)} aria-label={t.starred ? 'Remove from favourites' : 'Add to favourites'} title={t.starred ? 'Favourite person' : 'Make the sender a favourite: their new emails go to the top'} aria-pressed={t.starred}>{I.star}</button>
                <button className="ib-row-main" onClick={() => view === 'drafts' && status.canSend ? openDraft(t) : set({ t: t.id }, true)}>
                  <span className="ib-row-top"><span className="ib-from">{view === 'drafts' && <span className="ib-draft-tag">Draft</span>}{names || (view === 'drafts' ? 'No one yet' : '')}{t.count > 1 && <span className="ib-count">{t.count}</span>}</span>
                    {!mailbox && aliases && t.mailbox && !status.mailboxes.find(m => m.address === t.mailbox)?.primary && <span className="ib-to">{boxLabel(t.mailbox)}</span>}
                    {t.priority && <span className="ib-priority">Top priority</span>}
                    {t.attachments && <span className="ib-clip" aria-label="Has attachments">{I.clip}</span>}
                    <time className="ib-date" dateTime={t.date}>{shortDate(t.date)}</time></span>
                  <span className="ib-subject">{t.subject}</span>
                  <span className="ib-snippet">{t.snippet}</span>
                  {!!t.tags.length && <span className="ib-tags">{t.tags.map(x => <span key={x} className="ib-tag" style={tagStyle(colour(x))}>{x}</span>)}</span>}
                </button>
                {view === 'drafts' ? status.canSend && <button className="ib-trash" onClick={() => discardDraft(t)} aria-label="Discard draft" title="Discard draft">{I.trash}</button>
                  : canDelete && (view === 'trash'
                  ? <button className="ib-trash ib-restore" onClick={() => remove(t, true)} aria-label="Restore" title="Restore">{I.restore}</button>
                  : <button className="ib-trash" onClick={() => remove(t)} aria-label="Delete" title="Delete">{I.trash}</button>)}
              </li>;
            })}</ul>}
          {next && <button className="btn ghost sm ib-more" onClick={loadMore}>Load more</button>}
        </section>}

      {open && panel !== 'contacts' ? <Reader key={open} id={open} tick={tick} carryOn={carryOn === open} onCarriedOn={() => setCarryOn(null)} onDraftsChanged={() => view === 'drafts' && list.reload()} summary={threads.find(t => t.id === open)} status={status} colour={colour} close={() => set({ t: null })}
        onChange={(ch) => patch(open, ch)} onRulesChanged={reload} self={self} onSent={() => list.reload()}
        onDelete={canDelete ? (t, restore) => remove(t, restore) : undefined} />
        : panel !== 'contacts' && <section className="ib-read ib-read-empty"><p className="small muted">Choose an email to read it.</p></section>}
    </div>
    {writing && <Drawer title={writing.draft ? 'Draft' : 'New email'} onClose={() => { setWriting(null); if (view === 'drafts') setTimeout(() => list.reload(), 400); }}>
      <Composer mode="new" senders={status.senders} self={self} to={writing.to} draft={writing.draft} onClose={() => { setWriting(null); if (view === 'drafts') list.reload(); }}
        onSaved={() => { forget('/inbox/threads/'); if (view === 'drafts') list.reload(); }}
        onSent={r => { cache.delete('/inbox/threads/' + r.threadId); setWriting(null); list.reload(); set({ t: r.threadId }, true); }} />
    </Drawer>}
    {settings && <InboxSettings status={status} close={() => setSettings(false)} saved={() => { reload(); list.reload(); }} />}
  </>;
}

function Reader({ id, tick, summary, status, colour, close, onChange, onRulesChanged, self, onSent, onDelete, carryOn, onCarriedOn, onDraftsChanged }: { id: string; tick?: number; summary?: Thread; status: Status; colour: (t: string) => string; close: () => void;
  onChange: (ch: Partial<Thread>) => void; onRulesChanged: () => void; self: string[]; onSent: () => void; onDelete?: (t: Thread, restore: boolean) => void;
  carryOn?: boolean; onCarriedOn?: () => void; onDraftsChanged?: () => void }) {
  // an email already opened (or loaded as you pointed at it) shows at once
  const t = useCached<FullThread>('/inbox/threads/' + id, false);
  // a new reply arriving while it's open shows up with the next sync
  const firstTick = useRef(tick);
  useEffect(() => { if (tick !== firstTick.current) t.reload(); }, [tick]);
  const [reply, setReply] = useState<ComposeMode | null>(null);
  // which email the reply answers: one picked from its own reply arrow, or (null) the newest
  const [target, setTarget] = useState<string | null>(null);
  const replyBox = useRef<HTMLDivElement>(null);
  // a reply you'd started on this thread opens again where you left it
  useEffect(() => {
    const kept = (['reply', 'all', 'forward'] as const).find(m => { try { return !!localStorage.getItem(`asani:draft:${m}:${id}`); } catch { return false; } });
    setReply(kept || null); setTarget(null);
  }, [id]);
  // a draft reply saved in Gmail (here or in Gmail itself): carried on from where it was left
  const [draft, setDraft] = useState<SavedDraft | null>(null);
  const continueDraft = async () => {
    try {
      const { draftId } = await api(`/inbox/threads/${id}/draft`);
      if (!draftId) { toast('That draft isn’t in Gmail any more.'); t.reload(); return; }
      const d: SavedDraft = await api(`/inbox/drafts/${encodeURIComponent(draftId)}`);
      try { for (const m of ['reply', 'all', 'forward']) localStorage.removeItem(`asani:draft:${m}:${id}`); } catch { /* fine */ }
      setDraft(d); setReply(d.mode === 'new' ? 'reply' : d.mode); setTarget(null);
      setTimeout(() => replyBox.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50);
    } catch (e: any) { toast(e.message); }
  };
  useEffect(() => { if (carryOn && status.canSend) { onCarriedOn?.(); continueDraft(); } }, [carryOn]);
  const startReply = (m: ComposeMode, msg: string | null = null) => { setDraft(null); setReply(m); setTarget(msg); setTimeout(() => replyBox.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50); };
  const { toast } = useSession();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(''); const [suggest, setSuggest] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => { setExpanded(new Set()); setShowAll(false); setSuggest(null); setAdding(''); }, [id]);
  // opening it reads it, as in Gmail
  const readDone = useRef<string | null>(null);
  useEffect(() => {
    const d = t.data;
    if (!d || readDone.current === id) return;
    readDone.current = id;
    if (d.unread || summary?.unread) {
      onChange({ unread: false }); t.setData(x => x && { ...x, unread: false });
      api(`/inbox/threads/${id}/read`, { body: {} }).catch(() => null);
    }
  }, [t.data, id]);
  if (t.error) return <section className="ib-read"><button className="link-btn small ib-back" onClick={close}>{I.left} Back</button><p className="small down">{t.error}</p></section>;
  if (!t.data) return <section className="ib-read" aria-busy="true"><button className="link-btn small ib-back" onClick={close}>{I.left} Back</button>
    {summary && <header className="ib-read-head"><div className="ib-read-title"><h2>{summary.subject}</h2></div>
      {!!summary.tags.length && <div className="ib-read-tags">{summary.tags.map(x => <span key={x} className="ib-tag" style={tagStyle(colour(x))}>{x}</span>)}</div>}</header>}
    <Loading what="the email" /></section>;
  const th = t.data;
  // a draft in the conversation isn't an email that was sent: it shows as a card to carry on with
  const msgs = th.messages.filter(m => !m.draft);
  const hasDraft = th.messages.some(m => m.draft);
  const sentOnly = { ...th, messages: msgs };
  const saveTags = async (tags: string[]) => {
    try {
      const r = await api(`/inbox/threads/${id}/tags`, { method: 'PUT', body: { tags, auto: th.auto } });
      t.setData(d => d && { ...d, tags: r.tags }); onChange({ tags: r.tags });
    } catch (e: any) { toast(e.message); }
  };
  const add = (raw: string) => {
    const tag = raw.trim().replace(/\s+/g, ' ');
    if (!tag || th.tags.some(x => x.toLowerCase() === tag.toLowerCase())) { setAdding(''); return; }
    saveTags([...th.tags, tag]); setAdding('');
    setSuggest(tag);
  };
  // whoever wrote in (not you): the address to learn from
  const sender = th.from.find(a => !self.includes(a.email)) || th.to.find(a => !self.includes(a.email));
  const learnFrom = sender ? (FREEMAIL.test(sender.email) ? sender.email : '@' + domainOf(sender.email)) : null;
  const learn = async () => {
    if (!suggest || !learnFrom) return;
    const rules = [...status.rules];
    const i = rules.findIndex(r => r.tag.toLowerCase() === suggest.toLowerCase());
    const r = i >= 0 ? { ...rules[i] } : { tag: suggest, addresses: [], domains: [], keywords: [] } as TagRule;
    if (learnFrom.startsWith('@')) r.domains = [...new Set([...r.domains, learnFrom.slice(1)])]; else r.addresses = [...new Set([...r.addresses, learnFrom])];
    if (i >= 0) rules[i] = r; else rules.push(r);
    try { await api('/inbox/prefs', { method: 'PUT', body: { rules } }); toast(`Emails from ${learnFrom} will be tagged ${suggest}`); setSuggest(null); onRulesChanged(); }
    catch (e: any) { toast(e.message); }
  };
  const star = async () => {
    const on = !th.starred; t.setData(d => d && { ...d, starred: on }); onChange({ starred: on });
    try { await api(`/inbox/threads/${id}/star`, { body: { starred: on } }); } catch (e: any) { t.setData(d => d && { ...d, starred: !on }); onChange({ starred: !on }); toast(e.message); }
  };
  const gmail = `https://mail.google.com/mail/u/0/#all/${th.id}`;
  const composer = reply && <div className="ib-replies" ref={replyBox}>
    <Composer key={reply + id + (target || '') + (draft?.draftId || '')} mode={reply} thread={sentOnly} message={target} draft={draft} senders={status.senders} self={self}
      onClose={() => { setReply(null); setTarget(null); setDraft(null); setTimeout(() => { t.reload(); onDraftsChanged?.(); }, 600); }} onSaved={onDraftsChanged}
      onSent={() => { setReply(null); setTarget(null); setDraft(null); t.reload(); onSent(); onDraftsChanged?.(); }} />
  </div>;
  return <section className="ib-read" aria-label="Email">
    <button className="link-btn small ib-back" onClick={close}>{I.left} Back</button>
    <header className="ib-read-head">
      <div className="ib-read-title">
        <h2>{th.subject}</h2>
        <div className="ib-read-acts">
          <button className={'ib-star' + (th.starred ? ' on' : '')} onClick={star} aria-label={th.starred ? 'Remove from favourites' : 'Add to favourites'} aria-pressed={th.starred}>{I.star}</button>
          <a className="icon-btn" href={gmail} target="_blank" rel="noreferrer" aria-label="Open in Gmail" title="Open in Gmail">{I.ext}</a>
        </div>
      </div>
      <div className="ib-tools" role="toolbar" aria-label="Email actions">
        {status.canSend && !th.trashed && <>
          <button className={'ib-tool' + (reply === 'reply' ? ' on' : '')} onClick={() => startReply('reply')} title="Reply">{I.reply}<span>Reply</span></button>
          {replyAllUseful(th, self) && <button className={'ib-tool' + (reply === 'all' ? ' on' : '')} onClick={() => startReply('all')} title="Reply all">{I.replyAll}<span>Reply all</span></button>}
          <button className={'ib-tool' + (reply === 'forward' ? ' on' : '')} onClick={() => startReply('forward')} title="Forward">{I.forward}<span>Forward</span></button>
        </>}
        <span className="spacer" />
        {onDelete && (th.trashed
          ? <button className="ib-tool" onClick={() => onDelete(th, true)} title="Restore">{I.restore}<span>Restore</span></button>
          : <button className="ib-tool ib-tool-del" onClick={() => onDelete(th, false)} title="Delete">{I.trash}<span>Delete</span></button>)}
      </div>
      <div className="ib-read-tags">
        {th.tags.map(x => <span key={x} className="ib-tag ib-tag-edit" style={tagStyle(colour(x))}>{x}
          <button onClick={() => saveTags(th.tags.filter(y => y !== x))} aria-label={`Remove tag ${x}`}>{I.x}</button></span>)}
        <TagPicker key={id} options={status.tags.filter(x => !th.tags.some(y => y.toLowerCase() === x.tag.toLowerCase()))} pick={add} />
      </div>
      {suggest && learnFrom && <div className="ib-learn small">Tag every email from <b>{learnFrom}</b> as <b>{suggest}</b>?
        <button className="btn sm" onClick={learn}>Always</button><button className="link-btn tiny" onClick={() => setSuggest(null)}>Just this one</button></div>}
      {!!th.records.length && <div className="ib-records tiny">{th.records.map(r => <RecordLink key={r.id} r={r}>{r.name} · {r.tag}</RecordLink>)}</div>}
    </header>
    {status.canSend && hasDraft && !reply && <div className="ib-draft-card">
      <span className="ib-draft-tag">Draft</span><span className="small">{(() => { const m = th.messages.filter(x => x.draft).at(-1)!; return m.snippet || 'A reply you started'; })()}</span>
      <button className="btn sm" onClick={continueDraft}>{I.edit} Continue</button></div>}
    {status.canSend && reply && !target && composer}
    {/* as in Gmail: earlier emails folded at the top (the middle of a long conversation behind a count), the newest open */}
    <div className="ib-msgs">{msgs.map((m, i) => {
      const last = i === msgs.length - 1;
      if (!showAll && msgs.length > 3 && i > 0 && i < msgs.length - 2) return i === 1
        ? <button key="more" className="ib-msgs-more" onClick={() => setShowAll(true)} aria-label={`Show ${msgs.length - 3} earlier emails`}><span>{msgs.length - 3}</span></button> : null;
      const isOpen = last || expanded.has(m.id);
      return <article key={m.id} className={'ib-msg' + (isOpen ? ' open' : '')}>
        <div className="ib-msg-top">
        <button className="ib-msg-head" onClick={() => !last && setExpanded(s => { const n = new Set(s); n.has(m.id) ? n.delete(m.id) : n.add(m.id); return n; })} aria-expanded={isOpen}>
          <span className="ib-avatar">{who(m.from).slice(0, 1).toUpperCase()}</span>
          <span className="ib-msg-who"><b>{who(m.from)}</b> <span className="muted">{m.from?.email}</span>
            {isOpen ? <small>to {[...m.to, ...m.cc].map(a => self.includes(a.email) ? 'you' + (status.mailboxes.length > 1 ? ` (${a.email})` : '') : who(a)).join(', ')}</small> : <small>{m.snippet}</small>}</span>
          <time className="ib-date" dateTime={m.date}>{new Date(m.date).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</time>
        </button>
        {isOpen && status.canSend && !th.trashed && <ReplyMenu pick={mode => startReply(mode, m.id)} />}
        </div>
        {isOpen && <MessageBody m={m} />}
        {status.canSend && reply && target === m.id && composer}
      </article>;
    })}</div>
  </section>;
}

// The sidebar's tags: fold them away, and drag them (or Alt+↑/↓) into the order you want; the order is kept
function RailTags({ tags, on, pick }: { tags: Tag[]; on: string | null; pick: (t: string) => void }) {
  const { toast } = useSession();
  const [open, setOpen] = useState(() => { try { return localStorage.getItem('asani:inbox-tags') !== 'closed'; } catch { return true; } });
  const [order, setOrder] = useState(tags.map(t => t.tag));
  useEffect(() => setOrder(tags.map(t => t.tag)), [tags.map(t => t.tag).join('|')]);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const byName = new Map(tags.map(t => [t.tag, t]));
  const toggle = () => setOpen(o => { try { localStorage.setItem('asani:inbox-tags', o ? 'closed' : 'open'); } catch { /* fine */ } return !o; });
  const save = async (next: string[]) => {
    const before = order; setOrder(next);
    try { await api('/inbox/prefs', { method: 'PUT', body: { tagOrder: next } }); } catch (e: any) { setOrder(before); toast(e.message); }
  };
  const move = (t: string, to: number) => { const rest = order.filter(x => x !== t); rest.splice(Math.max(0, Math.min(to, rest.length)), 0, t); if (rest.join('|') !== order.join('|')) save(rest); };
  return <div className="ib-group ib-tag-group">
    <button className="ib-lab ib-lab-toggle" onClick={toggle} aria-expanded={open}>Tags<span className={'ib-chev' + (open ? ' open' : '')}>{I.down}</span></button>
    {(order.length ? <div className={'ib-tag-list' + (open ? '' : ' closed')} hidden={!open || undefined}>{order.map((name, i) => { const t = byName.get(name); if (!t) return null;
      return <button key={name} className={'ib-item ib-tag-item' + (on === name ? ' on' : '') + (drag === name ? ' dragging' : '') + (over === name && drag && drag !== name ? ' drop' : '')}
        draggable onClick={() => pick(name)} data-tag={name} title="Drag to reorder"
        onDragStart={e => { setDrag(name); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', name); }}
        onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (over !== name) setOver(name); }}
        onDragLeave={() => setOver(o => o === name ? null : o)}
        onDrop={e => { e.preventDefault(); const from = drag || e.dataTransfer.getData('text/plain'); setDrag(null); setOver(null); if (from && from !== name) move(from, i); }}
        onDragEnd={() => { setDrag(null); setOver(null); }}
        onKeyDown={e => { if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); move(name, i + (e.key === 'ArrowUp' ? -1 : 1)); } }}
        aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown">
        <i style={{ background: t.colour }} /><span>{name}</span><span className="ib-grip" aria-hidden="true">{I.drag}</span></button>; })}</div>
      : <p className="tiny muted ib-hint">Tags appear as you add suppliers and creators with an email, or make your own.</p>)}
  </div>;
}

// "+ Tag": a drop-down of your tags in their colours; type to narrow it down or to make a new one
function TagPicker({ options, pick }: { options: Tag[]; pick: (tag: string) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);
  const q = text.trim().toLowerCase();
  const shown = options.filter(o => o.tag.toLowerCase().includes(q));
  const exact = options.some(o => o.tag.toLowerCase() === q);
  const choices: { tag: string; colour?: string; make?: boolean }[] = [...shown, ...(q && !exact ? [{ tag: text.trim().replace(/\s+/g, ' '), make: true }] : [])];
  const choose = (t: string) => { pick(t); setText(''); setOpen(false); setActive(0); };
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(a + 1, choices.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); const c = choices[active]; if (c) choose(c.tag); }
    else if (e.key === 'Escape') { setOpen(false); }
  };
  return <div className="ib-tag-pick" ref={box}>
    <button type="button" className={'ib-tag-btn' + (open ? ' on' : '')} onClick={() => setOpen(o => !o)} aria-haspopup="listbox" aria-expanded={open}>{I.plus}Tag</button>
    {open && <div className="ib-tag-menu pop">
      <input autoFocus placeholder="Find or make a tag" value={text} onChange={e => { setText(e.target.value); setActive(0); }} onKeyDown={key} aria-label="Find or make a tag" />
      <ul role="listbox" aria-label="Tags">
        {choices.map((c, i) => <li key={(c.make ? '+' : '') + c.tag} role="option" aria-selected={i === active}
          className={i === active ? 'on' : ''} onMouseEnter={() => setActive(i)} onMouseDown={e => { e.preventDefault(); choose(c.tag); }}>
          {c.make ? <span className="ib-tag-make">{I.plus}Make “{c.tag}”</span> : <span className="ib-tag" style={tagStyle(c.colour || BRAND_PINK)}>{c.tag}</span>}
        </li>)}
        {!choices.length && <li className="ib-tag-none tiny muted">{options.length ? 'No tag matches' : 'Type a name to make your first tag'}</li>}
      </ul>
    </div>}
  </div>;
}

// the small arrow on each email: reply, reply all or forward that one
function ReplyMenu({ pick }: { pick: (m: ComposeMode) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away, true); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc); };
  }, [open]);
  const go = (m: ComposeMode) => { setOpen(false); pick(m); };
  return <div className="ib-msg-reply" ref={box}>
    <button type="button" className="icon-btn" aria-label="Reply to this email" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}>{I.reply}</button>
    {/* a tap anywhere closes it, the email itself included (it's in a frame, so the page wouldn't hear the tap) */}
    {open && <div className="ib-msg-shade" aria-hidden="true" onPointerDown={e => { e.preventDefault(); setOpen(false); }} />}
    {open && <div className="ib-msg-menu pop" role="menu">
      <button role="menuitem" onClick={() => go('reply')}>{I.reply}Reply</button>
      <button role="menuitem" onClick={() => go('all')}>{I.replyAll}Reply all</button>
      <button role="menuitem" onClick={() => go('forward')}>{I.forward}Forward</button>
    </div>}
  </div>;
}

// reply all only when there's someone else to include
const replyAllUseful = (th: FullThread, self: string[]) => replyRecipients(th.messages, self, true).cc.length > 0;

function MessageBody({ m }: { m: Message }) {
  const [images, setImages] = useState(false);
  const [whole, setWhole] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const [viewing, setViewing] = useState<Att | null>(null);
  // the earlier emails quoted underneath stay hidden until you ask for them
  const split = useMemo(() => m.html || m.text ? splitQuoted(m) : { main: textToHtml(m.snippet || ''), quoted: false }, [m]);
  const html = whole || !split.quoted ? (m.html || textToHtml(m.text || m.snippet || '')) : split.main;
  const remote = !!m.html && hasRemoteImages(m.html);
  const doc = useMemo(() => safeEmailHtml(html, images), [html, images]);
  // the frame fits the email (measured on its body: the page itself is never shorter than the frame)
  // An email wider than the screen is shrunk to fit (as the Gmail app does), and the frame grows as its pictures load,
  // so an email never scrolls on its own: the page does.
  const fit = () => {
    const f = frame.current; const doc = f?.contentDocument; const b = doc?.body; if (!f || !b) return;
    const room = f.clientWidth; b.style.zoom = '';
    const wide = Math.max(b.scrollWidth, doc!.documentElement.scrollWidth);
    const k = wide > room + 2 && room > 0 ? room / wide : 1;
    if (k < 1) b.style.zoom = String(k);
    const h = Math.ceil(k < 1 ? b.getBoundingClientRect().height : Math.max(b.scrollHeight, b.getBoundingClientRect().height));
    if (h) f.style.height = Math.min(h + 8, 40000) + 'px';
  };
  const watch = () => {
    fit();
    const w = frame.current?.contentWindow as (Window & typeof globalThis) | null; const b = frame.current?.contentDocument?.body;
    if (!w || !b) return;
    let raf = 0; const again = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(fit); };
    if (w.ResizeObserver) new w.ResizeObserver(again).observe(b);
    b.addEventListener('load', again, true);
    // a tap on the email tells the page too, so any open menu (the bell, your profile, a tag picker) closes
    b.ownerDocument.addEventListener('pointerdown', () => frame.current?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })), true);
  };
  useEffect(() => { const on = () => fit(); window.addEventListener('resize', on); return () => window.removeEventListener('resize', on); }, []);
  return <div className="ib-msg-body">
    {remote && !images && <div className="ib-images tiny muted">Pictures from other sites are hidden.<button className="link-btn tiny" onClick={() => setImages(true)}>Show pictures</button></div>}
    {/* no scripts can run: the frame allows none and the page's own policy blocks them too */}
    <iframe ref={frame} title="Email" className="ib-frame" scrolling="no" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" srcDoc={doc} onLoad={watch} />
    {split.quoted && <button className="link-btn ib-whole" onClick={() => setWhole(w => !w)} aria-expanded={whole}>{whole ? 'Hide earlier emails' : 'View entire message'}</button>}
    {!!m.attachments.length && <div className="ib-files">{m.attachments.map(a =>
      <a key={a.id} className="ib-file" href={attUrl(m.id, a)} download={a.name} onClick={e => { e.preventDefault(); setViewing(a); }}>
        {I.clip}<span>{a.name}</span><small>{size(a.size)}</small></a>)}</div>}
    {viewing && <AttachmentViewer url={attUrl(m.id, viewing)} att={viewing} onClose={() => setViewing(null)} />}
  </div>;
}

type Att = Message['attachments'][number];
const attUrl = (msg: string, a: Att) => `/api/inbox/messages/${msg}/attachments/${encodeURIComponent(a.id)}?name=${encodeURIComponent(a.name)}`;
// what kind of preview to try, from the name and Gmail's label; what's actually shown is checked again on the way in
const attKind = (a: Att) => {
  const n = a.name.toLowerCase(), m = (a.mime || '').toLowerCase();
  if (/^image\//.test(m) || /\.(png|jpe?g|gif|webp|heic|heif)$/.test(n)) return 'image';
  if (m === 'application/pdf' || n.endsWith('.pdf')) return 'pdf';
  if (/^video\//.test(m) || /\.(mp4|mov|m4v|webm)$/.test(n)) return 'video';
  if (/^audio\//.test(m) || /\.(mp3|m4a|wav|aac|ogg)$/.test(n)) return 'audio';
  if (/\.docx?$/.test(n) || m.includes('wordprocessingml') || m === 'application/msword') return 'docx';
  if (/\.xls[xm]?$/.test(n) || m.includes('spreadsheetml') || m === 'application/vnd.ms-excel') return 'xlsx';
  if (/\.pptx?$/.test(n) || m.includes('presentationml') || m === 'application/vnd.ms-powerpoint') return 'pptx';
  if (/\.(csv|tsv)$/.test(n) || m === 'text/csv') return 'csv';
  if (/\.(txt|md|json|xml|log|ics|vcf|rtf|html?|eml)$/.test(n) || /^text\//.test(m)) return 'text';
  return 'file';
};
const OfficePreview = React.lazy(() => import('../preview').then(m => ({ default: m.OfficePreview })));
const OFFICE = new Set(['docx', 'xlsx', 'pptx', 'csv', 'text']);
// An attachment opens here, over the email, with a close button: in the iPhone Home Screen app a plain link to a file
// opens a viewer with no way back. Save or share hands the file to the phone's own sheet (Photos, Files, Instagram…).
function AttachmentViewer({ url, att, onClose }: { url: string; att: Att; onClose: () => void }) {
  const kind = attKind(att);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const { toast } = useSession();
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', key);
    const before = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', key); document.body.style.overflow = before; };
  }, []);
  const canShare = typeof navigator !== 'undefined' && !!navigator.share && !!navigator.canShare;
  // Office files and text are read here on the device
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null);
  useEffect(() => {
    if (!OFFICE.has(kind)) return;
    let live = true;
    fetch(url, { credentials: 'same-origin' }).then(r => { if (!r.ok) throw new Error(); return r.arrayBuffer(); }).then(b => live && setBytes(b), () => live && setFailed(true));
    return () => { live = false; };
  }, [url]);
  const share = async () => {
    setBusy(true);
    try {
      const r = await fetch(url, { credentials: 'same-origin' });
      if (!r.ok) throw new Error('That file couldn’t be loaded from Gmail.');
      const blob = await r.blob();
      const file = new File([blob], att.name, { type: blob.type || att.mime || 'application/octet-stream' });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: att.name });
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = att.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000); }
    } catch (e: any) { if (e?.name !== 'AbortError') toast(e.message || 'That didn’t work.'); }
    finally { setBusy(false); }
  };
  return createPortal(<div className="att-viewer" role="dialog" aria-modal="true" aria-label={att.name}>
    <div className="att-bar">
      <button className="icon-btn att-close" onClick={onClose} aria-label="Close">{I.x}</button>
      <span className="att-name">{att.name}</span>
      {canShare ? <button className="btn sm" onClick={share} disabled={busy}>{busy ? 'Getting it…' : 'Save or share'}</button>
        : <a className="btn sm" href={url} download={att.name}>{I.download}Download</a>}
    </div>
    <div className="att-stage" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      {kind === 'image' && !failed ? <img src={url + '&view=1'} alt={att.name} onError={() => setFailed(true)} />
        : kind === 'pdf' && !failed ? <iframe title={att.name} src={url + '&view=1'} />
        : kind === 'video' && !failed ? <video src={url + '&view=1'} controls playsInline autoPlay onError={() => setFailed(true)} />
        : kind === 'audio' && !failed ? <audio src={url + '&view=1'} controls autoPlay onError={() => setFailed(true)} />
        : OFFICE.has(kind) && !failed ? <div className="att-doc">{bytes ? <React.Suspense fallback={<div className="pv-wait">Opening…</div>}><OfficePreview kind={kind as any} data={bytes} /></React.Suspense> : <div className="pv-wait">Opening…</div>}</div>
        : <div className="att-none">{I.clip}<b>{att.name}</b><span className="small muted">{size(att.size)} · {failed ? 'This file can’t be shown here.' : 'No preview for this kind of file.'}</span>
          {canShare ? <button className="btn sm" onClick={share} disabled={busy}>{busy ? 'Getting it…' : 'Save or share'}</button> : <a className="btn sm" href={url} download={att.name}>{I.download}Download</a>}</div>}
    </div>
  </div>, document.body);
}

// a supplier opens on its own page; a creator in its record panel
function RecordLink({ r, children }: { r: { collection: string; id: string }; children: ReactNode }) {
  const { open } = useActions();
  return r.collection === 'manufacturers' ? <Link className="tiny" to={`/products/manufacturers/${r.id}`}>{children}</Link>
    : <button className="link-btn tiny" onClick={() => open(r.collection, r.id)}>{children}</button>;
}

function Contacts({ colour, pick, write }: { colour: (t: string) => string; pick: (email: string) => void; write?: (email: string) => void }) {
  const list = useApi<Contact[]>('/inbox/contacts');
  const [q, setQ] = useState(''); const [tag, setTag] = useState('');
  const rows = (list.data || []).filter(c => (!q || (c.name + ' ' + c.email).toLowerCase().includes(q.toLowerCase())) && (!tag || c.tags.includes(tag)));
  const tags = [...new Set((list.data || []).flatMap(c => c.tags))];
  const { toast } = useSession();
  // favourites: their unread emails sit at the top of the Inbox, in pink, as top priority
  const fav = async (c: Contact) => {
    const on = !c.favourite;
    list.setData(d => d && d.map(x => x.email === c.email ? { ...x, favourite: on } : x));
    try {
      await api('/inbox/contacts/favourite', { method: 'PUT', body: { email: c.email, name: c.name, on } });
      for (const k of [...cache.keys()]) if (k.startsWith('/inbox/threads?')) cache.delete(k);
    } catch (e: any) { list.setData(d => d && d.map(x => x.email === c.email ? { ...x, favourite: !on } : x)); toast(e.message); }
  };
  return <section className="ib-list ib-contacts" aria-label="Contacts">
    <div className="ib-list-head"><h2>Contacts</h2><span className="spacer" />
      <input className="ib-filter" type="search" placeholder="Find someone" value={q} onChange={e => setQ(e.target.value)} aria-label="Find someone" />
      {!!tags.length && <select value={tag} onChange={e => setTag(e.target.value)} aria-label="Filter contacts by tag"><option value="">Every tag</option>{tags.map(t => <option key={t}>{t}</option>)}</select>}
    </div>
    {list.loading && !list.data ? <Loading what="contacts" /> : !rows.length ? <div className="ib-empty"><p className="small muted">{q || tag ? 'Nobody matches.' : 'People you email with appear here, along with the suppliers and creators in your records.'}</p></div>
      : <table className="ib-ctable"><thead><tr><th aria-label="Favourite" /><th>Name</th><th>Tags</th><th>Last email</th><th /></tr></thead>
        <tbody>{rows.map(c => <tr key={c.email} data-contact={c.email}>
          <td><button className={'ib-star' + (c.favourite ? ' on' : '')} onClick={() => fav(c)} aria-pressed={!!c.favourite} aria-label={c.favourite ? `${c.name} is a favourite` : `Make ${c.name} a favourite`} title={c.favourite ? 'Favourite: their new emails go to the top of your Inbox' : 'Make a favourite'}>{I.star}</button></td>
          <td><button className="link-btn ib-cname" onClick={() => pick(c.email)}><b>{c.name}</b><small>{c.email}</small></button></td>
          <td>{c.tags.map(x => <span key={x} className="ib-tag" style={tagStyle(colour(x))}>{x}</span>)}</td>
          <td className="small muted">{c.last ? shortDate(c.last) : '–'}{c.threads > 0 && <small> · {c.threads} thread{c.threads === 1 ? '' : 's'}</small>}</td>
          <td className="ib-cacts">{write && <button className="link-btn tiny" onClick={() => write(c.email)} aria-label={`Email ${c.name}`}>{I.send}Email</button>}{c.record && <RecordLink r={c.record}>Record</RecordLink>}</td>
        </tr>)}</tbody></table>}
  </section>;
}

function InboxSettings({ status, close, saved }: { status: Status; close: () => void; saved: () => void }) {
  const { toast } = useSession();
  const colourFor = (tag: string) => status.tags.find(t => t.tag.toLowerCase() === tag.toLowerCase())?.colour || BRAND_PINK;
  const [rules, setRules] = useState<(TagRule & { _a: string; _d: string; _k: string; _id: string; _c: string })[]>(() => status.rules.map(r => ({ ...r, _a: r.addresses.join(', '), _d: r.domains.join(', '), _k: r.keywords.join(', '), _id: r.tag, _c: colourFor(r.tag) })));
  const [boxes, setBoxes] = useState<Mailbox[]>(status.mailboxes);
  const [busy, setBusy] = useState(false);
  const fromRecords = status.tags.filter(t => t.source === 'records');
  // tags with no rule of their own (from the records, or typed on an email): only their colour can change here
  const others = status.tags.filter(t => (t.source === 'records' || t.source === 'manual') && !rules.some(r => r.tag.toLowerCase() === t.tag.toLowerCase()));
  const [colours, setColours] = useState<Record<string, string>>(() => Object.fromEntries(status.tags.map(t => [t.tag.toLowerCase(), t.colour])));
  // each tag is folded down to its name until you open it
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const flip = (id: string) => setOpened(o => { const n = new Set(o); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const head = (id: string, name: string, colour: string, note: string) => <button type="button" className="ib-rule-head" aria-expanded={opened.has(id)} onClick={() => flip(id)}>
    <i className="ib-rule-dot" style={{ background: colour }} /><b>{name || 'New tag'}</b><small>{note}</small><span className={'ib-chev' + (opened.has(id) ? ' open' : '')}>{I.down}</span></button>;
  const swatches = (name: string, colour: string, pick: (c: string) => void) => <div className="ib-swatches" role="radiogroup" aria-label={`Colour for ${name || 'this tag'}`}>
    {TAG_SWATCHES.map(c => <button key={c} type="button" role="radio" aria-checked={colour.toUpperCase() === c} aria-label={c} className="ib-swatch" style={{ background: c }} onClick={() => pick(c)} />)}</div>;
  const ruleNote = (r: { _a: string; _d: string; _k: string }) => {
    const n = (x: string) => x.split(',').map(y => y.trim()).filter(Boolean).length;
    const bits = [[n(r._a), 'address', 'addresses'], [n(r._d), 'domain', 'domains'], [n(r._k), 'word', 'words']].filter(b => b[0]).map(b => `${b[0]} ${b[0] === 1 ? b[1] : b[2]}`);
    return bits.join(' · ') || 'Nothing set yet';
  };
  const upd = (i: number, ch: any) => setRules(rs => rs.map((r, j) => j === i ? { ...r, ...ch } : r));
  const save = async () => {
    setBusy(true);
    try {
      await api('/inbox/prefs', { method: 'PUT', body: {
        rules: rules.filter(r => r.tag.trim()).map(r => ({ tag: r.tag, colour: r._c, addresses: r._a, domains: r._d, keywords: r._k })),
        mailboxes: boxes,
        colours: { ...Object.fromEntries(others.map(t => [t.tag.toLowerCase(), colours[t.tag.toLowerCase()]])), ...Object.fromEntries(rules.filter(r => r.tag.trim()).map(r => [r.tag.trim().toLowerCase(), r._c])) },
      } });
      toast('Saved'); saved(); close();
    } catch (e: any) { toast(e.message); } finally { setBusy(false); }
  };
  return <Drawer title="Tags & mailboxes" onClose={close} footer={<><button className="btn ghost" onClick={close}>Cancel</button><button className="btn" disabled={busy} onClick={save}>Save</button></>}>
    <h3 className="ib-set-h">Mailboxes</h3>
    <p className="small muted">Found in your Gmail’s “Send mail as” addresses. Mail sent to an alias shows in its own mailbox; everything else is in your main one.</p>
    {boxes.map((b, i) => <div key={b.address} className="ib-set-box">
      <span className={'ib-box-dot' + (b.primary ? '' : ' alias')} /><span className="small">{b.address}</span>
      <input aria-label={`Name for ${b.address}`} value={b.label} onChange={e => setBoxes(bs => bs.map((x, j) => j === i ? { ...x, label: e.target.value } : x))} />
    </div>)}
    <AddAlias add={a => setBoxes(bs => bs.some(x => x.address === a) ? bs : [...bs, { address: a, label: a.split('@')[0], primary: false }])} />

    <h3 className="ib-set-h">Automatic tags</h3>
    {!!fromRecords.length && <p className="small muted">From your records: {fromRecords.map(t => t.tag).join(', ')}. Anyone whose email is on a supplier or creator (or who shares a supplier’s company domain) is tagged for you.</p>}
    <p className="small muted">Words match whole words in the subject or the opening lines of the first email, so “order” doesn’t match “border”.</p>
    {others.map(t => <div key={'o:' + t.tag} className="ib-rule">
      {head('o:' + t.tag, t.tag, colours[t.tag.toLowerCase()] || t.colour, t.source === 'records' ? 'From your records' : 'Added by hand')}
      {opened.has('o:' + t.tag) && <div className="ib-rule-body">{swatches(t.tag, colours[t.tag.toLowerCase()] || t.colour, c => setColours(m => ({ ...m, [t.tag.toLowerCase()]: c })))}</div>}
    </div>)}
    {rules.map((r, i) => { const customer = r.tag.toLowerCase() === CUSTOMER_TAG.toLowerCase(); return <div key={r._id} className={'ib-rule' + (customer ? ' ib-rule-customer' : '')}>
      {head(r._id, r.tag, r._c, ruleNote(r))}
      {opened.has(r._id) && <div className="ib-rule-body">
        {swatches(r.tag, r._c, c => upd(i, { _c: c }))}
        {!customer && <div className="ib-rule-top"><input className="ib-rule-name" aria-label="Tag name" placeholder="Tag, e.g. Designer" value={r.tag} onChange={e => upd(i, { tag: e.target.value })} />
          <button className="icon-btn" aria-label={`Remove ${r.tag || 'tag'}`} onClick={() => setRules(rs => rs.filter((_, j) => j !== i))}>{I.trash}</button></div>}
        {customer && <p className="tiny muted">Only emails that use one of these words are tagged {CUSTOMER_TAG}; people in your records never are. Clear the words to stop tagging customers.</p>}
        <label className="field">Email addresses<input value={r._a} placeholder="ana@studio.com" onChange={e => upd(i, { _a: e.target.value })} /></label>
        <label className="field">Domains<input value={r._d} placeholder="studio.com" onChange={e => upd(i, { _d: e.target.value })} /></label>
        <label className="field">Words<input value={r._k} placeholder="artwork, dieline" onChange={e => upd(i, { _k: e.target.value })} /></label>
      </div>}
    </div>; })}
    <button className="btn ghost sm" onClick={() => { const id = 'new' + Date.now(); setRules(rs => [...rs, { tag: '', addresses: [], domains: [], keywords: [], _a: '', _d: '', _k: '', _id: id, _c: TAG_SWATCHES[rs.length % TAG_SWATCHES.length] }]); setOpened(o => new Set([...o, id])); }}>{I.plus} New tag</button>
  </Drawer>;
}

function AddAlias({ add }: { add: (a: string) => void }) {
  const [v, setV] = useState('');
  return <form className="ib-set-add" onSubmit={e => { e.preventDefault(); const a = v.trim().toLowerCase(); if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a)) { add(a); setV(''); } }}>
    <input placeholder="Add an alias, e.g. orders@…" value={v} onChange={e => setV(e.target.value)} aria-label="Add an alias" /><button className="btn ghost sm">Add</button>
  </form>;
}
