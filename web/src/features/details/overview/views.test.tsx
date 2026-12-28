import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { K8sObject } from '../../../state/live';
import { asked, lists, resetLists } from '../../../test/liveLists';
import { fakeClient, jsonResponse, renderApp } from '../../../test/render';
import { OverviewTab } from '../OverviewTab';

vi.mock('../../../state/useLive', () => import('../../../test/liveLists'));

const now = Date.parse('2026-12-27T10:00:00Z');
const hour = (h: number) => new Date(now - h * 3_600_000).toISOString();
const meta = (name: string, over: object = {}) => ({
  name,
  namespace: 'ns',
  uid: `u-${name}`,
  creationTimestamp: hour(48),
  ...over,
});
const RBAC = 'rbac.authorization.k8s.io';

const res = (group: string, resource: string, kind: string, namespaced = true) => ({
  group,
  version: 'v1',
  resource,
  kind,
  namespaced,
  verbs: ['list'],
  preferred: true,
  servedVersions: ['v1'],
});
const discovery = {
  serverVersion: 'v1.35.0',
  resources: [
    res('', 'pods', 'Pod'),
    res('', 'services', 'Service'),
    res('', 'configmaps', 'ConfigMap'),
    res('', 'secrets', 'Secret'),
    res('', 'resourcequotas', 'ResourceQuota'),
    res('', 'persistentvolumes', 'PersistentVolume', false),
    res('apps', 'deployments', 'Deployment'),
    res('batch', 'jobs', 'Job'),
    res('autoscaling', 'horizontalpodautoscalers', 'HorizontalPodAutoscaler'),
    res('networking.k8s.io', 'ingresses', 'Ingress'),
    res(RBAC, 'roles', 'Role'),
    res(RBAC, 'clusterroles', 'ClusterRole', false),
    res(RBAC, 'rolebindings', 'RoleBinding'),
    res(RBAC, 'clusterrolebindings', 'ClusterRoleBinding', false),
  ],
};
const usage = (name: string, cpuMillicores: number, memoryBytes: number) => ({
  namespace: 'ns',
  name,
  cpuMillicores,
  memoryBytes,
});
const pod = (name: string, over: { metadata?: object; spec?: object; status?: object } = {}): K8sObject => ({
  metadata: meta(name, { labels: { app: name.replace(/-\d+$/, '') }, ...over.metadata }),
  spec: over.spec ?? {},
  status: over.status ?? {
    phase: 'Running',
    containerStatuses: [{ name: 'app', ready: true, state: { running: {} } }],
  },
});
const crashing = {
  phase: 'Running',
  containerStatuses: [{ name: 'app', ready: false, state: { waiting: { reason: 'CrashLoopBackOff' } } }],
};

async function show(group: string, kind: string, object: K8sObject, pods: K8sObject[] = []) {
  renderApp(
    <OverviewTab cluster="c" group={group} kind={kind} object={object} now={now} chain={[]} pods={pods} />,
    {
      client: fakeClient({
        'GET /clusters/c/discovery': () => jsonResponse(discovery),
        'GET /clusters/c/metrics/pods?namespace=ns': () =>
          jsonResponse({
            available: true,
            items: [usage('web-1', 250, 128 * 2 ** 20), usage('web-2', 50, 64 * 2 ** 20)],
          }),
      }),
    },
  );
  // the discovery answers, and with it the lists
  await vi.waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
}
/** A tile by its label: its text without the label. */
const tile = (label: string) =>
  screen
    .getAllByText(label)
    .map((l) => l.closest('.dash-tile'))
    .find((t) => t !== null)
    ?.textContent?.slice(label.length);
const panel = (name: string) => within(screen.getByRole('region', { name }));
const href = (name: string) => screen.getAllByRole('link', { name })[0]?.getAttribute('href');

beforeEach(resetLists);

describe('workloads', () => {
  const deployment = (over: object = {}) => ({
    apiVersion: 'apps/v1',
    metadata: meta('web', { annotations: { 'deployment.kubernetes.io/revision': '7' } }),
    spec: {
      replicas: 3,
      strategy: { type: 'RollingUpdate' },
      selector: { matchLabels: { app: 'web' } },
      template: {
        spec: {
          containers: [
            { name: 'app', image: 'registry:5000/shop/web:4.12', ports: [{ containerPort: 80 }] },
            { name: 'side', image: 'envoy' },
          ],
          volumes: [
            { name: 'c', configMap: { name: 'web-config' } },
            { name: 'tmp', emptyDir: {} },
          ],
        },
      },
    },
    status: { readyReplicas: 2, updatedReplicas: 3 },
    ...over,
  });

  it('a Deployment shows its replicas, pods with their usage, containers and rollout', async () => {
    lists.horizontalpodautoscalers = [
      { metadata: meta('web-scaler'), spec: { scaleTargetRef: { kind: 'Deployment', name: 'web' } } },
    ];
    await show('apps', 'Deployment', deployment(), [
      pod('web-1'),
      pod('web-2', { status: crashing }),
      pod('db-1'),
    ]);
    expect(tile('Ready')).toBe('2 of 3');
    expect(tile('Up to date')).toBe('3 of 3');
    await vi.waitFor(() => expect(tile('CPU')).toBe('300m2 pods'));
    expect(tile('Memory')).toBe('192Mi2 pods');
    const pods = panel('Pods');
    expect(pods.getAllByRole('link').map((l) => l.textContent)).toEqual(['web-1', 'web-2']);
    expect(pods.getByText('CrashLoopBackOff')).toBeInTheDocument();
    expect(pods.getByRole('meter', { name: 'CPU of web-1' })).toHaveAttribute('aria-valuenow', '100');
    const containers = panel('Containers');
    expect(containers.getByText('registry:5000/shop/web')).toBeInTheDocument();
    expect(containers.getByText('4.12')).toBeInTheDocument();
    expect(href('web-config')).toBe('/c/c/ns/ns/core/ConfigMap/web-config');
    const rollout = panel('Rollout');
    for (const text of ['RollingUpdate', '7', 'app=web', 'web-scaler'])
      expect(rollout.getByText(text)).toBeInTheDocument();
  });

  it('a DaemonSet counts the nodes it is for', async () => {
    await show('apps', 'DaemonSet', {
      apiVersion: 'apps/v1',
      metadata: meta('agent'),
      spec: { updateStrategy: { type: 'OnDelete' }, selector: { matchLabels: { app: 'agent' } } },
      status: { desiredNumberScheduled: 5, numberReady: 4, updatedNumberScheduled: 5 },
    });
    expect(tile('Ready')).toBe('4 of 5');
    expect(panel('Rollout').getByText('OnDelete')).toBeInTheDocument();
    expect(panel('Pods').getByText('None right now.')).toBeInTheDocument();
  });

  it('a Job shows how it went', async () => {
    const job = (status: object, spec: object = {}) => ({ metadata: meta('j'), spec, status });
    lists.pods = [pod('j-1', { metadata: { ownerReferences: [{ uid: 'u-j' }] } }), pod('else-1')];
    await show('batch', 'Job', job({ startTime: hour(2), completionTime: hour(1.5), succeeded: 1 }));
    expect(tile('Result')).toBe('Complete');
    expect(tile('Took')).toBe('30mstarted 2h ago');
    expect(
      panel('Pods')
        .getAllByRole('link')
        .map((l) => l.textContent),
    ).toEqual(['j-1']);
  });

  it.each([
    ['Failed', { conditions: [{ type: 'Failed', status: 'True' }], failed: 4, startTime: hour(1) }, {}],
    ['Running', { startTime: hour(1) }, {}],
    ['Suspended', {}, { suspend: true }],
  ])('a Job that is %s says so', async (text, status, spec) => {
    await show('batch', 'Job', { metadata: meta('j'), spec, status });
    expect(tile('Result')).toBe(text);
  });

  it('a CronJob shows its schedule in words, the next run in its time zone and the runs so far', async () => {
    const run = (name: string, start: number, status: object) => ({
      metadata: meta(name, { ownerReferences: [{ uid: 'u-report' }] }),
      status: { startTime: hour(start), ...status },
    });
    lists.jobs = [
      run('r-2', 1, { completionTime: hour(0.9) }),
      run('r-1', 25, { conditions: [{ type: 'Failed', status: 'True' }] }),
      { metadata: meta('other') },
    ];
    await show('batch', 'CronJob', {
      metadata: meta('report'),
      spec: { schedule: '0 12 * * *', timeZone: 'Europe/Berlin', concurrencyPolicy: 'Forbid' },
      status: { lastScheduleTime: hour(1), lastSuccessfulTime: hour(0.9) },
    });
    expect(tile('Schedule')).toBe('Every day at 12:00 Europe/Berlin0 12 * * *');
    expect(tile('Next run')).toBe('in 1.0h2026-12-27 11:00 UTC');
    await vi.waitFor(() => expect(tile('Recent runs')).toBe('1 of 2 succeededlast 1h ago'));
    expect(
      panel('Runs')
        .getAllByRole('link')
        .map((l) => l.getAttribute('aria-label')),
    ).toEqual(['r-1: Failed, 1d ago', 'r-2: Complete, 6m, 1h ago']);
    expect(screen.getByText('The next one is skipped')).toBeInTheDocument();
  });

  it('a suspended CronJob that never ran has no next run', async () => {
    await show('batch', 'CronJob', { metadata: meta('x'), spec: { schedule: '@daily', suspend: true } });
    expect(tile('Next run')).toBe('Suspended');
    expect(tile('Recent runs')).toBe('0 of 0 succeedednever ran');
    expect(screen.queryByRole('region', { name: 'Runs' })).toBeNull();
    expect(screen.getByText('Both run at once')).toBeInTheDocument();
  });

  it('a Pod shows its containers, where it runs and its volumes', async () => {
    await show('', 'Pod', {
      metadata: meta('web-1'),
      spec: {
        nodeName: 'n1',
        initContainers: [{ name: 'setup', image: 'busybox' }],
        containers: [
          {
            name: 'app',
            image: 'nginx',
            ports: [{ containerPort: 80 }],
            resources: { requests: { cpu: '1', memory: '1Gi' } },
          },
          { name: 'new', image: 'x' },
          { name: 'slow', image: 'x' },
          { name: 'soon', image: 'x' },
        ],
        volumes: [
          { name: 'conf', configMap: { name: 'settings' } },
          { name: 'data', persistentVolumeClaim: { claimName: 'disk' } },
          { name: 'tls', secret: { secretName: 'cert' } },
          { name: 'tmp', emptyDir: {} },
        ],
      },
      status: {
        podIP: '10.0.0.7',
        initContainerStatuses: [
          { name: 'setup', state: { terminated: { exitCode: 0, reason: 'Completed' } } },
        ],
        containerStatuses: [
          {
            name: 'app',
            ready: false,
            restartCount: 3,
            state: { waiting: { reason: 'CrashLoopBackOff' } },
            lastState: { terminated: { reason: 'OOMKilled' } },
          },
          { name: 'slow', ready: false, state: { running: {} } },
          { name: 'soon', state: { waiting: { reason: 'ContainerCreating' } } },
        ],
      },
    });
    const rows = panel('Containers')
      .getAllByRole('listitem')
      .map((r) => r.textContent);
    expect(rows).toEqual([
      'appnginxport 80 · requests 1 / 1Gi · 3 restarts · last ended with OOMKilledCrashLoopBackOff',
      'newxWaiting',
      'slowxNot ready',
      'soonxContainerCreating',
    ]);
    expect(panel('Init containers').getByRole('listitem')).toHaveTextContent('Completed');
    expect(href('n1')).toBe('/c/c/core/Node/n1');
    expect(href('default')).toBe('/c/c/ns/ns/core/ServiceAccount/default');
    expect(href('settings')).toBe('/c/c/ns/ns/core/ConfigMap/settings');
    expect(href('disk')).toBe('/c/c/ns/ns/core/PersistentVolumeClaim/disk');
    expect(href('cert')).toBe('/c/c/ns/ns/core/Secret/cert');
    expect(panel('Volumes').getByText('emptyDir')).toBeInTheDocument();
  });

  it('a Pod without a node says so', async () => {
    await show('', 'Pod', { metadata: meta('p'), spec: { containers: [{ name: 'a' }] } });
    expect(screen.getByText('Not placed yet')).toBeInTheDocument();
  });

  it('an autoscaler shows its replicas in their range and what it watches', async () => {
    const cpu = (side: string, value: number) => ({
      type: 'Resource',
      resource: { name: 'cpu', [side]: { averageUtilization: value } },
    });
    await show('autoscaling', 'HorizontalPodAutoscaler', {
      metadata: meta('web'),
      spec: {
        minReplicas: 2,
        maxReplicas: 4,
        scaleTargetRef: { apiVersion: 'apps/v1', kind: 'Deployment', name: 'web' },
        metrics: [
          cpu('target', 50),
          { type: 'External', external: { metric: { name: 'lag' }, target: { value: '5' } } },
        ],
      },
      status: { currentReplicas: 4, desiredReplicas: 6, currentMetrics: [cpu('current', 90)] },
    });
    expect(tile('Replicas')).toBe('4 going to 6');
    expect(tile('Range')).toBe('2–4');
    expect(href('web')).toBe('/c/c/ns/ns/apps/Deployment/web');
    expect(screen.getByRole('img', { name: '4 replicas, between 2 and 4' })).toBeInTheDocument();
    expect(screen.getByText('90% of 50%')).toBeInTheDocument();
    expect(screen.getByText('not measured, target 5')).toBeInTheDocument();
  });

  it.each([
    [{ minAvailable: 2 }, 'Keep at least 2 pods'],
    [{ minAvailable: '50%' }, 'Keep at least 50% of the pods'],
    [{ maxUnavailable: 1 }, 'Take away at most 1 pod'],
  ])('a disruption budget says its rule: %j', async (spec, rule) => {
    lists.pods = [pod('web-1'), pod('db-1')];
    await show('policy', 'PodDisruptionBudget', {
      metadata: meta('b'),
      spec: { ...spec, selector: { matchLabels: { app: 'web' } } },
      status: { currentHealthy: 1, desiredHealthy: 1, disruptionsAllowed: 0 },
    });
    expect(tile('Rule')).toBe(rule);
    expect(tile('May be evicted now')).toBe('0 podsa node drain will wait');
    expect(panel('Protected pods').getAllByRole('link')).toHaveLength(1);
  });
});

describe('configuration', () => {
  it('a ConfigMap shows its keys, opens long values and names the pods that read it', async () => {
    lists.pods = [
      pod('web-1', { spec: { containers: [{ envFrom: [{ configMapRef: { name: 'settings' } }] }] } }),
      pod('db-1'),
    ];
    await show('', 'ConfigMap', {
      metadata: meta('settings'),
      data: { currency: 'EUR', 'app.yaml': 'a: 1\nb: 2\n', 'other.yaml': 'c: 3\nd: 4\ne: 5' },
      binaryData: { logo: 'AAAA' },
    });
    expect(tile('Keys')).toBe('4');
    expect(tile('Used by')).toBe('1 pod');
    const data = panel('Data');
    expect(data.getByText('EUR')).toBeInTheDocument();
    expect(data.getByText('binary, 3B')).toBeInTheDocument();
    expect(data.getByText(/a: 1/)).toBeInTheDocument();
    await userEvent.click(data.getByRole('button', { name: 'other.yaml' }));
    expect(data.queryByText(/a: 1/)).toBeNull();
    expect(data.getByText(/c: 3/)).toBeInTheDocument();
    await userEvent.click(data.getByRole('button', { name: 'other.yaml' }));
    expect(data.queryByText(/c: 3/)).toBeNull();
  });

  it('a ConfigMap does not say nobody uses it when the pods may not be listed', async () => {
    lists.pods = 'error';
    await show('', 'ConfigMap', { metadata: meta('empty') });
    await vi.waitFor(() => expect(tile('Used by')).toBe('– pods'));
    expect(panel('Used by').getByText('You may not list pods here.')).toBeInTheDocument();
    expect(screen.getByText('It has no keys.')).toBeInTheDocument();
  });

  it('a quota shows how full each limit is, and the fullest first in a tile', async () => {
    await show('', 'ResourceQuota', {
      metadata: meta('team'),
      status: {
        hard: { pods: '10', 'requests.cpu': '4', services: '0' },
        used: { pods: '9', 'requests.cpu': '1' },
      },
    });
    expect(tile('Closest to its limit')).toBe('90%pods');
    expect(tile('Limits')).toBe('31 above 75%');
    expect(screen.getByRole('meter', { name: 'requests.cpu' })).toHaveAttribute('aria-valuenow', '25');
  });

  it('a limit range is a table per type', async () => {
    await show('', 'LimitRange', {
      metadata: meta('d'),
      spec: {
        limits: [
          { type: 'Container', default: { memory: '512Mi' }, max: { cpu: '4' } },
          { type: 'PersistentVolumeClaim', max: { storage: '1Ti' } },
        ],
      },
    });
    expect(panel('Per container').getByRole('row', { name: /^memory/ })).toHaveTextContent('memory––512Mi–');
    expect(panel('Per PersistentVolumeClaim').getByText('1Ti')).toBeInTheDocument();
  });
});

describe('network', () => {
  const service = (spec: object, status: object = {}) => ({ metadata: meta('web'), spec, status });
  it('a Service shows its pods, its ports and the Ingresses in front of it', async () => {
    lists.ingresses = [
      {
        metadata: meta('front'),
        spec: { rules: [{ http: { paths: [{ backend: { service: { name: 'web' } } }] } }] },
      },
      { metadata: meta('other'), spec: { defaultBackend: { service: { name: 'db' } } } },
    ];
    await show(
      '',
      'Service',
      service(
        {
          type: 'LoadBalancer',
          clusterIP: '10.1.0.1',
          selector: { app: 'web' },
          ports: [
            { name: 'http', port: 80, targetPort: 8080, nodePort: 30080 },
            { port: 53, protocol: 'UDP' },
          ],
        },
        { loadBalancer: { ingress: [{ hostname: 'lb.example' }] } },
      ),
      [pod('web-1'), pod('web-2', { status: crashing }), pod('db-1')],
    );
    expect(tile('Ready pods')).toBe('1 of 2behind this Service');
    expect(tile('Type')).toBe('LoadBalancer10.1.0.1');
    await vi.waitFor(() => expect(tile('Ingresses')).toBe('1front'));
    const reached = panel('How it is reached');
    expect(reached.getByText('lb.example')).toBeInTheDocument();
    expect(reached.getByText('pod :8080')).toBeInTheDocument();
    expect(reached.getByText('TCP · http · node port 30080')).toBeInTheDocument();
    expect(reached.getByText('pod :53')).toBeInTheDocument();
    expect(panel('Pods').getAllByRole('link')).toHaveLength(2);
  });

  it('a Service whose pods are all gone says nothing answers', async () => {
    await show('', 'Service', service({ selector: { app: 'x' }, clusterIP: 'None' }));
    expect(tile('Ready pods')).toBe('0 of 0nothing answers');
    expect(tile('Type')).toBe('ClusterIPheadless');
  });

  it('a Service without a selector or for a name outside has no pods to count', async () => {
    lists.ingresses = 'error';
    await show('', 'Service', service({ type: 'ExternalName', externalName: 'db.example' }));
    expect(tile('Type')).toBe('ExternalNamedb.example');
    expect(screen.queryByText('Ready pods')).toBeNull();
    await vi.waitFor(() => expect(tile('Ingresses')).toBe('–you may not list them'));
    expect(screen.queryByText(/has no selector/)).toBeNull();
  });

  it('a Service with addresses set by hand says so', async () => {
    await show('', 'Service', service({ ports: [{ port: 5432 }] }));
    expect(screen.getByText(/has no selector/)).toBeInTheDocument();
  });

  it('an Ingress shows its routes, which are secured, and where it answers', async () => {
    await show('networking.k8s.io', 'Ingress', {
      metadata: meta('i'),
      spec: {
        ingressClassName: 'nginx',
        tls: [{ hosts: ['*.example'], secretName: 'wild' }],
        defaultBackend: { resource: { kind: 'Bucket', name: 'static' } },
        rules: [
          {
            host: 'a.example',
            http: {
              paths: [
                { path: '/api', backend: { service: { name: 'api', port: { number: 80 } } } },
                { backend: {} },
              ],
            },
          },
          { http: { paths: [{ backend: { service: { name: 'web', port: { name: 'http' } } } }] } },
        ],
      },
      status: { loadBalancer: { ingress: [{ ip: '1.2.3.4' }] } },
    });
    expect(tile('Hosts')).toBe('2a.example, any');
    expect(tile('HTTPS')).toBe('1 of 2');
    const routes = panel('Routes')
      .getAllByRole('listitem')
      .map((r) => r.textContent);
    expect(routes).toEqual([
      'a.example/apiapi:80',
      'a.example/no service',
      '*/web:http',
      'everything elsestatic',
    ]);
    expect(panel('Routes').getAllByRole('img', { name: 'HTTPS' })).toHaveLength(2);
    expect(href('api')).toBe('/c/c/ns/ns/core/Service/api');
    expect(href('wild')).toBe('/c/c/ns/ns/core/Secret/wild');
    expect(screen.getByText('1.2.3.4')).toBeInTheDocument();
  });

  it('an Ingress without routes says so; a certificate without hosts covers all', async () => {
    await show('networking.k8s.io', 'Ingress', { metadata: meta('i'), spec: { tls: [{}] } });
    expect(screen.getByText('It has no routes.')).toBeInTheDocument();
    expect(screen.getByText('Not assigned yet')).toBeInTheDocument();
  });

  it('Endpoints list the addresses, the ready ones first', async () => {
    const address = (ip: string, name: string) => ({ ip, nodeName: 'n1', targetRef: { kind: 'Pod', name } });
    await show('', 'Endpoints', {
      metadata: meta('web'),
      subsets: [
        {
          addresses: [address('10.0.0.1', 'web-1')],
          notReadyAddresses: [address('10.0.0.2', 'web-2')],
          ports: [{ port: 8080 }],
        },
      ],
    });
    expect(tile('Ready addresses')).toBe('1 of 2');
    expect(tile('Port')).toBe(':8080');
    const rows = panel('Addresses').getAllByRole('row').slice(1);
    expect(rows.map((r) => r.textContent)).toEqual(['10.0.0.1Readyweb-1n1', '10.0.0.2Not readyweb-2n1']);
  });

  it('a policy says in words what it lets in and out', async () => {
    lists.pods = [pod('web-1'), pod('db-1')];
    await show('networking.k8s.io', 'NetworkPolicy', {
      metadata: meta('p'),
      spec: {
        podSelector: { matchLabels: { app: 'web' } },
        policyTypes: ['Ingress', 'Egress'],
        ingress: [
          {
            from: [
              { namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'shop' } } },
              { podSelector: { matchExpressions: [{ key: 'tier', operator: 'Exists' }] } },
              { namespaceSelector: {}, podSelector: { matchLabels: { app: 'api' } } },
            ],
            ports: [{ port: 80 }, { port: 8000, endPort: 8100, protocol: 'UDP' }, {}],
          },
          {},
        ],
        egress: [{ to: [{ ipBlock: { cidr: '10.0.0.0/8', except: ['10.1.0.0/16'] } }] }],
      },
    });
    expect(tile('Applies to')).toBe('1 podapp=web');
    expect(tile('Controls')).toBe('incoming and outgoingtraffic');
    const lines = (name: string) =>
      panel(name)
        .getAllByRole('listitem')
        .map((l) => l.textContent);
    expect(lines('Allowed in')).toEqual([
      'Allowedevery pod in namespaces “shop”, pods “has tier” of this namespace, pods “api” in every namespaceTCP :80UDP :8000–8100TCP',
      'Allowedanyoneany port',
    ]);
    expect(lines('Allowed out')).toEqual(['Allowedaddresses in 10.0.0.0/8 except 10.1.0.0/16any port']);
  });

  it('a policy without rules blocks, for every pod it may not even list', async () => {
    lists.pods = 'error';
    await show('networking.k8s.io', 'NetworkPolicy', { metadata: meta('deny'), spec: { podSelector: {} } });
    await vi.waitFor(() => expect(tile('Applies to')).toBe('– podsevery pod of the namespace'));
    expect(tile('Controls')).toBe('incomingtraffic');
    expect(panel('Allowed in').getByText('Nothing')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Allowed out' })).toBeNull();
  });
});

describe('storage', () => {
  it('a claim shows its size, its volume and the pods that mount it', async () => {
    await show(
      '',
      'PersistentVolumeClaim',
      {
        metadata: meta('data'),
        spec: { volumeName: 'pv-1', storageClassName: 'gp3', accessModes: ['ReadWriteOnce', 'Odd'] },
        status: { phase: 'Bound', capacity: { storage: '100Gi' } },
      },
      [pod('web-1', { spec: { volumes: [{ persistentVolumeClaim: { claimName: 'data' } }] } }), pod('db-1')],
    );
    expect(tile('Size')).toBe('100Gi');
    expect(tile('Status')).toBe('Bound');
    expect(tile('Access')).toBe('Written by one node, Odd');
    expect(href('pv-1')).toBe('/c/c/core/PersistentVolume/pv-1');
    expect(panel('Mounted by').getAllByRole('link')).toHaveLength(1);
  });

  it('a claim that waits says so', async () => {
    await show('', 'PersistentVolumeClaim', {
      metadata: meta('data'),
      spec: {},
      status: { phase: 'Pending' },
    });
    expect(tile('Status')).toBe('Pending');
    expect(screen.getByText('Not bound yet')).toBeInTheDocument();
    expect(tile('Size')).toBe('–');
  });

  it.each([
    ['Retain', 'Data is keptRetain'],
    ['Delete', 'Data is deletedDelete'],
  ])('a volume says what happens to the data: %s', async (persistentVolumeReclaimPolicy, text) => {
    await show('', 'PersistentVolume', {
      metadata: meta('pv', { namespace: undefined }),
      spec: {
        persistentVolumeReclaimPolicy,
        capacity: { storage: '1Ti' },
        ...(persistentVolumeReclaimPolicy === 'Retain' && { claimRef: { namespace: 'ns', name: 'data' } }),
      },
      status: { phase: 'Released' },
    });
    expect(tile('If the claim is deleted')).toBe(text);
    if (persistentVolumeReclaimPolicy === 'Retain')
      expect(href('data')).toBe('/c/c/ns/ns/core/PersistentVolumeClaim/data');
    else expect(screen.getByText('Nobody')).toBeInTheDocument();
  });

  it('a storage class shows how it makes volumes, and those it made', async () => {
    const volume = (name: string, storageClassName: string) => ({
      metadata: { name },
      spec: { storageClassName, capacity: { storage: '10Gi' }, claimRef: { namespace: 'ns', name: 'd' } },
    });
    lists.persistentvolumes = [volume('a', 'gp3'), volume('b', 'gp3'), volume('c', 'old')];
    await show('storage.k8s.io', 'StorageClass', {
      metadata: { name: 'gp3', annotations: { 'storageclass.kubernetes.io/is-default-class': 'true' } },
      provisioner: 'ebs.csi.aws.com',
      volumeBindingMode: 'WaitForFirstConsumer',
      reclaimPolicy: 'Delete',
      allowVolumeExpansion: true,
      parameters: { encrypted: 'true' },
    });
    await vi.waitFor(() => expect(tile('Volumes')).toBe('220Gi in all'));
    expect(tile('Default class')).toBe('Yes');
    expect(screen.getByText('When the first pod needs it')).toBeInTheDocument();
    expect(screen.getByText('encrypted: true')).toBeInTheDocument();
    expect(
      panel('Volumes')
        .getAllByRole('link')
        .map((l) => l.textContent),
    ).toEqual(['a', 'b']);
  });
});

describe('access', () => {
  const binding = (name: string, role: object, subjects: object[], namespace?: string) => ({
    metadata: { name, uid: name, ...(namespace && { namespace }) },
    roleRef: role,
    subjects,
  });
  const account = { kind: 'ServiceAccount', name: 'bot', namespace: 'ns' };

  it('a role shows its power, its rules and who has it', async () => {
    lists.rolebindings = [
      binding('mine', { kind: 'Role', name: 'edit' }, [account, { kind: 'User', name: 'ada' }], 'ns'),
      binding('elsewhere', { kind: 'Role', name: 'edit' }, [account], 'other'),
    ];
    lists.clusterrolebindings = [binding('wide', { kind: 'ClusterRole', name: 'edit' }, [account])];
    await show(RBAC, 'Role', {
      metadata: meta('edit'),
      rules: [
        { apiGroups: [''], resources: ['secrets'], verbs: ['get'], resourceNames: ['one'] },
        { apiGroups: ['*'], resources: ['*'], verbs: ['delete'] },
        { nonResourceURLs: ['/healthz'], verbs: ['*'] },
      ],
    });
    expect(tile('Power')).toBe('Can change things');
    expect(tile('Reads Secrets')).toBe('Yes');
    await vi.waitFor(() => expect(tile('Given to')).toBe('2 subjectsby 1 binding'));
    const rules = panel('What it allows');
    expect(rules.getAllByRole('row').map((r) => r.textContent)).toEqual([
      'ResourcesVerbs',
      'secretscore · only oneget',
      'everythingevery API groupdelete',
      '/healthzevery verb',
    ]);
    expect(href('mine')).toBe(`/c/c/ns/ns/${RBAC}/RoleBinding/mine`);
  });

  it('a role says when some bindings may be missing, and when there are none', async () => {
    lists.clusterrolebindings = 'error';
    await show(RBAC, 'ClusterRole', { metadata: { name: 'view' }, rules: [] });
    expect(await screen.findByText(/some may be missing/)).toBeInTheDocument();
    expect(screen.queryByText('No binding uses this role.')).toBeNull();
    expect(tile('Power')).toBe('Nothing');
  });

  it('a role that nobody has says so', async () => {
    await show(RBAC, 'ClusterRole', { metadata: { name: 'view' } });
    expect(await screen.findByText('No binding uses this role.')).toBeInTheDocument();
  });

  it('a binding shows who gets which role, where, and what it allows', async () => {
    lists.clusterroles = [
      {
        metadata: { name: 'view' },
        rules: [{ apiGroups: ['apps'], resources: ['deployments'], verbs: ['list'] }],
      },
    ];
    await show(RBAC, 'ClusterRoleBinding', {
      metadata: { name: 'b' },
      roleRef: { kind: 'ClusterRole', name: 'view' },
      subjects: [account, { kind: 'Group', name: 'ops' }],
    });
    expect(tile('Where')).toBe('Whole cluster');
    expect(tile('Given to')).toBe('2 subjects');
    expect(href('view')).toBe(`/c/c/${RBAC}/ClusterRole/view`);
    expect(href('bot')).toBe('/c/c/ns/ns/core/ServiceAccount/bot');
    expect(panel('Who gets it').getByText('ops')).toBeInTheDocument();
    expect(await screen.findByText('deployments')).toBeInTheDocument();
  });

  it('an account shows its roles and the pods that run as it', async () => {
    lists.pods = [pod('web-1', { spec: { serviceAccountName: 'bot' } }), pod('db-1')];
    lists.rolebindings = [
      binding('b1', { kind: 'Role', name: 'edit' }, [account], 'ns'),
      binding('b2', { kind: 'Role', name: 'edit' }, [{ kind: 'User', name: 'bot' }], 'ns'),
    ];
    lists.clusterrolebindings = [binding('b3', { kind: 'ClusterRole', name: 'view' }, [account])];
    await show('', 'ServiceAccount', { metadata: meta('bot') });
    await vi.waitFor(() => expect(tile('Roles')).toBe('2edit, view'));
    expect(tile('Used by')).toBe('1 pod');
    expect(href('edit')).toBe(`/c/c/ns/ns/${RBAC}/Role/edit`);
    expect(href('view')).toBe(`/c/c/${RBAC}/ClusterRole/view`);
  });

  it('pods without an account run as "default"', async () => {
    lists.pods = [pod('web-1')];
    await show('', 'ServiceAccount', { metadata: meta('default') });
    await vi.waitFor(() => expect(tile('Used by')).toBe('1 pod'));
    expect(tile('Roles')).toBe('0no rights of its own');
  });
});

describe('cluster', () => {
  it('a node shows its machine, its capacity and only its own pods', async () => {
    lists.pods = [pod('web-1')];
    await show('', 'Node', {
      metadata: meta('n1', { namespace: undefined, labels: { 'karpenter.sh/nodepool': 'general' } }),
      spec: {
        taints: [
          { key: 'dedicated', value: 'gpu', effect: 'NoSchedule' },
          { key: 'x', effect: 'NoExecute' },
        ],
      },
      status: {
        capacity: { cpu: '4', memory: '16777216Ki', 'hugepages-1Gi': '0' },
        allocatable: { cpu: '3920m', memory: '15Gi' },
        addresses: [{ type: 'InternalIP', address: '10.0.0.4' }],
      },
    });
    await vi.waitFor(() =>
      expect(asked.find((k) => k.resource === 'pods')).toMatchObject({
        namespace: '',
        fieldSelector: 'spec.nodeName=n1',
      }),
    );
    const capacity = panel('Capacity');
    expect(capacity.getAllByRole('row').map((r) => r.textContent)).toEqual([
      'ResourceCapacityFor pods',
      'cpu43920m',
      'memory16Gi15Gi',
    ]);
    expect(screen.getByText('dedicated=gpu: NoSchedule')).toBeInTheDocument();
    expect(screen.getByText('x: NoExecute')).toBeInTheDocument();
    expect(href('general')).toBe('/c/c/karpenter.sh/NodePool/general');
  });

  it('a node without taints says none', async () => {
    await show('', 'Node', { metadata: meta('n1') });
    expect(screen.getByText('none')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Capacity' })).toBeNull();
  });

  it('a namespace shows what is in it and how full its quota is', async () => {
    lists.pods = [pod('web-1'), pod('web-2', { status: crashing })];
    lists.deployments = [{ metadata: meta('web') }];
    lists.resourcequotas = [{ metadata: meta('q'), status: { hard: { pods: '4' }, used: { pods: '2' } } }];
    renderApp(
      <OverviewTab
        cluster="c"
        group=""
        kind="Namespace"
        object={{ metadata: { name: 'ns' }, status: { phase: 'Active' } }}
        now={now}
        chain={[]}
        pods={[]}
      />,
      { client: fakeClient({ 'GET /clusters/c/discovery': () => jsonResponse(discovery) }) },
    );
    expect(
      await screen.findByRole('img', { name: 'Pods by state: 1 Running, 1 Failing' }),
    ).toBeInTheDocument();
    expect(tile('Status')).toBe('Active');
    expect(panel('What is in it').getByText('Deployments').closest('li')).toHaveTextContent('1');
    expect(tile('Closest to its limit')).toBe('50%pods');
  });
});

describe('every other kind', () => {
  it('shows its status, short columns as tiles and the rest as facts', async () => {
    await show('cert-manager.io', 'Certificate', {
      metadata: meta('front'),
      spec: { secretName: 'front-tls', issuerRef: { name: 'letsencrypt' } },
      status: {
        notAfter: new Date(now + 9 * 86_400_000).toISOString(),
        renewalTime: new Date(now - 2 * 86_400_000).toISOString(),
        conditions: [{ type: 'Ready', status: 'False', reason: 'Issuing' }],
      },
    });
    expect(tile('Status')).toBe('Issuing');
    expect(tile('Age')).toBe('2d');
    const details = panel('Details');
    expect(details.getByText('front-tls')).toBeInTheDocument();
    expect(details.getByText('in 9 days (2027-01-05)')).toBeInTheDocument();
    expect(details.getByText('2 days ago (2026-12-25)')).toBeInTheDocument();
    expect(details.queryByText('False')).toBeNull();
  });

  it('is never empty: an object with nothing but a name has its age', async () => {
    await show('example.com', 'Widget', { metadata: meta('w') });
    expect(tile('Age')).toBe('2d');
  });

  it('shows labels in order, and annotations as text, short, or as safe links', async () => {
    const long = 'x'.repeat(250);
    await show('', 'ConfigMap', {
      metadata: meta('c', {
        labels: { b: '2', a: '1' },
        annotations: { big: long, docs: 'https://example.com/a', evil: 'javascript:alert(1)' },
      }),
    });
    const tags = panel('Labels and annotations');
    expect(tags.getAllByRole('listitem').map((l) => l.textContent)).toEqual(['a=1', 'b=2']);
    expect(tags.getByRole('link', { name: 'https://example.com/a' })).toHaveAttribute(
      'rel',
      'noopener noreferrer',
    );
    expect(tags.queryByRole('link', { name: /javascript/ })).toBeNull();
    expect(tags.queryByText(long)).toBeNull();
    await userEvent.click(tags.getByRole('button', { name: 'show more' }));
    expect(tags.getByText(long)).toBeInTheDocument();
    await userEvent.click(tags.getByRole('button', { name: 'show less' }));
    expect(tags.getByText(`${'x'.repeat(200)}…`)).toBeInTheDocument();
  });
});

it('a long list of pods starts with twenty', async () => {
  await show(
    'apps',
    'Deployment',
    {
      apiVersion: 'apps/v1',
      metadata: meta('web'),
      spec: { replicas: 25, selector: { matchLabels: { app: 'web' } } },
    },
    Array.from({ length: 25 }, (_, i) => pod(`web-${i + 1}`)),
  );
  const pods = panel('Pods');
  expect(pods.getAllByRole('link')).toHaveLength(20);
  await userEvent.click(pods.getByRole('button', { name: 'Show all 25' }));
  expect(pods.getAllByRole('link')).toHaveLength(25);
});
