// Influencer & PR, Brand Library and content pillars: the small rules behind the pages.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COLLECTION_MAP, LIBRARY_CATEGORIES, libraryCategory } from '../shared/collections';
import { STEPS, compactNumber, outreach } from '../src/creators';
import { fileKind } from '../src/library';
import { pillarUsage } from '../src/studio';
import type { Env } from '../functions/_lib/core';
import { call, makeUser, startEnv } from './helpers';

describe('Influencer & PR', () => {
  it('tracks every relationship detail on the contact itself', () => {
    const keys = COLLECTION_MAP.creators.fields.map(f => f.key);
    for (const k of ['name', 'handle', 'platform', 'contact', 'audience', 'engagement', 'status', 'contacted_on', 'agreed', 'products_sent', 'delivered_on', 'content_link', 'notes', 'gifting', 'cost', 'results'])
      expect(keys, k).toContain(k);
  });
  it('works out how far along each relationship is', () => {
    expect(STEPS).toEqual(['contacted', 'agreed', 'sent', 'delivered', 'content']);
    expect(outreach({ status: 'shortlist' })).toEqual({ contacted: false, agreed: false, sent: false, delivered: false, content: false });
    expect(outreach({ status: 'contacted' })).toMatchObject({ contacted: true, agreed: false });
    expect(outreach({ status: 'shortlist', contacted_on: '2026-12-01', agreed: true })).toMatchObject({ contacted: true, agreed: true, sent: false });
    expect(outreach({ status: 'gifted', products_sent: ['p1'], delivered_on: '2026-12-05' })).toMatchObject({ agreed: true, sent: true, delivered: true, content: false });
    expect(outreach({ status: 'posted' })).toMatchObject({ content: true });
    expect(outreach({ status: 'agreed', content_link: 'https://instagram.com/p/x' }).content).toBe(true);
  });
  it('shows audience sizes the way people read them', () => {
    expect([compactNumber(950), compactNumber(1200), compactNumber(15400), compactNumber(2_300_000), compactNumber(null)]).toEqual(['950', '1.2K', '15K', '2.3M', null]);
  });
});

describe('Brand Library', () => {
  it('has the simple category list, and older names read as the new ones', () => {
    expect(LIBRARY_CATEGORIES).toEqual(['brand strategy', 'brand guidelines', 'logos', 'typography', 'colour palette', 'brand messaging', 'photography', 'packaging', 'creative assets', 'other']);
    expect(libraryCategory('logo files')).toBe('logos');
    expect(libraryCategory('packaging designs')).toBe('packaging');
    expect(libraryCategory('typography')).toBe('typography');
    expect(COLLECTION_MAP.library.fields.find(f => f.key === 'link')!.accept).toBe('*/*');   // any file, not just images
  });
  it('knows what each file is', () => {
    expect(fileKind('/api/files/f1/guidelines.pdf')).toMatchObject({ label: 'PDF', uploaded: true, ext: 'pdf' });
    expect(fileKind('/api/files/f2/logo.png')).toMatchObject({ label: 'Image', image: true });
    expect(fileKind('/api/files/f3/brand.otf').label).toBe('Font');
    expect(fileKind('https://drive.google.com/drive/folders/abc').label).toBe('Drive folder');
    expect(fileKind('https://docs.google.com/document/d/abc/edit')).toMatchObject({ label: 'Google Doc', uploaded: false });
    expect(fileKind('https://www.figma.com/file/x').label).toBe('Figma');
    expect(fileKind('https://example.com/page').label).toBe('Link');
    expect(fileKind(null).label).toBe('No file yet');
  });
  let env: Env, dispose: () => Promise<void>, admin: { cookie: string };
  beforeAll(async () => { ({ env, dispose } = await startEnv()); admin = await makeUser(env, 'super_admin'); }, 60_000);
  afterAll(async () => { await dispose?.(); });
  it('keeps older items, showing their category under the new name', async () => {
    await env.DB.prepare("INSERT INTO records (id, collection, data, created_by, updated_by) VALUES ('lib_old', 'library', ?, 'x', 'x')").bind(JSON.stringify({ title: 'Logo pack', type: 'logo files', link: 'https://drive.google.com/drive/folders/abc' })).run();
    const r = await (await call(env, '/records/library/lib_old', { cookie: admin.cookie })).json() as any;
    expect(r).toMatchObject({ title: 'Logo pack', type: 'logos', link: 'https://drive.google.com/drive/folders/abc' });
    const saved = await (await call(env, '/records/library', { method: 'POST', cookie: admin.cookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Box', type: 'packaging designs', link: '/api/files/f9/box.pdf' }) })).json() as any;
    expect(saved.type).toBe('packaging');
  });
});

describe('content pillars', () => {
  it('shows how each pillar is used across posts and ideas', () => {
    const posts = [{ id: 'a', pillar: 'Product', status: 'published', date: '2026-12-01' }, { id: 'b', pillar: 'product', status: 'planned', date: '2026-12-20' },
      { id: 'c', pillar: 'Product', status: 'unscheduled' }, { id: 'd', pillar: 'Education', status: 'planned', date: '2026-12-21' }, { id: 'e', status: 'planned' }];
    const ideas = [{ id: 'i', pillar: 'Education' }, { id: 'j', pillar: 'Education' }];
    const [p, e, x] = pillarUsage([{ name: 'Product' }, { name: 'Education' }, { name: 'Lifestyle' }], posts, ideas);
    expect(p).toMatchObject({ posts: 3, published: 1, planned: 1, unscheduled: 1, ideas: 0, share: 0.75 });
    expect(e).toMatchObject({ posts: 1, planned: 1, ideas: 2, share: 0.25 });
    expect(x).toMatchObject({ posts: 0, share: 0 });
  });
});
