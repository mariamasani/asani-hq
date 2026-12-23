import { useMemo, useState, type FormEvent } from 'react';
import { api, dayKey, fmtDate, useSession } from './lib';

// "email Anne about samples fri 3pm #product !" → task due Friday 15:00, Product, high priority
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function parseCapture(text: string, categories: { id: string; label: string }[]) {
  let t = ' ' + text.trim() + ' ';
  let date: Date | null = null, hour: number | null = null, minute = 0, priority: string | null = null, category: string | null = null, reminder = false;
  const take = (re: RegExp, fn: (m: RegExpMatchArray) => void) => { const m = t.match(re); if (m) { fn(m); t = t.replace(m[0], ' '); } };
  const base = new Date(); base.setHours(0, 0, 0, 0);

  take(/\s(?:remind(?:er)?(?: me)?(?: to)?)\s/i, () => { reminder = true; });
  take(/\s!{1,2}(?=\s)/, m => { priority = m[0].trim().length > 1 ? 'urgent' : 'high'; });
  take(/\s#([\w+-]+)/, m => { const k = m[1].toLowerCase(); const c = categories.find(x => x.id === k || x.label.toLowerCase().startsWith(k)); if (c) category = c.id; else t += m[0]; });
  take(/\s(?:at\s)?(\d{1,2})(?::(\d{2}))?\s?(am|pm)(?=\s)/i, m => { hour = (+m[1] % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0); minute = +(m[2] || 0); });
  take(/\s(?:at\s)?([01]?\d|2[0-3]):([0-5]\d)(?=\s)/, m => { hour = +m[1]; minute = +m[2]; });
  take(/\s(today|tonight)(?=\s)/i, m => { date = new Date(base); if (m[1].toLowerCase() === 'tonight' && hour == null) hour = 19; });
  take(/\s(tomorrow|tmrw|tmr)(?=\s)/i, () => { date = new Date(base); date.setDate(date.getDate() + 1); });
  take(/\snext week(?=\s)/i, () => { date = new Date(base); date.setDate(date.getDate() + ((8 - date.getDay()) % 7 || 7)); });
  take(/\s(?:on\s|next\s)?(mon|tue|wed|thu|fri|sat|sun)[a-z]*(?=\s)/i, m => { const want = DAYS.indexOf(m[1].toLowerCase()); date = new Date(base); let add = (want - date.getDay() + 7) % 7; if (add === 0) add = 7; date.setDate(date.getDate() + add); });
  take(/\s(\d{1,2})(?:st|nd|rd|th)?\s(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?=\s)/i, m => { date = new Date(base); date.setMonth(MONTHS.indexOf(m[2].toLowerCase()), +m[1]); if (date < base) date.setFullYear(date.getFullYear() + 1); });
  take(/\s(\d{1,2})\/(\d{1,2})(?=\s)/, m => { date = new Date(base); date.setMonth(+m[2] - 1, +m[1]); if (date < base) date.setFullYear(date.getFullYear() + 1); });
  if (hour != null && !date) { date = new Date(base); if (hour * 60 + minute < new Date().getHours() * 60 + new Date().getMinutes()) date.setDate(date.getDate() + 1); }
  let due: string | null = null;
  if (date) { const d = new Date(date as Date); d.setHours(hour ?? 17, hour != null ? minute : 0, 0, 0); due = d.toISOString(); }
  const title = t.replace(/\s+/g, ' ').trim();
  return { title: title ? title[0].toUpperCase() + title.slice(1) : '', due, priority, category, reminder, hasTime: hour != null };
}

export function QuickCapture({ onDone, autoFocus, placeholder = 'Add a task…', defaults }: { onDone?: () => void; autoFocus?: boolean; placeholder?: string; defaults?: Record<string, any> }) {
  const { me, toast, can } = useSession();
  const [text, setText] = useState('');
  const p = useMemo(() => parseCapture(text, me.categories), [text, me.categories]);
  if (!can('planner', 'create')) return null;
  // what's typed ("tomorrow", "fri 3pm") wins; otherwise the day this box belongs to (Today, a picked date)
  const due: string | null = p.due || defaults?.due || null, timed = !!p.due && p.hasTime;
  const onDay = due && (due.length <= 10 ? due : dayKey(new Date(due)));
  const when = !due ? 'no date' : onDay === dayKey(new Date()) ? 'today' + (timed ? ' · ' + new Date(due).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '') : fmtDate(due, timed);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); if (!p.title) return;
    try {
      await api('/records/tasks', { body: { ...defaults, title: p.title, status: 'not started', due, priority: p.priority || 'normal', category: p.category || (p.reminder ? 'reminder' : null) || defaults?.category || null, reminder: p.reminder, assignee: me.user.id } });
      setText(''); toast(due ? `Added for ${when}` : 'Added to your tasks'); onDone?.();
    } catch (err: any) { toast(err.message); }
  };
  const cat = me.categories.find(c => c.id === p.category);
  return <form onSubmit={submit} className="capture">
    <input value={text} onChange={e => setText(e.target.value)} placeholder={placeholder} autoFocus={autoFocus} aria-label="Quick add a task" />
    {text && <span className="hint">{when}{cat ? ` · ${cat.label}` : ''}{p.priority ? ` · ${p.priority}` : ''}{p.reminder ? ' · reminder' : ''}</span>}
    <button className="btn sm" disabled={!p.title}>Add</button>
  </form>;
}
