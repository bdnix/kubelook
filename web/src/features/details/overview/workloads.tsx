import {
  IconArrowRight,
  IconBox,
  IconCalendarClock,
  IconCheck,
  IconClock,
  IconCpu,
  IconDatabase,
  IconDeviceSdCard,
  IconGauge,
  IconHeartbeat,
  IconInfoCircle,
  IconListDetails,
  IconRefresh,
  IconScale,
  IconServer,
  IconShieldLock,
  IconStack2,
  IconVersions,
} from '@tabler/icons-react';
import { Link } from 'react-router';
import { KindBadge, Meter, Panel, Pill, Tile, Tiles, toneColour } from '../../../components/Dashboard';
import { SEVERITY } from '../../../components/StatusBadge';
import { labelString } from '../../../kinds/columns';
import type { Severity, Status } from '../../../kinds/types';
import { formatAge } from '../../../lib/age';
import { inWords, nextRun } from '../../../lib/cron';
import { hpaMetrics } from '../../../lib/hpa';
import { groupOf } from '../../../lib/owners';
import { get, getArray, getNumber, getString } from '../../../lib/path';
import { resourcePath } from '../../../lib/paths';
import { parseQuantity } from '../../../lib/quantity';
import { childrenOf, podsOfWorkload } from '../../../lib/related';
import type { K8sObject } from '../../../state/live';
import { UsageChart, cores } from '../../metrics/MetricsPanel';
import { memoryText } from '../../metrics/columns';
import { usePodMetrics } from '../../metrics/useMetrics';
import { POD_ROWS, PodRows } from '../PodRows';
import { useKindItems, useKindList } from '../useDetails';
import { Chip, Facts, type Part, Ref, Template, Text, nameOf, spaceOf } from './shared';

export function Workload({ cluster, object, now, pods, kind }: Part & { pods: K8sObject[]; kind: string }) {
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
      {names.length > 0 && (
        <>
          <UsageChart
            cluster={cluster}
            query={{ metric: 'cpu', by: 'pod', namespace: spaceOf(object), names }}
            title="CPU by pod"
            height={150}
          />
          <UsageChart
            cluster={cluster}
            query={{ metric: 'memory', by: 'pod', namespace: spaceOf(object), names }}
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
      : get(o, 'spec.suspend') === true
        ? { text: 'Suspended', severity: 'unknown' }
        : { text: 'Running', severity: 'pending' };

export function JobView({ cluster, object, now }: Part) {
  const s = jobStatus(object);
  const want = getNumber(object, 'spec.completions', 1);
  const failed = getNumber(object, 'status.failed');
  const pods = useKindList(cluster, '', 'Pod', spaceOf(object), true, { fields: POD_ROWS });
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
      <PodRows
        cluster={cluster}
        pods={childrenOf(getString(object, 'metadata.uid'), pods.items)}
        now={now}
        status={pods.status}
      />
    </>
  );
}

const OVERLAP: Record<string, string> = {
  Allow: 'Both run at once',
  Forbid: 'The next one is skipped',
  Replace: 'It is replaced by the next one',
};

export function CronJobView({ cluster, object, now }: Part) {
  const schedule = getString(object, 'spec.schedule');
  const paused = get(object, 'spec.suspend') === true;
  const zone = getString(object, 'spec.timeZone') || 'UTC';
  const next = paused ? undefined : nextRun(schedule, now, zone);
  const jobs = childrenOf(
    getString(object, 'metadata.uid'),
    useKindItems(cluster, 'batch', 'Job', spaceOf(object), true, { fields: ['metadata.ownerReferences'] }),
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
          value={<Text>{inWords(schedule, zone)}</Text>}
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
          sub={
            getString(object, 'status.lastScheduleTime')
              ? `last ${formatAge(getString(object, 'status.lastScheduleTime'), now)} ago`
              : 'never ran'
          }
        />
      </Tiles>
      {jobs.length > 0 && (
        <Panel title="Runs" icon={IconListDetails} note="height is how long it took · oldest first">
          <div className="dash-runs">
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
          <ul className="dash-key">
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
            ['If the last run still runs', OVERLAP[getString(object, 'spec.concurrencyPolicy') || 'Allow']],
            [
              'Last success',
              getString(object, 'status.lastSuccessfulTime') &&
                `${formatAge(getString(object, 'status.lastSuccessfulTime'), now)} ago`,
            ],
          ]}
        />
      </Panel>
    </>
  );
}

/** Where a volume of a pod comes from: an object that has a page, or its type. */
export function sourceOf(volume: unknown): { kind: string; name?: string } {
  const [type = ''] = Object.keys((volume ?? {}) as object).filter((k) => k !== 'name');
  const known: Record<string, [kind: string, path: string]> = {
    configMap: ['ConfigMap', 'configMap.name'],
    secret: ['Secret', 'secret.secretName'],
    persistentVolumeClaim: ['PersistentVolumeClaim', 'persistentVolumeClaim.claimName'],
  };
  const [kind, path] = known[type] ?? [type, ''];
  return path ? { kind, name: getString(volume, path) } : { kind };
}

function containerState(status: unknown): Status {
  const waiting = getString(status, 'state.waiting.reason');
  if (waiting)
    return {
      text: waiting,
      severity: /^(ContainerCreating|PodInitializing)$/.test(waiting) ? 'pending' : 'error',
    };
  if (get(status, 'state.running') !== undefined)
    return get(status, 'ready') === false
      ? { text: 'Not ready', severity: 'warning' }
      : { text: 'Running', severity: 'ok' };
  if (get(status, 'state.terminated') !== undefined) {
    const failed = getNumber(status, 'state.terminated.exitCode') !== 0;
    return {
      text: getString(status, 'state.terminated.reason') || 'Terminated',
      severity: failed ? 'error' : 'ok',
    };
  }
  return { text: 'Waiting', severity: 'pending' };
}

function ContainerRows({ title, list, states }: { title: string; list: unknown[]; states: unknown[] }) {
  if (list.length === 0) return null;
  return (
    <Panel title={title} icon={IconBox} flush>
      <ul className="dash-rows" aria-label={title}>
        {list.map((c) => {
          const name = getString(c, 'name');
          const s = states.find((x) => getString(x, 'name') === name);
          const request = [getString(c, 'resources.requests.cpu'), getString(c, 'resources.requests.memory')];
          const restarts = getNumber(s, 'restartCount');
          const last = getString(s, 'lastState.terminated.reason');
          return (
            <li key={name}>
              <KindBadge kind="Pod" size={28} />
              <span className="dash-grow">
                <strong>{name}</strong>
                <span className="kl-sub">{getString(c, 'image')}</span>
                <span className="kl-sub">
                  {[
                    ...getArray(c, 'ports').map((p) => `port ${getNumber(p, 'containerPort')}`),
                    request.some(Boolean) && `requests ${request.filter(Boolean).join(' / ')}`,
                    restarts > 0 && `${restarts} ${restarts === 1 ? 'restart' : 'restarts'}`,
                    last && `last ended with ${last}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              <Pill status={containerState(s)} />
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

export function PodView({ cluster, object, now }: Part) {
  const node = getString(object, 'spec.nodeName');
  const namespace = spaceOf(object);
  const volumes = getArray(object, 'spec.volumes');
  return (
    <>
      <ContainerRows
        title="Containers"
        list={getArray(object, 'spec.containers')}
        states={getArray(object, 'status.containerStatuses')}
      />
      <ContainerRows
        title="Init containers"
        list={getArray(object, 'spec.initContainers')}
        states={getArray(object, 'status.initContainerStatuses')}
      />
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
                namespace={namespace}
              />,
            ],
            ['QoS class', getString(object, 'status.qosClass')],
            ['Restart policy', getString(object, 'spec.restartPolicy')],
            ['Created', `${formatAge(getString(object, 'metadata.creationTimestamp'), now)} ago`],
          ]}
        />
      </Panel>
      {volumes.length > 0 && (
        <Panel title="Volumes" icon={IconDatabase} flush>
          <ul className="dash-rows" aria-label="Volumes">
            {volumes.map((v) => {
              const from = sourceOf(v);
              return (
                <li key={getString(v, 'name')}>
                  <KindBadge kind={from.name ? from.kind : 'PersistentVolumeClaim'} size={28} />
                  <span className="dash-grow">
                    {from.name ? (
                      <Link
                        to={resourcePath({ cluster, namespace, group: '', kind: from.kind, name: from.name })}
                      >
                        {from.name}
                      </Link>
                    ) : (
                      getString(v, 'name')
                    )}
                    {from.name && <span className="kl-sub">{`as ${getString(v, 'name')}`}</span>}
                  </span>
                  <span className="kl-dim">{from.kind}</span>
                </li>
              );
            })}
          </ul>
        </Panel>
      )}
    </>
  );
}

export function HpaView({ cluster, object }: Part) {
  const [min, max] = [getNumber(object, 'spec.minReplicas', 1), getNumber(object, 'spec.maxReplicas', 1)];
  const [is, want] = [
    getNumber(object, 'status.currentReplicas'),
    getNumber(object, 'status.desiredReplicas'),
  ];
  const at = (n: number) => `${Math.min(100, (n / Math.max(1, max)) * 100)}%`;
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
                group={groupOf(getString(object, 'spec.scaleTargetRef.apiVersion'))}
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
        <div className="dash-scale" role="img" aria-label={`${is} replicas, between ${min} and ${max}`}>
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
        <div className="dash-bars">
          {hpaMetrics(object, parseQuantity).map((m, i) => (
            <div key={`${m.name}-${i}`}>
              <span>{m.name === 'cpu' ? 'CPU' : m.name}</span>
              <Meter
                relative
                label={m.name}
                used={m.share ?? 0}
                total={1}
                text={m.now ? `${m.now} of ${m.target}` : `not measured, target ${m.target}`}
                colour={(m.share ?? 0) > 1 ? toneColour('warning') : 'var(--series-1)'}
              />
            </div>
          ))}
        </div>
      </Panel>
    </>
  );
}

export function PdbView({ cluster, object, now }: Part) {
  const [healthy, need, free] = [
    getNumber(object, 'status.currentHealthy'),
    getNumber(object, 'status.desiredHealthy'),
    getNumber(object, 'status.disruptionsAllowed'),
  ];
  const list = useKindList(cluster, '', 'Pod', spaceOf(object), true, { fields: POD_ROWS });
  const pods = podsOfWorkload(object, list.items);
  const amount = (v: unknown) =>
    `${String(v)} ${typeof v === 'number' ? (v === 1 ? 'pod' : 'pods') : 'of the pods'}`;
  const least = get(object, 'spec.minAvailable');
  const rule =
    least !== undefined
      ? `Keep at least ${amount(least)}`
      : `Take away at most ${amount(get(object, 'spec.maxUnavailable') ?? 1)}`;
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
      <PodRows cluster={cluster} pods={pods} now={now} title="Protected pods" status={list.status} />
    </>
  );
}
