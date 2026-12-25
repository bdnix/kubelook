import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { render } from '../test/render';
import { Checkbox, Select } from './Select';

describe('Select', () => {
  it('is labelled, shows the value and reports a new choice', async () => {
    const change = vi.fn();
    render(
      <Select label="Namespace" value="shop" options={['default', 'shop', 'payments']} onChange={change} />,
    );
    const select = screen.getByRole('combobox', { name: 'Namespace' });
    expect(select).toHaveValue('shop');
    await userEvent.selectOptions(select, 'payments');
    expect(change).toHaveBeenCalledWith('payments');
  });

  it('takes options with labels', () => {
    render(
      <Select
        label="Sort"
        value="age"
        options={[{ value: 'age', label: 'Newest first' }]}
        onChange={() => {}}
      />,
    );
    expect(screen.getByRole('option', { name: 'Newest first' })).toHaveValue('age');
  });

  it('can keep its label for screen readers only, in a toolbar', () => {
    render(<Select label="Namespace" hideLabel value="shop" options={['shop']} onChange={() => {}} />);
    expect(screen.getByRole('combobox', { name: 'Namespace' })).toBeInTheDocument();
    expect(screen.queryByText('Namespace')).not.toBeInTheDocument();
  });

  it('can be disabled', () => {
    render(<Select label="Namespace" value="shop" options={['shop']} onChange={() => {}} disabled />);
    expect(screen.getByRole('combobox', { name: 'Namespace' })).toBeDisabled();
  });
});

describe('Checkbox', () => {
  it('is labelled and reports its new state', async () => {
    const change = vi.fn();
    render(<Checkbox label="Select web-6f8d2" checked={false} onChange={change} />);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select web-6f8d2' }));
    expect(change).toHaveBeenCalledWith(true);
  });

  it('can be mixed, for a header that selects some rows', () => {
    render(<Checkbox label="Select all" checked={false} indeterminate onChange={() => {}} />);
    expect(screen.getByRole('checkbox', { name: 'Select all' })).toHaveProperty('indeterminate', true);
  });

  it('can keep its label for screen readers only, in a table row', async () => {
    const change = vi.fn();
    render(<Checkbox label="Select web-6f8d2" hideLabel checked onChange={change} />);
    expect(screen.queryByText('Select web-6f8d2')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select web-6f8d2' }));
    expect(change).toHaveBeenCalledWith(false);
  });
});
