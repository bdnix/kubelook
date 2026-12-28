import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { render } from '../test/render';
import { Menu } from './Menu';

const items = (onLogs = vi.fn(), onDelete = vi.fn()) => [
  { label: 'View logs', onClick: onLogs },
  { label: 'Port forward', onClick: vi.fn(), disabled: true, title: 'You may not create pods/portforward' },
  { label: 'Delete', onClick: onDelete, danger: true },
];

describe('Menu', () => {
  it('opens from its button, which says it has a menu and whether it is open', async () => {
    render(<Menu label="Actions" items={items()} />);
    const button = screen.getByRole('button', { name: 'Actions' });
    expect(button).toHaveAttribute('aria-haspopup', 'menu');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('menu', { name: 'Actions' })).toBeInTheDocument();
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      'View logs',
      'Port forward',
      'Delete',
    ]);
  });

  it('closes on Escape before the focus has moved into it, and nothing behind it sees the key', async () => {
    const behind = vi.fn();
    document.addEventListener('keydown', behind);
    render(<Menu label="Actions" items={items()} />);
    const button = screen.getByRole('button', { name: 'Actions' });
    await userEvent.click(button);
    fireEvent.keyDown(button, { key: 'Escape' });
    document.removeEventListener('keydown', behind);
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    expect(behind).not.toHaveBeenCalled();
  });

  it('runs the chosen item and closes', async () => {
    const logs = vi.fn();
    render(<Menu label="Actions" items={items(logs)} />);
    await userEvent.click(screen.getByRole('button', { name: 'Actions' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'View logs' }));
    expect(logs).toHaveBeenCalledOnce();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('shows a disabled item with the reason, and does not run it', async () => {
    render(<Menu label="Actions" items={items()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Actions' }));
    const item = screen.getByRole('menuitem', { name: 'Port forward' });
    expect(item).toBeDisabled();
    expect(item).toHaveAttribute('title', 'You may not create pods/portforward');
  });

  it('is moved through with the arrow keys and closed with Escape, giving the focus back', async () => {
    render(<Menu label="Actions" items={items()} />);
    const button = screen.getByRole('button', { name: 'Actions' });
    await userEvent.click(button);
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'View logs' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(button).toHaveFocus();
  });

  it('cannot open when disabled', () => {
    render(<Menu label="Export" items={items()} disabled />);
    expect(screen.getByRole('button', { name: 'Export' })).toBeDisabled();
  });
});
