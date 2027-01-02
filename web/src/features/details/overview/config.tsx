import { IconBox, IconChecklist, IconDatabase, IconFileText, IconGauge, IconKey } from '@tabler/icons-react';
import { useState } from 'react';
import { Meter, Panel, Tile, Tiles } from '../../../components/Dashboard';
import { get, getArray, getString } from '../../../lib/path';
import { formatBytes, parseQuantity } from '../../../lib/quantity';
import { CONFIG_MAP_USERS, podsUsingConfigMap } from '../../../lib/related';
import type { K8sObject } from '../../../state/live';
import { POD_ROWS, PodRows } from '../PodRows';
import { useKindList } from '../useDetails';
import { type Part, spaceOf } from './shared';

interface Entry {
  name: string;
  text: string;
  bytes: number;
  binary: boolean;
}

/** The keys of a ConfigMap; binary ones only with their size. */
export function entriesOf(map: K8sObject): Entry[] {
  const of = (path: string) => Object.entries((get(map, path) ?? {}) as Record<string, string>);
  return [
    ...of('data').map(([name, text]) => ({
      name,
      text,
      bytes: new TextEncoder().encode(text).length,
      binary: false,
    })),
    ...of('binaryData').map(([name, text]) => ({
      name,
      text: '',
      bytes: Math.floor((text.replace(/=+$/, '').length * 3) / 4),
      binary: true,
    })),
  ];
}

/** Longer values open on a click. */
const SHORT = 60;

export function ConfigMapView({ cluster, object, now }: Part) {
  const data = entriesOf(object);
  const isShort = (e: Entry) => e.binary || (!e.text.includes('\n') && e.text.length < SHORT);
  const [open, setOpen] = useState(data.find((e) => !isShort(e))?.name);
  const pods = useKindList(cluster, '', 'Pod', spaceOf(object), true, {
    fields: [...POD_ROWS, ...CONFIG_MAP_USERS],
  });
  const users = podsUsingConfigMap(object, pods.items);
  return (
    <>
      <Tiles>
        <Tile icon={IconKey} colour="var(--series-4)" label="Keys" value={data.length} />
        <Tile
          icon={IconFileText}
          colour="var(--series-4)"
          label="Size"
          value={formatBytes(data.reduce((s, e) => s + e.bytes, 0))}
          sub="limit 1Mi"
        />
        <Tile
          icon={IconBox}
          label="Used by"
          value={pods.status === 'error' ? '–' : users.length}
          of={users.length === 1 ? 'pod' : 'pods'}
        />
      </Tiles>
      <Panel title="Data" icon={IconFileText} flush>
        {data.length === 0 && <p className="dash-empty">It has no keys.</p>}
        <ul className="dash-rows" aria-label="Data">
          {data.map((e) => (
            <li key={e.name} className="dash-entry">
              <span className="dash-node">
                {isShort(e) ? (
                  <strong className="dash-grow">{e.name}</strong>
                ) : (
                  <button
                    type="button"
                    className="kl-link dash-grow"
                    aria-expanded={open === e.name}
                    onClick={() => setOpen(open === e.name ? undefined : e.name)}
                  >
                    {e.name}
                  </button>
                )}
                {e.binary ? (
                  <span className="kl-dim">{`binary, ${formatBytes(e.bytes)}`}</span>
                ) : isShort(e) ? (
                  <code>{e.text}</code>
                ) : (
                  <span className="kl-dim">{`${e.text.trimEnd().split('\n').length} lines`}</span>
                )}
              </span>
              {!isShort(e) && open === e.name && <pre className="dash-pre">{e.text}</pre>}
            </li>
          ))}
        </ul>
      </Panel>
      <PodRows cluster={cluster} pods={users} now={now} title="Used by" status={pods.status} />
    </>
  );
}

export function QuotaView({ object }: Part) {
  const hard = Object.keys((get(object, 'status.hard') as object | undefined) ?? {});
  const value = (side: string, k: string) =>
    String((get(object, `status.${side}`) as Record<string, string> | undefined)?.[k] ?? '0');
  const share = (k: string) => {
    const [used, most] = [parseQuantity(value('used', k)), parseQuantity(value('hard', k))];
    return most > 0 ? used / most : used > 0 ? 1 : 0;
  };
  const worst = [...hard].sort((a, b) => share(b) - share(a))[0];
  const tight = hard.filter((k) => share(k) >= 0.75).length;
  return (
    <>
      <Tiles>
        {worst && (
          <Tile
            icon={IconGauge}
            label="Closest to its limit"
            value={`${Math.round(share(worst) * 100)}%`}
            sub={worst}
            tone={share(worst) >= 0.9 ? 'error' : share(worst) >= 0.75 ? 'warning' : 'ok'}
          />
        )}
        <Tile
          icon={IconChecklist}
          label="Limits"
          value={hard.length}
          sub={`${tight} above 75%`}
          tone={tight > 0 ? 'warning' : 'ok'}
        />
      </Tiles>
      <Panel title="Used of the quota" icon={IconChecklist}>
        <div className="dash-bars">
          {hard.map((k) => (
            <div key={k}>
              <span>{k}</span>
              <Meter
                label={k}
                used={parseQuantity(value('used', k))}
                total={parseQuantity(value('hard', k))}
                text={`${value('used', k)} of ${value('hard', k)}`}
              />
            </div>
          ))}
        </div>
      </Panel>
    </>
  );
}

export function LimitRangeView({ object }: Part) {
  return getArray(object, 'spec.limits').map((l) => {
    const cols: [string, string][] = [
      ['min', 'Minimum'],
      ['defaultRequest', 'Default request'],
      ['default', 'Default limit'],
      ['max', 'Maximum'],
    ];
    const resources = [
      ...new Set(cols.flatMap(([k]) => Object.keys((get(l, k) as object | undefined) ?? {}))),
    ];
    const type = getString(l, 'type');
    return (
      <Panel
        key={type}
        title={`Per ${type === 'Container' ? 'container' : type}`}
        icon={type === 'Container' ? IconBox : IconDatabase}
        flush
      >
        <table className="dash-table">
          <thead>
            <tr>
              <th>Resource</th>
              {cols.map(([k, t]) => (
                <th key={k}>{t}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {resources.map((r) => (
              <tr key={r}>
                <td>
                  <strong>{r}</strong>
                </td>
                {cols.map(([k]) => (
                  <td key={k}>{getString(l, `${k}.${r}`) || <span className="kl-dim">–</span>}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    );
  });
}
