import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render } from '../test/render';
import { Button } from './Button';
import { Dialog } from './Dialog';

function Host({ onOutsideEscape = () => undefined }: { onOutsideEscape?: () => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onOutsideEscape();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onOutsideEscape]);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      {open && (
        <Dialog title="Delete pod web?" onClose={() => setOpen(false)}>
          <input aria-label="Name" />
          <Button data-autofocus onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button kind="danger">Delete pod</Button>
        </Dialog>
      )}
    </>
  );
}

describe('Dialog', () => {
  it('is a modal dialog named by its title, with focus on the element marked to take it', async () => {
    render(<Host />);
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete pod web?' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });

  it('keeps Tab inside, in both directions, and gives the focus back when it closes', async () => {
    render(<Host />);
    const opener = screen.getByRole('button', { name: 'Open' });
    await userEvent.click(opener);
    const name = screen.getByRole('textbox', { name: 'Name' });
    const remove = screen.getByRole('button', { name: 'Delete pod' });
    for (let i = 0; i < 6; i++) {
      await userEvent.tab();
      expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement);
    }
    name.focus();
    await userEvent.tab({ shift: true });
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement);
    remove.focus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });

  it('keeps Escape to itself, so the drawer or dock behind it stays open', async () => {
    const outside = vi.fn();
    render(<Host onOutsideEscape={outside} />);
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(outside).not.toHaveBeenCalled();
  });
});
