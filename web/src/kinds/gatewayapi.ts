import { getArray, getString } from '../lib/path';
import { CONDITIONS, conditionStatus, defineKind, pathColumn } from './columns';
import type { K8sObject } from '../state/live';
import type { Column, KindDescriptor, Status } from './types';

export type GatewayState = 'ready' | 'notReady' | 'inProgress' | 'unknown';
const TYPES = ['Accepted', 'Programmed', 'Ready'];

/** Any False condition is Not Ready, any Unknown is In Progress, all True is Ready, none of them is Unknown. */
export function gatewayState(o: K8sObject): GatewayState {
  // Gateways have conditions of their own; a route has them for each gateway it is attached to.
  const conditions = [
    ...getArray(o, 'status.conditions'),
    ...getArray(o, 'status.parents').flatMap((p) => getArray(p, 'conditions')),
  ];
  const seen = conditions.filter((c) => TYPES.includes(getString(c, 'type')));
  if (seen.length === 0) return 'unknown';
  if (seen.some((c) => getString(c, 'status') === 'False')) return 'notReady';
  if (seen.some((c) => getString(c, 'status') !== 'True')) return 'inProgress';
  return 'ready';
}

const STATUS: Record<GatewayState, Status> = {
  ready: { text: 'Ready', severity: 'ok' },
  notReady: { text: 'Not ready', severity: 'error' },
  inProgress: { text: 'In progress', severity: 'warning' },
  unknown: { text: 'Unknown', severity: 'unknown' },
};
const STATE = [...CONDITIONS, 'status.parents.conditions.type', 'status.parents.conditions.status'];

const status = (o: K8sObject): Status => STATUS[gatewayState(o)];

const group = 'gateway.networking.k8s.io';
const cond = (id: string, title: string, type: string): Column => ({
  id,
  title,
  value: (o) => conditionStatus(type)(o),
  fields: CONDITIONS,
});
const hostnames: Column = {
  id: 'hostnames',
  title: 'Hostnames',
  value: (o) => (getArray(o, 'spec.hostnames') as string[]).join(','),
  fields: ['spec.hostnames'],
};
const parents: Column = {
  id: 'parents',
  title: 'Parents',
  value: (o) =>
    getArray(o, 'spec.parentRefs')
      .map((p) => getString(p, 'name'))
      .filter((n) => n !== '')
      .join(','),
  fields: ['spec.parentRefs.name'],
};

/** The Gateway API kinds the console has columns for; any other kind of the group gets the plain columns. */
export function gatewayDescriptors(): KindDescriptor[] {
  const base = { group, section: 'Modules' } as const;
  return [
    defineKind({
      ...base,
      kind: 'Gateway',
      resource: 'gateways',
      namespaced: true,
      title: 'Gateways',
      status,
      fields: STATE,
      columns: [
        pathColumn('class', 'Class', 'spec.gatewayClassName'),
        cond('accepted', 'Accepted', 'Accepted'),
        cond('programmed', 'Programmed', 'Programmed'),
      ],
    }),
    defineKind({
      ...base,
      kind: 'GatewayClass',
      resource: 'gatewayclasses',
      namespaced: false,
      title: 'GatewayClasses',
      status,
      fields: STATE,
      columns: [
        pathColumn('controller', 'Controller', 'spec.controllerName'),
        cond('accepted', 'Accepted', 'Accepted'),
      ],
    }),
    defineKind({
      ...base,
      kind: 'HTTPRoute',
      resource: 'httproutes',
      namespaced: true,
      title: 'HTTPRoutes',
      status,
      fields: STATE,
      columns: [hostnames, parents],
    }),
    defineKind({
      ...base,
      kind: 'GRPCRoute',
      resource: 'grpcroutes',
      namespaced: true,
      title: 'GRPCRoutes',
      status,
      fields: STATE,
      columns: [hostnames, parents],
    }),
    defineKind({
      ...base,
      kind: 'ReferenceGrant',
      resource: 'referencegrants',
      namespaced: true,
      title: 'ReferenceGrants',
      columns: [],
    }),
  ];
}
