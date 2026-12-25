import { describe, expect, it } from 'vitest';
import { createLayoutStore } from './layout';

function memory(initial?: string) {
  let value = initial ?? null;
  return { getItem: () => value, setItem: (_k: string, v: string) => void (value = v), read: () => value };
}

describe('layout store', () => {
  it('starts with everything shown', () => {
    const s = createLayoutStore({ storage: memory() }).getState();
    expect(s.railCollapsed).toBe(false);
    expect(s.sidebarHidden).toBe(false);
    expect(s.dockCollapsed).toBe(false);
    expect(s.closedSections).toEqual([]);
    expect(s.drawerWidth).toBeUndefined();
  });

  it('keeps changes for the next visit', () => {
    const storage = memory();
    const store = createLayoutStore({ storage });
    store.getState().change({ railCollapsed: true, drawerWidth: 700 });
    store.getState().toggleSection('Network');
    const again = createLayoutStore({ storage }).getState();
    expect(again).toMatchObject({ railCollapsed: true, drawerWidth: 700, closedSections: ['Network'] });
    store.getState().toggleSection('Network');
    expect(createLayoutStore({ storage }).getState().closedSections).toEqual([]);
  });

  it.each(['not json', 'null', '[]', '{"railCollapsed":"yes","drawerWidth":"wide","closedSections":[1]}'])(
    'ignores saved values it cannot read: %s',
    (saved) => {
      const s = createLayoutStore({ storage: memory(saved) }).getState();
      expect(s).toMatchObject({ railCollapsed: false, closedSections: [] });
      expect(s.drawerWidth).toBeUndefined();
    },
  );

  it('still works when the browser blocks storage', () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    const store = createLayoutStore({ storage: { getItem: blocked, setItem: blocked } });
    store.getState().change({ dockCollapsed: true });
    expect(store.getState().dockCollapsed).toBe(true);
  });
});
