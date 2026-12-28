// A made-up cluster for the demo page (demo.html): the objects every screen is shown with. Nothing here is real.
import type { K8sObject } from '../state/live';
import { FLUX_KINDS } from '../kinds/flux';

const START = Date.now();
export const ago = (minutes: number): string =>
  `${new Date(START - minutes * 60_000).toISOString().slice(0, 19)}Z`;
const HOUR = 60;
const DAY = 24 * HOUR;

/** Every object, by plural resource name. */
export const objects: Record<string, K8sObject[]> = {};

export interface Served {
  group: string;
  version: string;
  resource: string;
  kind: string;
  namespaced: boolean;
  verbs: string[];
  preferred: boolean;
  servedVersions: string[];
}
export const served: Served[] = [];
const VERBS = ['get', 'list', 'watch', 'create', 'update', 'patch', 'delete'];

function serve(group: string, version: string, resource: string, kind: string, namespaced = true): void {
  served.push({
    group,
    version,
    resource,
    kind,
    namespaced,
    verbs: VERBS,
    preferred: true,
    servedVersions: [version],
  });
  objects[resource] ??= [];
}

type Meta = Record<string, unknown> & { age?: number };

/** Adds one object of a served resource; `age` is in minutes. */
function add(
  resource: string,
  namespace: string,
  name: string,
  body: K8sObject = {},
  meta: Meta = {},
): K8sObject {
  const s = served.find((x) => x.resource === resource);
  if (!s) throw new Error(`not served: ${resource}`);
  const { age = 12 * DAY, ...rest } = meta;
  const o: K8sObject = {
    apiVersion: s.group === '' ? s.version : `${s.group}/${s.version}`,
    kind: s.kind,
    metadata: {
      uid: `${resource}/${namespace}/${name}`,
      name,
      ...(namespace && { namespace }),
      resourceVersion: '84211',
      creationTimestamp: ago(age),
      ...rest,
    },
    ...body,
  };
  objects[resource]?.push(o);
  return o;
}

const condition = (type: string, status = 'True', reason = type, message = '', minutes = 3 * DAY) => ({
  type,
  status,
  reason,
  message,
  lastTransitionTime: ago(minutes),
});
const ready = (status = 'True', reason = 'Ready', message = '') => ({
  status: { conditions: [condition('Ready', status, reason, message)] },
});
const ownedBy = (kind: string, name: string, uid: string, apiVersion = 'apps/v1') => ({
  ownerReferences: [{ apiVersion, kind, name, uid, controller: true }],
});

for (const [group, version, resource, kind, namespaced] of [
  ['', 'v1', 'pods', 'Pod'],
  ['', 'v1', 'services', 'Service'],
  ['', 'v1', 'endpoints', 'Endpoints'],
  ['', 'v1', 'configmaps', 'ConfigMap'],
  ['', 'v1', 'secrets', 'Secret'],
  ['', 'v1', 'serviceaccounts', 'ServiceAccount'],
  ['', 'v1', 'persistentvolumeclaims', 'PersistentVolumeClaim'],
  ['', 'v1', 'events', 'Event'],
  ['events.k8s.io', 'v1', 'events', 'Event'],
  ['', 'v1', 'resourcequotas', 'ResourceQuota'],
  ['', 'v1', 'limitranges', 'LimitRange'],
  ['', 'v1', 'persistentvolumes', 'PersistentVolume', false],
  ['', 'v1', 'nodes', 'Node', false],
  ['', 'v1', 'namespaces', 'Namespace', false],
  ['apps', 'v1', 'deployments', 'Deployment'],
  ['apps', 'v1', 'statefulsets', 'StatefulSet'],
  ['apps', 'v1', 'daemonsets', 'DaemonSet'],
  ['apps', 'v1', 'replicasets', 'ReplicaSet'],
  ['batch', 'v1', 'jobs', 'Job'],
  ['batch', 'v1', 'cronjobs', 'CronJob'],
  ['autoscaling', 'v2', 'horizontalpodautoscalers', 'HorizontalPodAutoscaler'],
  ['policy', 'v1', 'poddisruptionbudgets', 'PodDisruptionBudget'],
  ['networking.k8s.io', 'v1', 'ingresses', 'Ingress'],
  ['networking.k8s.io', 'v1', 'networkpolicies', 'NetworkPolicy'],
  ['storage.k8s.io', 'v1', 'storageclasses', 'StorageClass', false],
  ['rbac.authorization.k8s.io', 'v1', 'roles', 'Role'],
  ['rbac.authorization.k8s.io', 'v1', 'rolebindings', 'RoleBinding'],
  ['rbac.authorization.k8s.io', 'v1', 'clusterroles', 'ClusterRole', false],
  ['rbac.authorization.k8s.io', 'v1', 'clusterrolebindings', 'ClusterRoleBinding', false],
  ['apiextensions.k8s.io', 'v1', 'customresourcedefinitions', 'CustomResourceDefinition', false],
  ['karpenter.sh', 'v1', 'nodepools', 'NodePool', false],
  ['karpenter.sh', 'v1', 'nodeclaims', 'NodeClaim', false],
  ['karpenter.k8s.aws', 'v1', 'ec2nodeclasses', 'EC2NodeClass', false],
  ['keda.sh', 'v1alpha1', 'scaledobjects', 'ScaledObject'],
  ['external-secrets.io', 'v1', 'externalsecrets', 'ExternalSecret'],
  ['external-secrets.io', 'v1', 'secretstores', 'SecretStore'],
  ['ricoberger.de', 'v1alpha1', 'vaultsecrets', 'VaultSecret'],
  ['cert-manager.io', 'v1', 'certificates', 'Certificate'],
  ['cert-manager.io', 'v1', 'clusterissuers', 'ClusterIssuer', false],
  ['gateway.networking.k8s.io', 'v1', 'gateways', 'Gateway'],
  ['gateway.networking.k8s.io', 'v1', 'httproutes', 'HTTPRoute'],
  ['gateway.networking.k8s.io', 'v1', 'gatewayclasses', 'GatewayClass', false],
  ['aquasecurity.github.io', 'v1alpha1', 'vulnerabilityreports', 'VulnerabilityReport'],
  ['aquasecurity.github.io', 'v1alpha1', 'configauditreports', 'ConfigAuditReport'],
  ['aquasecurity.github.io', 'v1alpha1', 'exposedsecretreports', 'ExposedSecretReport'],
  ['kyverno.io', 'v1', 'clusterpolicies', 'ClusterPolicy', false],
  ['wgpolicyk8s.io', 'v1alpha2', 'policyreports', 'PolicyReport'],
  ['constraints.gatekeeper.sh', 'v1beta1', 'k8srequiredlabels', 'K8sRequiredLabels', false],
  ['databases.example.com', 'v1', 'backups', 'Backup'],
] as [string, string, string, string, boolean?][])
  serve(group, version, resource, kind, namespaced ?? true);
for (const k of FLUX_KINDS.filter((x) =>
  ['GitRepository', 'HelmRepository', 'Kustomization', 'HelmRelease', 'Alert', 'Provider'].includes(x.kind),
))
  serve(k.group, k.kind === 'HelmRelease' ? 'v2' : 'v1', k.resource, k.kind);

for (const n of ['default', 'flux-system', 'kube-system', 'monitoring', 'payments', 'shop'])
  add(
    'namespaces',
    '',
    n,
    { status: { phase: 'Active' } },
    { age: 210 * DAY, labels: { 'kubernetes.io/metadata.name': n } },
  );

// --- nodes ---
const NODES: [
  name: string,
  pool: string,
  type: string,
  zone: string,
  capacity: string,
  cpu: number,
  memory: number,
][] = [
  ['ip-10-0-12-41', 'general', 'm7g.xlarge', 'eu-west-1a', 'on-demand', 4, 16],
  ['ip-10-0-27-103', 'general', 'm7g.xlarge', 'eu-west-1b', 'on-demand', 4, 16],
  ['ip-10-0-31-8', 'general', 'm7g.2xlarge', 'eu-west-1c', 'spot', 8, 32],
  ['ip-10-0-14-220', 'batch', 'c7g.2xlarge', 'eu-west-1a', 'spot', 8, 16],
  ['ip-10-0-29-77', 'batch', 'c7g.xlarge', 'eu-west-1b', 'spot', 4, 8],
];
export const nodeNames = NODES.map(([n]) => n);
NODES.forEach(([name, pool, type, zone, capacityType, cpu, memory], i) => {
  const labels = {
    'karpenter.sh/nodepool': pool,
    'karpenter.sh/capacity-type': capacityType,
    'topology.kubernetes.io/zone': zone,
    'node.kubernetes.io/instance-type': type,
    'kubernetes.io/arch': 'arm64',
  };
  const down = i === 4;
  add(
    'nodes',
    '',
    name,
    {
      spec: {
        providerID: `aws:///${zone}/i-0a${i}f3c9d21b7e`,
        ...(down && {
          unschedulable: true,
          taints: [{ key: 'karpenter.sh/disrupted', effect: 'NoSchedule' }],
        }),
      },
      status: {
        capacity: { cpu: `${cpu}`, memory: `${memory}Gi`, pods: '58' },
        allocatable: { cpu: `${cpu * 1000 - 80}m`, memory: `${memory * 1024 - 900}Mi`, pods: '58' },
        conditions: [
          condition(
            'Ready',
            down ? 'False' : 'True',
            down ? 'KubeletNotReady' : 'KubeletReady',
            down ? 'container runtime is down' : '',
          ),
          condition('MemoryPressure', 'False'),
          condition('DiskPressure', 'False'),
        ],
        nodeInfo: {
          kubeletVersion: 'v1.35.2',
          osImage: 'Bottlerocket OS',
          architecture: 'arm64',
          containerRuntimeVersion: 'containerd://2.1.4',
        },
        addresses: [{ type: 'InternalIP', address: name.slice(3).replaceAll('-', '.') }],
      },
    },
    { labels, age: (9 - i) * DAY },
  );
  add(
    'nodeclaims',
    '',
    `${pool}-${'kx7dq2nz8w'.slice(i, i + 5)}`,
    {
      spec: { nodeClassRef: { group: 'karpenter.k8s.aws', kind: 'EC2NodeClass', name: 'bottlerocket' } },
      status: {
        nodeName: name,
        providerID: `aws:///${zone}/i-0a${i}f3c9d21b7e`,
        imageID: 'ami-0f1d2c3b4a5968770',
        conditions: ['Launched', 'Registered', 'Initialized', 'Ready'].map((t) => condition(t)),
      },
    },
    { labels, age: (9 - i) * DAY },
  );
});
for (const [name, cpu, memory, usedCpu, usedMemory, nodes, weight] of [
  ['general', '32', '128Gi', '16', '64Gi', 3, 50],
  ['batch', '16', '64Gi', '12', '24Gi', 2, 10],
] as const)
  add('nodepools', '', name, {
    spec: {
      weight,
      limits: { cpu, memory },
      disruption: { consolidationPolicy: 'WhenEmptyOrUnderutilized', consolidateAfter: '1m' },
      template: {
        spec: {
          nodeClassRef: { group: 'karpenter.k8s.aws', kind: 'EC2NodeClass', name: 'bottlerocket' },
          expireAfter: '720h',
        },
      },
    },
    status: { nodes, resources: { cpu: usedCpu, memory: usedMemory }, conditions: [condition('Ready')] },
  });
add('ec2nodeclasses', '', 'bottlerocket', { spec: { amiFamily: 'Bottlerocket' }, ...ready() });

// --- workloads ---
interface App {
  ns: string;
  name: string;
  image: string;
  replicas: number;
  port: number;
  bad?: 'crash' | 'image' | 'pending';
  cpu?: number;
  memory?: number;
}
const APPS: App[] = [
  {
    ns: 'shop',
    name: 'web',
    image: 'registry.example.com/shop/web:4.12.0',
    replicas: 4,
    port: 8080,
    cpu: 180,
    memory: 310,
  },
  {
    ns: 'shop',
    name: 'orders',
    image: 'registry.example.com/shop/orders:2.8.1',
    replicas: 3,
    port: 8080,
    cpu: 95,
    memory: 220,
  },
  {
    ns: 'shop',
    name: 'search',
    image: 'registry.example.com/shop/search:1.19.4',
    replicas: 2,
    port: 9200,
    cpu: 640,
    memory: 1430,
  },
  {
    ns: 'shop',
    name: 'recommendations',
    image: 'registry.example.com/shop/recommendations:0.31.0',
    replicas: 2,
    port: 8000,
    bad: 'crash',
    cpu: 12,
    memory: 88,
  },
  {
    ns: 'shop',
    name: 'worker',
    image: 'registry.example.com/shop/worker:1.6.0',
    replicas: 1,
    port: 9100,
    cpu: 44,
    memory: 120,
  },
  {
    ns: 'payments',
    name: 'checkout',
    image: 'registry.example.com/payments/checkout:7.3.2',
    replicas: 3,
    port: 8443,
    cpu: 210,
    memory: 415,
  },
  {
    ns: 'payments',
    name: 'ledger',
    image: 'registry.example.com/payments/ledger:3.0.0-rc1',
    replicas: 2,
    port: 8080,
    bad: 'image',
  },
  {
    ns: 'payments',
    name: 'fraud-scoring',
    image: 'registry.example.com/payments/fraud:1.4.0',
    replicas: 1,
    port: 8080,
    bad: 'pending',
  },
  {
    ns: 'monitoring',
    name: 'grafana',
    image: 'grafana/grafana:12.3.0',
    replicas: 1,
    port: 3000,
    cpu: 34,
    memory: 160,
  },
  {
    ns: 'kube-system',
    name: 'coredns',
    image: 'registry.k8s.io/coredns/coredns:v1.13.1',
    replicas: 2,
    port: 53,
    cpu: 8,
    memory: 28,
  },
  {
    ns: 'flux-system',
    name: 'kustomize-controller',
    image: 'ghcr.io/fluxcd/kustomize-controller:v1.7.2',
    replicas: 1,
    port: 8080,
    cpu: 21,
    memory: 74,
  },
  {
    ns: 'flux-system',
    name: 'helm-controller',
    image: 'ghcr.io/fluxcd/helm-controller:v1.4.2',
    replicas: 1,
    port: 8080,
    cpu: 14,
    memory: 69,
  },
  {
    ns: 'flux-system',
    name: 'source-controller',
    image: 'ghcr.io/fluxcd/source-controller:v1.7.2',
    replicas: 1,
    port: 8080,
    cpu: 18,
    memory: 81,
  },
];
export const usage: { namespace: string; name: string; cpuMillicores: number; memoryBytes: number }[] = [];
const SUFFIX = ['x2v9k', 'm4hzt', 'q8wlc', 'r7n5d'];
let turn = 0;

function podOf(
  ns: string,
  name: string,
  app: Pick<App, 'image' | 'port' | 'bad' | 'cpu' | 'memory'> & { app: string },
  owner: Meta,
  age: number,
) {
  const { bad } = app;
  const node = bad === 'pending' ? undefined : nodeNames[turn++ % 4];
  const waiting =
    bad === 'crash'
      ? {
          reason: 'CrashLoopBackOff',
          message: `back-off 5m0s restarting failed container=${app.app} pod=${name}`,
        }
      : { reason: 'ImagePullBackOff', message: `Back-off pulling image "${app.image}": not found` };
  add(
    'pods',
    ns,
    name,
    {
      spec: {
        ...(node && { nodeName: node }),
        serviceAccountName: app.app,
        restartPolicy: 'Always',
        containers: [
          {
            name: app.app,
            image: app.image,
            ports: [{ name: 'http', containerPort: app.port }],
            resources: { requests: { cpu: '100m', memory: '256Mi' }, limits: { memory: '512Mi' } },
            env: [{ name: 'LOG_FORMAT', value: 'json' }],
          },
          ...(ns === 'shop'
            ? [{ name: 'proxy', image: 'envoyproxy/envoy:v1.36.2', ports: [{ containerPort: 9901 }] }]
            : []),
        ],
        volumes: [{ name: 'config', configMap: { name: `${app.app}-config` } }],
      },
      status: {
        phase: bad === 'pending' || bad === 'image' ? 'Pending' : 'Running',
        qosClass: 'Burstable',
        ...(node && { podIP: `10.244.${turn % 5}.${20 + turn}`, startTime: ago(age) }),
        conditions: [
          bad === 'pending'
            ? condition(
                'PodScheduled',
                'False',
                'Unschedulable',
                '0/5 nodes are available: 5 Insufficient nvidia.com/gpu.',
                26,
              )
            : condition('PodScheduled'),
          condition('Ready', bad ? 'False' : 'True', bad ? 'ContainersNotReady' : 'Ready'),
        ],
        containerStatuses:
          bad === 'pending'
            ? []
            : [
                {
                  name: app.app,
                  image: app.image,
                  ready: !bad,
                  started: !bad,
                  restartCount: bad === 'crash' ? 14 : name.endsWith('m4hzt') ? 1 : 0,
                  state: bad ? { waiting } : { running: { startedAt: ago(age) } },
                },
                ...(ns === 'shop'
                  ? [
                      {
                        name: 'proxy',
                        image: 'envoyproxy/envoy:v1.36.2',
                        ready: true,
                        started: true,
                        restartCount: 0,
                        state: { running: { startedAt: ago(age) } },
                      },
                    ]
                  : []),
              ],
      },
    },
    { labels: { 'app.kubernetes.io/name': app.app }, age, ...owner },
  );
  if (app.cpu && app.memory)
    usage.push({
      namespace: ns,
      name,
      cpuMillicores: Math.round(app.cpu * (0.8 + (turn % 5) / 10)),
      memoryBytes: app.memory * (92 + (turn % 4) * 5) * 10_486,
    });
}

APPS.forEach((a, i) => {
  const labels = {
    'app.kubernetes.io/name': a.name,
    ...(a.ns === 'flux-system' && {
      'app.kubernetes.io/part-of': 'flux',
      'app.kubernetes.io/version': 'v2.7.5',
    }),
  };
  const age = (40 - i) * DAY;
  const up = a.bad ? 0 : a.replicas;
  const template = {
    metadata: { labels: { 'app.kubernetes.io/name': a.name } },
    spec: { containers: [{ name: a.name, image: a.image, ports: [{ containerPort: a.port }] }] },
  };
  const d = add(
    'deployments',
    a.ns,
    a.name,
    {
      spec: {
        replicas: a.replicas,
        strategy: { type: 'RollingUpdate' },
        selector: { matchLabels: { 'app.kubernetes.io/name': a.name } },
        template,
      },
      status: {
        replicas: a.replicas,
        updatedReplicas: a.replicas,
        readyReplicas: up,
        availableReplicas: up,
        conditions: [
          a.bad
            ? condition(
                'Available',
                'False',
                'MinimumReplicasUnavailable',
                'Deployment does not have minimum availability.',
                34,
              )
            : condition('Available', 'True', 'MinimumReplicasAvailable'),
          condition('Progressing', 'True', 'NewReplicaSetAvailable'),
        ],
      },
    },
    { labels, age, annotations: { 'deployment.kubernetes.io/revision': '2' } },
  );
  const hash = ['6f9c4d7b8', '7d5b9f6c4', '5c8f7d9b6', '84b6c5d9f'][i % 4];
  const old = `${a.name}-${['58d6b7c9f', '9b7f5c6d8'][i % 2]}`;
  const rs = `${a.name}-${hash}`;
  const deploymentUid = (d.metadata as { uid: string }).uid;
  for (const [name, revision, n, image] of [
    [rs, '2', a.replicas, a.image],
    [old, '1', 0, a.image.replace(/:.*/, ':previous')],
  ] as const)
    add(
      'replicasets',
      a.ns,
      name,
      {
        spec: {
          replicas: n,
          selector: { matchLabels: { 'app.kubernetes.io/name': a.name } },
          template: { ...template, spec: { containers: [{ name: a.name, image }] } },
        },
        status: { replicas: n, readyReplicas: n === 0 ? 0 : up },
      },
      {
        labels: { 'app.kubernetes.io/name': a.name },
        age: revision === '2' ? 2 * DAY : age,
        annotations: { 'deployment.kubernetes.io/revision': revision },
        ...ownedBy('Deployment', a.name, deploymentUid),
      },
    );
  for (let p = 0; p < a.replicas; p++)
    podOf(
      a.ns,
      `${rs}-${SUFFIX[p]}`,
      { ...a, app: a.name },
      ownedBy('ReplicaSet', rs, `replicasets/${a.ns}/${rs}`),
      a.bad ? 34 + p : 2 * DAY + p * 7,
    );
  add('services', a.ns, a.name, {
    spec: {
      type: 'ClusterIP',
      clusterIP: `172.20.${i + 3}.${40 + i * 7}`,
      selector: { 'app.kubernetes.io/name': a.name },
      ports: [{ name: 'http', port: 80, targetPort: a.port, protocol: 'TCP' }],
    },
    status: { loadBalancer: {} },
  });
  add('serviceaccounts', a.ns, a.name);
  add('configmaps', a.ns, `${a.name}-config`, {
    data: { 'config.yaml': `server:\n  port: ${a.port}\nlog:\n  level: info\n  format: json\n` },
  });
});

add('configmaps', 'shop', 'shop-settings', {
  data: { currency: 'EUR', 'free-shipping-from': '50', banner: 'Winter sale' },
});

const postgres = { image: 'postgres:18.1', port: 5432, app: 'postgres', cpu: 260, memory: 1900 };
add('statefulsets', 'payments', 'postgres', {
  spec: {
    serviceName: 'postgres',
    replicas: 3,
    selector: { matchLabels: { 'app.kubernetes.io/name': 'postgres' } },
    template: {
      metadata: { labels: { 'app.kubernetes.io/name': 'postgres' } },
      spec: { containers: [{ name: 'postgres', image: 'postgres:18.1' }] },
    },
  },
  status: { replicas: 3, readyReplicas: 3, updatedReplicas: 3, currentReplicas: 3 },
});
for (const i of [0, 1, 2]) {
  podOf(
    'payments',
    `postgres-${i}`,
    postgres,
    ownedBy('StatefulSet', 'postgres', 'statefulsets/payments/postgres'),
    21 * DAY,
  );
  const volume = `pvc-3f1c${i}a7e-52d1-4be0-9c11-7f0a1e9b2c0${i}`;
  add('persistentvolumeclaims', 'payments', `data-postgres-${i}`, {
    spec: {
      accessModes: ['ReadWriteOnce'],
      storageClassName: 'gp3',
      volumeName: volume,
      resources: { requests: { storage: '100Gi' } },
    },
    status: { phase: 'Bound', capacity: { storage: '100Gi' }, accessModes: ['ReadWriteOnce'] },
  });
  add('persistentvolumes', '', volume, {
    spec: {
      capacity: { storage: '100Gi' },
      accessModes: ['ReadWriteOnce'],
      persistentVolumeReclaimPolicy: 'Retain',
      storageClassName: 'gp3',
      claimRef: { namespace: 'payments', name: `data-postgres-${i}` },
    },
    status: { phase: 'Bound' },
  });
}
add(
  'storageclasses',
  '',
  'gp3',
  {
    provisioner: 'ebs.csi.aws.com',
    reclaimPolicy: 'Delete',
    volumeBindingMode: 'WaitForFirstConsumer',
    allowVolumeExpansion: true,
  },
  { annotations: { 'storageclass.kubernetes.io/is-default-class': 'true' } },
);
for (const [ns, name, image] of [
  ['kube-system', 'aws-node', 'amazon-k8s-cni:v1.21.0'],
  ['monitoring', 'node-exporter', 'prom/node-exporter:v1.10.2'],
] as const) {
  add('daemonsets', ns, name, {
    spec: {
      selector: { matchLabels: { 'app.kubernetes.io/name': name } },
      template: { metadata: {}, spec: { containers: [{ name, image }] } },
    },
    status: {
      desiredNumberScheduled: 5,
      currentNumberScheduled: 5,
      numberReady: 4,
      updatedNumberScheduled: 5,
      numberAvailable: 4,
    },
  });
  for (let i = 0; i < 4; i++)
    podOf(
      ns,
      `${name}-${SUFFIX[i]}`,
      { image, port: 9100, app: name, cpu: 6, memory: 24 },
      ownedBy('DaemonSet', name, `daemonsets/${ns}/${name}`),
      9 * DAY,
    );
}
for (const [name, schedule, suspend, last] of [
  ['nightly-report', '15 2 * * *', false, 9 * HOUR],
  ['cache-warmup', '*/10 * * * *', false, 4],
  ['legacy-export', '0 6 * * 1', true, 19 * DAY],
] as const)
  add('cronjobs', 'shop', name, {
    spec: {
      schedule,
      suspend,
      concurrencyPolicy: 'Forbid',
      jobTemplate: {
        spec: {
          template: { spec: { containers: [{ name, image: 'registry.example.com/shop/jobs:1.7.0' }] } },
        },
      },
    },
    status: { lastScheduleTime: ago(last), lastSuccessfulTime: ago(last - 1) },
  });
for (const [name, ok, start, took] of [
  ['nightly-report-29384775', true, 9 * HOUR, 6],
  ['cache-warmup-29385310', true, 4, 1],
  ['schema-migration', false, 50, 3],
] as const)
  add(
    'jobs',
    'shop',
    name,
    {
      spec: {
        completions: 1,
        parallelism: 1,
        backoffLimit: 3,
        template: { spec: { containers: [{ name: 'job', image: 'registry.example.com/shop/jobs:1.7.0' }] } },
      },
      status: {
        startTime: ago(start),
        ...(ok ? { succeeded: 1, completionTime: ago(start - took) } : { failed: 4 }),
        conditions: [
          ok
            ? condition('Complete')
            : condition(
                'Failed',
                'True',
                'BackoffLimitExceeded',
                'Job has reached the specified backoff limit',
              ),
        ],
      },
    },
    {
      age: start,
      ...(ok &&
        ownedBy(
          'CronJob',
          name.replace(/-\d+$/, ''),
          `cronjobs/shop/${name.replace(/-\d+$/, '')}`,
          'batch/v1',
        )),
    },
  );
for (const [ns, name, min, max, now, cpu] of [
  ['shop', 'web', 3, 12, 4, 61],
  ['shop', 'orders', 2, 8, 3, 48],
  ['payments', 'checkout', 3, 10, 3, 37],
] as const) {
  add('horizontalpodautoscalers', ns, name, {
    spec: {
      scaleTargetRef: { apiVersion: 'apps/v1', kind: 'Deployment', name },
      minReplicas: min,
      maxReplicas: max,
      metrics: [
        {
          type: 'Resource',
          resource: { name: 'cpu', target: { type: 'Utilization', averageUtilization: 70 } },
        },
      ],
    },
    status: {
      currentReplicas: now,
      desiredReplicas: now,
      currentMetrics: [{ type: 'Resource', resource: { name: 'cpu', current: { averageUtilization: cpu } } }],
      conditions: [condition('AbleToScale'), condition('ScalingActive')],
    },
  });
  add('poddisruptionbudgets', ns, name, {
    spec: { minAvailable: 2, selector: { matchLabels: { 'app.kubernetes.io/name': name } } },
    status: { currentHealthy: now, desiredHealthy: 2, disruptionsAllowed: now - 2, expectedPods: now },
  });
}
for (const [ns, name, host, service] of [
  ['shop', 'storefront', 'shop.example.com', 'web'],
  ['payments', 'checkout', 'pay.example.com', 'checkout'],
  ['monitoring', 'grafana', 'grafana.example.com', 'grafana'],
] as const)
  add('ingresses', ns, name, {
    spec: {
      ingressClassName: 'nginx',
      tls: [{ hosts: [host], secretName: `${name}-tls` }],
      rules: [
        {
          host,
          http: {
            paths: [
              {
                path: '/',
                pathType: 'Prefix',
                backend: { service: { name: service, port: { name: 'http' } } },
              },
            ],
          },
        },
      ],
    },
    status: { loadBalancer: { ingress: [{ hostname: 'lb-7f3a.eu-west-1.example.com' }] } },
  });
add('networkpolicies', 'payments', 'default-deny', {
  spec: { podSelector: {}, policyTypes: ['Ingress', 'Egress'] },
});
add('resourcequotas', 'payments', 'team', {
  spec: { hard: { 'requests.cpu': '20', 'requests.memory': '64Gi' } },
  status: {
    hard: { 'requests.cpu': '20', 'requests.memory': '64Gi' },
    used: { 'requests.cpu': '7', 'requests.memory': '23Gi' },
  },
});
add('limitranges', 'payments', 'defaults', {
  spec: { limits: [{ type: 'Container', default: { memory: '512Mi' } }] },
});

const secret = (ns: string, name: string, type: string, data: Record<string, string>) =>
  add('secrets', ns, name, {
    type,
    data: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, btoa(v)])),
  });
secret('shop', 'web-session', 'Opaque', { 'session-key': 'demo-session-key', 'csrf-salt': 'demo-salt' });
secret('shop', 'payment-gateway', 'Opaque', { 'api-key': 'demo-gateway-key' });
secret('payments', 'postgres-credentials', 'Opaque', {
  username: 'ledger',
  password: 'demo-password',
  host: 'postgres.payments.svc',
});
secret('shop', 'storefront-tls', 'kubernetes.io/tls', {
  'tls.crt': 'demo certificate',
  'tls.key': 'demo key',
});
secret('payments', 'checkout-tls', 'kubernetes.io/tls', {
  'tls.crt': 'demo certificate',
  'tls.key': 'demo key',
});
secret('shop', 'registry', 'kubernetes.io/dockerconfigjson', { '.dockerconfigjson': '{"auths":{}}' });

// --- events ---
const event = (
  ns: string,
  kind: string,
  name: string,
  type: string,
  reason: string,
  message: string,
  minutes: number,
  count = 1,
  extra: K8sObject = {},
) => {
  const uid = Object.values(objects)
    .flat()
    .find((o) => o.kind === kind && (o.metadata as { name: string }).name === name);
  add(
    'events',
    ns,
    `${name}.${reason.toLowerCase()}`,
    {
      type,
      reason,
      message,
      count,
      involvedObject: {
        kind,
        name,
        namespace: served.find((x) => x.kind === kind)?.namespaced ? ns : '',
        apiVersion: String(uid?.apiVersion ?? 'v1'),
        uid: (uid?.metadata as { uid?: string } | undefined)?.uid ?? '',
      },
      lastTimestamp: ago(minutes),
      firstTimestamp: ago(minutes + 30),
      source: { component: 'kubelet' },
      ...extra,
    },
    { age: minutes },
  );
};
for (const o of objects.pods ?? []) {
  const { name, namespace } = o.metadata as { name: string; namespace: string };
  const app = (o.spec as { containers: { name: string }[] }).containers[0]?.name;
  if (app === 'recommendations')
    event(
      namespace,
      'Pod',
      name,
      'Warning',
      'BackOff',
      `Back-off restarting failed container ${app} in pod ${name}`,
      2,
      63,
    );
  if (app === 'ledger')
    event(
      namespace,
      'Pod',
      name,
      'Warning',
      'Failed',
      'Failed to pull image "registry.example.com/payments/ledger:3.0.0-rc1": not found',
      6,
      9,
    );
  if (app === 'fraud-scoring')
    event(
      namespace,
      'Pod',
      name,
      'Warning',
      'FailedScheduling',
      '0/5 nodes are available: 5 Insufficient nvidia.com/gpu.',
      11,
      4,
      { source: { component: 'default-scheduler' } },
    );
  if (app === 'web') {
    event(
      namespace,
      'Pod',
      name,
      'Normal',
      'Pulled',
      `Container image "registry.example.com/shop/web:4.12.0" already present on machine`,
      44,
    );
    event(namespace, 'Pod', name, 'Normal', 'Started', 'Started container web', 43);
  }
}
event(
  'default',
  'Node',
  'ip-10-0-29-77',
  'Warning',
  'NodeNotReady',
  'Node ip-10-0-29-77 status is now: NodeNotReady',
  18,
);
for (const [kind, name, type, reason, message, minutes] of [
  ['NodeClaim', 'batch-q2nz8', 'Normal', 'DisruptionTerminating', 'Disrupting NodeClaim: Underutilized', 17],
  ['NodeClaim', 'batch-dq2nz', 'Normal', 'Launched', 'Launched instance c7g.2xlarge in eu-west-1a', 130],
  ['NodePool', 'general', 'Normal', 'Unconsolidatable', "Can't replace with a cheaper node", 41],
  [
    'Pod',
    'fraud-scoring-5c8f7d9b6-x2v9k',
    'Warning',
    'FailedScheduling',
    'no instance type met all requirements: nvidia.com/gpu',
    12,
  ],
] as const)
  event('default', kind, name, type, reason, message, minutes, 1, {
    reportingController: 'karpenter',
    source: { component: 'karpenter' },
  });
event('shop', 'Gateway', 'public', 'Normal', 'Programmed', 'Gateway programmed with 2 listeners', 95);

// --- access ---
const rule = (apiGroups: string[], resources: string[], verbs: string[]) => ({ apiGroups, resources, verbs });
for (const [name, rules] of [
  ['cluster-admin', [rule(['*'], ['*'], ['*'])]],
  ['view', [rule(['', 'apps'], ['pods', 'deployments', 'services'], ['get', 'list', 'watch'])]],
  ['secret-reader', [rule([''], ['secrets'], ['get', 'list'])]],
  [
    'deployer',
    [rule(['apps'], ['deployments'], ['get', 'list', 'patch', 'update']), rule([''], ['pods'], ['create'])],
  ],
] as const)
  add('clusterroles', '', name, { rules }, { age: 210 * DAY });
for (const [name, role, ns, account] of [
  ['flux-admin', 'cluster-admin', 'flux-system', 'kustomize-controller'],
  ['grafana-view', 'view', 'monitoring', 'grafana'],
  ['orders-secrets', 'secret-reader', 'shop', 'orders'],
] as const)
  add('clusterrolebindings', '', name, {
    roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: role },
    subjects: [{ kind: 'ServiceAccount', name: account, namespace: ns }],
  });
add('roles', 'shop', 'config-reader', { rules: [rule([''], ['configmaps'], ['get', 'list'])] });
add('rolebindings', 'shop', 'web-config', {
  roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name: 'config-reader' },
  subjects: [{ kind: 'ServiceAccount', name: 'web', namespace: 'shop' }],
});
add('rolebindings', 'shop', 'release-team', {
  roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'deployer' },
  subjects: [
    { kind: 'Group', name: 'release-team' },
    { kind: 'User', name: 'grace@example.com' },
  ],
});

// --- modules ---
for (const [ns, name, triggers, active] of [
  ['shop', 'orders', ['kafka'], 'True'],
  ['shop', 'search', ['cpu', 'prometheus'], 'False'],
] as const)
  add('scaledobjects', ns, name, {
    spec: {
      scaleTargetRef: { kind: 'Deployment', name },
      minReplicaCount: 2,
      maxReplicaCount: 10,
      triggers: triggers.map((type) => ({ type })),
    },
    status: {
      conditions: [
        condition('Ready'),
        condition('Active', active),
        condition('Fallback', 'False'),
        condition('Paused', 'False'),
      ],
    },
  });
for (const [ns, name, ok] of [
  ['payments', 'postgres-credentials', true],
  ['shop', 'web-session', true],
  ['shop', 'partner-api', false],
] as const)
  add('externalsecrets', ns, name, {
    spec: { secretStoreRef: { name: 'vault', kind: 'SecretStore' }, refreshInterval: '1h', target: { name } },
    status: {
      refreshTime: ago(22),
      conditions: [
        ok
          ? condition('Ready', 'True', 'SecretSynced', 'secret synced')
          : condition(
              'Ready',
              'False',
              'SecretSyncedError',
              'could not get secret data from provider: permission denied',
            ),
      ],
    },
  });
for (const ns of ['payments', 'shop'])
  add('secretstores', ns, 'vault', {
    spec: { provider: { vault: { server: 'https://vault.example.com', path: 'secret' } } },
    status: { conditions: [condition('Ready', 'True', 'Valid')] },
  });
for (const [name, ok] of [
  ['smtp', true],
  ['webhook-signing', false],
] as const)
  add('vaultsecrets', 'shop', name, {
    spec: { path: `secret/shop/${name}`, secretEngine: 'kv', type: 'Opaque' },
    status: {
      conditions: [
        ok
          ? condition('SecretCreated', 'True', 'Created')
          : condition('SecretCreated', 'False', 'FetchFailed', 'path not found'),
      ],
    },
  });
add('clusterissuers', '', 'letsencrypt', { spec: { acme: {} }, ...ready('True', 'ACMEAccountRegistered') });
for (const [ns, name, days, ok] of [
  ['shop', 'storefront', 61, true],
  ['payments', 'checkout', 9, true],
  ['monitoring', 'grafana', 0, false],
] as const)
  add('certificates', ns, name, {
    spec: {
      secretName: `${name}-tls`,
      issuerRef: { name: 'letsencrypt', kind: 'ClusterIssuer' },
      dnsNames: [`${name}.example.com`],
    },
    status: {
      ...(ok && { notAfter: ago(-days * DAY), renewalTime: ago(-(days - 5) * DAY) }),
      conditions: [
        ok
          ? condition('Ready')
          : condition('Ready', 'False', 'DoesNotExist', 'Issuing certificate as Secret does not exist'),
      ],
    },
  });
add('gatewayclasses', '', 'envoy', {
  spec: { controllerName: 'gateway.envoyproxy.io/gatewayclass-controller' },
  status: { conditions: [condition('Accepted')] },
});
for (const [ns, name, ok] of [
  ['shop', 'public', true],
  ['payments', 'internal', false],
] as const)
  add('gateways', ns, name, {
    spec: { gatewayClassName: 'envoy', listeners: [{ name: 'https', port: 443, protocol: 'HTTPS' }] },
    status: {
      conditions: [
        condition('Accepted'),
        condition('Programmed', ok ? 'True' : 'False', ok ? 'Programmed' : 'AddressNotAssigned'),
      ],
    },
  });
for (const [ns, name, host, parent] of [
  ['shop', 'storefront', 'shop.example.com', 'public'],
  ['shop', 'search-api', 'search.example.com', 'public'],
  ['payments', 'checkout', 'pay.example.com', 'internal'],
] as const)
  add('httproutes', ns, name, {
    spec: { hostnames: [host], parentRefs: [{ name: parent }], rules: [] },
    status: {
      parents: [
        { parentRef: { name: parent }, conditions: [condition('Accepted'), condition('ResolvedRefs')] },
      ],
    },
  });

const CVES = [
  [
    'CVE-2099-10001',
    'openssl',
    '3.5.1',
    '3.5.4',
    'CRITICAL',
    'Example: out-of-bounds write when parsing a certificate',
  ],
  ['CVE-2099-10007', 'libxml2', '2.14.2', '2.14.6', 'HIGH', 'Example: use after free in the pattern parser'],
  ['CVE-2099-10015', 'curl', '8.15.0', '8.17.0', 'MEDIUM', 'Example: cookies sent to the wrong host'],
  ['CVE-2099-10022', 'busybox', '1.37.0', '', 'LOW', 'Example: terminal escape codes in file names'],
] as const;
for (const [ns, app, counts] of [
  ['shop', 'recommendations', [1, 1, 1, 1]],
  ['shop', 'web', [0, 1, 1, 1]],
  ['payments', 'checkout', [0, 0, 1, 1]],
  ['payments', 'ledger', [1, 1, 0, 0]],
] as const) {
  const labels = {
    'trivy-operator.resource.kind': 'Deployment',
    'trivy-operator.resource.name': app,
    'trivy-operator.container.name': app,
  };
  const [criticalCount, highCount, mediumCount, lowCount] = counts;
  add(
    'vulnerabilityreports',
    ns,
    `deployment-${app}`,
    {
      report: {
        artifact: { repository: `${ns}/${app}`, tag: 'current' },
        summary: { criticalCount, highCount, mediumCount, lowCount },
        vulnerabilities: CVES.filter((_, i) => counts[i]).map(
          ([vulnerabilityID, resource, installedVersion, fixedVersion, severity, title]) => ({
            vulnerabilityID,
            resource,
            installedVersion,
            fixedVersion,
            severity,
            title,
          }),
        ),
      },
    },
    { labels, age: 5 * HOUR },
  );
  add(
    'configauditreports',
    ns,
    `deployment-${app}`,
    {
      report: {
        summary: { criticalCount: 0, highCount: app === 'ledger' ? 1 : 0, mediumCount: 1, lowCount: 2 },
        checks: [
          {
            checkID: 'KSV014',
            title: 'Root file system is not read-only',
            severity: 'MEDIUM',
            success: false,
            messages: [`Container '${app}' should set 'securityContext.readOnlyRootFilesystem' to true`],
          },
        ],
      },
    },
    { labels, age: 5 * HOUR },
  );
}
add(
  'exposedsecretreports',
  'shop',
  'deployment-recommendations',
  {
    report: {
      summary: { criticalCount: 0, highCount: 1, mediumCount: 0, lowCount: 0 },
      secrets: [
        {
          ruleID: 'private-key',
          target: '/app/config/dev.pem',
          category: 'AsymmetricPrivateKey',
          severity: 'HIGH',
          title: 'Asymmetric Private Key',
        },
      ],
    },
  },
  {
    labels: {
      'trivy-operator.resource.kind': 'Deployment',
      'trivy-operator.resource.name': 'recommendations',
    },
  },
);
for (const [name, action] of [
  ['require-requests-limits', 'Audit'],
  ['disallow-latest-tag', 'Enforce'],
] as const)
  add('clusterpolicies', '', name, {
    spec: { validationFailureAction: action, rules: [{ name }] },
    status: { conditions: [condition('Ready')] },
  });
add('policyreports', 'shop', 'shop', {
  results: ['web', 'orders', 'search'].map((n) => ({
    policy: 'require-requests-limits',
    result: 'fail',
    message: `Deployment ${n} has no CPU limit`,
  })),
  summary: { fail: 3, pass: 21 },
});
add('k8srequiredlabels', '', 'must-have-owner', {
  spec: { enforcementAction: 'warn' },
  status: {
    totalViolations: 24,
    violations: [
      {
        kind: 'Deployment',
        namespace: 'shop',
        name: 'search',
        message: 'you must provide labels: {"owner"}',
      },
      {
        kind: 'Deployment',
        namespace: 'payments',
        name: 'ledger',
        message: 'you must provide labels: {"owner"}',
      },
    ],
  },
});

// --- Flux ---
const REVISION = 'main@sha1:9f2c41d7e0b35a6c8d1e4f7a2b5c8d0e3f6a9b1c';
const flux = (
  resource: string,
  name: string,
  spec: K8sObject,
  ok = true,
  message = `Applied revision: ${REVISION}`,
  extra: K8sObject = {},
) =>
  add(resource, 'flux-system', name, {
    spec: { interval: '10m', ...spec },
    status: {
      lastAppliedRevision: REVISION,
      conditions: [
        condition(
          'Ready',
          ok ? 'True' : 'False',
          ok ? 'ReconciliationSucceeded' : 'BuildFailed',
          message,
          14,
        ),
      ],
      ...extra,
    },
  });
flux(
  'gitrepositories',
  'platform',
  { url: 'https://git.example.com/platform/clusters' },
  true,
  "stored artifact for revision 'main@sha1:9f2c41d7'",
  { artifact: { revision: REVISION } },
);
flux(
  'helmrepositories',
  'grafana',
  { url: 'https://grafana.github.io/helm-charts' },
  true,
  'stored artifact',
);
const git = { sourceRef: { kind: 'GitRepository', name: 'platform' } };
flux('kustomizations', 'infrastructure', { ...git, path: './infrastructure' });
flux('kustomizations', 'shop', { ...git, path: './apps/shop', dependsOn: [{ name: 'infrastructure' }] });
flux(
  'kustomizations',
  'payments',
  { ...git, path: './apps/payments', dependsOn: [{ name: 'infrastructure' }] },
  false,
  "kustomize build failed: accumulating resources from 'ledger.yaml': file does not exist",
);
flux('kustomizations', 'experiments', { ...git, path: './apps/experiments', suspend: true });
flux(
  'helmreleases',
  'grafana',
  {
    chart: {
      spec: { chart: 'grafana', version: '10.x', sourceRef: { kind: 'HelmRepository', name: 'grafana' } },
    },
  },
  true,
  'Helm upgrade succeeded for release monitoring/grafana.v7',
);
flux('providers', 'chat', { type: 'slack' }, true, 'Initialized');
flux(
  'alerts',
  'on-call',
  { providerRef: { name: 'chat' }, eventSources: [{ kind: 'Kustomization', name: '*' }] },
  true,
  'Initialized',
);
export const inventory: Record<string, K8sObject[]> = {
  shop: ['web', 'orders', 'search', 'recommendations'].map((name) => ({
    group: 'apps',
    version: 'v1',
    kind: 'Deployment',
    namespace: 'shop',
    name,
  })),
  payments: ['checkout', 'ledger'].map((name) => ({
    group: 'apps',
    version: 'v1',
    kind: 'Deployment',
    namespace: 'payments',
    name,
  })),
  grafana: [{ group: 'apps', version: 'v1', kind: 'Deployment', namespace: 'monitoring', name: 'grafana' }],
};

// --- a custom resource of the cluster's own ---
const backupProperties = {
  spec: {
    type: 'object',
    properties: {
      database: { type: 'string', description: 'The database to back up.' },
      schedule: { type: 'string', description: 'When to run, as a cron expression.' },
      retention: {
        type: 'object',
        description: 'How many copies are kept.',
        properties: { daily: { type: 'integer' }, weekly: { type: 'integer' } },
      },
    },
  },
  status: { type: 'object', properties: { phase: { type: 'string' }, size: { type: 'string' } } },
};
add('customresourcedefinitions', '', 'backups.databases.example.com', {
  spec: {
    group: 'databases.example.com',
    names: { kind: 'Backup', plural: 'backups' },
    scope: 'Namespaced',
    versions: [
      {
        name: 'v1',
        served: true,
        storage: true,
        additionalPrinterColumns: [
          { name: 'Database', type: 'string', jsonPath: '.spec.database' },
          { name: 'Phase', type: 'string', jsonPath: '.status.phase' },
          { name: 'Size', type: 'string', jsonPath: '.status.size' },
        ],
        schema: { openAPIV3Schema: { type: 'object', properties: backupProperties } },
      },
    ],
  },
  status: { conditions: [condition('Established'), condition('NamesAccepted')] },
});
for (const [name, database, phase, size] of [
  ['ledger-daily', 'ledger', 'Completed', '18Gi'],
  ['orders-daily', 'orders', 'Running', ''],
] as const)
  add(
    'backups',
    'payments',
    name,
    {
      spec: { database, schedule: '0 3 * * *', retention: { daily: 7, weekly: 4 } },
      status: { phase, size },
    },
    { age: 7 * HOUR },
  );

// --- what the modules are and which kinds they claim ---
const claims = (group: RegExp) =>
  served
    .filter((s) => group.test(s.group))
    .map(({ group: g, version, resource, kind, namespaced }) => ({
      group: g,
      version,
      resource,
      kind,
      namespaced,
    }));
export const modules = [
  ['flux', /fluxcd\.io$/],
  ['karpenter', /^karpenter/],
  ['keda', /^keda/],
  ['externalSecrets', /^external-secrets/],
  ['vaultSecrets', /^ricoberger/],
  ['certManager', /^cert-manager/],
  ['gatewayApi', /^gateway/],
  ['trivy', /^aquasecurity/],
  ['permissions', /^(kyverno|wgpolicyk8s|constraints)/],
].map(([name, group]) => ({ name: name as string, active: true, kinds: claims(group as RegExp) }));

// --- Helm ---
const release = (
  name: string,
  namespace: string,
  revision: number,
  status: string,
  chart: string,
  chartVersion: string,
  appVersion: string,
  minutes: number,
) => ({
  name,
  namespace,
  revision,
  status,
  chart,
  chartVersion,
  appVersion,
  updated: ago(minutes),
  applyMethod: 'ssa',
});
export const releases = [
  release('cert-manager', 'kube-system', 4, 'deployed', 'cert-manager', '1.19.1', 'v1.19.1', 12 * DAY),
  release('grafana', 'monitoring', 7, 'deployed', 'grafana', '10.1.4', '12.3.0', 3 * DAY),
  release('ingress-nginx', 'kube-system', 11, 'deployed', 'ingress-nginx', '4.14.0', '1.14.0', 26 * DAY),
  release('ledger', 'payments', 3, 'failed', 'service', '2.2.0', '3.0.0-rc1', 34),
  release('storefront', 'shop', 18, 'deployed', 'service', '2.2.0', '4.12.0', 2 * DAY),
];

export const jobs = [
  {
    id: 'j1',
    type: 'drain',
    target: { name: 'ip-10-0-29-77' },
    status: 'running',
    progress: { done: 9, total: 14, text: 'Evicting 5 pods' },
    message: '',
    offers: [],
    minutes: 3,
  },
  {
    id: 'j2',
    type: 'helm-upgrade',
    target: { name: 'ledger', namespace: 'payments', action: 'upgrade' },
    status: 'failed',
    progress: { done: 0, total: 0, text: '' },
    message: 'Deployment payments/ledger did not become ready in 5m.',
    offers: ['retry', 'rollback'],
    minutes: 34,
  },
  {
    id: 'j3',
    type: 'restart',
    target: { name: 'orders' },
    status: 'succeeded',
    progress: { done: 1, total: 1, text: '' },
    message: '',
    offers: [],
    minutes: 55,
  },
].map(({ minutes, ...j }) => ({
  ...j,
  cluster: 'v:prod',
  createdAt: ago(minutes),
  updatedAt: ago(minutes - 1),
}));
