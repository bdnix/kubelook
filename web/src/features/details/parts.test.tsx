import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '../../test/render';
import { Conditions } from './Conditions';
import { EventsTab } from './EventsTab';
import { PodProblem } from './OverviewTab';
import { OwnerChain } from './OwnerChain';
import { RelatedTab } from './RelatedTab';

const now = Date.parse('2026-11-14T12:00:00Z');

describe('Conditions', () => {
  const show = (...conditions: object[]) => renderApp(<Conditions now={now} conditions={conditions} />);
  const icon = (type: string) =>
    within(screen.getByText(type).closest('li') as HTMLElement)
      .getByRole('img')
      .getAttribute('aria-label');

  it('lists type, status, reason, message and the age of the last transition', () => {
    show({
      type: 'Ready',
      status: 'True',
      reason: 'AllUp',
      message: 'fine',
      lastTransitionTime: '2026-11-14T11:00:00Z',
    });
    const row = within(screen.getByRole('region', { name: 'Conditions' })).getByRole('listitem');
    expect(row).toHaveTextContent('Ready True · AllUpfine1h');
  });

  it('knows which conditions are good when they are false, and which only describe', () => {
    show(
      { type: 'Ready', status: 'False' },
      { type: 'Available', status: 'True' },
      { type: 'MemoryPressure', status: 'False' },
      { type: 'DiskPressure', status: 'True' },
      { type: 'Paused', status: 'False' },
      { type: 'Progressing', status: 'False' },
      { type: 'Synced', status: 'Unknown' },
    );
    expect(
      ['Ready', 'Available', 'MemoryPressure', 'DiskPressure', 'Paused', 'Progressing', 'Synced'].map(icon),
    ).toEqual(['failing', 'healthy', 'healthy', 'failing', 'unknown', 'failing', 'unknown']);
  });

  it('renders nothing without conditions', () => {
    show();
    expect(screen.queryByRole('region')).toBeNull();
  });
});

describe('OwnerChain', () => {
  it('links every owner to its details and flags the one that was not found', () => {
    const ref = (kind: string, name: string, apiVersion: string) => ({
      kind,
      name,
      apiVersion,
      uid: `${kind}/${name}`,
      controller: true,
    });
    renderApp(
      <OwnerChain
        cluster="v:prod"
        namespace="ns"
        chain={[
          { ref: ref('ReplicaSet', 'web-abc', 'apps/v1'), object: {} },
          { ref: ref('Deployment', 'web', 'apps/v1') },
        ]}
      />,
    );
    expect(screen.getByRole('link', { name: 'ReplicaSet/web-abc' })).toHaveAttribute(
      'href',
      '/c/v%3Aprod/ns/ns/apps/ReplicaSet/web-abc',
    );
    expect(screen.getByRole('link', { name: 'Deployment/web' })).toBeInTheDocument();
    expect(screen.getByText('(not found)')).toBeInTheDocument();
  });

  it('renders nothing for an empty chain', () => {
    const { container } = renderApp(<OwnerChain cluster="c" namespace="n" chain={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('EventsTab', () => {
  it('shows the events as a table, or a note when there are none', () => {
    const { rerender } = renderApp(
      <EventsTab
        now={now}
        events={[
          {
            metadata: { uid: '1' },
            type: 'Warning',
            reason: 'BackOff',
            note: 'Back-off',
            series: { count: 4, lastObservedTime: '2026-11-14T11:58:00Z' },
          },
        ]}
      />,
    );
    const cells = within(
      within(screen.getByRole('table', { name: 'Events' })).getAllByRole('row')[1] as HTMLElement,
    ).getAllByRole('cell');
    expect(cells.map((c) => c.textContent)).toEqual(['Warning', 'BackOff', 'Back-off', '4', '2m']);
    rerender(<EventsTab now={now} events={[]} />);
    expect(screen.getByText('No events.')).toBeInTheDocument();
  });

  it('reads core events too', () => {
    renderApp(
      <EventsTab
        now={now}
        events={[
          { metadata: { name: 'e' }, message: 'old style', count: 2, lastTimestamp: '2026-11-14T11:00:00Z' },
        ]}
      />,
    );
    expect(screen.getByText('old style')).toBeInTheDocument();
    expect(screen.getByText('1h')).toBeInTheDocument();
  });
});

const meta = (name: string, ns = 'ns', extra: Record<string, unknown> = {}) => ({
  name,
  namespace: ns,
  uid: `u-${name}`,
  ...extra,
});

describe('RelatedTab', () => {
  const ref = { kind: 'ReplicaSet', name: 'web-abc', apiVersion: 'apps/v1', uid: 'rs1', controller: true };

  it('lists owners, children, matched pods and ingress backends as links', () => {
    renderApp(
      <RelatedTab
        cluster="v:prod"
        kind="Service"
        object={{ metadata: meta('web'), spec: { selector: { app: 'web' } } }}
        chain={[{ ref }]}
        children={[{ kind: 'Pod', apiVersion: 'v1', metadata: meta('child-1') }]}
        pods={[{ metadata: meta('web-1', 'ns', { labels: { app: 'web' } }) }]}
      />,
    );
    expect(
      within(screen.getByRole('region', { name: 'Owners' })).getByRole('link', {
        name: 'ReplicaSet/web-abc',
      }),
    ).toHaveAttribute('href', '/c/v%3Aprod/ns/ns/apps/ReplicaSet/web-abc');
    expect(
      within(screen.getByRole('region', { name: 'Children' })).getByRole('link', { name: 'Pod/child-1' }),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'Pods' })).getByRole('link', { name: 'Pod/web-1' }),
    ).toBeInTheDocument();
  });

  it('lists the Services of an Ingress', () => {
    renderApp(
      <RelatedTab
        cluster="v:prod"
        kind="Ingress"
        object={{
          metadata: meta('i'),
          spec: { rules: [{ http: { paths: [{ backend: { service: { name: 'api' } } }] } }] },
        }}
        chain={[]}
        children={[]}
        pods={[]}
      />,
    );
    expect(
      within(screen.getByRole('region', { name: 'Services' })).getByRole('link', { name: 'Service/api' }),
    ).toBeInTheDocument();
  });

  it('says so when nothing is related', () => {
    renderApp(
      <RelatedTab
        cluster="c"
        kind="ConfigMap"
        object={{ metadata: meta('c') }}
        chain={[]}
        children={[]}
        pods={[]}
      />,
    );
    expect(screen.getByText('Nothing related.')).toBeInTheDocument();
  });
});

describe('PodProblem', () => {
  const waiting = (reason: string, message?: string) => ({
    status: { containerStatuses: [{ name: 'app', state: { waiting: { reason, message } } }] },
  });

  it("says why a container does not start, in the kubelet's words or else by the reason", () => {
    const { unmount } = renderApp(<PodProblem pod={waiting('CrashLoopBackOff', 'back-off 5m0s')} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Container app does not start');
    expect(screen.getByRole('alert')).toHaveTextContent('back-off 5m0s');
    unmount();
    renderApp(<PodProblem pod={waiting('ErrImagePull')} />);
    expect(screen.getByRole('alert')).toHaveTextContent('ErrImagePull');
  });

  it('shows nothing for a pod that is still starting', () => {
    renderApp(<PodProblem pod={waiting('ContainerCreating')} />);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
