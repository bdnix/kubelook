import {
  IconArrowRight,
  IconArrowsLeftRight,
  IconBox,
  IconCalendarClock,
  IconCheck,
  IconChecklist,
  IconClock,
  IconCpu,
  IconDatabase,
  IconDeviceSdCard,
  IconFileText,
  IconGauge,
  IconHeartbeat,
  IconInfoCircle,
  IconKey,
  IconListDetails,
  IconLock,
  IconPhoto,
  IconRefresh,
  IconRoute,
  IconScale,
  IconServer,
  IconShieldLock,
  IconStack2,
  IconTag,
  IconUsers,
  IconVersions,
  IconWorld,
} from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { OverviewTab as TodaysTab, PodProblem } from '../../features/details/OverviewTab';
import { OwnerChain } from '../../features/details/OwnerChain';
import { useKindItems } from '../../features/details/useDetails';
import { memoryText } from '../../features/metrics/columns';
import { usePodMetrics } from '../../features/metrics/useMetrics';
import { labelString } from '../../kinds/columns';
import { findFluxKind } from '../../kinds/flux';
import { getKind, isKnownKind } from '../../kinds/registry';
import type { Severity, Status } from '../../kinds/types';
import { formatAge } from '../../lib/age';
import type { ChainLink } from '../../lib/owners';
import { get, getArray, getNumber, getString } from '../../lib/path';
import { resourcePath } from '../../lib/paths';
import { formatBytes, parseQuantity } from '../../lib/quantity';
import { childrenOf, podsForService, podsMountingClaim, podsOfWorkload } from '../../lib/related';
import type { K8sObject } from '../../state/live';
import { inWords, nextRun } from './cron';
import { kindLook, SEVERITY } from './icons';
import { cores, UsageChart } from './MetricsPanel';
import {
  ConditionList,
  KindBadge,
  Meter,
  Panel,
  Pill,
  podParts,
  PodRows,
  podStatusOf,
  Ring,
  Tile,
  Tiles,
  toneColour,
} from './parts';

export { PodProblem };

interface Props {
  cluster: string;
  group: string;
  kind: string;
  object: K8sObject;
  now: number;
  chain: ChainLink[];
  pods: K8sObject[];
}
type Part = Pick<Props, 'cluster' | 'object' | 'now'>;

const nameOf = (o: unknown) => getString(o, 'metadata.name');
const spaceOf = (o: unknown) => getString(o, 'metadata.namespace');
const RBAC = 'rbac.authorization.k8s.io';

/** Another object, with the icon of its kind. */
function Ref({
  cluster,
  group = '',
  kind,
  name,
  namespace,
}: {
  cluster: string;
  group?: string;
  kind: string;
  name: string;
  namespace?: string;
}) {
  const { Icon: I, colour } = kindLook(kind);
  return (
    <span className="nx-ref">
      <I size={15} stroke={1.75} color={colour} aria-hidden />
      <Link to={resourcePath({ cluster, namespace, group, kind, name })}>{name}</Link>
    </span>
  );
}

const Chip = ({ children, hue }: { children: ReactNode; hue?: string }) => (
  <span
    className="nx-chip"
    data-hue={hue ? true : undefined}
    style={hue ? ({ '--hue': hue } as object) : undefined}
  >
    {children}
  </span>
);

function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="nx-facts">
      {items
        .filter(([, v]) => v !== '' && v !== undefined && v !== null)
        .map(([k, v]) => [<dt key={k}>{k}</dt>, <dd key={`${k}=`}>{v}</dd>])}
    </dl>
  );
}

const Text = ({ children }: { children: ReactNode }) => <span className="nx-word">{children}</span>;

/** What runs in a pod template: images, requests and what it reads. */
function Template({
  cluster,
  object,
  at = 'spec.template.spec',
}: {
  cluster: string;
  object: K8sObject;
  at?: string;
}) {
  const spec = get(object, at);
  return (
    <Panel title="Containers" icon={IconPhoto} flush>
      <ul className="nx-rows">
        {getArray(spec, 'containers').map((c) => {
          const image = getString(c, 'image');
          const [, path = image, tag = ''] = /^(.*?)(?::([^:/]+))?$/.exec(image) ?? [];
          return (
            <li key={nameOf(c) || getString(c, 'name')}>
              <KindBadge kind="Pod" size={28} />
              <span className="nx-grow">
                <strong>{getString(c, 'name')}</strong>
                <span className="kl-sub">{path}</span>
              </span>
              {getArray(c, 'ports').map((p) => (
                <Chip key={getNumber(p, 'containerPort')}>{`:${getNumber(p, 'containerPort')}`}</Chip>
              ))}
              {tag && <Chip hue="var(--series-1)">{tag}</Chip>}
            </li>
          );
        })}
        {getArray(spec, 'volumes').map((v) => {
          const map = getString(v, 'configMap.name');
          return map ? (
            <li key={getString(v, 'name')}>
              <KindBadge kind="ConfigMap" size={28} />
              <Ref cluster={cluster} kind="ConfigMap" name={map} namespace={spaceOf(object)} />
            </li>
          ) : null;
        })}
      </ul>
    </Panel>
  );
}

function Workload({ cluster, object, now, pods, kind }: Part & { pods: K8sObject[]; kind: string }) {
  const mine = podsOfWorkload(object, pods);
  const daemon = kind === 'DaemonSet';
  const want = daemon
    ? getNumber(object, 'status.desiredNumberScheduled')
    : getNumber(object, 'spec.replicas');
  const up = daemon ? getNumber(object, 'status.numberReady') : getNumber(object, 'status.readyReplicas');
  const updated = daemon
    ? getNumber(object, 'status.updatedNumberScheduled')
    : getNumber(object, 'status.updatedReplicas');
  const metrics = usePodMetrics(cluster, spaceOf(object));
  const names = mine.map(nameOf);
  const used = names.map((n) => metrics.byKey.get(`${spaceOf(object)}/${n}`)).filter((u) => u !== undefined);
  const strategy = getString(object, 'spec.strategy.type') || getString(object, 'spec.updateStrategy.type');
  const scaler = useKindItems(
    cluster,
    'autoscaling',
    'HorizontalPodAutoscaler',
    spaceOf(object),
    kind === 'Deployment',
  ).find((h) => getString(h, 'spec.scaleTargetRef.name') === nameOf(object));
  return (
    <>
      <Tiles>
        <Tile
          icon={IconStack2}
          label="Ready"
          value={up}
          of={`of ${want}`}
          tone={up < want ? 'error' : want === 0 ? 'unknown' : 'ok'}
        />
        {kind !== 'ReplicaSet' && (
          <Tile
            icon={IconRefresh}
            label="Up to date"
            value={updated}
            of={`of ${want}`}
            tone={updated < want ? 'warning' : 'ok'}
          />
        )}
        <Tile
          icon={IconCpu}
          label="CPU"
          value={used.length > 0 ? cores(used.reduce((s, u) => s + u.cpuMillicores, 0) / 1000) : '–'}
          sub={`${mine.length} pods`}
        />
        <Tile
          icon={IconDeviceSdCard}
          colour="var(--series-3)"
          label="Memory"
          value={used.length > 0 ? memoryText(used.reduce((s, u) => s + u.memoryBytes, 0)) : '–'}
          sub={`${mine.length} pods`}
        />
      </Tiles>
      {used.length > 0 && (
        <>
          <UsageChart
            cluster={cluster}
            metric="cpu"
            by="pod"
            names={names}
            namespace={spaceOf(object)}
            title="CPU by pod"
            height={150}
          />
          <UsageChart
            cluster={cluster}
            metric="memory"
            by="pod"
            names={names}
            namespace={spaceOf(object)}
            title="Memory by pod"
            height={150}
          />
        </>
      )}
      <PodRows cluster={cluster} pods={mine} now={now} />
      <Template cluster={cluster} object={object} />
      <Panel title="Rollout" icon={IconVersions}>
        <Facts
          items={[
            ['Strategy', strategy],
            [
              'Revision',
              (get(object, 'metadata.annotations') as Record<string, string> | undefined)?.[
                'deployment.kubernetes.io/revision'
              ],
            ],
            [
              'Scaled by',
              scaler && (
                <Ref
                  cluster={cluster}
                  group="autoscaling"
                  kind="HorizontalPodAutoscaler"
                  name={nameOf(scaler)}
                  namespace={spaceOf(object)}
                />
              ),
            ],
            ['Selector', <Chip key="s">{labelString(get(object, 'spec.selector.matchLabels'))}</Chip>],
          ]}
        />
      </Panel>
    </>
  );
}

const took = (o: K8sObject, now: number) =>
  Math.max(
    0,
    ((Date.parse(getString(o, 'status.completionTime')) || now) -
      Date.parse(getString(o, 'status.startTime'))) /
      1000,
  );
const span = (s: number) =>
  s < 60 ? `${Math.round(s)}s` : s < 3600 ? `${Math.round(s / 60)}m` : `${(s / 3600).toFixed(1)}h`;
const jobStatus = (o: K8sObject): { text: string; severity: Severity } =>
  getArray(o, 'status.conditions').some(
    (c) => getString(c, 'type') === 'Failed' && getString(c, 'status') === 'True',
  )
    ? { text: 'Failed', severity: 'error' }
    : getString(o, 'status.completionTime')
      ? { text: 'Complete', severity: 'ok' }
      : { text: 'Running', severity: 'pending' };

function JobView({ cluster, object, now }: Part) {
  const s = jobStatus(object);
  const want = getNumber(object, 'spec.completions', 1);
  const failed = getNumber(object, 'status.failed');
  const pods = useKindItems(cluster, '', 'Pod', spaceOf(object), true);
  return (
    <>
      <Tiles>
        <Tile
          icon={SEVERITY[s.severity].Icon}
          label="Result"
          value={<Text>{s.text}</Text>}
          tone={s.severity}
        />
        <Tile icon={IconCheck} label="Done" value={getNumber(object, 'status.succeeded')} of={`of ${want}`} />
        <Tile
          icon={IconRefresh}
          label="Failed tries"
          value={failed}
          of={`limit ${getNumber(object, 'spec.backoffLimit', 6)}`}
          tone={failed > 0 ? 'warning' : undefined}
        />
        {s.severity === 'error' ? (
          <Tile
            icon={IconClock}
            colour="var(--series-other)"
            label="Started"
            value={formatAge(getString(object, 'status.startTime'), now)}
            of="ago"
          />
        ) : (
          <Tile
            icon={IconClock}
            label={s.severity === 'pending' ? 'Running for' : 'Took'}
            value={span(took(object, now))}
            sub={`started ${formatAge(getString(object, 'status.startTime'), now)} ago`}
          />
        )}
      </Tiles>
      <Template cluster={cluster} object={object} />
      <PodRows cluster={cluster} pods={childrenOf(getString(object, 'metadata.uid'), pods)} now={now} />
    </>
  );
}

function CronJobView({ cluster, object, now }: Part) {
  const schedule = getString(object, 'spec.schedule');
  const paused = get(object, 'spec.suspend') === true;
  const next = paused ? undefined : nextRun(schedule, now);
  const jobs = childrenOf(
    getString(object, 'metadata.uid'),
    useKindItems(cluster, 'batch', 'Job', spaceOf(object), true),
  )
    .sort((a, b) => getString(a, 'status.startTime').localeCompare(getString(b, 'status.startTime')))
    .slice(-20);
  const longest = Math.max(1, ...jobs.filter((j) => jobStatus(j).severity === 'ok').map((j) => took(j, now)));
  const bad = jobs.filter((j) => jobStatus(j).severity === 'error').length;
  return (
    <>
      <Tiles>
        <Tile
          icon={IconCalendarClock}
          label="Schedule"
          value={<Text>{inWords(schedule)}</Text>}
          sub={schedule}
        />
        <Tile
          icon={IconClock}
          label="Next run"
          value={paused ? <Text>Suspended</Text> : next ? `in ${span((next - now) / 1000)}` : '–'}
          tone={paused ? 'warning' : undefined}
          sub={next && `${new Date(next).toISOString().slice(0, 16).replace('T', ' ')} UTC`}
        />
        <Tile
          icon={IconHeartbeat}
          label="Recent runs"
          value={jobs.length - bad}
          of={`of ${jobs.length} succeeded`}
          tone={jobs.length === 0 ? 'unknown' : bad > 0 ? 'warning' : 'ok'}
          sub={`last ${formatAge(getString(object, 'status.lastScheduleTime'), now)} ago`}
        />
      </Tiles>
      {jobs.length > 0 && (
        <Panel title="Runs" icon={IconListDetails} note="height is how long it took · oldest first">
          <div className="nx-runs">
            {jobs.map((j) => {
              const s = jobStatus(j);
              const text = `${nameOf(j)}: ${s.text}${s.severity === 'error' ? '' : `, ${span(took(j, now))}`}, ${formatAge(getString(j, 'status.startTime'), now)} ago`;
              return (
                <Link
                  key={nameOf(j)}
                  title={text}
                  aria-label={text}
                  to={resourcePath({
                    cluster,
                    namespace: spaceOf(j),
                    group: 'batch',
                    kind: 'Job',
                    name: nameOf(j),
                  })}
                  style={{
                    height: `${s.severity === 'error' ? 60 : Math.max(12, (took(j, now) / longest) * 100)}%`,
                    background: toneColour(s.severity),
                  }}
                />
              );
            })}
          </div>
          <ul className="nx-key">
            <li>
              <i style={{ background: toneColour('ok') }} />
              Complete <b>{jobs.length - bad}</b>
            </li>
            <li>
              <i style={{ background: toneColour('error') }} />
              Failed <b>{bad}</b>
            </li>
          </ul>
        </Panel>
      )}
      <Template cluster={cluster} object={object} at="spec.jobTemplate.spec.template.spec" />
      <Panel title="Rules" icon={IconInfoCircle}>
        <Facts
          items={[
            [
              'If the last run still runs',
              getString(object, 'spec.concurrencyPolicy') === 'Forbid'
                ? 'The next one is skipped'
                : getString(object, 'spec.concurrencyPolicy'),
            ],
            ['Last success', `${formatAge(getString(object, 'status.lastSuccessfulTime'), now)} ago`],
          ]}
        />
      </Panel>
    </>
  );
}

function PodView({ cluster, object, now }: Part) {
  const node = getString(object, 'spec.nodeName');
  const states = getArray(object, 'status.containerStatuses');
  return (
    <>
      <Panel title="Containers" icon={IconBox} flush>
        <ul className="nx-rows">
          {getArray(object, 'spec.containers').map((c) => {
            const s = states.find((x) => getString(x, 'name') === getString(c, 'name'));
            const wait = getString(s, 'state.waiting.reason');
            const run = get(s, 'state.running') !== undefined;
            const request = [
              getString(c, 'resources.requests.cpu'),
              getString(c, 'resources.requests.memory'),
            ].filter(Boolean);
            const status = wait
              ? { text: wait, severity: 'error' as const }
              : run
                ? { text: 'Running', severity: 'ok' as const }
                : { text: 'Waiting', severity: 'pending' as const };
            return (
              <li key={getString(c, 'name')}>
                <KindBadge kind="Pod" size={28} />
                <span className="nx-grow">
                  <strong>{getString(c, 'name')}</strong>
                  <span className="kl-sub">{getString(c, 'image')}</span>
                  <span className="kl-sub">
                    {[
                      getArray(c, 'ports')
                        .map((p) => `port ${getNumber(p, 'containerPort')}`)
                        .join(', '),
                      request.length > 0 && `requests ${request.join(' / ')}`,
                      getNumber(s, 'restartCount') > 0 && `${getNumber(s, 'restartCount')} restarts`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <Pill status={status} />
              </li>
            );
          })}
        </ul>
      </Panel>
      <Panel title="Where it runs" icon={IconServer}>
        <Facts
          items={[
            ['Node', node ? <Ref cluster={cluster} kind="Node" name={node} /> : 'Not placed yet'],
            ['Pod IP', getString(object, 'status.podIP')],
            [
              'Service account',
              <Ref
                key="a"
                cluster={cluster}
                kind="ServiceAccount"
                name={getString(object, 'spec.serviceAccountName') || 'default'}
                namespace={spaceOf(object)}
              />,
            ],
            ['QoS class', getString(object, 'status.qosClass')],
            ['Restart policy', getString(object, 'spec.restartPolicy')],
            ['Created', `${formatAge(getString(object, 'metadata.creationTimestamp'), now)} ago`],
          ]}
        />
      </Panel>
      {getArray(object, 'spec.volumes').length > 0 && (
        <Panel title="Volumes" icon={IconDatabase} flush>
          <ul className="nx-rows">
            {getArray(object, 'spec.volumes').map((v) => {
              const [kind, name] = getString(v, 'configMap.name')
                ? ['ConfigMap', getString(v, 'configMap.name')]
                : getString(v, 'secret.secretName')
                  ? ['Secret', getString(v, 'secret.secretName')]
                  : ['PersistentVolumeClaim', getString(v, 'persistentVolumeClaim.claimName')];
              return (
                <li key={getString(v, 'name')}>
                  <KindBadge kind={kind ?? ''} size={28} />
                  <span className="nx-grow">
                    {name ? (
                      <Link
                        to={resourcePath({
                          cluster,
                          namespace: spaceOf(object),
                          group: '',
                          kind: kind ?? '',
                          name,
                        })}
                      >
                        {name}
                      </Link>
                    ) : (
                      getString(v, 'name')
                    )}
                    <span className="kl-sub">{`mounted as ${getString(v, 'name')}`}</span>
                  </span>
                  <span className="kl-dim">{kind}</span>
                </li>
              );
            })}
          </ul>
        </Panel>
      )}
    </>
  );
}

function NodeView({ cluster, object, now }: Part) {
  const pods = useKindItems(cluster, '', 'Pod', '', true).filter(
    (p) => getString(p, 'spec.nodeName') === nameOf(object),
  );
  const taints = getArray(object, 'spec.taints');
  return (
    <>
      <PodRows cluster={cluster} pods={pods} now={now} title="Pods on this node" />
      <Panel title="Machine" icon={IconServer}>
        <Facts
          items={[
            ['Instance type', label(object, 'node.kubernetes.io/instance-type')],
            ['Zone', label(object, 'topology.kubernetes.io/zone')],
            ['Capacity type', label(object, 'karpenter.sh/capacity-type')],
            [
              'NodePool',
              label(object, 'karpenter.sh/nodepool') && (
                <Ref
                  cluster={cluster}
                  group="karpenter.sh"
                  kind="NodePool"
                  name={label(object, 'karpenter.sh/nodepool')}
                />
              ),
            ],
            ['Kubelet', getString(object, 'status.nodeInfo.kubeletVersion')],
            [
              'Operating system',
              `${getString(object, 'status.nodeInfo.osImage')} (${getString(object, 'status.nodeInfo.architecture')})`,
            ],
            ['Container runtime', getString(object, 'status.nodeInfo.containerRuntimeVersion')],
            ['Internal IP', getString(getArray(object, 'status.addresses')[0], 'address')],
            [
              'Capacity',
              ['cpu', 'memory', 'pods']
                .map((k) => `${getString(object, `status.capacity.${k}`)} ${k === 'cpu' ? 'cores' : k}`)
                .join(' · '),
            ],
            [
              'Taints',
              taints.length > 0
                ? taints.map((t) => (
                    <Chip
                      key={getString(t, 'key')}
                      hue={toneColour('warning')}
                    >{`${getString(t, 'key')}: ${getString(t, 'effect')}`}</Chip>
                  ))
                : 'none',
            ],
          ]}
        />
      </Panel>
    </>
  );
}
const label = (o: K8sObject, key: string) =>
  (get(o, 'metadata.labels') as Record<string, string> | undefined)?.[key] ?? '';

function ConfigMapView({ cluster, object, now }: Part) {
  const data = Object.entries({ ...(get(object, 'data') as Record<string, string> | undefined) });
  const [open, setOpen] = useState<string | undefined>(data[0]?.[0]);
  const users = useKindItems(cluster, '', 'Pod', spaceOf(object), true).filter((p) =>
    getArray(p, 'spec.volumes').some((v) => getString(v, 'configMap.name') === nameOf(object)),
  );
  const size = data.reduce((s, [, v]) => s + v.length, 0);
  return (
    <>
      <Tiles>
        <Tile icon={IconKey} colour="var(--series-4)" label="Keys" value={data.length} />
        <Tile
          icon={IconFileText}
          colour="var(--series-4)"
          label="Size"
          value={size < 1024 ? size : (size / 1024).toFixed(1)}
          of={size < 1024 ? 'bytes' : 'KiB'}
          sub="limit 1 MiB"
        />
        <Tile icon={IconBox} label="Used by" value={users.length} of={users.length === 1 ? 'pod' : 'pods'} />
      </Tiles>
      <Panel title="Data" icon={IconFileText} flush>
        <ul className="nx-rows">
          {data.map(([k, v]) => {
            const short = !v.includes('\n') && v.length < 60;
            return (
              <li key={k} style={{ display: 'block' }}>
                <span className="nx-node">
                  {short ? (
                    <strong className="nx-grow">{k}</strong>
                  ) : (
                    <button
                      type="button"
                      className="kl-link nx-grow"
                      aria-expanded={open === k}
                      onClick={() => setOpen(open === k ? undefined : k)}
                    >
                      {k}
                    </button>
                  )}
                  {short ? (
                    <code>{v}</code>
                  ) : (
                    <span className="kl-dim">{`${v.trimEnd().split('\n').length} lines`}</span>
                  )}
                </span>
                {!short && open === k && <pre className="nx-value nx-pre">{v}</pre>}
              </li>
            );
          })}
        </ul>
      </Panel>
      {users.length > 0 && <PodRows cluster={cluster} pods={users} now={now} title="Used by" />}
    </>
  );
}

function HpaView({ cluster, object }: Part) {
  const [min, max] = [getNumber(object, 'spec.minReplicas', 1), getNumber(object, 'spec.maxReplicas', 1)];
  const [is, want] = [
    getNumber(object, 'status.currentReplicas'),
    getNumber(object, 'status.desiredReplicas'),
  ];
  const at = (n: number) => `${((n - 0) / max) * 100}%`;
  return (
    <>
      <Tiles>
        <Tile
          icon={IconStack2}
          label="Replicas"
          value={is}
          of={want === is ? 'as wanted' : `going to ${want}`}
          tone={is >= max ? 'warning' : 'ok'}
        />
        <Tile icon={IconScale} label="Range" value={`${min}–${max}`} />
        <Tile
          icon={IconArrowRight}
          label="Scales"
          value={
            <Text>
              <Ref
                cluster={cluster}
                group="apps"
                kind={getString(object, 'spec.scaleTargetRef.kind')}
                name={getString(object, 'spec.scaleTargetRef.name')}
                namespace={spaceOf(object)}
              />
            </Text>
          }
          sub={getString(object, 'spec.scaleTargetRef.kind')}
        />
      </Tiles>
      <Panel title="Replicas in their range" icon={IconScale}>
        <div className="nx-scale" role="img" aria-label={`${is} replicas, between ${min} and ${max}`}>
          <i style={{ width: at(is) }} />
          <span style={{ left: at(is), bottom: 14 }}>
            <b>{is}</b> now
          </span>
          <span className="kl-dim" style={{ left: at(min), top: 14 }}>{`min ${min}`}</span>
          <span
            className="kl-dim"
            style={{ left: '100%', top: 14, transform: 'translateX(-100%)' }}
          >{`max ${max}`}</span>
        </div>
      </Panel>
      <Panel title="What it watches" icon={IconGauge}>
        <div className="nx-bars">
          {getArray(object, 'spec.metrics').map((m, i) => {
            const target = getNumber(m, 'resource.target.averageUtilization');
            const now = getNumber(
              getArray(object, 'status.currentMetrics')[i],
              'resource.current.averageUtilization',
            );
            const name = getString(m, 'resource.name');
            return (
              <div key={name}>
                <span>{name === 'cpu' ? 'CPU' : name}</span>
                <Meter
                  relative
                  label={name}
                  used={now}
                  total={target}
                  text={`${now}% of ${target}% target`}
                  colour={now > target ? toneColour('warning') : 'var(--series-1)'}
                />
              </div>
            );
          })}
        </div>
      </Panel>
    </>
  );
}

function PdbView({ cluster, object, now }: Part) {
  const [healthy, need, free] = [
    getNumber(object, 'status.currentHealthy'),
    getNumber(object, 'status.desiredHealthy'),
    getNumber(object, 'status.disruptionsAllowed'),
  ];
  const pods = podsOfWorkload(object, useKindItems(cluster, '', 'Pod', spaceOf(object), true));
  const rule =
    get(object, 'spec.minAvailable') !== undefined
      ? `At least ${String(get(object, 'spec.minAvailable'))} pods stay up`
      : `At most ${String(get(object, 'spec.maxUnavailable'))} pods go down`;
  return (
    <>
      <Tiles>
        <Tile
          icon={IconShieldLock}
          label="May be evicted now"
          value={free}
          of={free === 1 ? 'pod' : 'pods'}
          tone={free === 0 ? 'warning' : 'ok'}
          sub={free === 0 ? 'a node drain will wait' : 'node drains can go on'}
        />
        <Tile
          icon={IconHeartbeat}
          label="Healthy"
          value={healthy}
          of={`needs ${need}`}
          tone={healthy < need ? 'error' : 'ok'}
        />
        <Tile icon={IconInfoCircle} label="Rule" value={<Text>{rule}</Text>} />
      </Tiles>
      <PodRows cluster={cluster} pods={pods} now={now} title="Protected pods" />
    </>
  );
}

function QuotaView({ object }: Part) {
  const hard = Object.keys((get(object, 'status.hard') as object | undefined) ?? {});
  const value = (side: string, k: string) =>
    String((get(object, `status.${side}`) as Record<string, string> | undefined)?.[k] ?? '0');
  const share = (k: string) => parseQuantity(value('used', k)) / parseQuantity(value('hard', k));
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
        <div className="nx-bars">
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

function LimitRangeView({ object }: Part) {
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
        <table className="nx-table">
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

function ServiceView({ cluster, object, now, pods }: Part & { pods: K8sObject[] }) {
  const mine = podsForService(object, pods);
  const up = mine.filter((p) => podStatusOf(p).severity === 'ok').length;
  const routes = useKindItems(cluster, 'networking.k8s.io', 'Ingress', spaceOf(object), true).filter((i) =>
    JSON.stringify(get(i, 'spec.rules')).includes(`"name":"${nameOf(object)}"`),
  );
  return (
    <>
      <Tiles>
        <Tile
          icon={IconHeartbeat}
          label="Ready pods"
          value={up}
          of={`of ${mine.length}`}
          tone={up === 0 ? 'error' : up < mine.length ? 'warning' : 'ok'}
          sub={up === 0 ? 'nothing answers' : 'behind this Service'}
        />
        <Tile
          icon={IconArrowsLeftRight}
          colour="var(--series-7)"
          label="Type"
          value={<Text>{getString(object, 'spec.type') || 'ClusterIP'}</Text>}
          sub={getString(object, 'spec.clusterIP')}
        />
        <Tile
          icon={IconWorld}
          colour="var(--series-7)"
          label="Ingresses"
          value={routes.length}
          sub={routes.map(nameOf).join(', ') || 'inside the cluster only'}
        />
      </Tiles>
      <Panel title="How it is reached" icon={IconRoute} flush>
        <ul className="nx-rows">
          {getArray(object, 'spec.ports').map((p) => (
            <li key={getNumber(p, 'port')}>
              <span className="nx-flow">
                <code>{`${nameOf(object)}.${spaceOf(object)}.svc`}</code>
                <Chip hue="var(--series-7)">{`:${getNumber(p, 'port')}`}</Chip>
                <IconArrowRight size={15} />
                <Chip hue="var(--series-1)">{`pod :${String(get(p, 'targetPort') ?? getNumber(p, 'port'))}`}</Chip>
                <span className="kl-dim">{`${getString(p, 'protocol')} ${getString(p, 'name')}`}</span>
              </span>
            </li>
          ))}
          {routes.map((i) => (
            <li key={nameOf(i)}>
              <KindBadge kind="Ingress" size={28} />
              <Ref
                cluster={cluster}
                group="networking.k8s.io"
                kind="Ingress"
                name={nameOf(i)}
                namespace={spaceOf(i)}
              />
            </li>
          ))}
        </ul>
      </Panel>
      <PodRows cluster={cluster} pods={mine} now={now} />
    </>
  );
}

function IngressView({ cluster, object }: Part) {
  const rules = getArray(object, 'spec.rules');
  const secured = new Set(getArray(object, 'spec.tls').flatMap((t) => getArray(t, 'hosts')));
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
          value={rules.length}
          sub={rules.map((r) => getString(r, 'host')).join(', ')}
        />
        <Tile
          icon={IconLock}
          label="HTTPS"
          value={rules.filter((r) => secured.has(getString(r, 'host'))).length}
          of={`of ${rules.length}`}
          tone={rules.every((r) => secured.has(getString(r, 'host'))) ? 'ok' : 'warning'}
        />
        <Tile
          icon={IconArrowsLeftRight}
          colour="var(--series-7)"
          label="Class"
          value={<Text>{getString(object, 'spec.ingressClassName') || 'default'}</Text>}
        />
      </Tiles>
      <Panel title="Routes" icon={IconRoute} flush>
        <ul className="nx-rows">
          {rules.flatMap((r) =>
            getArray(r, 'http.paths').map((p) => {
              const host = getString(r, 'host');
              const port = get(p, 'backend.service.port.name') ?? get(p, 'backend.service.port.number');
              return (
                <li key={`${host}${getString(p, 'path')}`}>
                  <span className="nx-flow">
                    {secured.has(host) && <IconLock size={15} aria-label="HTTPS" />}
                    <strong>{`${host || '*'}${getString(p, 'path') || '/'}`}</strong>
                    <IconArrowRight size={15} />
                    <Ref
                      cluster={cluster}
                      kind="Service"
                      name={getString(p, 'backend.service.name')}
                      namespace={spaceOf(object)}
                    />
                    <Chip>{`:${String(port)}`}</Chip>
                  </span>
                </li>
              );
            }),
          )}
        </ul>
      </Panel>
      <Panel title="Address and certificates" icon={IconLock}>
        <Facts
          items={[
            ['Address', address ?? 'Not assigned yet'],
            [
              'Certificates',
              getArray(object, 'spec.tls').map((t) => (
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

function EndpointsView({ cluster, object }: Part) {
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
          <table className="nx-table">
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

function peer(p: unknown): string {
  const block = getString(p, 'ipBlock.cidr');
  if (block) return `addresses in ${block}`;
  const [ns, pod] = [
    labelString(get(p, 'namespaceSelector.matchLabels')),
    labelString(get(p, 'podSelector.matchLabels')),
  ];
  const short = (s: string) => s.replace(/^.*=/, '');
  return (
    [
      pod ? `pods “${short(pod)}”` : 'every pod',
      ns ? `in namespace “${short(ns)}”` : get(p, 'namespaceSelector') ? 'in any namespace' : '',
    ]
      .filter(Boolean)
      .join(' ') || 'any pod of the namespace'
  );
}
function PolicyView({ cluster, object, now }: Part) {
  const types = getArray(object, 'spec.policyTypes') as string[];
  const all = labelString(get(object, 'spec.podSelector.matchLabels')) === '';
  const pods = useKindItems(cluster, '', 'Pod', spaceOf(object), true);
  const mine = all
    ? pods
    : podsOfWorkload(
        { metadata: object.metadata, spec: { selector: get(object, 'spec.podSelector') } },
        pods,
      );
  const side = (type: string, key: 'ingress' | 'egress', ends: string, verb: string) => {
    if (!types.includes(type)) return null;
    const rules = getArray(object, `spec.${key}`);
    return (
      <Panel title={type === 'Ingress' ? 'Allowed in' : 'Allowed out'} icon={IconArrowsLeftRight} flush>
        <ul className="nx-rows">
          {rules.length === 0 && (
            <li>
              <Pill status={{ text: 'Nothing', severity: 'error' }} />
              <span className="nx-grow">{`All traffic ${verb} these pods is blocked, unless another policy allows it.`}</span>
            </li>
          )}
          {rules.map((r, i) => (
            <li key={i}>
              <Pill status={{ text: 'Allowed', severity: 'ok' }} />
              <span className="nx-grow">{getArray(r, ends).map(peer).join(', ') || 'anyone'}</span>
              {getArray(r, 'ports').map((p) => (
                <Chip
                  key={String(get(p, 'port'))}
                  hue="var(--series-7)"
                >{`${getString(p, 'protocol')} :${String(get(p, 'port'))}`}</Chip>
              ))}
            </li>
          ))}
        </ul>
      </Panel>
    );
  };
  return (
    <>
      <Tiles>
        <Tile
          icon={IconBox}
          label="Applies to"
          value={mine.length}
          of="pods"
          sub={all ? 'every pod of the namespace' : labelString(get(object, 'spec.podSelector.matchLabels'))}
        />
        <Tile
          icon={IconShieldLock}
          colour="var(--series-7)"
          label="Controls"
          value={<Text>{types.map((t) => (t === 'Ingress' ? 'incoming' : 'outgoing')).join(' and ')}</Text>}
          sub="traffic"
        />
      </Tiles>
      {side('Ingress', 'ingress', 'from', 'to')}
      {side('Egress', 'egress', 'to', 'from')}
      <PodRows cluster={cluster} pods={mine} now={now} title="Pods it applies to" />
    </>
  );
}

const MODES: Record<string, string> = {
  ReadWriteOnce: 'Written by one node',
  ReadOnlyMany: 'Read by many nodes',
  ReadWriteMany: 'Written by many nodes',
  ReadWriteOncePod: 'Written by one pod',
};
const size = (q: string) => {
  const b = parseQuantity(q);
  return Number.isFinite(b) ? formatBytes(b) : '–';
};
const phase = (o: K8sObject) => {
  const text = getString(o, 'status.phase');
  return {
    text,
    severity: (text === 'Bound' || text === 'Available'
      ? 'ok'
      : text === 'Pending'
        ? 'pending'
        : 'error') as Severity,
  };
};

function ClaimView({ cluster, object, now, pods }: Part & { pods: K8sObject[] }) {
  const s = phase(object);
  const volume = getString(object, 'spec.volumeName');
  return (
    <>
      <Tiles>
        <Tile
          icon={IconDatabase}
          colour="var(--series-3)"
          label="Size"
          value={size(
            getString(object, 'status.capacity.storage') ||
              getString(object, 'spec.resources.requests.storage'),
          )}
        />
        <Tile
          icon={SEVERITY[s.severity].Icon}
          label="Status"
          value={<Text>{s.text}</Text>}
          tone={s.severity}
        />
        <Tile
          icon={IconUsers}
          colour="var(--series-3)"
          label="Access"
          value={
            <Text>
              {getArray(object, 'spec.accessModes')
                .map((m) => MODES[String(m)] ?? String(m))
                .join(', ')}
            </Text>
          }
        />
      </Tiles>
      <Panel title="Storage" icon={IconDatabase}>
        <Facts
          items={[
            [
              'Volume',
              volume ? <Ref cluster={cluster} kind="PersistentVolume" name={volume} /> : 'Not bound yet',
            ],
            [
              'Storage class',
              <Ref
                key="c"
                cluster={cluster}
                group="storage.k8s.io"
                kind="StorageClass"
                name={getString(object, 'spec.storageClassName')}
              />,
            ],
          ]}
        />
      </Panel>
      <PodRows cluster={cluster} pods={podsMountingClaim(object, pods)} now={now} title="Mounted by" />
    </>
  );
}

function VolumeView({ cluster, object }: Part) {
  const s = phase(object);
  const keep = getString(object, 'spec.persistentVolumeReclaimPolicy');
  return (
    <>
      <Tiles>
        <Tile
          icon={IconDatabase}
          colour="var(--series-3)"
          label="Size"
          value={size(getString(object, 'spec.capacity.storage'))}
        />
        <Tile
          icon={SEVERITY[s.severity].Icon}
          label="Status"
          value={<Text>{s.text}</Text>}
          tone={s.severity}
        />
        <Tile
          icon={IconInfoCircle}
          colour="var(--series-3)"
          label="If the claim is deleted"
          value={<Text>{keep === 'Retain' ? 'Data is kept' : 'Data is deleted'}</Text>}
          sub={keep}
        />
      </Tiles>
      <Panel title="Storage" icon={IconDatabase}>
        <Facts
          items={[
            [
              'Claimed by',
              getString(object, 'spec.claimRef.name') ? (
                <Ref
                  cluster={cluster}
                  kind="PersistentVolumeClaim"
                  name={getString(object, 'spec.claimRef.name')}
                  namespace={getString(object, 'spec.claimRef.namespace')}
                />
              ) : (
                'Nobody'
              ),
            ],
            ['Namespace', getString(object, 'spec.claimRef.namespace')],
            [
              'Storage class',
              <Ref
                key="c"
                cluster={cluster}
                group="storage.k8s.io"
                kind="StorageClass"
                name={getString(object, 'spec.storageClassName')}
              />,
            ],
            [
              'Access',
              getArray(object, 'spec.accessModes')
                .map((m) => MODES[String(m)] ?? String(m))
                .join(', '),
            ],
          ]}
        />
      </Panel>
    </>
  );
}

function StorageClassView({ cluster, object }: Part) {
  const volumes = useKindItems(cluster, '', 'PersistentVolume', '', true).filter(
    (v) => getString(v, 'spec.storageClassName') === nameOf(object),
  );
  const total = volumes.reduce((s, v) => s + (parseQuantity(getString(v, 'spec.capacity.storage')) || 0), 0);
  const isDefault =
    (get(object, 'metadata.annotations') as Record<string, string> | undefined)?.[
      'storageclass.kubernetes.io/is-default-class'
    ] === 'true';
  return (
    <>
      <Tiles>
        <Tile
          icon={IconDatabase}
          colour="var(--series-3)"
          label="Volumes"
          value={volumes.length}
          sub={`${formatBytes(total)} in all`}
        />
        <Tile
          icon={IconCheck}
          label="Default class"
          value={<Text>{isDefault ? 'Yes' : 'No'}</Text>}
          tone={isDefault ? 'ok' : undefined}
        />
        <Tile
          icon={IconScale}
          colour="var(--series-3)"
          label="Volumes can grow"
          value={<Text>{get(object, 'allowVolumeExpansion') === true ? 'Yes' : 'No'}</Text>}
        />
      </Tiles>
      <Panel title="How volumes are made" icon={IconInfoCircle}>
        <Facts
          items={[
            ['Provisioner', <code key="p">{getString(object, 'provisioner')}</code>],
            [
              'Created',
              getString(object, 'volumeBindingMode') === 'WaitForFirstConsumer'
                ? 'When the first pod needs it'
                : 'At once',
            ],
            [
              'If the claim is deleted',
              getString(object, 'reclaimPolicy') === 'Delete'
                ? 'The volume is deleted'
                : 'The volume is kept',
            ],
            [
              'Parameters',
              Object.entries((get(object, 'parameters') as Record<string, string> | undefined) ?? {}).map(
                ([k, v]) => <Chip key={k}>{`${k}: ${v}`}</Chip>,
              ),
            ],
          ]}
        />
      </Panel>
      <Panel title="Volumes" icon={IconDatabase} flush>
        <ul className="nx-rows">
          {volumes.map((v) => (
            <li key={nameOf(v)}>
              <KindBadge kind="PersistentVolume" size={28} />
              <span className="nx-grow">
                <Link to={resourcePath({ cluster, group: '', kind: 'PersistentVolume', name: nameOf(v) })}>
                  {nameOf(v)}
                </Link>
                <span className="kl-sub">{`${getString(v, 'spec.claimRef.namespace')}/${getString(v, 'spec.claimRef.name')}`}</span>
              </span>
              <Chip>{size(getString(v, 'spec.capacity.storage'))}</Chip>
            </li>
          ))}
        </ul>
      </Panel>
    </>
  );
}

function NamespaceView({ cluster, object, now }: Part) {
  const ns = nameOf(object);
  const pods = useKindItems(cluster, '', 'Pod', ns, true);
  const quota = useKindItems(cluster, '', 'ResourceQuota', ns, true)[0];
  const counts: [string, string, K8sObject[]][] = [
    ['apps', 'Deployment', useKindItems(cluster, 'apps', 'Deployment', ns, true)],
    ['', 'Service', useKindItems(cluster, '', 'Service', ns, true)],
    ['', 'ConfigMap', useKindItems(cluster, '', 'ConfigMap', ns, true)],
    ['', 'Secret', useKindItems(cluster, '', 'Secret', ns, true)],
  ];
  const use = [...usePodMetrics(cluster, ns).byKey.values()];
  const s = getString(object, 'status.phase');
  return (
    <>
      <Tiles>
        <Tile
          icon={IconCheck}
          label="Status"
          value={<Text>{s}</Text>}
          tone={s === 'Active' ? 'ok' : 'warning'}
        />
        <Tile icon={IconCpu} label="CPU" value={cores(use.reduce((a, u) => a + u.cpuMillicores, 0) / 1000)} />
        <Tile
          icon={IconDeviceSdCard}
          colour="var(--series-3)"
          label="Memory"
          value={memoryText(use.reduce((a, u) => a + u.memoryBytes, 0))}
        />
      </Tiles>
      {pods.length > 0 && (
        <Panel title="Pods" icon={IconBox}>
          <Ring label="Pods by state" parts={podParts(pods)} unit="pods" />
        </Panel>
      )}
      {pods.length > 0 && (
        <UsageChart
          cluster={cluster}
          metric="memory"
          by="pod"
          namespace={ns}
          title="Memory by pod"
          height={160}
        />
      )}
      <Panel title="What is in it" icon={IconListDetails} flush>
        <ul className="nx-rows">
          {counts.map(([, kind, items]) => (
            <li key={kind}>
              <KindBadge kind={kind} size={28} />
              <span className="nx-grow">
                {getKind('', kind).title === kind ? getKind('apps', kind).title : getKind('', kind).title}
              </span>
              <b>{items.length}</b>
            </li>
          ))}
        </ul>
      </Panel>
      {quota && <QuotaView cluster={cluster} object={quota} now={now} />}
    </>
  );
}

const VERBS: Record<string, string> = {
  '*': toneColour('error'),
  delete: toneColour('error'),
  deletecollection: toneColour('error'),
  create: 'var(--series-2)',
  update: 'var(--series-2)',
  patch: 'var(--series-2)',
};
function RoleView({ cluster, object, kind }: Part & { kind: string }) {
  const rules = getArray(object, 'rules');
  const words = (r: unknown, k: string) => getArray(r, k).map(String);
  const all = rules.some((r) => words(r, 'verbs').includes('*') && words(r, 'resources').includes('*'));
  const writes = rules.some((r) => words(r, 'verbs').some((v) => VERBS[v] !== undefined));
  const bindings = [
    ...useKindItems(cluster, RBAC, 'RoleBinding', '', true),
    ...useKindItems(cluster, RBAC, 'ClusterRoleBinding', '', true),
  ].filter(
    (b) =>
      getString(b, 'roleRef.kind') === kind &&
      getString(b, 'roleRef.name') === nameOf(object) &&
      (kind === 'ClusterRole' || spaceOf(b) === spaceOf(object)),
  );
  const secrets = rules.some((r) => words(r, 'resources').some((x) => x === 'secrets' || x === '*'));
  return (
    <>
      <Tiles>
        <Tile
          icon={IconShieldLock}
          label="Power"
          value={<Text>{all ? 'Everything' : writes ? 'Can change things' : 'Read only'}</Text>}
          tone={all ? 'error' : undefined}
          colour="var(--series-5)"
        />
        <Tile
          icon={IconKey}
          label="Reads Secrets"
          value={<Text>{secrets ? 'Yes' : 'No'}</Text>}
          tone={secrets ? 'warning' : 'ok'}
        />
        <Tile
          icon={IconUsers}
          colour="var(--series-5)"
          label="Given to"
          value={bindings.reduce((s, b) => s + getArray(b, 'subjects').length, 0)}
          of={bindings.reduce((s, b) => s + getArray(b, 'subjects').length, 0) === 1 ? 'subject' : 'subjects'}
          sub={`by ${bindings.length} ${bindings.length === 1 ? 'binding' : 'bindings'}`}
        />
      </Tiles>
      <Panel title="What it allows" icon={IconShieldLock} flush>
        <table className="nx-table">
          <thead>
            <tr>
              <th>Resources</th>
              <th>Verbs</th>
            </tr>
          </thead>
          <tbody>
            {rules.map((r, i) => (
              <tr key={i}>
                <td>
                  {words(r, 'resources').map((x) => (
                    <Chip key={x}>{x === '*' ? 'everything' : x}</Chip>
                  ))}
                  <span className="kl-sub">
                    {words(r, 'apiGroups')
                      .map((g) => (g === '' ? 'core' : g === '*' ? 'every API group' : g))
                      .join(', ')}
                  </span>
                </td>
                <td>
                  {words(r, 'verbs').map((v) => (
                    <Chip key={v} hue={VERBS[v] ?? 'var(--series-1)'}>
                      {v === '*' ? 'every verb' : v}
                    </Chip>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      <Panel title="Given by" icon={IconUsers} flush>
        {bindings.length === 0 ? (
          <p className="nx-empty">No binding uses this role.</p>
        ) : (
          <ul className="nx-rows">
            {bindings.map((b) => (
              <li key={getString(b, 'metadata.uid')}>
                <KindBadge kind={String(b.kind)} size={28} />
                <span className="nx-grow">
                  <Link
                    to={resourcePath({
                      cluster,
                      namespace: spaceOf(b),
                      group: RBAC,
                      kind: String(b.kind),
                      name: nameOf(b),
                    })}
                  >
                    {nameOf(b)}
                  </Link>
                  <span className="kl-sub">
                    {getArray(b, 'subjects')
                      .map((x) => `${getString(x, 'kind')} ${getString(x, 'name')}`)
                      .join(', ')}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}

function BindingView({ cluster, object, kind }: Part & { kind: string }) {
  const role = { kind: getString(object, 'roleRef.kind'), name: getString(object, 'roleRef.name') };
  const subjects = getArray(object, 'subjects');
  const found = useKindItems(
    cluster,
    RBAC,
    role.kind,
    role.kind === 'Role' ? spaceOf(object) : '',
    true,
  ).find((r) => nameOf(r) === role.name);
  return (
    <>
      <Tiles>
        <Tile
          icon={IconShieldLock}
          colour="var(--series-5)"
          label={role.kind}
          value={
            <Text>
              <Link
                to={resourcePath({
                  cluster,
                  namespace: role.kind === 'Role' ? spaceOf(object) : undefined,
                  group: RBAC,
                  kind: role.kind,
                  name: role.name,
                })}
              >
                {role.name}
              </Link>
            </Text>
          }
        />
        <Tile
          icon={IconUsers}
          colour="var(--series-5)"
          label="Given to"
          value={subjects.length}
          of={subjects.length === 1 ? 'subject' : 'subjects'}
        />
        <Tile
          icon={IconWorld}
          colour="var(--series-5)"
          label="Where"
          value={<Text>{kind === 'ClusterRoleBinding' ? 'Whole cluster' : spaceOf(object)}</Text>}
          tone={kind === 'ClusterRoleBinding' ? 'warning' : undefined}
        />
      </Tiles>
      <Panel title="Who gets it" icon={IconUsers} flush>
        <ul className="nx-rows">
          {subjects.map((s) => {
            const k = getString(s, 'kind');
            const n = getString(s, 'name');
            return (
              <li key={`${k}${n}`}>
                <KindBadge kind="ServiceAccount" size={28} />
                <span className="nx-grow">
                  {k === 'ServiceAccount' ? (
                    <Link
                      to={resourcePath({
                        cluster,
                        namespace: getString(s, 'namespace'),
                        group: '',
                        kind: k,
                        name: n,
                      })}
                    >
                      {n}
                    </Link>
                  ) : (
                    n
                  )}
                  <span className="kl-sub">{[k, getString(s, 'namespace')].filter(Boolean).join(' · ')}</span>
                </span>
              </li>
            );
          })}
        </ul>
      </Panel>
      {found && (
        <Panel title="What they may do" icon={IconShieldLock} flush>
          <table className="nx-table">
            <thead>
              <tr>
                <th>Resources</th>
                <th>Verbs</th>
              </tr>
            </thead>
            <tbody>
              {getArray(found, 'rules').map((r, i) => (
                <tr key={i}>
                  <td>
                    {getArray(r, 'resources').map((x) => (
                      <Chip key={String(x)}>{x === '*' ? 'everything' : String(x)}</Chip>
                    ))}
                  </td>
                  <td>
                    {getArray(r, 'verbs').map((v) => (
                      <Chip key={String(v)} hue={VERBS[String(v)] ?? 'var(--series-1)'}>
                        {v === '*' ? 'every verb' : String(v)}
                      </Chip>
                    ))}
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

function AccountView({ cluster, object, now }: Part) {
  const pods = useKindItems(cluster, '', 'Pod', spaceOf(object), true).filter(
    (p) => getString(p, 'spec.serviceAccountName') === nameOf(object),
  );
  const mine = (b: K8sObject) =>
    getArray(b, 'subjects').some(
      (s) =>
        getString(s, 'kind') === 'ServiceAccount' &&
        getString(s, 'name') === nameOf(object) &&
        getString(s, 'namespace') === spaceOf(object),
    );
  const bindings = [
    ...useKindItems(cluster, RBAC, 'RoleBinding', '', true),
    ...useKindItems(cluster, RBAC, 'ClusterRoleBinding', '', true),
  ].filter(mine);
  return (
    <>
      <Tiles>
        <Tile icon={IconBox} label="Used by" value={pods.length} of={pods.length === 1 ? 'pod' : 'pods'} />
        <Tile
          icon={IconShieldLock}
          colour="var(--series-5)"
          label="Roles"
          value={bindings.length}
          sub={
            bindings.length === 0
              ? 'no rights of its own'
              : bindings.map((b) => getString(b, 'roleRef.name')).join(', ')
          }
        />
      </Tiles>
      {bindings.length > 0 && (
        <Panel title="Roles it has" icon={IconShieldLock} flush>
          <ul className="nx-rows">
            {bindings.map((b) => (
              <li key={getString(b, 'metadata.uid')}>
                <KindBadge kind="Role" size={28} />
                <span className="nx-grow">
                  <Link
                    to={resourcePath({
                      cluster,
                      namespace: getString(b, 'roleRef.kind') === 'Role' ? spaceOf(b) : undefined,
                      group: RBAC,
                      kind: getString(b, 'roleRef.kind'),
                      name: getString(b, 'roleRef.name'),
                    })}
                  >
                    {getString(b, 'roleRef.name')}
                  </Link>
                  <span className="kl-sub">{`by ${nameOf(b)}`}</span>
                </span>
                <Chip>{spaceOf(b) || 'whole cluster'}</Chip>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <PodRows cluster={cluster} pods={pods} now={now} title="Used by" />
    </>
  );
}

/** A date as the time until or since it, with the day; other text as it is. */
function readable(text: string, now: number): string {
  if (!/^\d{4}-\d\d-\d\dT/.test(text)) return text;
  const days = Math.round((Date.parse(text) - now) / 86_400_000);
  const day = text.slice(0, 10);
  if (days === 0) return `today (${day})`;
  return days > 0 ? `in ${days} days (${day})` : `${-days} days ago (${day})`;
}

/**
 * For every other kind: its status and the columns of its list, short ones as tiles and the rest as facts, so an
 * overview is never empty. What a condition says is left to the conditions below.
 */
function AnyKind({
  group,
  kind,
  object,
  now,
}: {
  group: string;
  kind: string;
  object: K8sObject;
  now: number;
}) {
  const descriptor = getKind(group, kind);
  const { Icon: I, colour } = kindLook(kind);
  const conditions = getArray(object, 'status.conditions');
  const ready = conditions.find((c) => getString(c, 'type') === 'Ready');
  const status: Status | undefined =
    descriptor.status?.(object) ??
    (ready === undefined
      ? undefined
      : {
          text: getString(ready, 'status') === 'True' ? 'Ready' : getString(ready, 'reason') || 'Not ready',
          severity: (getString(ready, 'status') === 'True' ? 'ok' : 'error') as Severity,
        });
  const cells = descriptor.columns
    .filter((c) => !['name', 'namespace', 'age'].includes(c.id))
    .map((c) => ({
      title: c.title.replace(/^ScaleTarget/, 'Target '),
      text: readable(String(c.text?.(object, now) ?? c.value(object, now)), now),
    }))
    .filter(
      (c) => c.text !== '' && c.text !== status?.text && !['True', 'False', 'Unknown'].includes(c.text),
    );
  const short = (t: string) => /^[\d.]+[A-Za-z]{0,2}$/.test(t);
  return (
    <>
      <Tiles>
        {status && status.text !== '' && (
          <Tile
            icon={SEVERITY[status.severity].Icon}
            label="Status"
            value={<Text>{status.text}</Text>}
            tone={status.severity}
          />
        )}
        {cells
          .filter((c) => short(c.text))
          .map((c) => (
            <Tile key={c.title} icon={I} colour={colour} label={c.title} value={c.text} />
          ))}
        <Tile
          icon={IconClock}
          colour="var(--series-other)"
          label="Age"
          value={formatAge(getString(object, 'metadata.creationTimestamp'), now)}
        />
      </Tiles>
      {cells.some((c) => !short(c.text)) && (
        <Panel title="Details" icon={I}>
          <Facts items={cells.filter((c) => !short(c.text)).map((c) => [c.title, c.text])} />
        </Panel>
      )}
    </>
  );
}

function Tags({ object }: { object: K8sObject }) {
  const pairs = (k: string) =>
    Object.entries((get(object, `metadata.${k}`) as Record<string, string> | undefined) ?? {}).sort(
      ([a], [b]) => a.localeCompare(b),
    );
  const [labels, notes] = [pairs('labels'), pairs('annotations')];
  if (labels.length + notes.length === 0) return null;
  return (
    <Panel title="Labels and annotations" icon={IconTag}>
      <div>
        {labels.map(([k, v]) => (
          <Chip key={k} hue="var(--series-other)">{`${k}=${v}`}</Chip>
        ))}
      </div>
      {notes.length > 0 && (
        <div className="nx-notes">
          <Facts items={notes.map(([k, v]) => [k, v])} />
        </div>
      )}
    </Panel>
  );
}

/** What the object is, at a glance: its numbers, what it is made of and what it belongs to. */
export function OverviewTab(props: Props) {
  const { cluster, group: g, kind, object, now, chain, pods } = props;
  const group = g === 'core' ? '' : g;
  const part = { cluster, object, now };
  const own: Record<string, ReactNode> = {
    '/Pod': <PodView {...part} />,
    '/Node': <NodeView {...part} />,
    'apps/Deployment': <Workload {...part} pods={pods} kind={kind} />,
    'apps/StatefulSet': <Workload {...part} pods={pods} kind={kind} />,
    'apps/DaemonSet': <Workload {...part} pods={pods} kind={kind} />,
    'apps/ReplicaSet': <Workload {...part} pods={pods} kind={kind} />,
    'batch/Job': <JobView {...part} />,
    'batch/CronJob': <CronJobView {...part} />,
    '/ConfigMap': <ConfigMapView {...part} />,
    'autoscaling/HorizontalPodAutoscaler': <HpaView {...part} />,
    'policy/PodDisruptionBudget': <PdbView {...part} />,
    '/ResourceQuota': <QuotaView {...part} />,
    '/LimitRange': <LimitRangeView {...part} />,
    '/Service': <ServiceView {...part} pods={pods} />,
    '/Endpoints': <EndpointsView {...part} />,
    'networking.k8s.io/Ingress': <IngressView {...part} />,
    'networking.k8s.io/NetworkPolicy': <PolicyView {...part} />,
    '/PersistentVolumeClaim': <ClaimView {...part} pods={pods} />,
    '/PersistentVolume': <VolumeView {...part} />,
    'storage.k8s.io/StorageClass': <StorageClassView {...part} />,
    '/Namespace': <NamespaceView {...part} />,
    [`${RBAC}/Role`]: <RoleView {...part} kind={kind} />,
    [`${RBAC}/ClusterRole`]: <RoleView {...part} kind={kind} />,
    [`${RBAC}/RoleBinding`]: <BindingView {...part} kind={kind} />,
    [`${RBAC}/ClusterRoleBinding`]: <BindingView {...part} kind={kind} />,
    '/ServiceAccount': <AccountView {...part} />,
  };
  const view = own[`${group}/${kind}`];
  // Kinds with a section of their own today keep it, under the tiles.
  const kept =
    kind === 'Secret' ||
    findFluxKind(group, kind) ||
    group === 'ricoberger.de' ||
    group === 'aquasecurity.github.io' ||
    kind === 'NodeClaim' ||
    !isKnownKind(group, kind);
  if (!view && kept)
    return (
      <div className="nx-page nx-kept">
        <AnyKind group={group} kind={kind} object={object} now={now} />
        <TodaysTab {...props} />
      </div>
    );
  return (
    <div className="nx-page">
      <OwnerChain chain={chain} cluster={cluster} namespace={spaceOf(object)} />
      {view ?? <AnyKind group={group} kind={kind} object={object} now={now} />}
      <ConditionList object={object} now={now} icon={IconHeartbeat} />
      <Tags object={object} />
    </div>
  );
}
