// Email & SMS helpers: the send plan on a calendar, and the counts behind open and click rates.
import { optionLabel } from '../shared/collections';
import type { CalItem } from './calendar';
import type { Rec } from './records';
import { thumbUrl, toneOf } from './studio';

export const CHANNEL_COLOUR = { email: '#97C2CC', sms: '#F3C6D0' } as const;

// a planned send as a calendar card: channel and stage underneath, the creative as its picture when it's an image
export function sendItems(rows: Rec[]): CalItem[] {
  return rows.filter(r => r.send_at).map(r => {
    const sms = r.channel === 'sms';
    return {
      id: r.id, collection: 'crm', source: 'hq', title: r.name || 'Untitled send', start: r.send_at, category: 'email', status: r.status || null,
      done: r.status === 'sent', colour: sms ? CHANNEL_COLOUR.sms : CHANNEL_COLOUR.email, card: true, thumb: thumbUrl(r.creative),
      sub: [sms ? 'SMS' : 'Email', r.status ? optionLabel(r.status) : null].filter(Boolean).join(' · '), tone: toneOf(r.status === 'sent' ? 'published' : r.status),
      locked: r.status === 'sent',
    };
  });
}

const n = (x: number) => Math.round(x).toLocaleString('en-GB');
const people = (x: number) => `${n(x)} ${x === 1 ? 'person' : 'people'}`;

// what the hover on an open or click rate says: how many received it and how many acted.
// Only figures Klaviyo returned; null when there's nothing honest to say.
export function rateTip(x: { channel?: string; delivered?: number | null; email_delivered?: number | null; opens?: number | null; clicks?: number | null }, kind: 'open' | 'click'): string | null {
  const received = kind === 'open' ? (x.email_delivered ?? (x.channel === 'sms' ? null : x.delivered)) : x.delivered;
  const acted = kind === 'open' ? x.opens : x.clicks;
  if (received == null && acted == null) return null;
  const parts = [received == null ? 'Received by: not available' : `Received by ${people(received)}`,
    acted == null ? `${kind === 'open' ? 'Opens' : 'Clicks'}: not available` : `${kind === 'open' ? 'Opened' : 'Clicked'} by ${people(acted)}`];
  return parts.join(' · ');
}
