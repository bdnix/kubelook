import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { render } from '../test/render';
import { Tabs } from './Tabs';

const TABS = [
  { id: 'overview', title: 'Overview' },
  { id: 'events', title: 'Events', count: 3 },
  { id: 'yaml', title: 'YAML' },
  { id: 'permissions', title: 'Permissions', disabled: true },
];

function Host() {
  const [tab, setTab] = useState('overview');
  return (
    <Tabs label="Details" tabs={TABS} value={tab} onChange={setTab}>
      <p>{`Panel of ${tab}`}</p>
    </Tabs>
  );
}

describe('Tabs', () => {
  it('is a named tab list with the chosen tab selected and its panel shown', () => {
    render(<Host />);
    expect(screen.getByRole('tablist', { name: 'Details' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: 'Overview' })).toHaveTextContent('Panel of overview');
  });

  it('switches on click and with the arrow keys', async () => {
    render(<Host />);
    await userEvent.click(screen.getByRole('tab', { name: /Events/ }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Panel of events');
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'YAML' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Panel of yaml');
  });

  it('shows a count in the tab, and a disabled tab cannot be chosen', async () => {
    render(<Host />);
    expect(screen.getByRole('tab', { name: /Events/ })).toHaveTextContent('3');
    const permissions = screen.getByRole('tab', { name: 'Permissions' });
    expect(permissions).toBeDisabled();
  });
});
