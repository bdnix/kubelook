// More of the made-up cluster: objects of the kinds that the first demo left empty or nearly empty.
import { ago, objects } from '../data';
import { get, getArray, getString } from '../../lib/path';
import { podsForService } from '../../lib/related';
import type { K8sObject } from '../../state/live';

const DAY = 1440;
const patch = (resource: string, name: string, body: K8sObject) => {
  const o = objects[resource]?.find((x) => get(x, 'metadata.name') === name);
  if (o) Object.assign(o, body);
};
const add = (resource: string, apiVersion: string, kind: string, ns: string, name: string, body: K8sObject) =>
  (objects[resource] ??= []).push({
    apiVersion,
    kind,
    metadata: {
      uid: `${resource}/${ns}/${name}`,
      name,
      ...(ns && { namespace: ns }),
      resourceVersion: '84211',
      creationTimestamp: ago(30 * DAY),
    },
    ...body,
  });

for (const s of objects.services ?? []) {
  const pods = podsForService(s, objects.pods ?? []);
  const address = (p: K8sObject) => ({
    ip: getString(p, 'status.podIP'),
    nodeName: getString(p, 'spec.nodeName'),
    targetRef: { kind: 'Pod', name: get(p, 'metadata.name'), namespace: get(p, 'metadata.namespace') },
  });
  const up = (p: K8sObject) =>
    getArray(p, 'status.conditions').some((c) => get(c, 'type') === 'Ready' && get(c, 'status') === 'True');
  const placed = pods.filter((p) => getString(p, 'status.podIP') !== '');
  add('endpoints', 'v1', 'Endpoints', getString(s, 'metadata.namespace'), getString(s, 'metadata.name'), {
    subsets: [
      {
        addresses: placed.filter(up).map(address),
        notReadyAddresses: placed.filter((p) => !up(p)).map(address),
        ports: getArray(s, 'spec.ports').map((p) => ({
          name: get(p, 'name'),
          port: get(p, 'targetPort'),
          protocol: 'TCP',
        })),
      },
    ],
  });
}

const policy = (ns: string, name: string, spec: object) =>
  add('networkpolicies', 'networking.k8s.io/v1', 'NetworkPolicy', ns, name, { spec });
policy('payments', 'allow-checkout', {
  podSelector: { matchLabels: { 'app.kubernetes.io/name': 'checkout' } },
  policyTypes: ['Ingress', 'Egress'],
  ingress: [
    {
      from: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'shop' } } }],
      ports: [{ port: 8443, protocol: 'TCP' }],
    },
  ],
  egress: [
    {
      to: [{ podSelector: { matchLabels: { 'app.kubernetes.io/name': 'postgres' } } }],
      ports: [{ port: 5432, protocol: 'TCP' }],
    },
    { to: [{ ipBlock: { cidr: '203.0.113.0/24' } }], ports: [{ port: 443, protocol: 'TCP' }] },
  ],
});

patch('resourcequotas', 'team', {
  spec: {},
  status: {
    hard: {
      'requests.cpu': '20',
      'requests.memory': '64Gi',
      'limits.memory': '96Gi',
      pods: '12',
      persistentvolumeclaims: '10',
    },
    used: {
      'requests.cpu': '7',
      'requests.memory': '23Gi',
      'limits.memory': '78Gi',
      pods: '11',
      persistentvolumeclaims: '3',
    },
  },
});
patch('limitranges', 'defaults', {
  spec: {
    limits: [
      {
        type: 'Container',
        default: { cpu: '500m', memory: '512Mi' },
        defaultRequest: { cpu: '100m', memory: '256Mi' },
        min: { cpu: '10m', memory: '16Mi' },
        max: { cpu: '4', memory: '8Gi' },
      },
      { type: 'PersistentVolumeClaim', min: { storage: '1Gi' }, max: { storage: '500Gi' } },
    ],
  },
});
patch('storageclasses', 'gp3', { parameters: { type: 'gp3', encrypted: 'true', iops: '3000' } });

// Limits that fit what the pods use.
for (const p of objects.pods ?? [])
  for (const c of getArray(p, 'spec.containers') as { name: string; resources?: object }[])
    if (c.name === 'postgres' || c.name === 'search')
      c.resources = { requests: { cpu: '500m', memory: '1536Mi' }, limits: { memory: '2560Mi' } };
    else c.resources ??= { requests: { cpu: '50m', memory: '64Mi' }, limits: { memory: '128Mi' } };
// The pods of postgres mount their claims.
for (const p of objects.pods ?? []) {
  const name = getString(p, 'metadata.name');
  if (/^postgres-\d$/.test(name))
    getArray(p, 'spec.volumes').push({
      name: 'data',
      persistentVolumeClaim: { claimName: `data-${name}` },
    });
}
// Older runs of the CronJobs, so that their history has something to show.
for (const [cron, every, runs, failed] of [
  ['cache-warmup', 10, 11, [4]],
  ['nightly-report', DAY, 6, [2]],
] as const)
  for (let i = 1; i <= runs; i++) {
    const start = (cron === 'cache-warmup' ? 4 : 540) + i * every;
    const ok = !(failed as readonly number[]).includes(i);
    add('jobs', 'batch/v1', 'Job', 'shop', `${cron}-${29385310 - i * every}`, {
      spec: {
        completions: 1,
        parallelism: 1,
        backoffLimit: 3,
        template: { spec: { containers: [{ name: 'job', image: 'registry.example.com/shop/jobs:1.7.0' }] } },
      },
      status: {
        startTime: ago(start),
        ...(ok
          ? {
              succeeded: 1,
              completionTime: ago(start - (cron === 'cache-warmup' ? 1 + (i % 3) : 5 + (i % 4))),
            }
          : { failed: 4 }),
        conditions: [
          {
            type: ok ? 'Complete' : 'Failed',
            status: 'True',
            reason: ok ? 'CompletionsReached' : 'BackoffLimitExceeded',
            message: ok ? '' : 'Job has reached the specified backoff limit',
            lastTransitionTime: ago(start - 3),
          },
        ],
      },
    });
    const job = objects.jobs?.at(-1);
    Object.assign(job?.metadata as object, {
      creationTimestamp: ago(start),
      ownerReferences: [
        {
          apiVersion: 'batch/v1',
          kind: 'CronJob',
          name: cron,
          uid: `cronjobs/shop/${cron}`,
          controller: true,
        },
      ],
    });
  }
// Warnings of the last hour, so that the timeline has a shape.
for (const [i, [minutes, reason, kind, name, ns, message]] of (
  [
    [
      52,
      'Unhealthy',
      'Pod',
      'search-5c8f7d9b6-x2v9k',
      'shop',
      'Readiness probe failed: HTTP probe failed with statuscode: 503',
    ],
    [
      49,
      'Unhealthy',
      'Pod',
      'search-5c8f7d9b6-x2v9k',
      'shop',
      'Readiness probe failed: HTTP probe failed with statuscode: 503',
    ],
    [
      47,
      'BackoffLimitExceeded',
      'Job',
      'schema-migration',
      'shop',
      'Job has reached the specified backoff limit',
    ],
    [
      38,
      'Unhealthy',
      'Pod',
      'web-6f9c4d7b8-m4hzt',
      'shop',
      'Liveness probe failed: context deadline exceeded',
    ],
    [34, 'BackOff', 'Pod', 'recommendations-84b6c5d9f-x2v9k', 'shop', 'Back-off restarting failed container'],
    [33, 'Failed', 'Pod', 'ledger-5c8f7d9b6-x2v9k', 'payments', 'Error: ErrImagePull'],
    [32, 'Failed', 'Pod', 'ledger-5c8f7d9b6-m4hzt', 'payments', 'Error: ErrImagePull'],
    [31, 'BackOff', 'Pod', 'recommendations-84b6c5d9f-m4hzt', 'shop', 'Back-off restarting failed container'],
    [28, 'BackOff', 'Pod', 'recommendations-84b6c5d9f-x2v9k', 'shop', 'Back-off restarting failed container'],
    [27, 'Failed', 'Pod', 'ledger-5c8f7d9b6-x2v9k', 'payments', 'Error: ImagePullBackOff'],
    [
      26,
      'FailedScheduling',
      'Pod',
      'fraud-scoring-84b6c5d9f-x2v9k',
      'payments',
      '0/5 nodes are available: 5 Insufficient nvidia.com/gpu.',
    ],
    [22, 'BackOff', 'Pod', 'recommendations-84b6c5d9f-m4hzt', 'shop', 'Back-off restarting failed container'],
    [
      21,
      'FailedScheduling',
      'Pod',
      'fraud-scoring-84b6c5d9f-x2v9k',
      'payments',
      '0/5 nodes are available: 5 Insufficient nvidia.com/gpu.',
    ],
    [16, 'BackOff', 'Pod', 'recommendations-84b6c5d9f-x2v9k', 'shop', 'Back-off restarting failed container'],
    [15, 'Failed', 'Pod', 'ledger-5c8f7d9b6-m4hzt', 'payments', 'Error: ImagePullBackOff'],
  ] as const
).entries()) {
  add('events', 'v1', 'Event', ns, `${name}.${i}`, {
    type: 'Warning',
    reason,
    message,
    count: 1,
    involvedObject: {
      kind,
      name,
      namespace: ns,
      uid: getString(
        Object.values(objects)
          .flat()
          .find((o) => o.kind === kind && get(o, 'metadata.name') === name),
        'metadata.uid',
      ),
    },
    lastTimestamp: ago(minutes),
    firstTimestamp: ago(minutes),
    source: { component: 'kubelet' },
  });
  Object.assign(objects.events?.at(-1)?.metadata as object, { creationTimestamp: ago(minutes) });
}
