import '../test/checkFields';
import { describe, expect, it } from 'vitest';
import { objects, served } from '../demo/data';
import { selectFields } from '../lib/fields';
import { listFields } from './columns';
import { crdDescriptor } from './generic';
import { getKind, knownKinds } from './registry';

describe('the fields of the lists', () => {
  it('are enough for every column and status of the objects of the demo', () => {
    const now = Date.now();
    let seen = 0;
    for (const s of served) {
      const kind = getKind(s.group, s.kind);
      for (const o of objects[s.resource] ?? []) {
        for (const c of kind.columns) c.value(o, now); // checkFields compares
        kind.status?.(o);
        seen++;
      }
    }
    expect(seen).toBeGreaterThan(50);
  });

  it('name something for every kind: nothing would mean whole objects', () => {
    for (const kind of [...knownKinds(), getKind('example.com', 'Widget'), crdDescriptor(undefined, 'v1')])
      expect(listFields(kind), kind.kind).not.toHaveLength(0);
  });

  it('leave out the values of ConfigMaps', () => {
    const map = { metadata: { name: 'm' }, data: { a: 'long', b: 'text' } };
    expect(selectFields(map, listFields(getKind('', 'ConfigMap')))).toEqual({
      metadata: { name: 'm' },
      data: { a: null, b: null },
    });
  });

  it('read the printer columns of a custom kind', () => {
    const columns = [
      { name: 'State', jsonPath: '.status.conditions[?(@.type=="Ready")].status' },
      { name: 'Owner', jsonPath: ".metadata.annotations['example\\.com/owner']" },
      { name: 'Wrong', jsonPath: '???' },
    ];
    const spec = { versions: [{ name: 'v1', additionalPrinterColumns: columns }] };
    expect(listFields(crdDescriptor({ spec }, 'v1'))).toEqual([
      'metadata.annotations.example\\.com/owner',
      'metadata.name',
      'status.conditions',
    ]);
  });
});
