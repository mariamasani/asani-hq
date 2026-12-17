// Notifications: opening one marks only it read, grouped by day, Read all and Clear all.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Env } from '../functions/_lib/core';
import { noteGroups } from '../src/lib';
import { call, makeUser, startEnv } from './helpers';

describe('notification groups', () => {
  it('groups by day, newest first, with Upcoming, Today and Yesterday', () => {
    const today = new Date('2026-12-17T10:00:00');
    const g = noteGroups([
      { key: 'a', at: '2026-12-17T08:00:00' }, { key: 'b', at: '2026-12-16' }, { key: 'c', at: '2026-12-01' },
      { key: 'd', at: null }, { key: 'e', at: '2026-12-20' }, { key: 'f', at: '2025-06-03' }, { key: 'g', at: '2026-12-17' },
    ], today);
    expect(g.map(x => x.label)).toEqual(['Upcoming', 'Today', 'Yesterday', 'Tue 1 Dec', 'Tue 3 Jun 2025', 'Earlier']);
    expect(g[1].items.map(i => i.key)).toEqual(['a', 'g']);
  });
});

describe('notifications API', () => {
  let env: Env, dispose: () => Promise<void>, admin: { id: string; cookie: string };
  const j = (b: any) => ({ body: JSON.stringify(b), headers: { 'content-type': 'application/json' } });
  const get = async () => (await call(env, '/notifications', { cookie: admin.cookie })).json() as Promise<any>;
  const post = (path: string, body: any = {}) => call(env, path, { method: 'POST', cookie: admin.cookie, ...j(body) });
  beforeAll(async () => {
    ({ env, dispose } = await startEnv());
    admin = await makeUser(env, 'super_admin');
    for (const t of ['Brief assigned to you', 'Post assigned to you'])
      await env.DB.prepare("INSERT INTO notifications (user_id, kind, title, collection, record_id) VALUES (?, 'assigned', ?, 'tasks', 'x')").bind(admin.id, t).run();
    await env.DB.prepare("INSERT INTO records (id, collection, data, created_by, updated_by) VALUES ('task_late', 'tasks', ?, ?, ?)")
      .bind(JSON.stringify({ title: 'Send samples', status: 'not started', due: '2020-01-01', assignee: admin.id }), admin.id, admin.id).run();
  });
  afterAll(async () => dispose());

  it('opening the bell changes nothing; opening one marks just that one read', async () => {
    let n = await get();
    expect(n.items).toHaveLength(3);
    expect(n.unread).toBe(3);
    const late = n.items.find((i: any) => i.kind === 'overdue');
    expect((await post('/notifications/read', { keys: [late.key] })).status).toBe(200);
    n = await get();
    expect(n.unread).toBe(2);
    expect(n.items.find((i: any) => i.key === late.key).read).toBe(true);
    const stored = n.items.find((i: any) => i.title === 'Brief assigned to you');
    await post('/notifications/read', { keys: [stored.key] });
    n = await get();
    expect(n.unread).toBe(1);
    expect(n.items.find((i: any) => i.title === 'Post assigned to you').read).toBe(false);
  });

  it('reads all, then clears all; a cleared alert comes back only when it changes', async () => {
    await post('/notifications/read');
    expect((await get()).unread).toBe(0);
    await post('/notifications/clear');
    expect((await get()).items).toEqual([]);
    // the stored rows are kept (only hidden for this person)
    expect((await env.DB.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id = ?').bind(admin.id).first<any>()).n).toBe(2);
    // a new one appears; the cleared overdue task stays away
    await env.DB.prepare("INSERT INTO notifications (user_id, kind, title) VALUES (?, 'assigned', 'Fresh one')").bind(admin.id).run();
    const n = await get();
    expect(n.items.map((i: any) => i.title)).toEqual(['Fresh one']);
    expect(n.unread).toBe(1);
    // another person's bell is untouched
    const other = await makeUser(env, 'super_admin');
    await env.DB.prepare("INSERT INTO notifications (user_id, kind, title) VALUES (?, 'assigned', 'For someone else')").bind(other.id).run();
    expect((await post('/notifications/clear', { keys: [123] })).status).toBe(200);   // junk keys are ignored
    await post('/notifications/clear');
    expect(((await (await call(env, '/notifications', { cookie: other.cookie })).json()) as any).items.map((i: any) => i.title)).toEqual(['For someone else']);
  });
});
