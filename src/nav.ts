// Each section's sub-pages. /section/<key> opens one; the bare /section address goes to the first page
// (sections have no landing page: in the sidebar a section only opens and closes its menu).
// Settings keeps its pages as tabs inside the page (?tab=).
import { useParams, useSearchParams } from 'react-router-dom';

export type SubPage = { key: string; label: string; about?: string };

export const SUBPAGES: Record<string, SubPage[]> = {
  marketing: [
    { key: 'content', label: 'Content Studio', about: 'Instagram at a glance, the content calendar with its feed preview, the ideas library and reports.' },
    { key: 'campaigns', label: 'Campaigns', about: 'Each campaign’s posts, sends, creators, spend and tasks together.' },
    { key: 'email', label: 'Email & SMS', about: 'Klaviyo performance and the send plan.' },
    { key: 'creators', label: 'Influencer & PR', about: 'Who you’ve contacted, what you sent and what they posted.' },
    { key: 'library', label: 'Brand Library', about: 'Brand documents, logos, fonts, photography and creative assets.' },
  ],
  commerce: [
    { key: 'sales', label: 'Sales', about: 'Revenue, live orders and trends from Shopify.' },
    { key: 'products', label: 'Product Performance', about: 'Bestsellers, revenue and units by product, and how they compare.' },
    { key: 'inventory', label: 'Inventory', about: 'Stock levels and what needs reordering.' },
  ],
  products: [
    { key: 'products', label: 'Products', about: 'Every product, from concept to live.' },
    { key: 'development', label: 'Development', about: 'Formulation and samples, stage by stage.' },
    { key: 'compliance', label: 'Compliance', about: 'Safety assessments, PIFs and other documents.' },
    { key: 'launches', label: 'Launches', about: 'Launch dates and the tasks that lead up to them.' },
    { key: 'costing', label: 'Costing', about: 'Unit costs and margins.' },
    { key: 'manufacturers', label: 'Manufacturers', about: 'Contacts, MOQs, lead times and quotes.' },
  ],
  planner: [
    { key: 'calendar', label: 'Calendar', about: 'Meetings, tasks, milestones, content and launches in one place, with today alongside.' },
    { key: 'tasks', label: 'Tasks', about: 'Tasks by when they’re due, with subtasks, repeats and a board.' },
    { key: 'projects', label: 'Projects', about: 'Projects with their tasks, milestones, deadline and progress.' },
  ],
  finance: [
    { key: 'overview', label: 'Overview', about: 'Spending against budget.' },
    { key: 'expenses', label: 'Expenses', about: 'Spending as it happens.' },
    { key: 'budgets', label: 'Budgets', about: 'Monthly budgets by category.' },
  ],
};

// old links that now live elsewhere: the page, and the tab inside it
const MOVED: Record<string, Record<string, { to: string; tab?: string }>> = {
  marketing: { grid: { to: 'content', tab: 'calendar' }, ideas: { to: 'content', tab: 'ideas' } },
  // orders are managed in Shopify; the Sales page shows the latest ones with a link there
  commerce: { orders: { to: 'sales' } },
  // Today now sits inside the calendar
  planner: { today: { to: 'calendar' } },
};

export function settingsPages(perms: { manageUsers: boolean; superAdmin: boolean }): SubPage[] {
  return [{ key: 'profile', label: 'Profile' },
    ...(perms.manageUsers ? [{ key: 'people', label: 'People' }, { key: 'teams', label: 'Teams' }, { key: 'permissions', label: 'Roles & permissions' },
      { key: 'activity', label: 'Activity log' }, { key: 'integrations', label: 'Integrations' }, { key: 'workspace', label: 'Workspace' }] : []),
    ...(perms.superAdmin ? [{ key: 'brand', label: 'Brand' }] : [])];
}

// the sub-page a section URL names, or null for the section overview
export function subPage(section: string, raw: string | null | undefined, pages: SubPage[] = SUBPAGES[section] || []): SubPage | null {
  const t = raw && (MOVED[section]?.[raw]?.to || raw);
  return pages.find(p => p.key === t) || null;
}

// a section's first page: where its bare address and unknown pages lead
export function firstPage(section: string): string {
  const p = SUBPAGES[section]?.[0];
  return p ? `/${section}/${p.key}` : '/';
}

// the section a path belongs to, if it has a menu
export function sectionOf(pathname: string): string | null {
  const k = pathname.split('/')[1];
  return k && SUBPAGES[k] ? k : null;
}

// where an old ?tab= link, a moved page or a bare section address should go now, if anywhere
export function redirectFor(section: string, sub: string | undefined, tab: string | null): string | null {
  const want = sub || tab;
  if (!want) return firstPage(section);
  const p = subPage(section, want);
  const moved = MOVED[section]?.[want];
  const to = p && `/${section}/${p.key}` + (moved?.tab ? `?tab=${moved.tab}` : '');
  if (tab && !sub) return to || firstPage(section);
  if (p && p.key !== sub) return to;
  return p ? null : firstPage(section);
}

export function useSub(section: string) {
  return subPage(section, useParams().sub);
}

export function useSettingsTab(pages: SubPage[]) {
  const [params, setParams] = useSearchParams();
  const t = params.get('tab');
  return [pages.some(p => p.key === t) ? t! : pages[0].key, (k: string) => setParams({ tab: k })] as const;
}
