import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from '../test/render';
import { clearToasts, toast, Toasts, TOAST_MS } from './Toasts';

afterEach(() => {
  vi.useRealTimers();
  act(() => clearToasts());
});

describe('Toasts', () => {
  it('announces the result of an action, politely', () => {
    render(<Toasts />);
    act(() => toast({ title: 'Restarted deployment web', message: 'Its 2 pods are being replaced.' }));
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Restarted deployment web');
    expect(status).toHaveTextContent('Its 2 pods are being replaced.');
  });

  it('goes away by itself, or when closed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<Toasts />);
    act(() => toast({ title: 'Scaled deployment web' }));
    act(() => vi.advanceTimersByTime(TOAST_MS));
    expect(screen.queryByText('Scaled deployment web')).toBeNull();
    vi.useRealTimers();
    act(() => toast({ title: 'Cordoned node-a1' }));
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText('Cordoned node-a1')).toBeNull();
  });

  it('shows a failure as an alert, which stays until closed', () => {
    vi.useFakeTimers();
    render(<Toasts />);
    act(() => toast({ title: 'Could not restart deployment web', kind: 'error' }));
    act(() => vi.advanceTimersByTime(TOAST_MS * 2));
    expect(screen.getByRole('alert')).toHaveTextContent('Could not restart deployment web');
  });
});
