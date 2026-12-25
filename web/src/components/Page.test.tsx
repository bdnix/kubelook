import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { render } from '../test/render';
import { DataTable, Facts, PageHeader, Section, Stats } from './Page';

describe('Page pieces', () => {
  it('the header has the title, the count and the controls', () => {
    render(
      <PageHeader title="Pods" count={3} note="A note">
        <button type="button">Create</button>
      </PageHeader>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Pods' })).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('A note')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create' })).toBeInTheDocument();
  });

  it('a section is a region named by its title or its label', () => {
    render(
      <>
        <Section title="Nodes">a</Section>
        <Section title="Data" label="Secret data" level={3}>
          b
        </Section>
      </>,
    );
    expect(screen.getByRole('region', { name: 'Nodes' })).toHaveTextContent('a');
    const data = within(screen.getByRole('region', { name: 'Secret data' }));
    expect(data.getByRole('heading', { level: 3, name: 'Data' })).toBeInTheDocument();
  });

  it('facts without a value are left out', () => {
    render(<Facts items={[['Node', 'n1'], ['Pod IP', ''], false]} />);
    expect(screen.getByText('n1')).toBeInTheDocument();
    expect(screen.queryByText('Pod IP')).toBeNull();
  });

  it('stats and tables carry their labels', () => {
    render(
      <>
        <Stats items={[{ label: 'Nodes', value: 4 }]} />
        <DataTable label="Ports">
          <tbody>
            <tr>
              <td>80</td>
            </tr>
          </tbody>
        </DataTable>
      </>,
    );
    expect(screen.getByText('Nodes')).toHaveTextContent('4');
    expect(screen.getByRole('table', { name: 'Ports' })).toBeInTheDocument();
  });
});
