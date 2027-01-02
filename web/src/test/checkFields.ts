import { expect } from 'vitest';
import { listFields } from '../kinds/columns';
import { knownKinds } from '../kinds/registry';
import type { Column, KindDescriptor } from '../kinds/types';
import { selectFields } from '../lib/fields';

const seen = new Set<Column | KindDescriptor>();

/**
 * Makes every column and the status of a kind compute twice, from the object and from what the server would send of it,
 * and fail the test unless both say the same: a field is missing from `fields` then.
 */
export function checkFields(kind: KindDescriptor): KindDescriptor {
  for (const column of kind.columns) {
    if (seen.has(column)) continue;
    seen.add(column);
    const value = column.value;
    column.value = (o, now) => {
      const whole = value(o, now);
      const sent = selectFields(o, ['metadata.name', ...column.fields]);
      expect(value(sent, now), `${kind.kind}: the fields of the column ${column.id}`).toBe(whole);
      return whole;
    };
  }
  const status = kind.status;
  if (status && !seen.has(kind)) {
    seen.add(kind);
    kind.status = (o) => {
      const whole = status(o);
      expect(status(selectFields(o, listFields(kind))), `${kind.kind}: the fields of its status`).toEqual(
        whole,
      );
      return whole;
    };
  }
  return kind;
}

// Importing this file checks the kinds of the console.
knownKinds().forEach(checkFields);
