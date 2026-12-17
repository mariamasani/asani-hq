// Planner rules shared by the server and the screens: subtasks, milestones and repeating tasks.

export type Subtask = { id: string; text: string; done: boolean };
export type Milestone = { id: string; title: string; date: string | null; done: boolean };

export const RECURRENCE = ['daily', 'weekdays', 'weekly', 'fortnightly', 'monthly', 'yearly'] as const;
export type Recurrence = typeof RECURRENCE[number];
export const RECURRENCE_LABEL: Record<Recurrence, string> = {
  daily: 'Every day', weekdays: 'Every weekday', weekly: 'Every week', fortnightly: 'Every two weeks', monthly: 'Every month', yearly: 'Every year',
};

const sid = () => Math.random().toString(36).slice(2, 10);
const str = (v: unknown, max: number) => typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
const isDay = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v + 'T00:00:00Z'));

// a task's checklist: text and a tick, nothing else; blank lines are dropped
export function cleanChecklist(v: unknown): Subtask[] | null {
  if (!Array.isArray(v)) return null;
  const out = v.slice(0, 100).map((x: any) => ({ id: str(x?.id, 40) || sid(), text: str(x?.text, 300), done: !!x?.done })).filter(x => x.text);
  return out.length ? out : null;
}
// a project's milestones: a title, an optional day and a tick
export function cleanMilestones(v: unknown): Milestone[] | null {
  if (!Array.isArray(v)) return null;
  const out = v.slice(0, 100).map((x: any) => ({ id: str(x?.id, 40) || sid(), title: str(x?.title, 200), date: isDay(x?.date) ? x.date : null, done: !!x?.done })).filter(x => x.title);
  return out.length ? out : null;
}

export const progressOf = (items: { done: boolean }[]) => items.length ? items.filter(x => x.done).length / items.length : 0;

// the next date a repeating task is due: the same time of day, one step on, and never in the past
// (a daily task ticked off three days late comes back tomorrow, not three days ago)
export function nextDue(due: string, rule: Recurrence, today = new Date()): string {
  const dateOnly = due.length <= 10;
  const d = dateOnly ? new Date(due + 'T12:00:00Z') : new Date(due);
  // the k-th occurrence after the original date; monthly and yearly keep the original day of the month (31st → 28 Feb → 31 Mar)
  const nth = (k: number) => {
    const y = new Date(d);
    if (rule === 'daily') y.setUTCDate(y.getUTCDate() + k);
    else if (rule === 'weekly') y.setUTCDate(y.getUTCDate() + 7 * k);
    else if (rule === 'fortnightly') y.setUTCDate(y.getUTCDate() + 14 * k);
    else if (rule === 'weekdays') { for (let i = 0; i < k; i++) do y.setUTCDate(y.getUTCDate() + 1); while (y.getUTCDay() === 0 || y.getUTCDay() === 6); }
    else { const months = rule === 'monthly' ? k : 12 * k; y.setUTCDate(1); y.setUTCMonth(y.getUTCMonth() + months); y.setUTCDate(Math.min(d.getUTCDate(), daysIn(y))); }
    return y;
  };
  const floor = new Date(today); floor.setUTCHours(0, 0, 0, 0);
  let k = 1, n = nth(1);
  while (n < floor && k < 4000) n = nth(++k);
  return dateOnly ? n.toISOString().slice(0, 10) : n.toISOString();
}
const daysIn = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
