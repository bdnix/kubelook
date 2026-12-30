import { expect, test, type Page } from '@playwright/test';
import { openDemo, PROD } from './demo';
import { installGuard } from './guard';
import { screen } from './screen';

installGuard();

// A picture of every screen of docs/ui-spec.md, on the demo's data (src/demo), in both themes.

const WEB = 'web-6f9c4d7b8-x2v9k';
const POD = `${PROD}/ns/shop/core/Pod/${WEB}`;
const DEPLOYMENT = `${PROD}/ns/shop/apps/Deployment/web`;

type Step = (page: Page) => Promise<unknown>;

const sees =
  (value: string | RegExp): Step =>
  (page) =>
    expect(page.getByText(value).first()).toBeVisible();
const press =
  (name: string, ...then: Step[]): Step =>
  async (page) => {
    await page.getByRole('button', { name, exact: true }).click();
    for (const step of then) await step(page);
  };
const tab =
  (name: string, then: Step): Step =>
  async (page) => {
    await page.getByRole('tab', { name, exact: true }).click();
    await then(page);
  };
/** A dialog behind the Actions button of the open object. */
const action =
  (item: string): Step =>
  async (page) => {
    await page.getByRole('button', { name: 'Actions', exact: true }).click();
    await page.getByRole('menuitem', { name: item }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  };
const editor =
  (word: string): Step =>
  (page) =>
    expect(page.locator('.view-lines').getByText(word).first()).toBeVisible();

const screens: [name: string, path: string, ready: Step, as?: 'signed-out' | 'new-user'][] = [
  ['sign-in', '/', sees('Sign in with GitHub'), 'signed-out'],
  ['first-run', '/', sees('Add your credentials'), 'new-user'],
  ['add-vault-token', '/', press('Vault token', sees('Add Vault token')), 'new-user'],
  [
    'add-vault-settings',
    '/',
    press('Vault token', press('My Vault is set up differently', sees('Role names'))),
    'new-user',
  ],
  ['add-kubeconfig', '/', press('Kubeconfig', sees('Kubeconfig file')), 'new-user'],
  ['settings', '/settings', sees('Appearance')],
  ['not-found', '/nowhere', sees('Page not found')],
  ['no-access', '/c/x%3Aother', sees('Cluster not available')],

  ['overview', PROD, sees('4 failing')],
  ['overview-no-prometheus', '/c/k%3Alaptop%2Fkind', sees('4 failing')],
  ['choose-role', '/c/v%3Astaging', sees('Open staging as')],
  ['pods', `${PROD}/core/Pod`, sees('300.7Mi')],
  ['nodes', `${PROD}/core/Node`, sees('SchedulingDisabled')],
  ['custom-resources', `${PROD}/databases.example.com/Backup`, sees('ledger-daily')],
  ['row-menu', `${PROD}/core/Pod`, press(`Actions for ${WEB}`, sees('Copy name'))],
  ['saved-filters', `${PROD}/core/Pod`, press('Saved filters', sees('Shop namespace'))],
  [
    'selection',
    `${PROD}/core/Pod`,
    async (page) => {
      for (const name of [WEB, 'web-6f9c4d7b8-m4hzt'])
        await page.getByRole('checkbox', { name: `Select ${name}` }).click();
      await sees('2 selected')(page);
    },
  ],
  [
    'no-match',
    `${PROD}/core/Pod`,
    async (page) => {
      await page.getByRole('combobox', { name: 'Field filter' }).fill('metadata.name = nothing');
      await sees('Nothing matches the filter')(page);
    },
  ],
  ['create', `${PROD}/core/ConfigMap`, press('Create from YAML', editor('apiVersion'))],

  ['pod', `${PROD}/ns/shop/core/Pod/recommendations-84b6c5d9f-x2v9k`, sees(/does not start/)],
  ['pod-yaml', POD, tab('YAML', editor('apiVersion'))],
  ['pod-events', POD, tab('Events', sees('Started container web'))],
  ['pod-logs', POD, tab('Logs', sees('slow query'))],
  ['pod-files', POD, tab('Files', sees('entrypoint.sh'))],
  [
    'pod-resources',
    POD,
    tab('Resources', async (page) => {
      await expect(page.locator('.graph-edge').first()).toBeAttached();
    }),
  ],
  ['deployment', DEPLOYMENT, sees('RollingUpdate')],
  ['deployment-related', DEPLOYMENT, tab('Related', sees('Children'))],
  ['node', `${PROD}/core/Node/ip-10-0-31-8`, sees('Bottlerocket OS')],
  ['namespace', `${PROD}/core/Namespace/shop`, sees('What is in it')],
  ['cronjob', `${PROD}/ns/shop/batch/CronJob/cache-warmup`, sees('Every 10 minutes')],
  ['autoscaler', `${PROD}/ns/shop/autoscaling/HorizontalPodAutoscaler/web`, sees('What it watches')],
  ['service', `${PROD}/ns/shop/core/Service/web`, sees('How it is reached')],
  ['ingress', `${PROD}/ns/shop/networking.k8s.io/Ingress/storefront`, sees('Routes')],
  [
    'network-policy',
    `${PROD}/ns/payments/networking.k8s.io/NetworkPolicy/allow-checkout`,
    sees('Allowed out'),
  ],
  ['configmap', `${PROD}/ns/shop/core/ConfigMap/web-config`, sees('Used by')],
  ['quota', `${PROD}/ns/payments/core/ResourceQuota/team`, sees('Closest to its limit')],
  ['claim', `${PROD}/ns/payments/core/PersistentVolumeClaim/data-postgres-0`, sees('Mounted by')],
  ['cluster-role', `${PROD}/rbac.authorization.k8s.io/ClusterRole/cluster-admin`, sees('What it allows')],
  ['secret', `${PROD}/ns/shop/core/Secret/storefront-tls`, sees('in 9 days')],
  [
    'custom-resource',
    `${PROD}/ns/payments/databases.example.com/Backup/ledger-daily`,
    sees('The database to back up.'),
  ],
  [
    'flux-object',
    `${PROD}/ns/flux-system/kustomize.toolkit.fluxcd.io/Kustomization/payments`,
    sees('Inventory'),
  ],
  [
    'vulnerabilities',
    `${PROD}/ns/shop/aquasecurity.github.io/VulnerabilityReport/deployment-recommendations`,
    sees('openssl'),
  ],

  ['dialog-scale', DEPLOYMENT, action('Scale…')],
  ['dialog-image', DEPLOYMENT, action('Set image…')],
  ['dialog-roll-back', DEPLOYMENT, action('Roll back…')],
  ['dialog-delete', DEPLOYMENT, action('Delete')],
  ['dialog-taints', `${PROD}/core/Node/ip-10-0-31-8`, action('Taints…')],
  ['dialog-debug', POD, press('Debug…', sees('Target container'))],

  [
    'dock-logs',
    `${PROD}/core/Pod`,
    async (page) => {
      await press(`Actions for ${WEB}`)(page);
      await page.getByRole('menuitem', { name: 'View logs' }).click();
      await press('Levels and fields', sees('slow query'))(page);
    },
  ],
  ['dock-shell', POD, press('Open shell', sees('This is a demo shell.'))],
  [
    'dock-jobs',
    `${PROD}/core/Pod`,
    async (page) => {
      await page.getByRole('button', { name: /^Jobs/ }).click();
      await sees('Evicting 5 pods')(page);
    },
  ],

  ['helm', `${PROD}/helm`, sees('ingress-nginx')],
  ['helm-release', `${PROD}/helm`, press('storefront', sees('Reveal values'))],
  [
    'helm-install',
    `${PROD}/helm`,
    press('Install a chart', sees('Values (YAML)'), async (page) => {
      await expect(page.locator('.view-lines')).toBeVisible();
    }),
  ],
  ['flux', `${PROD}/flux`, sees('experiments')],
  ['resource-map', `${PROD}/resource-map`, sees('Pod failed')],
  [
    'pod-files-page',
    `${PROD}/pod-files`,
    async (page) => {
      await page.getByLabel('Namespace', { exact: true }).selectOption('shop');
      await page.getByLabel('Pod', { exact: true }).selectOption(WEB);
      await sees('entrypoint.sh')(page);
    },
  ],
  ['karpenter', `${PROD}/modules/karpenter`, sees('NodePools ready')],
  ['karpenter-topology', `${PROD}/modules/karpenter`, tab('Topology', sees('Size by'))],
  ['karpenter-events', `${PROD}/modules/karpenter`, tab('Events', sees('Launched'))],
  ['keda', `${PROD}/modules/keda`, sees('All 2')],
  ['external-secrets', `${PROD}/modules/externalSecrets`, sees('All 3')],
  ['vault-secrets', `${PROD}/modules/vaultSecrets`, sees('All 2')],
  ['cert-manager', `${PROD}/modules/certManager`, sees('All 3')],
  ['gateway-api', `${PROD}/modules/gatewayApi`, sees('gateway.envoyproxy.io/gatewayclass-controller')],
  ['trivy', `${PROD}/modules/trivy`, sees('deployment-recommendations')],
  ['permissions', `${PROD}/modules/permissions`, sees('ServiceAccount')],
  [
    'who-can',
    `${PROD}/who-can`,
    async (page) => {
      await page.getByLabel('Verb', { exact: true }).selectOption('list');
      await page.getByLabel('Resource', { exact: true }).selectOption({ label: 'secrets' });
      await sees('orders')(page);
    },
  ],
  [
    'command-palette',
    PROD,
    async (page) => {
      await sees('4 failing')(page);
      await page.keyboard.press('Control+k');
      await sees('Command palette')(page);
    },
  ],
];

for (const [name, path, ready, as] of screens) {
  test(`the screen ${name}`, async ({ page }) => {
    await openDemo(page, path, as ? [as] : []);
    await ready(page);
    await screen(page, name);
  });
}
