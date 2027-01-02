import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { annotationField, covers, filterField, mergeFields, selectFields } from './fields';

interface Case {
  name: string;
  fields: string[];
  object: Record<string, unknown>;
  want: Record<string, unknown>;
}
// the server is checked against the same file
const cases = JSON.parse(readFileSync('../internal/watch/testdata/fields.json', 'utf8')) as Case[];

describe('selectFields', () => {
  it.each(cases)('$name', ({ fields, object, want }) => {
    expect(selectFields(object, fields)).toEqual(want);
  });
});

describe('fields', () => {
  it('knows what a set of them contains', () => {
    const fields = ['metadata.labels', 'spec.containers.image', 'data#'];
    for (const path of ['metadata.name', 'metadata.labels', 'metadata.labels.app', 'spec.containers.image'])
      expect(covers(fields, path), path).toBe(true);
    for (const path of ['metadata', 'metadata.labelsX', 'spec.containers', 'data', 'data.key'])
      expect(covers(fields, path), path).toBe(false);
  });

  it('reads the field of a filter path', () => {
    expect(filterField('spec.containers[*].image')).toBe('spec.containers.image');
    expect(filterField('spec.args[0]')).toBe('spec.args');
  });

  it('merges sets, and escapes the dots of a key', () => {
    expect(mergeFields(['b', 'a'], undefined, ['a'])).toEqual(['a', 'b']);
    expect(annotationField('example.com/a')).toBe('metadata.annotations.example\\.com/a');
  });
});
