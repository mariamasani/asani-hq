import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, dayKey, fmtDate, useSession } from '../lib';
import { useActions } from '../actions';
import { Agenda, CalNav, Calendar, Legend, itemDay, useCalendar, type CalItem, type View } from '../calendar';
import { QuickCapture } from '../capture';
import { CollectionView, useRecords, type Rec } from '../records';
import { Empty, I, Person, Seg, Status, Tabs } from '../ui';

export default function Planner() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'today';
  return <>
    <div className="page-head"><div><div className="eyebrow">Planner</div><h1>Plan the work</h1>
      <p>Meetings from Google Calendar alongside tasks, content, campaigns and product milestones.</p></div></div>
    <Tabs value={tab} onChange={t => setParams({ tab: t })} items={[{ key: 'today', label: 'Today' }, { key: 'calendar', label: 'Calendar' }, { key: 'tasks', label: 'Tasks' }, { key: 'projects', label: 'Projects' }]} />
    {tab === 'today' && <Today />}
    {tab === 'calendar' && <CalendarTab />}
    {tab === 'tasks' && <Tasks />}
    {tab === 'projects' && <Projects />}
  </>;
}

function Today() {
  const { me } = useSession();
  const { open, version } = useActions();
  const cal = useCalendar('week', new Date());
  const tasks = useRecords('tasks');
  useEffect(() => { cal.reload(); tasks.reload(); }, [version]);
  const today = dayKey(new Date());
  const items = cal.data?.items || [];
  const openItem = (i: CalItem) => i.source === 'google' ? i.link && window.open(i.link, '_blank', 'noopener') : open(i.collection, i.id);
  const mine = (tasks.rows || []).filter(t => t.status !== 'completed' && (!t.assignee || t.assignee === me.user.id));
  const overdue = mine.filter(t => t.due && t.due.slice(0, 10) < today);
  const dueToday = mine.filter(t => t.due && t.due.slice(0, 10) === today);
  const reminders = mine.filter(t => t.reminder);
  const tick = async (t: Rec) => { await api(`/records/tasks/${t.id}`, { method: 'PATCH', body: { status: 'completed' } }); tasks.reload(); cal.reload(); };
  const Task = ({ t }: { t: Rec }) => <div className="list-item"><input type="checkbox" className="tick" onChange={() => tick(t)} aria-label="Complete" />
    <div style={{ flex: 1, cursor: 'pointer' }} onClick={() => open('tasks', t.id)}><div className="li-title">{t.title}</div>
      <div className="row tiny muted" style={{ gap: 6, marginTop: 2 }}>{t.due && <span className={t.due.slice(0, 10) < today ? 'down' : ''}>{fmtDate(t.due, true)}</span>}{t.priority && t.priority !== 'normal' && <Status v={t.priority} />}</div></div></div>;
  return <div className="grid g3 top">
    <div className="card span2">
      <div className="card-head"><h2>{new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</h2></div>
      <QuickCapture onDone={() => { tasks.reload(); cal.reload(); }} autoFocus />
      <div className="grid g2" style={{ marginTop: 18 }}>
        <div><div className="eyebrow" style={{ marginBottom: 4 }}>Today’s tasks</div>
          {!tasks.rows ? <p className="small muted">Loading…</p> : !overdue.length && !dueToday.length ? <p className="small muted">Nothing due today.</p> : <>{overdue.map(t => <Task key={t.id} t={t} />)}{dueToday.map(t => <Task key={t.id} t={t} />)}</>}
        </div>
        <div><div className="eyebrow" style={{ marginBottom: 4 }}>Today’s calendar</div>
          <Agenda items={items.filter(i => itemDay(i.start) === today && i.collection !== 'tasks')} onItem={openItem} empty="No meetings or scheduled items today." /></div>
      </div>
    </div>
    <div className="stack" style={{ gap: 16 }}>
      <div className="card"><div className="card-head"><h2>Coming up this week</h2></div>
        <Agenda showDay items={items.filter(i => itemDay(i.start) > today && !i.done)} onItem={openItem} empty="Nothing else this week." /></div>
      <div className="card"><div className="card-head"><h2>Reminders</h2></div>
        {reminders.length ? reminders.map(t => <Task key={t.id} t={t} />) : <p className="small muted" style={{ margin: 0 }}>Start a quick add with “remind me” to pin something here.</p>}</div>
    </div>
  </div>;
}

function CalendarTab() {
  const { me, can } = useSession();
  const { open, create, newEvent, version } = useActions();
  const [view, setView] = useState<View>(() => (me.user.settings?.plannerView as View) || 'week');
  const [anchor, setAnchor] = useState(new Date());
  const [hidden, setHidden] = useState<string[]>([]);
  const cal = useCalendar(view, anchor);
  const tasks = useRecords('tasks');
  useEffect(() => { cal.reload(); tasks.reload(); }, [version]);
  const filter = useMemo(() => (i: CalItem) => !hidden.includes(i.category), [hidden]);
  const unscheduled = (tasks.rows || []).filter(t => !t.due && t.status !== 'completed');
  const openItem = (i: CalItem) => i.source === 'google' ? i.link && window.open(i.link, '_blank', 'noopener') : open(i.collection, i.id);
  const slot = (day: string, hour?: number) => {
    if (!can('planner', 'create')) return;
    const due = new Date(day + 'T00:00:00'); due.setHours(hour ?? 17, 0, 0, 0);
    create('tasks', { status: 'not started', assignee: me.user.id, due: due.toISOString() });
  };
  const refresh = () => { cal.reload(); tasks.reload(); };
  return <div className="grid top" style={{ gridTemplateColumns: 'minmax(0, 1fr) 260px' }}>
    <div className="card" style={{ gridColumn: 'span 1', minWidth: 0 }}>
      <div className="row" style={{ marginBottom: 14 }}>
        <CalNav view={view} anchor={anchor} setAnchor={setAnchor} /><span className="spacer" />
        <Seg value={view} onChange={setView} items={[{ key: 'day', label: 'Day' }, { key: 'week', label: 'Week' }, { key: 'month', label: 'Month' }, { key: 'agenda', label: 'Agenda' }]} />
        {me.calendarCanWrite && <button className="btn ghost sm" onClick={() => newEvent(dayKey(anchor))}>{I.plus} Event</button>}
      </div>
      {cal.data?.google?.error && <div className="error" style={{ marginBottom: 10 }}>{cal.data.google.error}</div>}
      {cal.data?.google && !cal.data.google.connected && <div className="notice row" style={{ marginBottom: 12 }}>
        {cal.data.google.available ? <>Connect your Google Calendar to see meetings here. <a className="btn sm" href="/api/auth/google?consent=1">Connect</a></> : 'Google Calendar isn’t set up yet, so only Aṣani tasks, content and milestones show.'}</div>}
      {me.calendarConnected && !me.calendarCanWrite && <div className="notice" style={{ marginBottom: 12 }}>Your calendar is read-only here. <a href="/api/auth/google?consent=1">Reconnect</a> to add events from Aṣani HQ.</div>}
      {!cal.data ? <p className="small muted">Loading…</p> : <Calendar view={view} anchor={anchor} items={cal.data.items} onItem={openItem} onSlot={slot} onMoved={refresh} filter={filter} />}
      <p className="tiny muted" style={{ marginTop: 10 }}>Drag Aṣani items to move them. Double-click a day or time to add a task. Google events open in Google Calendar.</p>
    </div>
    <div className="stack" style={{ gap: 16 }}>
      <div className="card"><div className="card-head"><h2>Show</h2></div><Legend hidden={hidden} toggle={id => setHidden(h => h.includes(id) ? h.filter(x => x !== id) : [...h, id])} /></div>
      <div className="card"><div className="card-head"><h2>Unscheduled</h2><span className="small muted">{unscheduled.length}</span></div>
        <p className="tiny muted" style={{ marginTop: 0 }}>Drag a task onto the calendar to give it a date.</p>
        {unscheduled.length ? unscheduled.slice(0, 15).map(t => <div key={t.id} className="tile" draggable
          onDragStart={e => e.dataTransfer.setData('text/cal', JSON.stringify({ id: t.id, collection: 'tasks', source: 'hq', title: t.title, start: '', category: t.category || 'admin' }))}
          onClick={() => open('tasks', t.id)}><div className="small strong">{t.title}</div></div>) : <p className="small muted" style={{ margin: 0 }}>Every task has a date.</p>}
      </div>
    </div>
    <style>{`@media (max-width: 1000px) { .content .grid.top[style] { grid-template-columns: 1fr !important; } }`}</style>
  </div>;
}

function Tasks() {
  const { me } = useSession();
  const [who, setWho] = useState<'mine' | 'all'>('mine');
  const { version } = useActions();
  return <div key={version}><CollectionView collection="tasks" board defaults={{ status: 'not started', assignee: me.user.id }}
    filter={who === 'mine' ? (r => !r.assignee || r.assignee === me.user.id) : undefined}
    actions={<Seg value={who} onChange={setWho} items={[{ key: 'mine', label: 'Mine' }, { key: 'all', label: 'Everyone' }]} />} /></div>;
}

function Projects() {
  const { me, can } = useSession();
  const { open, create, version } = useActions();
  const projects = useRecords('projects');
  const tasks = useRecords('tasks');
  const [show, setShow] = useState<'active' | 'all'>('active');
  useEffect(() => { projects.reload(); tasks.reload(); }, [version]);
  const list = (projects.rows || []).filter(p => show === 'all' || p.status !== 'completed').sort((a, b) => String(a.deadline || '9').localeCompare(String(b.deadline || '9')));
  const colour = (id?: string) => me.categories.find(c => c.id === id)?.colour || 'var(--powder)';
  return <>
    <div className="row" style={{ marginBottom: 14 }}>
      <span className="soft small">A project groups related tasks, like a launch, a packaging update or website work.</span><span className="spacer" />
      <Seg value={show} onChange={setShow} items={[{ key: 'active', label: 'Active' }, { key: 'all', label: 'All' }]} />
      {can('planner', 'create') && <button className="btn" onClick={() => create('projects', { status: 'active', owner: me.user.id })}>{I.plus} New project</button>}
    </div>
    {!projects.rows ? <p className="small muted">Loading…</p> : !list.length ? <div className="card"><Empty title="No projects yet">The relaunch is a good first one.</Empty></div> :
      <div className="grid g3">{list.map(p => {
        const ts = (tasks.rows || []).filter(t => t.project === p.id), doneN = ts.filter(t => t.status === 'completed').length;
        const pct = ts.length ? doneN / ts.length : 0;
        return <div key={p.id} className="card" style={{ cursor: 'pointer' }} onClick={() => open('projects', p.id)}>
          <div className="row nowrap" style={{ justifyContent: 'space-between', marginBottom: 6 }}><span className="row nowrap" style={{ gap: 8 }}><span className="swatch" style={{ background: colour(p.category) }} /><h2>{p.name}</h2></span><Status v={p.status} /></div>
          {p.description && <p className="small soft" style={{ margin: '0 0 12px' }}>{p.description.slice(0, 140)}</p>}
          <div className="row small" style={{ justifyContent: 'space-between', marginBottom: 5 }}><span className="muted">{doneN} of {ts.length} tasks</span><b>{Math.round(pct * 100)}%</b></div>
          <div className="bar-track"><div className="bar-fill" style={{ width: `${pct * 100}%` }} /></div>
          <div className="row small muted" style={{ marginTop: 12, justifyContent: 'space-between' }}>{p.owner ? <Person id={p.owner} /> : <span />}{p.deadline && <span>Due {fmtDate(p.deadline)}</span>}</div>
        </div>;
      })}</div>}
  </>;
}
