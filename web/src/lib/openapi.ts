type Schemas = Record<
  string,
  { 'x-kubernetes-group-version-kind'?: { group?: string; version?: string; kind?: string }[] }
>;

/** The `$ref` of the schema of a kind inside an OpenAPI v3 document, or `undefined` when it has none. */
export function findSchemaRef(
  doc: unknown,
  group: string,
  version: string,
  kind: string,
): string | undefined {
  const schemas = (doc as { components?: { schemas?: Schemas } } | null)?.components?.schemas;
  if (!schemas) return undefined;
  const g = group === 'core' ? '' : group;
  for (const [name, schema] of Object.entries(schemas)) {
    const hit = schema['x-kubernetes-group-version-kind']?.some(
      (x) => (x.group ?? '') === g && x.version === version && x.kind === kind,
    );
    if (hit) return `#/components/schemas/${name}`;
  }
  return undefined;
}

/** The API server writes an unset time as null (`creationTimestamp: null` in a pod template) and reads it back so. */
const TIMES = ['io.k8s.apimachinery.pkg.apis.meta.v1.Time', 'io.k8s.apimachinery.pkg.apis.meta.v1.MicroTime'];

/** The JSON schema of the kind at `ref` in an OpenAPI v3 document, for the YAML editor. */
export function editorSchema(doc: unknown, ref: string): object {
  const { components, ...rest } = doc as { components?: { schemas?: Record<string, object> } };
  const schemas = { ...components?.schemas };
  for (const name of TIMES) {
    if (schemas[name]) schemas[name] = { ...schemas[name], type: ['string', 'null'] };
  }
  // Not a top-level $ref: the YAML language server moves what stands beside a $ref away, here the `components` the
  // reference points into, and then cannot resolve it.
  return { ...rest, components: { ...components, schemas }, allOf: [{ $ref: ref }] };
}
