import { useEffect, useMemo, useRef, useState, type DragEvent as RDragEvent, type ReactNode } from 'react';
import { api, useApi, useSession } from './lib';
import { I } from './ui';
import { RichArea } from './rich';
import { forwardSubject, isEmail, replyRecipients, replySubject, type Addr } from '../shared/inbox';

// Writing an email: new, a reply (or reply all) in the same Gmail thread, or a forward. Sent through Gmail from one
// of your "Send mail as" addresses, with your Gmail signature. What you're writing is kept on this device until it's
// sent or discarded, so closing the panel by mistake loses nothing.

export type Sender = { address: string; name: string | null; primary: boolean; signature: boolean };
export type ComposeMode = 'new' | 'reply' | 'all' | 'forward';
type ThreadLike = { id: string; subject: string; mailbox: string | null; messages: { id: string; from: Addr | null; to: Addr[]; cc: Addr[] }[] };
type Upload = { id: string; name: string; size: number };
type Draft = { from: string; to: string[]; cc: string[]; bcc: string[]; subject: string; body: string; files: Upload[]; showCc: boolean };
type Contact = { email: string; name: string };

const draftKey = (mode: ComposeMode, thread?: string | null, message?: string | null) => `asani:draft:${mode}:${thread || 'new'}${message ? ':' + message : ''}`;
// iPhone's autofill and its suggestions of your own name and address stay out of the email you're writing
export const NO_FILL = { autoComplete: 'off', 'data-1p-ignore': true, 'data-lpignore': 'true', 'data-form-type': 'other' } as const;
const size = (n: number) => n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB';

export function Composer({ mode, thread, message, senders, self, to: presetTo, onSent, onClose }: {
  mode: ComposeMode; thread?: ThreadLike | null; message?: string | null; senders: Sender[]; self: string[]; to?: string[]; onSent: (r: { id: string; threadId: string }) => void; onClose: () => void;
}) {
  const { toast } = useSession();
  const contacts = useApi<Contact[]>('/inbox/contacts');
  // answering one particular email in the conversation, or (by default) the newest
  const picked = message ? thread?.messages.find(x => x.id === message) : undefined;
  const last = picked || thread?.messages[thread.messages.length - 1];
  const key = draftKey(mode, thread?.id, picked?.id);
  const start = useMemo<Draft>(() => {
    try { const d = JSON.parse(localStorage.getItem(key) || 'null'); if (d) return d; } catch { /* a fresh one */ }
    const fromBox = senders.find(s => s.address === thread?.mailbox) || senders.find(s => s.primary) || senders[0];
    const rr = thread && (mode === 'reply' || mode === 'all') ? replyRecipients(picked ? [picked] : thread.messages, self, mode === 'all') : { to: [], cc: [] };
    return {
      from: fromBox?.address || '', to: presetTo || rr.to.map(a => a.email), cc: rr.cc.map(a => a.email), bcc: [],
      subject: thread ? (mode === 'forward' ? forwardSubject(thread.subject) : replySubject(thread.subject)) : '', body: '', files: [], showCc: rr.cc.length > 0,
    };
  }, [key]);
  const [d, setD] = useState<Draft>(start);
  const [busy, setBusy] = useState(false), [uploading, setUploading] = useState(0);
  const set = (ch: Partial<Draft>) => setD(x => ({ ...x, ...ch }));
  useEffect(() => { try { localStorage.setItem(key, JSON.stringify(d)); } catch { /* full */ } }, [d, key]);
  const forget = () => { try { localStorage.removeItem(key); } catch { /* ok */ } };
  const fileInput = useRef<HTMLInputElement>(null);
  const sender = senders.find(s => s.address === d.from);
  // names for the chips: from the email you're answering first, then your contacts
  const people = useMemo(() => {
    const out: Contact[] = [...(contacts.data || [])];
    for (const m of thread?.messages || []) for (const a of [m.from, ...m.to, ...m.cc]) if (a?.name && !out.some(c => c.email === a.email)) out.unshift({ email: a.email, name: a.name });
    return out;
  }, [contacts.data, thread]);

  const attach = async (files: FileList | null) => {
    for (const f of Array.from(files || [])) {
      if (f.size > 24e6) { toast(`${f.name} is over 24 MB. Share it with a Drive link instead.`); continue; }
      setUploading(n => n + 1);
      try { const form = new FormData(); form.append('file', f); const r = await api('/files', { form }); setD(x => ({ ...x, files: [...x.files, { id: r.id, name: f.name, size: f.size }] })); }
      catch (e: any) { toast(e.message); } finally { setUploading(n => n - 1); }
    }
  };
  // files dragged in from the computer attach like the paperclip; a drop that misses the box doesn't open the file over the app
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  const hasFiles = (e: RDragEvent | DragEvent) => Array.from(e.dataTransfer?.types || []).includes('Files');
  useEffect(() => {
    const stop = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault(); };
    window.addEventListener('dragover', stop); window.addEventListener('drop', stop);
    return () => { window.removeEventListener('dragover', stop); window.removeEventListener('drop', stop); };
  }, []);
  const drop = {
    onDragEnter: (e: RDragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); depth.current++; setDragging(true); },
    onDragOver: (e: RDragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; },
    onDragLeave: (e: RDragEvent) => { if (!hasFiles(e)) return; depth.current = Math.max(0, depth.current - 1); if (!depth.current) setDragging(false); },
    onDrop: (e: RDragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); e.stopPropagation(); depth.current = 0; setDragging(false); attach(e.dataTransfer.files); },
  };
  const send = async () => {
    if (busy || uploading) return;
    if (!d.to.length && !d.cc.length && !d.bcc.length) { toast('Add who it’s to.'); return; }
    if (!d.body.trim() && mode !== 'forward' && !d.files.length) { toast('Write something first.'); return; }
    setBusy(true);
    try {
      const r = await api('/inbox/send', { body: {
        from: d.from, to: d.to, cc: d.cc, bcc: d.bcc, subject: d.subject, body: d.body, files: d.files.map(f => f.id),
        ...(mode === 'reply' || mode === 'all' ? { replyTo: last?.id } : mode === 'forward' ? { forward: last?.id } : {}),
      } });
      forget(); toast('Sent'); onSent(r);
    } catch (e: any) { toast(e.message); } finally { setBusy(false); }
  };
  const discard = () => { forget(); onClose(); };
  const title = mode === 'new' ? 'New email' : mode === 'forward' ? 'Forward' : mode === 'all' ? 'Reply all' : 'Reply';

  // a real form with autofill off, and fields iPhone can't take for your own contact card (no "AutoFill Contact", no suggesting your address)
  return <form className={'ib-compose' + (mode === 'new' ? ' ib-compose-new' : '') + (dragging ? ' dragging' : '')} aria-label={title} autoComplete="off" onSubmit={e => e.preventDefault()} {...drop}
    onKeyDown={e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); send(); } }}>
    {dragging && <div className="ib-drop" aria-hidden="true">{I.clip}<b>Drop to attach</b><span className="tiny">Up to 24 MB each</span></div>}
    {mode !== 'new' && <div className="ib-compose-title">{mode === 'forward' ? I.send : I.left}<span>{title}</span></div>}
    <div className="ib-cf">
      <span className="ib-cf-lab">From</span>
      {senders.length > 1
        ? <select aria-label="From" value={d.from} onChange={e => set({ from: e.target.value })}>{senders.map(s => <option key={s.address} value={s.address}>{s.name ? `${s.name} <${s.address}>` : s.address}</option>)}</select>
        : <span className="ib-cf-static">{d.from}</span>}
    </div>
    <Recipients label="To" value={d.to} onChange={to => set({ to })} contacts={people} autoFocus={mode === 'new' || mode === 'forward'}
      extra={!d.showCc && <button type="button" className="link-btn tiny" onClick={() => set({ showCc: true })}>Cc / Bcc</button>} />
    {d.showCc && <><Recipients label="Cc" value={d.cc} onChange={cc => set({ cc })} contacts={people} />
      <Recipients label="Bcc" value={d.bcc} onChange={bcc => set({ bcc })} contacts={people} /></>}
    <div className="ib-cf"><span className="ib-cf-lab">Subject</span><input aria-label="Subject" {...NO_FILL} name="ib-subject" value={d.subject} onChange={e => set({ subject: e.target.value })} /></div>
    <div className="ib-cbody"><RichArea noFill value={d.body} onChange={body => set({ body })} label="Message" rows={mode === 'new' ? 10 : 6} autoFocus={mode === 'reply' || mode === 'all'}
      placeholder={mode === 'forward' ? 'Add a note (optional)' : 'Write your email'} /></div>
    {(!!d.files.length || uploading > 0) && <div className="ib-cfiles">
      {d.files.map(f => <span key={f.id} className="ib-cfile">{I.clip}<span>{f.name}</span><small>{size(f.size)}</small>
        <button type="button" aria-label={`Remove ${f.name}`} onClick={() => set({ files: d.files.filter(x => x.id !== f.id) })}>{I.x}</button></span>)}
      {uploading > 0 && <span className="tiny muted">Uploading…</span>}</div>}
    {mode !== 'new' && mode !== 'forward' && <p className="ib-cnote tiny muted">The earlier email is quoted underneath{sender?.signature ? ', after your Gmail signature' : ''}.</p>}
    {mode === 'forward' && <p className="ib-cnote tiny muted">The email and its attachments go underneath{sender?.signature ? ', after your Gmail signature' : ''}.</p>}
    {mode === 'new' && sender?.signature && <p className="ib-cnote tiny muted">Your Gmail signature is added.</p>}
    <div className="ib-cbar">
      <button type="button" className="btn" disabled={busy || uploading > 0} onClick={send}>{I.send}{busy ? 'Sending…' : 'Send'}</button>
      <input ref={fileInput} type="file" multiple hidden onChange={e => { attach(e.target.files); e.target.value = ''; }} aria-label="Attach files" />
      <button type="button" className="icon-btn" onClick={() => fileInput.current?.click()} aria-label="Attach files" title="Attach files">{I.clip}</button>
      <span className="spacer" />
      <button type="button" className="link-btn tiny" onClick={discard}>Discard</button>
    </div>
  </form>;
}

// people as chips: type an address (or part of a name to pick from your contacts), Enter or comma to add
function Recipients({ label, value, onChange, contacts, autoFocus, extra }: { label: string; value: string[]; onChange: (v: string[]) => void; contacts: Contact[]; autoFocus?: boolean; extra?: ReactNode }) {
  const [q, setQ] = useState(''), [open, setOpen] = useState(false), [sel, setSel] = useState(0);
  const matches = q.trim().length ? contacts.filter(c => !value.includes(c.email) && (c.name + ' ' + c.email).toLowerCase().includes(q.trim().toLowerCase())).slice(0, 6) : [];
  const add = (raw: string) => {
    const found = raw.split(/[,;\s]+/).map(s => s.replace(/^<|>$/g, '').trim().toLowerCase()).filter(Boolean);
    const next = [...value]; let rest = '';
    for (const a of found) if (isEmail(a)) { if (!next.includes(a)) next.push(a); } else rest = rest ? rest + ' ' + a : a;
    onChange(next); setQ(rest); setSel(0);
  };
  const name = (e: string) => contacts.find(c => c.email === e)?.name;
  return <div className="ib-cf ib-rcpt">
    <span className="ib-cf-lab">{label}</span>
    <div className="ib-chips">
      {value.map(e => <span key={e} className={'ib-chip' + (isEmail(e) ? '' : ' bad')} title={e}>{name(e) && name(e) !== e ? name(e) : e}
        <button type="button" onClick={() => onChange(value.filter(x => x !== e))} aria-label={`Remove ${e}`}>{I.x}</button></span>)}
      <input aria-label={label} {...NO_FILL} autoCorrect="off" autoCapitalize="none" spellCheck={false} name={'ib-rcpt-' + label.toLowerCase()} value={q} autoFocus={autoFocus} onChange={e => { setQ(e.target.value); setOpen(true); setSel(0); if (/[,;]$/.test(e.target.value)) add(e.target.value); }}
        onKeyDown={e => {
          if (e.key === 'ArrowDown' && matches.length) { e.preventDefault(); setSel(s => Math.min(matches.length - 1, s + 1)); }
          else if (e.key === 'ArrowUp' && matches.length) { e.preventDefault(); setSel(s => Math.max(0, s - 1)); }
          else if (e.key === 'Enter' && (q.trim() || matches.length)) { e.preventDefault(); if (open && matches[sel] && !isEmail(q.trim())) { onChange([...value, matches[sel].email]); setQ(''); } else add(q); }
          else if (e.key === 'Backspace' && !q && value.length) onChange(value.slice(0, -1));
        }}
        onBlur={() => { setTimeout(() => setOpen(false), 150); if (q.trim()) add(q); }} />
    </div>
    {extra}
    {open && matches.length > 0 && <ul className="ib-suggest" role="listbox">{matches.map((c, i) =>
      <li key={c.email} role="option" aria-selected={i === sel} className={i === sel ? 'on' : ''} onMouseDown={e => { e.preventDefault(); onChange([...value, c.email]); setQ(''); }}>
        <b>{c.name}</b><small>{c.email}</small></li>)}</ul>}
  </div>;
}
