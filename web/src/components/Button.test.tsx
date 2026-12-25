import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { render } from '../test/render';
import { Button, IconButton } from './Button';

describe('Button', () => {
  it('never submits a form unless asked to', async () => {
    const submit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    render(
      <form onSubmit={submit}>
        <Button>Cancel</Button>
        <Button type="submit" kind="primary">
          Save
        </Button>
      </form>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(submit).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(submit).toHaveBeenCalledOnce();
  });

  it('does nothing when disabled or loading', async () => {
    const click = vi.fn();
    render(
      <>
        <Button disabled onClick={click}>
          Scale
        </Button>
        <Button loading onClick={click}>
          Restart
        </Button>
      </>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Scale' }));
    await userEvent.click(screen.getByRole('button', { name: 'Restart' }));
    expect(click).not.toHaveBeenCalled();
  });

  it('passes ARIA attributes through', () => {
    render(
      <Button aria-expanded="false" aria-haspopup="menu">
        Actions
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Actions' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveAttribute('aria-haspopup', 'menu');
  });
});

describe('IconButton', () => {
  it('is named by its label and calls onClick', async () => {
    const click = vi.fn();
    render(<IconButton label="Close details" icon={<span>×</span>} onClick={click} />);
    await userEvent.click(screen.getByRole('button', { name: 'Close details' }));
    expect(click).toHaveBeenCalledOnce();
  });
});
