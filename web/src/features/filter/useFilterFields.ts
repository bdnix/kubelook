import { useDebouncedValue } from '@mantine/hooks';
import { useMemo } from 'react';
import { covers, filterField, mergeFields, type Field } from '../../lib/fields';
import { parseFilter } from '../../lib/filter/parse';
import { secretViolation } from '../../lib/filter/paths';

/** Somebody who types a field has not finished it after every key. */
const TYPING_MS = 400;

/**
 * The fields of a list with those its filter reads besides. `ready` is false until the list is asked for with the fields of
 * the filter as it is now: without them nothing could match.
 */
export function useFilterFields(
  query: string,
  kind: { group: string; kind: string },
  base: Field[],
): { fields: Field[]; ready: boolean } {
  const { group, kind: name } = kind;
  const has = base.join(' ');
  const wanted = useMemo(() => {
    const fields = has.split(' ');
    const parsed = query.trim() === '' ? undefined : parseFilter(query);
    if (!parsed?.ok || secretViolation(parsed.filter, { group, kind: name })) return has;
    const read = parsed.filter.flat().map((t) => filterField(t.path));
    return mergeFields(
      fields,
      read.filter((f) => !covers(fields, f)),
    ).join(' ');
  }, [query, has, group, name]);
  const [asked] = useDebouncedValue(wanted, TYPING_MS);
  // Without the filter's own fields there is nothing to wait for.
  const now = wanted === has ? has : asked;
  return useMemo(
    () => ({ fields: now.split(' ').filter((f) => f !== ''), ready: now === wanted }),
    [now, wanted],
  );
}
