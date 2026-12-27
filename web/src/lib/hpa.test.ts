import { expect, test } from 'vitest';
import { hpaMetrics } from './hpa';
import { parseQuantity } from './quantity';

const spec = [
  { type: 'Resource', resource: { name: 'cpu', target: { type: 'Utilization', averageUtilization: 70 } } },
  { type: 'Resource', resource: { name: 'memory', target: { type: 'AverageValue', averageValue: '200Mi' } } },
  {
    type: 'ContainerResource',
    containerResource: { name: 'cpu', container: 'app', target: { averageUtilization: 50 } },
  },
  { type: 'Pods', pods: { metric: { name: 'requests' }, target: { averageValue: '100' } } },
  { type: 'Object', object: { metric: { name: 'queue' }, target: { value: '10' } } },
  { type: 'External', external: { metric: { name: 'lag' }, target: { value: '5' } } },
  { type: 'Later', later: {} },
];

test('reads every type of metric, whatever the order of the current values', () => {
  const current = [
    { type: 'Object', object: { metric: { name: 'queue' }, current: { value: '25' } } },
    {
      type: 'Resource',
      resource: { name: 'memory', current: { averageValue: '100Mi', averageUtilization: 9 } },
    },
    { type: 'Resource', resource: { name: 'cpu', current: { averageUtilization: 35 } } },
    { type: 'External', external: { metric: { name: 'lag' }, current: {} } },
  ];
  expect(hpaMetrics({ spec: { metrics: spec }, status: { currentMetrics: current } }, parseQuantity)).toEqual(
    [
      { name: 'cpu', now: '35%', target: '70%', share: 0.5 },
      { name: 'memory', now: '100Mi', target: '200Mi', share: 0.5 },
      { name: 'cpu of app', now: '', target: '50%', share: undefined },
      { name: 'requests', now: '', target: '100', share: undefined },
      { name: 'queue', now: '25', target: '10', share: 2.5 },
      { name: 'lag', now: '', target: '5', share: undefined },
      { name: '', now: '', target: '', share: undefined },
    ],
  );
});
