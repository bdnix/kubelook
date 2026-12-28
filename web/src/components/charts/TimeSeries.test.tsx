import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { render } from '../../test/render';
import { runs, ticks, TimeSeries } from './TimeSeries';

// jsdom has no layout: the chart is as wide as it says here.
vi.mock('@mantine/hooks', async (original) => ({
  ...(await original<typeof import('@mantine/hooks')>()),
  useElementSize: () => ({ ref: () => undefined, width: 562, height: 190 }),
}));
const START = Date.parse('2026-12-27T00:00:00Z') / 1000;
const times = Array.from({ length: 11 }, (_, i) => START + i * 360);
const flat = (v: number) => times.map(() => v);
const format = (v: number) => `${v} u`;

type Props = Partial<React.ComponentProps<typeof TimeSeries>>;
const chart = (props: Props = {}, label = 'CPU') => (
  <TimeSeries
    label={label}
    times={times}
    lines={[
      { name: 'shop', values: flat(2) },
      { name: 'pay', values: flat(1) },
    ]}
    format={format}
    {...props}
  />
);
const svg = (name = 'CPU') => screen.getByRole('img', { name });
const lines = (name = 'CPU') => svg(name).querySelectorAll('.chart-line');
const legend = () => within(screen.getByRole('table', { name: 'CPU: values' }));

describe('TimeSeries', () => {
  it('draws a line per series, with its mean, highest and latest value in the legend', () => {
    render(chart({ lines: [{ name: 'shop', values: times.map((_, i) => i) }] }));
    expect(lines()).toHaveLength(1);
    expect(legend().getByRole('row', { name: /^shop/ })).toHaveTextContent('shop5 u10 u10 u');
  });

  it('stacks: the second line stands on the first', () => {
    const top = () => Number(/^M[\d.]+,([\d.]+)/.exec(lines()[0]?.getAttribute('d') ?? '')?.[1]);
    const { unmount } = render(chart());
    const alone = top();
    unmount();
    render(chart({ stacked: true }));
    // the last line is drawn first; stacked, it reaches 3 of a scale that ends higher
    expect(top()).not.toBe(alone);
    expect(svg().querySelectorAll('path[fill^="url"]')).toHaveLength(2);
  });

  it('reads all lines at the moment under the pointer, on every chart of the page', () => {
    render(
      <>
        {chart({ stacked: true })}
        {chart({}, 'Memory')}
      </>,
    );
    fireEvent.pointerMove(svg(), { clientX: 300, clientY: 50 });
    expect(document.querySelectorAll('.chart-tip')).toHaveLength(2);
    expect(document.querySelector('.chart-tip')).toHaveTextContent(/shop2 upay1 uTotal3 u/);
    fireEvent.pointerLeave(svg());
    expect(document.querySelectorAll('.chart-tip')).toHaveLength(0);
  });

  it('is read with the arrow keys too', () => {
    render(chart());
    fireEvent.keyDown(svg(), { key: 'ArrowLeft' });
    const first = document.querySelector('.chart-tip strong')?.textContent;
    fireEvent.keyDown(svg(), { key: 'ArrowLeft' });
    expect(document.querySelector('.chart-tip strong')?.textContent).not.toBe(first);
    fireEvent.keyDown(svg(), { key: 'ArrowRight' });
    expect(document.querySelector('.chart-tip strong')?.textContent).toBe(first);
    fireEvent.keyDown(svg(), { key: 'a' });
    fireEvent.blur(svg());
    expect(document.querySelector('.chart-tip')).toBeNull();
  });

  it('dragging zooms every chart, and the button or a double click goes back', async () => {
    Element.prototype.setPointerCapture = () => undefined;
    render(
      <>
        {chart()}
        {chart({}, 'Memory')}
      </>,
    );
    const whole = lines('Memory')[0]?.getAttribute('d');
    const drag = (to: number) => {
      fireEvent.pointerDown(svg(), { clientX: 100, pointerId: 1 });
      fireEvent.pointerMove(svg(), { clientX: to, pointerId: 1 });
      fireEvent.pointerUp(svg(), { pointerId: 1 });
    };
    drag(104);
    expect(screen.queryByRole('button', { name: 'Reset zoom' })).toBeNull();
    drag(300);
    expect(lines('Memory')[0]?.getAttribute('d')).not.toBe(whole);
    await userEvent.click(screen.getAllByRole('button', { name: 'Reset zoom' })[0] as HTMLElement);
    expect(lines('Memory')[0]?.getAttribute('d')).toBe(whole);
    drag(300);
    fireEvent.doubleClick(svg());
    expect(lines('Memory')[0]?.getAttribute('d')).toBe(whole);
  });

  it('a name of the legend shows that line alone, and all again', async () => {
    render(chart());
    await userEvent.click(legend().getByRole('button', { name: 'pay' }));
    expect(lines()).toHaveLength(1);
    expect(legend().getByRole('button', { name: 'pay' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(legend().getByRole('button', { name: 'pay' }));
    expect(lines()).toHaveLength(2);
  });

  it('a gap stays a gap, and is no value', () => {
    const values = times.map((_, i) => (i === 4 || i === 10 ? null : 1));
    render(
      chart({
        lines: [
          { name: 'late', values },
          { name: 'none', values: times.map(() => null) },
        ],
      }),
    );
    expect(lines()).toHaveLength(2);
    expect(legend().getByRole('row', { name: /^late/ })).toHaveTextContent('late1 u1 u–');
    expect(legend().getByRole('row', { name: /^none/ })).toHaveTextContent('none–––');
  });

  it('names what was added up as others', () => {
    render(chart({ others: { count: 12, values: flat(4) } }));
    expect(legend().getByRole('row', { name: /^12 others/ })).toHaveTextContent('4 u');
  });

  it('draws a limit that is near, and leaves out one that would flatten the lines', () => {
    render(
      chart({
        limits: [
          { name: 'Request', value: 3 },
          { name: 'Limit', value: 500 },
        ],
      }),
    );
    expect(screen.getByText('Request 3 u')).toBeInTheDocument();
    expect(screen.queryByText('Limit 500 u')).toBeNull();
  });
});

describe('ticks', () => {
  it.each([
    [0, false, [0, 1]],
    [7, false, [0, 2, 4, 6, 8]],
    [0.33, false, [0, 0.1, 0.2, 0.3, 0.4]],
    [3 * 2 ** 30, true, [0, 2 ** 30, 2 * 2 ** 30, 3 * 2 ** 30]],
  ])('%s in clean steps', (max, binary, want) => {
    const got = ticks(max, binary);
    expect(got).toHaveLength(want.length);
    got.forEach((t, i) => expect(t).toBeCloseTo(want[i] as number));
  });
});

it('runs are the stretches without a gap', () => {
  expect(runs([true, true, false, true, false, false].map((there) => ({ there })))).toEqual([[0, 1], [3]]);
});
