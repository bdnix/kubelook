import {
  IconArrowRight,
  IconArrowsLeftRight,
  IconBox,
  IconHeartbeat,
  IconLock,
  IconRoute,
  IconShieldLock,
  IconWorld,
} from '@tabler/icons-react';
import { Panel, Pill, Tile, Tiles } from '../../../components/Dashboard';
import { get, getArray, getNumber, getString } from '../../../lib/path';
import { INGRESS_SERVICES, podsForService, podsOfWorkload, servicesOfIngress } from '../../../lib/related';
import { type LabelSelector, selectorText } from '../../../lib/selectors';
import type { K8sObject } from '../../../state/live';
import { POD_ROWS, PodRows, podStatusOf } from '../PodRows';
import { useKindList } from '../useDetails';
import { Chip, Facts, type Part, Ref, Text, nameOf, spaceOf } from './shared';

export function ServiceView({ cluster, object, now, pods }: Part & { pods: K8sObject[] }) {
  const name = nameOf(object);
  const namespace = spaceOf(object);
  const type = getString(object, 'spec.type') || 'ClusterIP';
  const chooses = Object.keys((get(object, 'spec.selector') ?? {}) as object).length > 0;
  const mine = podsForService(object, pods);
  const up = mine.filter((p) => podStatusOf(p).severity === 'ok').length;
  const ingresses = useKindList(cluster, 'networking.k8s.io', 'Ingress', namespace, true, {
    fields: INGRESS_SERVICES,
  });
  const routes = ingresses.items.filter((i) => servicesOfIngress(i).includes(name));
  const outside = getArray(object, 'status.loadBalancer.ingress').map(
    (i) => getString(i, 'hostname') || getString(i, 'ip'),
  );
  const ip = getString(object, 'spec.clusterIP');
  return (
    <>
      <Tiles>
        {chooses && (
          <Tile
            icon={IconHeartbeat}
            label="Ready pods"
            value={up}
            of={`of ${mine.length}`}
            tone={up === 0 ? 'error' : up < mine.length ? 'warning' : 'ok'}
            sub={up === 0 ? 'nothing answers' : 'behind this Service'}
          />
        )}
        <Tile
          icon={IconArrowsLeftRight}
          colour="var(--series-7)"
          label="Type"
          value={<Text>{type}</Text>}
          sub={
            type === 'ExternalName' ? getString(object, 'spec.externalName') : ip === 'None' ? 'headless' : ip
          }
        />
        <Tile
          icon={IconWorld}
          colour="var(--series-7)"
          label="Ingresses"
          value={ingresses.status === 'error' ? '–' : routes.length}
          sub={
            ingresses.status === 'error'
              ? 'you may not list them'
              : routes.map(nameOf).join(', ') || (outside.length > 0 ? 'has its own address' : 'none')
          }
        />
      </Tiles>
      <Panel title="How it is reached" icon={IconRoute} flush>
        <ul className="dash-rows" aria-label="Ports">
          {outside.map((a) => (
            <li key={a}>
              <span className="dash-flow">
                <IconWorld size={15} aria-hidden />
                <code>{a}</code>
                <span className="kl-dim">from outside</span>
              </span>
            </li>
          ))}
          {getArray(object, 'spec.ports').map((p) => (
            <li key={`${getNumber(p, 'port')}/${getString(p, 'protocol')}`}>
              <span className="dash-flow">
                <code>{`${name}.${namespace}.svc`}</code>
                <Chip hue="var(--series-7)">{`:${getNumber(p, 'port')}`}</Chip>
                <IconArrowRight size={15} aria-label="to" />
                <Chip hue="var(--series-1)">{`pod :${String(get(p, 'targetPort') ?? getNumber(p, 'port'))}`}</Chip>
                <span className="kl-dim">
                  {[
                    getString(p, 'protocol') || 'TCP',
                    getString(p, 'name'),
                    getNumber(p, 'nodePort') > 0 && `node port ${getNumber(p, 'nodePort')}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
            </li>
          ))}
          {routes.map((i) => (
            <li key={nameOf(i)}>
              <span className="dash-flow">
                <Ref
                  cluster={cluster}
                  group="networking.k8s.io"
                  kind="Ingress"
                  name={nameOf(i)}
                  namespace={namespace}
                />
                <span className="kl-dim">Ingress</span>
              </span>
            </li>
          ))}
        </ul>
      </Panel>
      {chooses ? (
        <PodRows cluster={cluster} pods={mine} now={now} />
      ) : (
        type !== 'ExternalName' && (
          <p className="kl-dim">It has no selector: its addresses are set by hand or by a controller.</p>
        )
      )}
    </>
  );
}

export function IngressView({ cluster, object }: Part) {
  const rules = getArray(object, 'spec.rules');
  const hosts = [...new Set(rules.map((r) => getString(r, 'host')))];
  const paths = [
    ...rules.flatMap((r) =>
      getArray(r, 'http.paths').map((p) => ({
        host: getString(r, 'host'),
        path: getString(p, 'path') || '/',
        backend: get(p, 'backend'),
      })),
    ),
    ...(get(object, 'spec.defaultBackend')
      ? [{ host: '', path: 'everything else', backend: get(object, 'spec.defaultBackend') }]
      : []),
  ];
  const tls = getArray(object, 'spec.tls');
  // A certificate without hosts is for all of them, and one for *.example.com covers a name in front.
  const secured = (host: string) =>
    tls.some((t) => {
      const named = getArray(t, 'hosts');
      return named.length === 0 || named.includes(host) || named.includes(host.replace(/^[^.]+/, '*'));
    });
  const safe = hosts.filter(secured).length;
  const address = getArray(object, 'status.loadBalancer.ingress').map(
    (i) => getString(i, 'hostname') || getString(i, 'ip'),
  )[0];
  return (
    <>
      <Tiles>
        <Tile
          icon={IconWorld}
          colour="var(--series-7)"
          label="Hosts"
          value={hosts.length}
          sub={hosts.map((h) => h || 'any').join(', ')}
        />
        <Tile
          icon={IconLock}
          label="HTTPS"
          value={safe}
          of={`of ${hosts.length}`}
          tone={safe === hosts.length ? 'ok' : 'warning'}
        />
        <Tile
          icon={IconArrowsLeftRight}
          colour="var(--series-7)"
          label="Class"
          value={<Text>{getString(object, 'spec.ingressClassName') || 'default'}</Text>}
        />
      </Tiles>
      <Panel title="Routes" icon={IconRoute} flush>
        {paths.length === 0 && <p className="dash-empty">It has no routes.</p>}
        <ul className="dash-rows" aria-label="Routes">
          {paths.map(({ host, path, backend }, i) => {
            const service = getString(backend, 'service.name');
            const port = get(backend, 'service.port.name') ?? get(backend, 'service.port.number');
            return (
              <li key={`${host}${path}${i}`}>
                <span className="dash-flow">
                  {secured(host) && <IconLock size={15} role="img" aria-label="HTTPS" />}
                  <strong>{path.startsWith('/') ? `${host || '*'}${path}` : path}</strong>
                  <IconArrowRight size={15} aria-hidden />
                  {service ? (
                    <Ref cluster={cluster} kind="Service" name={service} namespace={spaceOf(object)} />
                  ) : (
                    <span className="kl-dim">{getString(backend, 'resource.name') || 'no service'}</span>
                  )}
                  {port !== undefined && <Chip>{`:${String(port)}`}</Chip>}
                </span>
              </li>
            );
          })}
        </ul>
      </Panel>
      <Panel title="Address and certificates" icon={IconLock}>
        <Facts
          items={[
            ['Address', address || 'Not assigned yet'],
            [
              'Certificates',
              tls.length > 0 &&
                tls
                  .filter((t) => getString(t, 'secretName') !== '')
                  .map((t) => (
                    <Ref
                      key={getString(t, 'secretName')}
                      cluster={cluster}
                      kind="Secret"
                      name={getString(t, 'secretName')}
                      namespace={spaceOf(object)}
                    />
                  )),
            ],
          ]}
        />
      </Panel>
    </>
  );
}

export function EndpointsView({ cluster, object }: Part) {
  const rows = getArray(object, 'subsets').flatMap((s) => [
    ...getArray(s, 'addresses').map((a) => ({ a, up: true })),
    ...getArray(s, 'notReadyAddresses').map((a) => ({ a, up: false })),
  ]);
  const ports = getArray(object, 'subsets')
    .flatMap((s) => getArray(s, 'ports'))
    .map((p) => `:${String(get(p, 'port'))}`);
  const up = rows.filter((r) => r.up).length;
  return (
    <>
      <Tiles>
        <Tile
          icon={IconHeartbeat}
          label="Ready addresses"
          value={up}
          of={`of ${rows.length}`}
          tone={up === 0 ? 'error' : up < rows.length ? 'warning' : 'ok'}
        />
        <Tile
          icon={IconArrowsLeftRight}
          colour="var(--series-7)"
          label="Port"
          value={ports.join(', ') || '–'}
        />
      </Tiles>
      {rows.length > 0 && (
        <Panel title="Addresses" icon={IconArrowsLeftRight} flush>
          <table className="dash-table">
            <thead>
              <tr>
                <th>Address</th>
                <th>Status</th>
                <th>Pod</th>
                <th>Node</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ a, up: ok }) => (
                <tr key={getString(a, 'ip')}>
                  <td>
                    <code>{getString(a, 'ip')}</code>
                  </td>
                  <td>
                    <Pill
                      status={
                        ok ? { text: 'Ready', severity: 'ok' } : { text: 'Not ready', severity: 'error' }
                      }
                    />
                  </td>
                  <td>
                    <Ref
                      cluster={cluster}
                      kind="Pod"
                      name={getString(a, 'targetRef.name')}
                      namespace={spaceOf(object)}
                    />
                  </td>
                  <td>
                    <Ref cluster={cluster} kind="Node" name={getString(a, 'nodeName')} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}
    </>
  );
}

type Selector = LabelSelector | undefined;
/** `app.kubernetes.io/name=web` reads better as its value; anything else is written out. */
export const short = (s: string) =>
  /^(?:app|app\.kubernetes\.io\/name|kubernetes\.io\/metadata\.name)=([^,]+)$/.exec(s)?.[1] ?? s;

/** One side of a rule in words. */
export function peerText(p: unknown): string {
  const block = getString(p, 'ipBlock.cidr');
  if (block) {
    const except = getArray(p, 'ipBlock.except');
    return `addresses in ${block}${except.length > 0 ? ` except ${except.join(', ')}` : ''}`;
  }
  const [pod, space] = [get(p, 'podSelector') as Selector, get(p, 'namespaceSelector') as Selector];
  const pods = selectorText(pod);
  const spaces = selectorText(space);
  return [
    pods ? `pods “${short(pods)}”` : 'every pod',
    space === undefined
      ? 'of this namespace'
      : spaces
        ? `in namespaces “${short(spaces)}”`
        : 'in every namespace',
  ].join(' ');
}

const portText = (p: unknown) => {
  const [port, end] = [get(p, 'port'), get(p, 'endPort')];
  const protocol = getString(p, 'protocol') || 'TCP';
  if (port === undefined) return protocol;
  return `${protocol} :${String(port)}${end === undefined ? '' : `–${String(end)}`}`;
};

export function PolicySide({
  title,
  rules,
  ends,
  none,
}: {
  title: string;
  rules: unknown[];
  ends: 'from' | 'to';
  none: string;
}) {
  return (
    <Panel title={title} icon={IconArrowsLeftRight} flush>
      <ul className="dash-rows" aria-label={title}>
        {rules.length === 0 && (
          <li>
            <Pill status={{ text: 'Nothing', severity: 'error' }} />
            <span className="dash-grow">{none}</span>
          </li>
        )}
        {rules.map((r, i) => (
          <li key={i}>
            <Pill status={{ text: 'Allowed', severity: 'ok' }} />
            <span className="dash-grow">{getArray(r, ends).map(peerText).join(', ') || 'anyone'}</span>
            {getArray(r, 'ports').length === 0 && <Chip>any port</Chip>}
            {getArray(r, 'ports').map((p) => (
              <Chip key={portText(p)} hue="var(--series-7)">
                {portText(p)}
              </Chip>
            ))}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function PolicyView({ cluster, object, now }: Part) {
  const selector = (get(object, 'spec.podSelector') ?? {}) as LabelSelector;
  const chosen = selectorText(selector);
  const given = getArray(object, 'spec.policyTypes');
  // Kubernetes fills these in; without them the rules decide.
  const types =
    given.length > 0 ? given : ['Ingress', ...(getArray(object, 'spec.egress').length > 0 ? ['Egress'] : [])];
  const pods = useKindList(cluster, '', 'Pod', spaceOf(object), true, { fields: POD_ROWS });
  const mine = podsOfWorkload({ metadata: object.metadata, spec: { selector } }, pods.items);
  return (
    <>
      <Tiles>
        <Tile
          icon={IconBox}
          label="Applies to"
          value={pods.status === 'error' ? '–' : mine.length}
          of={mine.length === 1 ? 'pod' : 'pods'}
          sub={chosen || 'every pod of the namespace'}
        />
        <Tile
          icon={IconShieldLock}
          colour="var(--series-7)"
          label="Controls"
          value={<Text>{types.map((t) => (t === 'Ingress' ? 'incoming' : 'outgoing')).join(' and ')}</Text>}
          sub="traffic"
        />
      </Tiles>
      {types.includes('Ingress') && (
        <PolicySide
          title="Allowed in"
          rules={getArray(object, 'spec.ingress')}
          ends="from"
          none="Traffic to these pods is blocked, unless another policy allows it."
        />
      )}
      {types.includes('Egress') && (
        <PolicySide
          title="Allowed out"
          rules={getArray(object, 'spec.egress')}
          ends="to"
          none="Traffic from these pods is blocked, unless another policy allows it."
        />
      )}
      <PodRows cluster={cluster} pods={mine} now={now} title="Pods it applies to" status={pods.status} />
    </>
  );
}
