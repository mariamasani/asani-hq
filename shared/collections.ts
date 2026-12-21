// Aṣani HQ data model. Every planner/database is a "collection": add one here and it gets
// a form, table, board, search, CSV export, permissions, links and an audit trail.
import { RECURRENCE } from './planner';
import { COMPLIANCE_STATUS, COMPLIANCE_TYPES, DEV_PIPELINE, PRODUCT_STATUS, SUPPLIER_KINDS } from './products';
export { COMPLIANCE_TYPES } from './products';

export type FieldType =
  | 'text' | 'longtext' | 'number' | 'money' | 'date' | 'datetime'
  | 'select' | 'multiselect' | 'url' | 'user' | 'team' | 'relation' | 'relations' | 'checkbox'
  | 'file' | 'category' | 'image'
  | 'names'                    // a short list of names, e.g. a product's document folders
  | 'idlist'                   // a list of IDs from another service, e.g. linked Meta ad campaigns
  | 'media'                    // upload an image or video, or paste a Drive / web link (previews inline)
  | 'pillar'                   // a content pillar, from the list edited in Brand & Marketing › Content Studio › Ideas
  | 'list'                     // a value from an editable list (campaign types, campaign channels): see LISTS
  | 'checklist'                // a task's subtasks: [{ id, text, done }]
  | 'milestones'               // a project's milestones: [{ id, title, date, done }] (they show on the calendar)
  | 'log';                     // a product's development log: [{ id, kind, date, text, link }]

export interface Field {
  key: string;
  label: string;
  type: FieldType;
  options?: string[];
  relation?: string;          // collection key for relation(s)
  required?: boolean;
  placeholder?: string;
  help?: string;
  wide?: boolean;
  system?: boolean;           // set by the server (automations), hidden from forms
  list?: ListKey;             // for type 'list': which editable list the choices come from
  accept?: string;            // for type 'media' and 'file': which files can be uploaded (images and video by default)
  hidden?: boolean;           // kept and saved, but edited on its own page rather than in the generic form
}

export interface Collection {
  key: string;
  section: SectionKey;
  label: string;              // plural, for headings
  singular: string;
  titleField: string;
  statusField?: string;
  dateField?: string;         // puts the record on the Planner calendar
  calendarCategory?: string;  // default colour category on the calendar
  fields: Field[];
  listFields: string[];
}

export type SectionKey = 'overview' | 'inbox' | 'marketing' | 'commerce' | 'products' | 'planner' | 'finance';

export const SECTIONS: { key: SectionKey; label: string; path: string }[] = [
  { key: 'overview', label: 'Home', path: '/' },
  // your own Gmail: everyone sees only their own, so it's open to every role
  { key: 'inbox', label: 'Inbox', path: '/inbox' },
  { key: 'marketing', label: 'Brand & Marketing', path: '/marketing' },
  { key: 'commerce', label: 'Commerce', path: '/commerce' },
  { key: 'products', label: 'Products', path: '/products' },
  { key: 'planner', label: 'Planner', path: '/planner' },
  { key: 'finance', label: 'Finance', path: '/finance' },
];

export const TASK_STATUS = ['not started', 'in progress', 'awaiting approval', 'completed'];
// an influencer or PR contact, from first look to content
export const CREATOR_STATUS = ['shortlist', 'contacted', 'agreed', 'gifted', 'posted', 'no post', 'paid collab'];
// Brand Library categories; two older names read as the new ones
export const LIBRARY_CATEGORIES = ['brand strategy', 'branding', 'brand messaging', 'photography', 'packaging', 'creative assets', 'other'];
// older categories read as the current ones. Logos, typography and colour palette now live in Branding,
// each in a folder of its own name, so nothing that was filed there gets lost in the move.
const LEGACY_LIBRARY: Record<string, string> = { 'brand guidelines': 'branding', logos: 'branding', 'logo files': 'branding', typography: 'branding', 'colour palette': 'branding', 'packaging designs': 'packaging' };
const LEGACY_FOLDER: Record<string, string> = { logos: 'Logos', 'logo files': 'Logos', typography: 'Typography', 'colour palette': 'Colour palette' };
export const libraryCategory = (t?: string | null) => (t ? LEGACY_LIBRARY[t] || t : null);
// a library item as it reads now: its current category, and its folder (the old category's name, for items filed under one)
export function libraryItem<T extends { type?: string | null; folder?: string | null }>(d: T): T {
  if (!d.type) return d;
  const folder = cleanFolder(d.folder) || LEGACY_FOLDER[d.type] || null;
  return { ...d, type: libraryCategory(d.type), ...(folder ? { folder } : {}) };
}
export const cleanFolder = (s?: unknown) => (typeof s === 'string' ? s.replace(/[\s/\\]+/g, ' ').trim().slice(0, 60) : '') || null;
export const CAMPAIGN_STAGES = ['planning', 'upcoming', 'active', 'completed'];
export const TOUCH_STATUS = ['planned', 'in progress', 'scheduled', 'completed'];

// campaigns saved before the redesign used "in production" and "live"; they read as the new stages
const LEGACY_STAGE: Record<string, string> = { 'in production': 'upcoming', live: 'active' };
export const campaignStage = (s?: string | null) => (s && (LEGACY_STAGE[s] || (CAMPAIGN_STAGES.includes(s) ? s : null))) || 'planning';

// lists a Brand & Marketing editor can change; values are stored by name
export type ListKey = 'campaign_types' | 'campaign_channels' | 'product_categories';
export type ListItem = { name: string; colour: string };
export const LISTS: Record<ListKey, { label: string; defaults: ListItem[] }> = {
  campaign_types: { label: 'Campaign types', defaults: [
    { name: 'Product Launch', colour: '#F3C6D0' }, { name: 'Seasonal', colour: '#E8D9B5' }, { name: 'Promotional', colour: '#F9E0C7' },
    { name: 'Brand Awareness', colour: '#CFE0F3' }, { name: 'Influencer & PR', colour: '#E6D5EE' }, { name: 'Event', colour: '#D3E8DA' }, { name: 'Other', colour: '#E4DFD8' },
  ] },
  campaign_channels: { label: 'Channels', defaults: [
    { name: 'Social media', colour: '#F3C6D0' }, { name: 'Email marketing', colour: '#CFE0F3' }, { name: 'SMS marketing', colour: '#D8E6F0' },
    { name: 'Influencer & PR', colour: '#E6D5EE' }, { name: 'Events & activations', colour: '#D3E8DA' }, { name: 'Website & Shopify', colour: '#E8D9B5' },
    { name: 'Paid advertising', colour: '#F9E0C7' }, { name: 'Other', colour: '#E4DFD8' },
  ] },
  product_categories: { label: 'Product categories', defaults: [
    { name: 'Body cream', colour: '#F3C6D0' }, { name: 'Body oil', colour: '#F9E0C7' }, { name: 'Body butter', colour: '#E8D9B5' }, { name: 'Body wash', colour: '#CFE0F3' },
    { name: 'Mist', colour: '#E6D5EE' }, { name: 'Set', colour: '#D3E8DA' }, { name: 'Lifestyle', colour: '#EDE9E3' },
  ] },
};
export const POST_STATUS = ['idea', 'unscheduled', 'planned', 'in progress', 'awaiting approval', 'scheduled', 'published'];

// Where a post lives follows from its date and status, in one record: no date means Unscheduled Posts,
// a date means the calendar. Giving an unscheduled post a date makes it Planned; taking the date off a
// Planned post makes it Unscheduled. Ideas themselves live in the Ideas library, not here. Posts further along (in progress, scheduled…) and published posts keep their status.
export function placePostStatus(post: { status?: string | null; date?: string | null }): string | undefined {
  const s = post.status || undefined;
  if (s === 'published') return s;
  if (post.date && (!s || s === 'idea' || s === 'unscheduled')) return 'planned';
  if (!post.date && (!s || s === 'planned' || s === 'idea')) return 'unscheduled';   // 'idea' on a post is from before Unscheduled Posts existed
  return s;
}
export const POST_FORMATS = ['reel', 'carousel', 'static', 'story', 'video', 'pin', 'live'];
export const DEV_STAGES = ['concept', 'manufacturer discussions', 'samples requested', 'samples received', 'feedback + revisions',
  'sample approved', 'packaging approved', 'production', 'quality control', 'delivered', 'live', 'discontinued'];
export const PLATFORMS = ['instagram', 'tiktok', 'pinterest', 'youtube', 'stories'];
export const EXPENSE_CATEGORIES = ['manufacturing', 'packaging', 'compliance', 'marketing', 'advertising', 'influencer + pr', 'photography',
  'software', 'shipping + fulfilment', 'samples', 'professional fees', 'other'];

// Values are stored lowercase; this is how they're shown. Brand names and acronyms keep their own spelling.
const PROPER: Record<string, string> = {
  instagram: 'Instagram', tiktok: 'TikTok', pinterest: 'Pinterest', youtube: 'YouTube', facebook: 'Facebook', shopify: 'Shopify', klaviyo: 'Klaviyo',
  google: 'Google', drive: 'Drive', ugc: 'UGC', sms: 'SMS', pr: 'PR', cpsr: 'CPSR', pif: 'PIF', inci: 'INCI', scpn: 'SCPN', qc: 'QC', moq: 'MOQ', ok: 'OK',
};
export function optionLabel(v: string | null | undefined): string {
  if (!v) return '';
  const words = String(v).split(/(\s+|\+|\/|-)/);
  return words.map((w, i) => PROPER[w.toLowerCase()] ?? (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join('');
}

// receipts and invoices stored on an expense
export const RECEIPT_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];

export const COLLECTIONS: Collection[] = [
  // ── Brand & Marketing ───────────────────────────────────────────
  {
    key: 'library', section: 'marketing', label: 'Brand library', singular: 'brand item', titleField: 'title',
    fields: [
      { key: 'title', label: 'File name', type: 'text', required: true },
      { key: 'type', label: 'Category', type: 'select', options: LIBRARY_CATEGORIES },
      { key: 'folder', label: 'Folder', type: 'text', help: 'Optional. A folder inside its category; leave empty to keep it at the top.' },
      { key: 'link', label: 'File or Drive link', type: 'media', accept: '*/*', help: 'Upload any file (PDF, image, video, font, zip…) or paste a Google Drive, Docs, Figma or Canva link.' },
      { key: 'thumb', label: 'Preview image', type: 'image', help: 'Optional. Shown when the file itself can’t be previewed.' },
      { key: 'notes', label: 'Description', type: 'longtext', wide: true },
    ],
    listFields: ['title', 'type', 'link'],
  },
  {
    key: 'posts', section: 'marketing', label: 'Social content', singular: 'post', titleField: 'title',
    statusField: 'status', dateField: 'date', calendarCategory: 'content',
    fields: [
      { key: 'title', label: 'Post title', type: 'text', required: true },
      { key: 'date', label: 'Scheduled date', type: 'datetime' },
      { key: 'status', label: 'Status', type: 'select', options: POST_STATUS },
      { key: 'platform', label: 'Platform', type: 'multiselect', options: PLATFORMS },
      { key: 'format', label: 'Content format', type: 'select', options: POST_FORMATS },
      { key: 'pillar', label: 'Content pillar', type: 'pillar' },
      { key: 'campaign', label: 'Campaign', type: 'relation', relation: 'campaigns' },
      { key: 'image', label: 'Cover for the grid', type: 'media', help: 'Upload the image or video, or paste a Drive link. Shown in the Instagram feed preview.' },
      { key: 'asset', label: 'Creative asset', type: 'media', help: 'Upload the final image or video, or paste a Drive link.' },
      { key: 'caption', label: 'Caption', type: 'longtext', wide: true },
      { key: 'pinned', label: 'Pinned to the top of the grid', type: 'checkbox' },
      { key: 'permalink', label: 'Instagram link', type: 'url', help: 'Optional. Paste the post’s Instagram link so its insights are matched to it; otherwise a single Instagram post on the same day is matched automatically.' },
      { key: 'published_at', label: 'Published on', type: 'datetime', help: 'When it actually went live. Filled in for you when you mark it Published; change it if it went out at a different time.' },
      { key: 'brief', label: 'Brief', type: 'longtext', wide: true, help: 'The idea behind the post: description, notes and references.' },
      { key: 'idea', label: 'From idea', type: 'relation', relation: 'ideas', system: true },
    ],
    listFields: ['date', 'title', 'platform', 'format', 'status'],
  },
  {
    key: 'ideas', section: 'marketing', label: 'Ideas library', singular: 'idea', titleField: 'title', statusField: 'status',
    fields: [
      { key: 'title', label: 'Idea title', type: 'text', required: true },
      { key: 'description', label: 'Description', type: 'longtext', wide: true },
      { key: 'hook', label: 'Hook', type: 'text', wide: true, placeholder: 'The first line people read or hear' },
      { key: 'image', label: 'Reference image', type: 'media', help: 'Upload an image or paste a Drive link.' },
      { key: 'reference', label: 'Reference URL', type: 'url' },
      { key: 'pillar', label: 'Content pillar', type: 'pillar' },
      { key: 'format', label: 'Suggested format', type: 'select', options: POST_FORMATS },
      { key: 'type', label: 'Type', type: 'select', options: ['content idea', 'hook', 'campaign concept', 'creative reference', 'ugc idea', 'trend'] },
      { key: 'status', label: 'Status', type: 'select', options: ['new', 'love it', 'scheduled', 'parked'] },
      { key: 'platform', label: 'Platform', type: 'multiselect', options: PLATFORMS },
      { key: 'notes', label: 'Notes', type: 'longtext', wide: true },
    ],
    listFields: ['title', 'pillar', 'format', 'status'],
  },
  {
    key: 'campaigns', section: 'marketing', label: 'Campaigns', singular: 'campaign', titleField: 'name',
    statusField: 'status', dateField: 'start', calendarCategory: 'campaign',
    fields: [
      { key: 'name', label: 'Campaign name', type: 'text', required: true },
      { key: 'type', label: 'Type', type: 'list', list: 'campaign_types' },
      { key: 'status', label: 'Status', type: 'select', options: CAMPAIGN_STAGES },
      { key: 'start', label: 'Start date', type: 'date' },
      { key: 'end', label: 'End date', type: 'date' },
      { key: 'description', label: 'Description', type: 'longtext', wide: true },
      { key: 'objective', label: 'Objective', type: 'text', wide: true },
      { key: 'audience', label: 'Target audience', type: 'text', wide: true },
      { key: 'messaging', label: 'Key messaging', type: 'longtext', wide: true },
      { key: 'budget', label: 'Budget', type: 'money' },
      { key: 'utm_campaign', label: 'Tracking tag (utm_campaign)', type: 'text', placeholder: 'e.g. spring-glow', help: 'Add ?utm_campaign= with this tag to the links you share. Shopify orders from those links count as this campaign’s. Left empty, the campaign name is used.' },
      { key: 'discount_codes', label: 'Discount codes', type: 'text', hidden: true },
      { key: 'meta_campaigns', label: 'Meta ad campaigns', type: 'idlist', hidden: true },
      { key: 'cover', label: 'Cover image', type: 'media', help: 'Optional. Upload an image or paste a Drive link.' },
      { key: 'drive', label: 'Google Drive folder', type: 'url', placeholder: 'https://drive.google.com/…' },
      { key: 'products', label: 'Products involved', type: 'relations', relation: 'products' },
      { key: 'channels', label: 'Marketing channels', type: 'multiselect', options: ['instagram', 'tiktok', 'email', 'sms', 'paid social', 'influencers', 'pr', 'website', 'events'] },
      { key: 'assets', label: 'Creative assets', type: 'media', help: 'Upload an image or video, or paste a Drive folder link.' },
      { key: 'make_tasks', label: 'Create the key tasks in the Planner for me', type: 'checkbox', help: 'Adds brief, assets, email/SMS, scheduling, go-live and results tasks, dated from the start date. They move if the dates change.' },
      { key: 'brief', label: 'Brief', type: 'longtext', wide: true },
      // results: every one optional, typed in or confirmed by hand, so nothing is assumed
      { key: 'r_revenue', label: 'Attributed revenue', type: 'money' },
      { key: 'r_spend', label: 'Total expenditure', type: 'money' },
      { key: 'r_orders', label: 'Attributed orders', type: 'number' },
      { key: 'r_traffic', label: 'Website traffic (sessions)', type: 'number' },
      { key: 'r_views', label: 'Social views', type: 'number' },
      { key: 'r_reach', label: 'Social reach', type: 'number' },
      { key: 'r_engagement', label: 'Social engagement (likes, comments, shares, saves)', type: 'number' },
      { key: 'r_opens', label: 'Email opens', type: 'number' },
      { key: 'r_clicks', label: 'Email & SMS clicks', type: 'number' },
      { key: 'r_conversions', label: 'Email & SMS conversions', type: 'number' },
      { key: 'r_email', label: 'Email & SMS performance', type: 'longtext', wide: true },
      { key: 'r_social', label: 'Social performance', type: 'longtext', wide: true },
      { key: 'r_influencer', label: 'Influencer & PR performance', type: 'longtext', wide: true },
      { key: 'r_outcomes', label: 'Key outcomes', type: 'longtext', wide: true },
      { key: 'r_worked', label: 'What worked', type: 'longtext', wide: true },
      { key: 'r_improve', label: 'What could be improved', type: 'longtext', wide: true },
      { key: 'results', label: 'Notes & learnings', type: 'longtext', wide: true },
    ],
    listFields: ['name', 'type', 'start', 'end', 'status'],
  },
  {
    // one planned activity in a campaign. It links to the post, send, creator, task or expense it is about instead of copying them.
    key: 'touchpoints', section: 'marketing', label: 'Campaign activities', singular: 'activity', titleField: 'title', statusField: 'status',
    fields: [
      { key: 'title', label: 'Title', type: 'text', required: true },
      { key: 'campaign', label: 'Campaign', type: 'relation', relation: 'campaigns', required: true },
      { key: 'channel', label: 'Channel', type: 'list', list: 'campaign_channels' },
      { key: 'status', label: 'Status', type: 'select', options: TOUCH_STATUS },
      { key: 'due', label: 'Due / scheduled', type: 'datetime' },
      { key: 'owner', label: 'Assigned to', type: 'user' },
      { key: 'milestone', label: 'Key milestone (launch day, deadline)', type: 'checkbox' },
      { key: 'description', label: 'Description', type: 'longtext', wide: true },
      { key: 'link', label: 'Asset or link', type: 'url', placeholder: 'Drive, Canva, Shopify…' },
      { key: 'est_cost', label: 'Estimated cost', type: 'money' },
      { key: 'actual_cost', label: 'Actual cost', type: 'money' },
      { key: 'post', label: 'Content Studio post', type: 'relation', relation: 'posts' },
      { key: 'send', label: 'Email or SMS send', type: 'relation', relation: 'crm' },
      { key: 'creator', label: 'Influencer or PR contact', type: 'relation', relation: 'creators' },
      { key: 'expense', label: 'Finance expense', type: 'relation', relation: 'expenses', help: 'Its amount counts as the actual cost.' },
      { key: 'task', label: 'Planner task', type: 'relation', relation: 'tasks' },
      { key: 'notes', label: 'Notes', type: 'longtext', wide: true },
    ],
    listFields: ['title', 'channel', 'due', 'status', 'owner'],
  },
  {
    key: 'crm', section: 'marketing', label: 'Email + SMS plan', singular: 'send', titleField: 'name',
    statusField: 'status', dateField: 'send_at', calendarCategory: 'email',
    fields: [
      { key: 'name', label: 'Send', type: 'text', required: true },
      { key: 'channel', label: 'Channel', type: 'select', options: ['email', 'sms'] },
      { key: 'send_at', label: 'Send date', type: 'datetime' },
      { key: 'status', label: 'Status', type: 'select', options: ['planning', 'copy', 'design', 'awaiting approval', 'scheduled', 'sent'] },
      { key: 'segment', label: 'Audience / segment', type: 'text' },
      { key: 'goal', label: 'Goal', type: 'select', options: ['sales', 'launch hype', 'education', 'retention', 'win back', 'reviews'] },
      { key: 'campaign', label: 'Campaign', type: 'relation', relation: 'campaigns' },
      { key: 'creative', label: 'Creative', type: 'media', accept: '*/*', placeholder: 'Paste the Figma link, or upload', help: 'Paste the Figma link to the design, or upload the file (an image, PDF or export).' },
      { key: 'klaviyo_id', label: 'Klaviyo campaign ID', type: 'text', help: 'Paste it once the send is built in Klaviyo and its results appear here.' },
      { key: 'message', label: 'Key message + subject line ideas', type: 'longtext', wide: true },
    ],
    listFields: ['send_at', 'name', 'channel', 'status'],
  },
  {
    key: 'creators', section: 'marketing', label: 'Influencer & PR', singular: 'creator', titleField: 'name', statusField: 'status',
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true },
      { key: 'handle', label: 'Handle', type: 'text', placeholder: '@' },
      { key: 'platform', label: 'Platform', type: 'select', options: ['instagram', 'tiktok', 'youtube', 'press', 'other'] },
      { key: 'contact', label: 'Contact details', type: 'text', placeholder: 'Email, phone or agent' },
      { key: 'status', label: 'Status', type: 'select', options: CREATOR_STATUS },
      { key: 'audience', label: 'Audience size (followers)', type: 'number' },
      { key: 'engagement', label: 'Engagement rate (%)', type: 'number', help: 'From their insights or media kit, if they share it.' },
      { key: 'contacted_on', label: 'Contacted on', type: 'date' },
      { key: 'agreed', label: 'Agreed to send products', type: 'checkbox' },
      { key: 'products_sent', label: 'Products sent', type: 'relations', relation: 'products' },
      { key: 'gifting', label: 'Product gifted', type: 'text' },
      { key: 'delivered_on', label: 'Delivery date', type: 'date' },
      { key: 'content_link', label: 'Content link', type: 'url', placeholder: 'Their post, Reel or article' },
      { key: 'deliverables', label: 'Deliverables', type: 'text' },
      { key: 'cost', label: 'Cost', type: 'money' },
      { key: 'campaign', label: 'Campaign', type: 'relation', relation: 'campaigns' },
      { key: 'results', label: 'Results / post links', type: 'longtext', wide: true },
      { key: 'notes', label: 'Notes', type: 'longtext', wide: true },
    ],
    listFields: ['name', 'handle', 'platform', 'status', 'audience'],
  },

  // ── Products ────────────────────────────────────────────────────
  {
    key: 'products', section: 'products', label: 'Products', singular: 'product', titleField: 'name', statusField: 'status',
    dateField: 'launch_date', calendarCategory: 'product',
    fields: [
      { key: 'name', label: 'Product name', type: 'text', required: true },
      { key: 'category', label: 'Category', type: 'list', list: 'product_categories' },
      { key: 'status', label: 'Status', type: 'select', options: PRODUCT_STATUS },
      { key: 'image', label: 'Product image', type: 'image' },
      { key: 'description', label: 'Description', type: 'longtext', wide: true },
      { key: 'size', label: 'Size / volume', type: 'text' },
      { key: 'sku', label: 'SKU (match Shopify)', type: 'text' },
      { key: 'rrp', label: 'Retail price (inc VAT)', type: 'money' },
      { key: 'wholesale', label: 'Wholesale price (ex VAT)', type: 'money' },
      { key: 'unit_cost', label: 'Landed unit cost', type: 'money', help: 'Used for profitability in Finance.' },
      { key: 'manufacturer', label: 'Formulator', type: 'relation', relation: 'manufacturers' },
      { key: 'launch_date', label: 'Launch date', type: 'date' },
      { key: 'reorder_point', label: 'Reorder when stock falls to', type: 'number' },
      { key: 'shopify', label: 'Shopify link', type: 'url' },
      { key: 'docs', label: 'Drive folder', type: 'url' },
      // development
      { key: 'dev_stage', label: 'Development stage', type: 'select', options: DEV_PIPELINE, hidden: true },
      { key: 'formulation', label: 'Formulation notes', type: 'longtext', hidden: true },
      { key: 'dev_log', label: 'Development log', type: 'log', hidden: true },
      // packaging
      { key: 'packaging', label: 'Packaging specification', type: 'longtext', hidden: true },
      { key: 'pack_materials', label: 'Materials', type: 'text', hidden: true },
      { key: 'pack_dimensions', label: 'Dimensions', type: 'text', hidden: true },
      { key: 'suppliers', label: 'Packaging and other suppliers', type: 'relations', relation: 'manufacturers', hidden: true },
      { key: 'pack_drive', label: 'Packaging files (Drive link)', type: 'url', hidden: true },
      // documents
      { key: 'doc_folders', label: 'Document folders', type: 'names', hidden: true },
      // costing
      { key: 'costing', label: 'Costing scenario in use', type: 'relation', relation: 'costings', hidden: true },
    ],
    listFields: ['name', 'category', 'rrp', 'unit_cost', 'status'],
  },
  {
    key: 'manufacturers', section: 'products', label: 'Manufacturers & suppliers', singular: 'supplier', titleField: 'name',
    fields: [
      { key: 'name', label: 'Company name', type: 'text', required: true },
      { key: 'kind', label: 'Type', type: 'select', options: SUPPLIER_KINDS },
      { key: 'contact', label: 'Contact name', type: 'text' },
      { key: 'email', label: 'Email', type: 'text' },
      { key: 'phone', label: 'Phone', type: 'text' },
      { key: 'costs', label: 'Manufacturing costs', type: 'text', hidden: true },
      { key: 'moq', label: 'MOQ', type: 'text' },
      { key: 'lead', label: 'Lead time', type: 'text' },
      { key: 'terms', label: 'Payment terms', type: 'text' },
      { key: 'quotes', label: 'Quotes (Drive link)', type: 'url' },
      { key: 'docs', label: 'Documents (Drive link)', type: 'url' },
      { key: 'notes', label: 'Communication notes', type: 'longtext', wide: true },
    ],
    listFields: ['name', 'kind', 'contact', 'moq', 'lead'],
  },
  {
    key: 'compliance', section: 'products', label: 'Product documents', singular: 'document', titleField: 'name',
    statusField: 'status', dateField: 'review', calendarCategory: 'product',
    fields: [
      { key: 'name', label: 'Document name', type: 'text' },
      { key: 'folder', label: 'Folder', type: 'text' },
      { key: 'type', label: 'Kind', type: 'select', options: COMPLIANCE_TYPES, hidden: true },
      { key: 'product', label: 'Product', type: 'relation', relation: 'products', required: true },
      { key: 'status', label: 'Status', type: 'select', options: COMPLIANCE_STATUS },
      { key: 'issued', label: 'Issued', type: 'date' },
      { key: 'review', label: 'Review / expiry date', type: 'date' },
      { key: 'drive', label: 'Google Drive link', type: 'url' },
      { key: 'file', label: 'Or upload a copy', type: 'file' },
      { key: 'notes', label: 'Notes', type: 'longtext', wide: true },
    ],
    listFields: ['type', 'product', 'status', 'review'],
  },
  {
    key: 'launches', section: 'products', label: 'Launch plans', singular: 'launch', titleField: 'name',
    statusField: 'status', dateField: 'target', calendarCategory: 'launch',
    fields: [
      { key: 'name', label: 'Launch', type: 'text', required: true },
      { key: 'product', label: 'Product', type: 'relation', relation: 'products' },
      { key: 'target', label: 'Target launch date', type: 'date', required: true, help: 'Launch tasks are created in the Planner from this date. Move it and they move with it.' },
      { key: 'status', label: 'Status', type: 'select', options: ['planning', 'in production', 'ready', 'launched'] },
      { key: 'production', label: 'Production status', type: 'select', options: DEV_STAGES, hidden: true },
      { key: 'stock_arrival', label: 'Stock arrival', type: 'date' },
      { key: 'campaign', label: 'Launch campaign', type: 'relation', relation: 'campaigns' },
      { key: 'budget', label: 'Launch budget', type: 'money' },
      { key: 'notes', label: 'Notes', type: 'longtext', wide: true },
    ],
    listFields: ['name', 'product', 'target', 'status'],
  },
  {
    key: 'costings', section: 'products', label: 'Pricing scenarios', singular: 'scenario', titleField: 'name',
    fields: [
      { key: 'name', label: 'Scenario', type: 'text', required: true },
      { key: 'product', label: 'Product', type: 'relation', relation: 'products' },
      { key: 'inputs', label: 'Inputs', type: 'longtext', system: true },
    ],
    listFields: ['name', 'product'],
  },

  // ── Planner ─────────────────────────────────────────────────────
  {
    key: 'tasks', section: 'planner', label: 'Tasks', singular: 'task', titleField: 'title',
    statusField: 'status', dateField: 'due',
    fields: [
      { key: 'title', label: 'Task name', type: 'text', required: true },
      { key: 'status', label: 'Status', type: 'select', options: TASK_STATUS },
      { key: 'priority', label: 'Priority', type: 'select', options: ['urgent', 'high', 'normal', 'low'] },
      { key: 'category', label: 'Category', type: 'category' },
      { key: 'start', label: 'Start date', type: 'date' },
      { key: 'due', label: 'Due', type: 'datetime' },
      { key: 'assignee', label: 'Assigned to', type: 'user' },
      { key: 'project', label: 'Project', type: 'relation', relation: 'projects' },
      { key: 'product', label: 'Product', type: 'relation', relation: 'products' },
      { key: 'campaign', label: 'Campaign', type: 'relation', relation: 'campaigns' },
      { key: 'launch', label: 'Launch', type: 'relation', relation: 'launches', hidden: true },
      { key: 'recurrence', label: 'Repeats', type: 'select', options: [...RECURRENCE], help: 'When it’s ticked off, the next one is added.' },
      { key: 'reminder', label: 'Flag as an important reminder', type: 'checkbox' },
      { key: 'subtasks', label: 'Subtasks', type: 'checklist', wide: true },
      { key: 'description', label: 'Notes', type: 'longtext', wide: true },
      { key: 'next_id', label: 'Next repeat', type: 'text', system: true },
      { key: 'auto_from', label: 'Created by', type: 'text', system: true },
      { key: 'offset_days', label: 'Offset', type: 'number', system: true },
    ],
    listFields: ['title', 'status', 'priority', 'due', 'assignee'],
  },
  {
    key: 'projects', section: 'planner', label: 'Projects', singular: 'project', titleField: 'name', statusField: 'status',
    dateField: 'deadline', calendarCategory: 'admin',
    fields: [
      { key: 'name', label: 'Project name', type: 'text', required: true },
      { key: 'status', label: 'Status', type: 'select', options: ['planned', 'active', 'on hold', 'completed'] },
      { key: 'start', label: 'Start date', type: 'date' },
      { key: 'deadline', label: 'Deadline', type: 'date' },
      { key: 'owner', label: 'Owner', type: 'user' },
      { key: 'category', label: 'Category', type: 'category' },
      { key: 'milestones', label: 'Milestones', type: 'milestones', wide: true },
      { key: 'description', label: 'Description', type: 'longtext', wide: true },
    ],
    listFields: ['name', 'status', 'deadline', 'owner'],
  },

  // ── Finance ─────────────────────────────────────────────────────
  {
    key: 'expenses', section: 'finance', label: 'Expenses', singular: 'expense', titleField: 'name',
    fields: [
      { key: 'name', label: 'Expense', type: 'text', required: true },
      { key: 'amount', label: 'Amount (£)', type: 'money', required: true },
      { key: 'date', label: 'Date', type: 'date', required: true },
      { key: 'category', label: 'Category', type: 'select', options: EXPENSE_CATEGORIES },
      { key: 'supplier', label: 'Supplier', type: 'text' },
      { key: 'recurring', label: 'Recurring', type: 'select', options: ['one-off', 'monthly', 'yearly'] },
      { key: 'campaign', label: 'Campaign', type: 'relation', relation: 'campaigns' },
      { key: 'launch', label: 'Product launch', type: 'relation', relation: 'launches', hidden: true },
      { key: 'attachment', label: 'Receipt or invoice', type: 'file', accept: RECEIPT_TYPES.join(','), help: 'PDF, JPG or PNG, stored with the expense.' },
      { key: 'receipt', label: 'Or a link to it', type: 'url' },
      { key: 'notes', label: 'Notes', type: 'longtext', wide: true },
    ],
    listFields: ['date', 'name', 'category', 'supplier', 'amount', 'attachment'],
  },
  {
    key: 'budgets', section: 'finance', label: 'Budgets', singular: 'budget', titleField: 'name',
    fields: [
      { key: 'name', label: 'Budget', type: 'text', required: true },
      { key: 'scope', label: 'Applies to', type: 'select', options: ['whole business', 'expense category'], required: true },
      { key: 'category', label: 'Expense category', type: 'select', options: EXPENSE_CATEGORIES, help: 'Only when it applies to one category, e.g. marketing.' },
      { key: 'amount', label: 'Monthly amount (£)', type: 'money', required: true },
    ],
    listFields: ['name', 'scope', 'category', 'amount'],
  },
];

export const COLLECTION_MAP: Record<string, Collection> = Object.fromEntries(COLLECTIONS.map(c => [c.key, c]));

// ── roles + permissions ──────────────────────────────────────────
export const ROLES = ['viewer', 'contributor', 'editor', 'manager', 'admin', 'super_admin'] as const;
export type Role = typeof ROLES[number];
export const ROLE_LABEL: Record<Role, string> = {
  viewer: 'Viewer', contributor: 'Contributor', editor: 'Editor', manager: 'Manager', admin: 'Admin', super_admin: 'Super Admin',
};
export const ROLE_HELP: Record<Role, string> = {
  viewer: 'Looks only.',
  contributor: 'Adds things and edits what they added.',
  editor: 'Adds and edits anything in their sections.',
  manager: 'Editor, plus deleting.',
  admin: 'Every section, plus people, teams and the activity log.',
  super_admin: 'Everything, including permissions and integrations.',
};
export const roleLevel = (r: string) => Math.max(0, ROLES.indexOf(r as Role));

export const ACTIONS = ['view', 'create', 'edit', 'delete'] as const;
export type Action = typeof ACTIONS[number];
export type PermissionMatrix = Record<string, Record<string, Action[]>>;

const all: Action[] = ['view', 'create', 'edit', 'delete'];
const grid = (fn: (s: SectionKey) => Action[]) => Object.fromEntries(SECTIONS.map(s => [s.key, fn(s.key)]));
export const DEFAULT_PERMISSIONS: PermissionMatrix = {
  // the Inbox is each person's own Gmail, so every role can read, send and tag in it
  viewer: grid(s => s === 'inbox' ? all : s === 'finance' ? [] : ['view']),
  contributor: grid(s => s === 'inbox' ? all : s === 'finance' ? [] : ['view', 'create']),
  editor: grid(s => s === 'inbox' ? all : s === 'finance' ? ['view'] : ['view', 'create', 'edit']),
  manager: grid(() => all),
  admin: grid(() => all),
  super_admin: grid(() => all),
};

// A copy of a post or idea as a new record: same content, media, caption, pillar and details; the original is untouched.
// A copied post has no date (it waits in Unscheduled Posts) and isn't published or linked to Instagram.
const NOT_COPIED: Record<string, string[]> = { posts: ['date', 'published_at', 'permalink', 'pinned'], ideas: [] };
export function duplicateData(collection: string, data: Record<string, any>) {
  const def = COLLECTION_MAP[collection];
  const skip = NOT_COPIED[collection] || [];
  const out: Record<string, any> = {};
  for (const f of def.fields) if (!f.system && !skip.includes(f.key) && data[f.key] != null && data[f.key] !== '') out[f.key] = Array.isArray(data[f.key]) ? [...data[f.key]] : data[f.key];
  out[def.titleField] = `${data[def.titleField] || def.singular} (copy)`;
  if (collection === 'posts') out.status = ['published', 'scheduled', 'planned', 'idea'].includes(out.status) || !out.status ? 'unscheduled' : out.status;
  if (collection === 'ideas' && out.status === 'scheduled') out.status = 'new';   // the copy hasn't been made into a post yet
  return out;
}
