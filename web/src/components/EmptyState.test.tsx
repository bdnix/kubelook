import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { render } from '../test/render';
import { EmptyState } from './EmptyState';

describe('EmptyState', () => {
  it('names what is missing, says why, and offers what to do next', async () => {
    const create = vi.fn();
    render(
      <EmptyState
        title="No pods in payments"
        actions={[
          { label: 'Show all namespaces' },
          { label: 'Create from YAML', primary: true, onClick: create },
        ]}
      >
        Pods appear here when a Deployment, StatefulSet or Job starts them.
      </EmptyState>,
    );
    expect(screen.getByRole('heading', { name: 'No pods in payments' })).toBeInTheDocument();
    expect(screen.getByText(/Pods appear here/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Create from YAML' }));
    expect(create).toHaveBeenCalledOnce();
  });

  it('has no buttons without actions', () => {
    render(<EmptyState title="No warnings" />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
