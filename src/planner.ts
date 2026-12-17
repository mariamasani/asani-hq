// Planner helpers for the screens: what shows on the calendar, how tasks group, how events read.
import { dayKey } from './lib';
import type { CalItem } from './calendar';

// "Show" toggles on the calendar: one per kind of thing, so meetings, tasks and content can be turned on and off
export const LAYERS = [
  { key: 'meetings', label: 'Meetings', test: (i: CalItem) => i.source === 'google' },
  { key: 'tasks', label: 'Tasks', test: (i: CalItem) => i.collection === 'tasks' },
  { key: 'projects', label: 'Projects & milestones', test: (i: CalItem) => i.collection === 'projects' },
  { key: 'social', label: 'Social content', test: (i: CalItem) => i.collection === 'posts' },
  { key: 'campaigns', label: 'Campaigns', test: (i: CalItem) => i.collection === 'campaigns' },
  { key: 'email', label: 'Email & SMS', test: (i: CalItem) => i.collection === 'crm' },
  { key: 'launches', label: 'Launches & products', test: (i: CalItem) => ['launches', 'products', 'compliance'].includes(i.collection) },
] as const;
export type LayerKey = typeof LAYERS[number]['key'];
export const layerOf = (i: CalItem): LayerKey => (LAYERS.find(l => l.test(i))?.key || 'tasks') as LayerKey;

// search on the calendar: the title, plus a meeting's place, guests and description
export function matches(i: CalItem, q: string) {
  const t = q.trim().toLowerCase(); if (!t) return true;
  return [i.title, i.sub, i.location, i.description, ...(i.attendees || []).flatMap(a => [a.name, a.email])].some(x => x && String(x).toLowerCase().includes(t));
}

// ── tasks ──
export type Bucket = 'overdue' | 'today' | 'tomorrow' | 'week' | 'later' | 'none' | 'done';
export const BUCKETS: { key: Bucket; label: string }[] = [
  { key: 'overdue', label: 'Overdue' }, { key: 'today', label: 'Today' }, { key: 'tomorrow', label: 'Tomorrow' },
  { key: 'week', label: 'Next 7 days' }, { key: 'later', label: 'Later' }, { key: 'none', label: 'No date' }, { key: 'done', label: 'Completed' },
];
export function bucketOf(t: { [k: string]: any; due?: string | null; status?: string }, now = new Date()): Bucket {
  if (t.status === 'completed') return 'done';
  if (!t.due) return 'none';
  const d = t.due.length <= 10 ? t.due : dayKey(new Date(t.due)), today = dayKey(now);
  const plus = (n: number) => { const x = new Date(now); x.setDate(x.getDate() + n); return dayKey(x); };
  if (d < today) return 'overdue';
  if (d === today) return 'today';
  if (d === plus(1)) return 'tomorrow';
  if (d <= plus(7)) return 'week';
  return 'later';
}
export const PRIORITY_RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
export const byDueThenPriority = (a: any, b: any) =>
  String(a.due || '9999').localeCompare(String(b.due || '9999')) || (PRIORITY_RANK[a.priority || 'normal'] - PRIORITY_RANK[b.priority || 'normal']) || String(a.title).localeCompare(String(b.title));

// ── events ──
export const RESPONSE: Record<string, { label: string; short: string; tone: string }> = {
  accepted: { label: 'Going', short: 'Yes', tone: 'good' }, tentative: { label: 'Maybe', short: 'Maybe', tone: 'warn' },
  declined: { label: 'Not going', short: 'No', tone: 'bad' }, needsAction: { label: 'Awaiting reply', short: 'Awaiting', tone: '' },
};
export function responseSummary(att: { response: string }[]) {
  const n = (r: string) => att.filter(a => a.response === r).length;
  return [['accepted', 'yes'], ['tentative', 'maybe'], ['declined', 'no'], ['needsAction', 'awaiting']].map(([k, w]) => n(k) ? `${n(k)} ${w}` : '').filter(Boolean).join(' · ');
}
export function reminderText(minutes: number, method = 'popup') {
  const how = method === 'email' ? 'Email' : 'Notification';
  if (minutes === 0) return `${how} at the start`;
  const [n, unit] = minutes % 10080 === 0 ? [minutes / 10080, 'week'] : minutes % 1440 === 0 ? [minutes / 1440, 'day'] : minutes % 60 === 0 ? [minutes / 60, 'hour'] : [minutes, 'minute'];
  return `${how} ${n} ${unit}${n === 1 ? '' : 's'} before`;
}
export const REMINDER_CHOICES = [0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080];
export const REPEATS = [
  { key: '', label: 'Does not repeat' }, { key: 'daily', label: 'Every day' }, { key: 'weekdays', label: 'Every weekday (Mon–Fri)' },
  { key: 'weekly', label: 'Every week' }, { key: 'monthly', label: 'Every month' }, { key: 'yearly', label: 'Every year' },
] as const;

// Google descriptions can carry a little HTML: show it as plain text with its links kept
export function plainText(html?: string | null) {
  if (!html) return '';
  return html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li)>/gi, '\n').replace(/<li[^>]*>/gi, '• ')
    .replace(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gi, (_, href, text) => text && text !== href ? `${text} (${href})` : href)
    .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n').trim();
}
// split text into plain runs and web links, for showing links as links
export function linkParts(text: string): { text: string; href?: string }[] {
  const out: { text: string; href?: string }[] = []; let last = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>()"]+[^\s<>()".,;:!?]/g)) {
    if (m.index! > last) out.push({ text: text.slice(last, m.index) });
    out.push({ text: m[0], href: m[0] }); last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

const fmtDay = (d: Date, year = false) => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', ...(year ? { year: 'numeric' } : {}) });
const fmtTime = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
// "Thursday 18 December · 10:00 – 10:30", "Thursday 18 December · All day", "18 – 20 December · All day"
export function whenText(i: { start: string; end?: string | null; allDay?: boolean }) {
  const year = new Date(i.start.length <= 10 ? i.start + 'T12:00:00' : i.start).getFullYear() !== new Date().getFullYear();
  if (i.allDay || i.start.length <= 10) {
    const s = new Date(i.start.slice(0, 10) + 'T12:00:00');
    const last = i.end ? new Date(i.end.slice(0, 10) + 'T12:00:00') : null; if (last) last.setDate(last.getDate() - 1);
    if (!last || dayKey(last) <= dayKey(s)) return `${fmtDay(s, year)} · All day`;
    return `${s.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} – ${last.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) })} · All day`;
  }
  const s = new Date(i.start), e = i.end ? new Date(i.end) : null;
  if (e && dayKey(e) !== dayKey(s)) return `${fmtDay(s, year)}, ${fmtTime(s)} – ${e.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}, ${fmtTime(e)}`;
  return `${fmtDay(s, year)} · ${fmtTime(s)}${e ? ' – ' + fmtTime(e) : ''}`;
}
// "in 25 min", "now", "in 2 h"
export function untilText(start: string, end?: string | null, now = new Date()) {
  const s = +new Date(start), e = end ? +new Date(end) : s + 3600000, t = +now;
  if (t >= s && t < e) return 'Now';
  const m = Math.round((s - t) / 60000);
  if (m < 0) return '';
  if (m < 60) return `In ${m} min`;
  if (m < 60 * 24) return `In ${Math.round(m / 60)} h`;
  return '';
}
