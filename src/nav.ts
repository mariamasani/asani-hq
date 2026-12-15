// Each section's sub-pages. The sidebar shows them under the open section, and the
// page shows the one named in ?tab= (the first one when there's none).
import { useSearchParams } from 'react-router-dom';

export type SubPage = { key: string; label: string };

export const SUBPAGES: Record<string, SubPage[]> = {
  marketing: [
    { key: 'content', label: 'Social content' }, { key: 'ideas', label: 'Ideas' }, { key: 'campaigns', label: 'Campaigns' },
    { key: 'email', label: 'Email & SMS' }, { key: 'creators', label: 'Influencer & PR' }, { key: 'library', label: 'Brand library' },
  ],
  commerce: [{ key: 'sales', label: 'Sales' }, { key: 'orders', label: 'Orders' }, { key: 'products', label: 'Product performance' }, { key: 'inventory', label: 'Inventory' }],
  products: [
    { key: 'products', label: 'Products' }, { key: 'development', label: 'Development' }, { key: 'compliance', label: 'Compliance' },
    { key: 'launches', label: 'Launches' }, { key: 'costing', label: 'Costing' }, { key: 'manufacturers', label: 'Manufacturers' },
  ],
  planner: [{ key: 'today', label: 'Today' }, { key: 'calendar', label: 'Calendar' }, { key: 'tasks', label: 'Tasks' }, { key: 'projects', label: 'Projects' }],
  finance: [{ key: 'overview', label: 'Overview' }, { key: 'expenses', label: 'Expenses' }, { key: 'budgets', label: 'Budgets' }],
};

// old links that now live elsewhere
const MOVED: Record<string, Record<string, string>> = { marketing: { grid: 'content' } };

export function settingsPages(perms: { manageUsers: boolean; superAdmin: boolean }): SubPage[] {
  return [{ key: 'profile', label: 'Profile' },
    ...(perms.manageUsers ? [{ key: 'people', label: 'People' }, { key: 'teams', label: 'Teams' }, { key: 'permissions', label: 'Roles & permissions' },
      { key: 'activity', label: 'Activity log' }, { key: 'integrations', label: 'Integrations' }, { key: 'workspace', label: 'Workspace' }] : []),
    ...(perms.superAdmin ? [{ key: 'brand', label: 'Brand' }] : [])];
}

export function currentTab(section: string, raw: string | null, pages: SubPage[] = SUBPAGES[section] || []) {
  const t = raw && (MOVED[section]?.[raw] || raw);
  return pages.some(p => p.key === t) ? t! : pages[0]?.key;
}

export function useTab(section: string, pages?: SubPage[]) {
  const [params] = useSearchParams();
  return currentTab(section, params.get('tab'), pages);
}
