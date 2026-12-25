import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { render } from '../test/render';
import { Loading } from './Loading';

describe('Loading', () => {
  it('is a status that says what is loading, for screen readers', () => {
    render(<Loading label="Loading the terminal…" />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading the terminal…');
  });

  it('says Loading… by default', () => {
    render(<Loading />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
  });
});
