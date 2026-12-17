import { createContext, useContext, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { OpenRecord, RecordDrawer } from './records';
import type { CalItem } from './calendar';
import { EventEditor, EventPanel } from './events';
import { NewProduct } from './pages/Products';

// App-wide "open this record" / "create one of these" so search, notifications,
// quick actions and every page share the same drawer. Calendar items open in Aṣani HQ too:
// a Google event in its own panel, a milestone on its project's page, everything else in its drawer.
type Ctx = {
  open: (collection: string, id: string) => void;
  create: (collection: string, defaults?: Record<string, any>) => void;
  newEvent: (day?: string, hour?: number, minute?: number) => void;
  openItem: (i: CalItem) => void;
  editEvent: (i: CalItem) => void;
  openEventId: string | null;      // the Google event open in the side panel, so the calendar can mark it
  version: number;                  // bumps after any save so pages can refresh
  bump: () => void;
};
const C = createContext<Ctx | null>(null);
export const useActions = () => useContext(C)!;

export function ActionsProvider({ children }: { children: ReactNode }) {
  const nav = useNavigate();
  const [target, setTarget] = useState<{ collection: string; id: string } | null>(null);
  const [creating, setCreating] = useState<{ collection: string; defaults?: any } | null>(null);
  const [composer, setComposer] = useState<{ at?: { day: string; hour?: number; minute?: number }; event?: CalItem } | null>(null);
  const [panel, setPanel] = useState<CalItem | null>(null);
  const [version, setVersion] = useState(0);
  const bump = () => setVersion(v => v + 1);
  const today = new Date().toISOString().slice(0, 10);
  // products and suppliers have pages of their own; everything else opens in the drawer
  const open = (collection: string, id: string) => collection === 'products' ? nav(`/products/products/${id}`)
    : collection === 'manufacturers' ? nav(`/products/manufacturers/${id}`) : setTarget({ collection, id });
  const openItem = (i: CalItem) => {
    if (i.source === 'google') return setPanel(i);
    if (i.collection === 'projects') return nav(`/planner/projects/${i.record || i.id}`);
    open(i.collection, i.id);
  };
  return <C.Provider value={{ open, create: (collection, defaults) => setCreating({ collection, defaults }),
    newEvent: (day, hour, minute) => setComposer({ at: { day: day || today, hour, minute } }), openItem, editEvent: i => { setPanel(null); setComposer({ event: i }); },
    openEventId: panel ? `google:${panel.id}` : null, version, bump }}>
    {children}
    <OpenRecord target={target} onClose={() => setTarget(null)} onSaved={bump} />
    {creating?.collection === 'products' && <NewProduct defaults={creating.defaults} onClose={() => setCreating(null)} onSaved={bump} />}
    {creating && creating.collection !== 'products' && <RecordDrawer collection={creating.collection} defaults={creating.defaults} onClose={() => setCreating(null)} onSaved={bump} />}
    {panel && <EventPanel key={panel.id} item={panel} onClose={() => setPanel(null)} onChanged={bump} onEdit={i => { setPanel(null); setComposer({ event: i }); }} />}
    {composer && <EventEditor event={composer.event} at={composer.at} onClose={() => setComposer(null)} onSaved={e => { bump(); if (composer.event) setPanel(e); }} />}
  </C.Provider>;
}
