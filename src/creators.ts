// Influencer & PR: how far along each relationship is, from the fields on the contact (one record each).
import type { Rec } from './records';

export const STEPS = ['contacted', 'agreed', 'sent', 'delivered', 'content'] as const;
export type Step = typeof STEPS[number];
export const STEP_LABEL: Record<Step, string> = { contacted: 'Contacted', agreed: 'Agreed', sent: 'Product sent', delivered: 'Delivered', content: 'Content live' };

const after = (status: string | undefined, list: string[]) => !!status && list.includes(status);
export function outreach(r: Partial<Rec>): Record<Step, boolean> {
  return {
    contacted: !!r.contacted_on || (!!r.status && r.status !== 'shortlist'),
    agreed: !!r.agreed || after(r.status, ['agreed', 'gifted', 'posted', 'paid collab']),
    sent: !!(r.products_sent?.length || r.gifting) || after(r.status, ['gifted', 'posted']),
    delivered: !!r.delivered_on,
    content: !!r.content_link || r.status === 'posted',
  };
}

// a status tag colour for each stage of the relationship
export const STATUS_TONE: Record<string, string> = { shortlist: 'neutral', contacted: 'blue', agreed: 'butter', gifted: 'pink', posted: 'sage', 'no post': 'bad', 'paid collab': 'lilac' };

export function compactNumber(n?: number | null) {
  if (n == null || isNaN(n)) return null;
  return n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'K' : String(n);
}
