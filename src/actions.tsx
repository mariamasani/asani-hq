import { createContext, useContext, useState, type ReactNode } from 'react';
import { OpenRecord, RecordDrawer } from './records';
import { EventDrawer } from './calendar';

// App-wide "open this record" / "create one of these" so search, notifications,
// quick actions and every page share the same drawer.
type Ctx = {
  open: (collection: string, id: string) => void;
  create: (collection: string, defaults?: Record<string, any>) => void;
  newEvent: (day?: string, hour?: number) => void;
  version: number;              // bumps after any save so pages can refresh
  bump: () => void;
};
const C = createContext<Ctx | null>(null);
export const useActions = () => useContext(C)!;

export function ActionsProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<{ collection: string; id: string } | null>(null);
  const [creating, setCreating] = useState<{ collection: string; defaults?: any } | null>(null);
  const [event, setEvent] = useState<{ day: string; hour?: number } | null>(null);
  const [version, setVersion] = useState(0);
  const bump = () => setVersion(v => v + 1);
  const today = new Date().toISOString().slice(0, 10);
  return <C.Provider value={{ open: (collection, id) => setTarget({ collection, id }), create: (collection, defaults) => setCreating({ collection, defaults }),
    newEvent: (day, hour) => setEvent({ day: day || today, hour }), version, bump }}>
    {children}
    <OpenRecord target={target} onClose={() => setTarget(null)} onSaved={bump} />
    {creating && <RecordDrawer collection={creating.collection} defaults={creating.defaults} onClose={() => setCreating(null)} onSaved={bump} />}
    {event && <EventDrawer initial={event} onClose={() => setEvent(null)} onDone={bump} />}
  </C.Provider>;
}
