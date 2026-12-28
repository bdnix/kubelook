import { textWidth } from '../lib/textWidth';
import { useViewportHeight } from '../lib/useViewportHeight';
import { Checkbox, Skeleton, TextInput, VisuallyHidden } from '@mantine/core';
import { IconArrowDown, IconArrowUp, IconSearch } from '@tabler/icons-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import type { Column, Status } from '../kinds/types';
import { getString } from '../lib/path';
import { visibleRange } from '../lib/window';
import type { K8sObject } from '../state/live';
import { StatusBadge } from './StatusBadge';
import './Table.css';

export interface TableProps {
  label: string;
  columns: Column[];
  rows: K8sObject[];
  /** A stable key per row (the object's uid), so rows are not re-rendered when others change. */
  getKey: (row: K8sObject) => string;
  /** The current time in milliseconds, for age columns. */
  now: number;
  onOpen?: (row: K8sObject) => void;
  /** The health shown as a badge in the `status` column. */
  statusOf?: (row: K8sObject) => Status;
  onSelectionChange?: (keys: string[]) => void;
  /** Called with the rows as shown (filtered and sorted) whenever they change, for export. */
  onShownChange?: (rows: K8sObject[]) => void;
  /** The height of the scroll area; measured when absent. */
  viewportHeight?: number;
  rowHeight?: number;
  /** Controls beside the name filter. */
  tools?: ReactNode;
  /** The controls at the end of a row: its action menu. */
  rowActions?: (row: K8sObject) => ReactNode;
  /** Placeholder rows in place of the rows while the first ones load. */
  loading?: boolean;
  /** In place of the rows when there are none at all; a filter that matches nothing says so itself. */
  empty?: ReactNode;
}

const OVERSCAN = 5;
const DEFAULT_VIEWPORT = 480;

type Sort = { id: string; dir: 'asc' | 'desc' } | null;

/** Numbers and ages line up on the right, so their digits align. */
const atEnd = (c: Column) => c.sort === 'number' || c.sort === 'age';

/** How much of a list is read to size its columns. */
const SAMPLE = 200;
/** The space around the text of a cell, and the icon before a status, in pixels. */
const PADDING = 16;
const ICON = 20;
/** The titles and the names are semibold, a little wider than the other text. */
const SEMIBOLD = 1.06;
/** No column is narrower or wider than this; longer text ends in an ellipsis. */
const NARROWEST = 44;
const WIDEST = 220;
/** What a long column gives up first when the table is short of room, and what the name keeps to tell pods apart. */
const SHORTENED = 96;
const NAME = 184;

/** The room a column's longest text needs, in steps so that a live list does not twitch. */
function needed(c: Column, rows: K8sObject[], now: number): number {
  let longest = textWidth(c.title) * SEMIBOLD;
  const icon = c.id === 'status' ? ICON : 0;
  const weight = c.id === 'name' ? SEMIBOLD : 1;
  for (const row of rows)
    longest = Math.max(longest, textWidth(String(c.text?.(row, now) ?? c.value(row, now))) * weight + icon);
  return Math.min(WIDEST, Math.max(NARROWEST, Math.ceil((longest + PADDING) / 4) * 4));
}

/** The grid template and the least width of a row. A status and a number are never shortened. */
function template(columns: Column[], rows: K8sObject[], now: number, actions: boolean) {
  const sample = rows.slice(0, SAMPLE);
  let least = 36 + (actions ? 44 : 0);
  const widths = columns.map((c) => {
    const full = needed(c, sample, now);
    const whole = c.id === 'status' || atEnd(c);
    const min =
      c.id === 'name' ? Math.min(NAME, Math.max(120, full)) : whole ? full : Math.min(SHORTENED, full);
    least += min;
    return `minmax(${min}px, ${c.id === 'name' ? '1fr' : `${full}px`})`;
  });
  return { columns: ['36px', ...widths, ...(actions ? ['44px'] : [])].join(' '), least };
}

function compare(col: Column, a: K8sObject, b: K8sObject, now: number): number {
  switch (col.sort) {
    case 'number':
      return Number(col.value(a, now)) - Number(col.value(b, now));
    case 'age': {
      const ta = Date.parse(getString(a, 'metadata.creationTimestamp'));
      const tb = Date.parse(getString(b, 'metadata.creationTimestamp'));
      return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
    }
    default:
      return String(col.value(a, now)).localeCompare(String(col.value(b, now)));
  }
}

/** A sortable, filterable, selectable list that renders only the rows in view. */
export function Table({
  label,
  columns,
  rows,
  getKey,
  now,
  onOpen,
  statusOf,
  onSelectionChange,
  onShownChange,
  viewportHeight,
  rowHeight = 32,
  tools,
  rowActions,
  loading = false,
  empty,
}: TableProps) {
  const [sort, setSort] = useState<Sort>(null);
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<number | null>(null);
  const [active, setActive] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLDivElement>(null);
  const height = useViewportHeight(scroller, viewportHeight, DEFAULT_VIEWPORT);

  const shown = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    let out = rows;
    if (needle !== '') {
      out = rows.filter((r) => columns.some((c) => String(c.value(r, now)).toLowerCase().includes(needle)));
    }
    const col = sort && columns.find((c) => c.id === sort.id);
    if (sort && col) {
      const sign = sort.dir === 'asc' ? 1 : -1;
      out = [...out].sort((a, b) => sign * compare(col, a, b, now));
    }
    return out;
  }, [rows, columns, filter, sort, now]);

  useEffect(() => onShownChange?.(shown), [shown, onShownChange]);

  const [start, end] = visibleRange({
    rowCount: shown.length,
    rowHeight,
    viewportHeight: height,
    scrollTop,
    overscan: OVERSCAN,
  });
  const lastIndex = Math.max(0, shown.length - 1);
  const activeIndex = Math.min(active, lastIndex);

  const changeSelection = (next: Set<string>) => {
    setSelected(next);
    onSelectionChange?.([...next]);
  };

  const toggle = (index: number, shift: boolean) => {
    const row = shown[index];
    if (!row) return;
    const next = new Set(selected);
    if (shift && anchor !== null) {
      const [from, to] = anchor < index ? [anchor, index] : [index, anchor];
      for (let i = from; i <= to; i++) {
        const r = shown[i];
        if (r) next.add(getKey(r));
      }
    } else {
      const k = getKey(row);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      setAnchor(index);
    }
    changeSelection(next);
  };

  const sortBy = (id: string) =>
    setSort((s) => (s?.id !== id ? { id, dir: 'asc' } : s.dir === 'asc' ? { id, dir: 'desc' } : null));

  const moveTo = (index: number) => {
    const i = Math.min(Math.max(index, 0), lastIndex);
    setActive(i);
    const top = i * rowHeight;
    let next = scrollTop;
    if (top < scrollTop) next = top;
    else if (top + rowHeight > scrollTop + height) next = top + rowHeight - height;
    if (next !== scrollTop) {
      setScrollTop(next);
      if (scroller.current) scroller.current.scrollTop = next;
    }
  };

  const grid = useMemo(
    () => template(columns, rows, now, rowActions !== undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a passing minute does not change the widths
    [columns, rows, rowActions === undefined],
  );

  // One box for all the rows in view: it selects them, or clears the selection when all are selected.
  const chosen = shown.filter((r) => selected.has(getKey(r))).length;
  const all = shown.length > 0 && chosen === shown.length;
  const toggleAll = () => {
    setAnchor(null);
    changeSelection(all ? new Set() : new Set(shown.map(getKey)));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // A control inside a row or the header handles its own keys.
    if (e.target !== e.currentTarget) return;
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        moveTo(activeIndex + 1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        moveTo(activeIndex - 1);
        break;
      case 'Home':
        e.preventDefault();
        moveTo(0);
        break;
      case 'End':
        e.preventDefault();
        moveTo(lastIndex);
        break;
      case 'Enter': {
        const row = shown[activeIndex];
        if (row && onOpen) onOpen(row);
        break;
      }
      case ' ':
        e.preventDefault();
        toggle(activeIndex, e.shiftKey);
        break;
    }
  };

  const rowId = (i: number) => `${label}-row-${i}`.replace(/\s+/g, '-');
  const text = (c: Column, row: K8sObject) => (c.text ? c.text(row, now) : String(c.value(row, now)));
  const cell = (c: Column, row: K8sObject) => {
    if (c.id === 'status' && statusOf) return <StatusBadge status={statusOf(row)} />;
    if (c.id !== 'name') return text(c, row);
    // Out of the tab order: the grid is one stop, and Enter opens its active row.
    return onOpen ? (
      <button
        type="button"
        tabIndex={-1}
        className="kl-table-open"
        onClick={(e) => {
          // The grid keeps the focus, so Escape in the details comes back to the row.
          e.currentTarget.closest<HTMLElement>('[role="grid"]')?.focus();
          onOpen(row);
        }}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        {text(c, row)}
      </button>
    ) : (
      <strong style={{ fontWeight: 500 }}>{text(c, row)}</strong>
    );
  };

  return (
    <div className="table">
      <div className="kl-table-tools">
        <TextInput
          type="search"
          size="sm"
          w={240}
          aria-label={`Filter ${label}`}
          placeholder="Filter"
          leftSection={<IconSearch size={14} />}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        {tools}
      </div>
      <div
        role="grid"
        aria-label={label}
        aria-rowcount={shown.length}
        aria-activedescendant={shown.length > 0 ? rowId(activeIndex) : undefined}
        tabIndex={0}
        onKeyDown={onKeyDown}
        className="kl-table-grid"
        style={{ '--kl-cols': grid.columns, '--kl-least': `${grid.least}px` } as CSSProperties}
      >
        <div role="presentation" ref={header} className="kl-table-top">
          <div role="row" className="kl-table-head">
            <span role="columnheader" className="kl-table-check">
              <Checkbox
                size="xs"
                aria-label={`Select all ${label}`}
                checked={all}
                indeterminate={chosen > 0 && !all}
                disabled={shown.length === 0}
                onChange={toggleAll}
              />
            </span>
            {columns.map((c) => {
              const dir = sort?.id === c.id ? sort.dir : undefined;
              const Arrow = dir === 'asc' ? IconArrowUp : IconArrowDown;
              return (
                <button
                  key={c.id}
                  type="button"
                  role="columnheader"
                  className="kl-table-sort"
                  data-end={atEnd(c) || undefined}
                  aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none'}
                  onClick={() => sortBy(c.id)}
                >
                  {c.title}
                  {dir && <Arrow size={12} aria-hidden />}
                </button>
              );
            })}
            {rowActions && <span role="columnheader" aria-label="Actions" className="kl-table-actions" />}
          </div>
        </div>
        <div
          ref={scroller}
          role="rowgroup"
          className="kl-table-scroll"
          style={viewportHeight === undefined ? undefined : { height }}
          onScroll={(e) => {
            setScrollTop(e.currentTarget.scrollTop);
            // The header follows the rows sideways.
            if (header.current) header.current.scrollLeft = e.currentTarget.scrollLeft;
          }}
        >
          <div className="kl-table-rows" style={{ height: shown.length * rowHeight }}>
            {shown.slice(start, end).map((row, offset) => {
              const index = start + offset;
              const key = getKey(row);
              return (
                <div
                  key={key}
                  id={rowId(index)}
                  role="row"
                  aria-rowindex={index + 1}
                  aria-selected={selected.has(key)}
                  className="kl-table-row"
                  data-active={index === activeIndex || undefined}
                  style={{
                    position: 'absolute',
                    top: index * rowHeight,
                    height: rowHeight,
                    left: 0,
                    right: 0,
                  }}
                  onClick={() => setActive(index)}
                  onDoubleClick={() => onOpen?.(row)}
                >
                  <span role="gridcell" className="kl-table-check">
                    <Checkbox
                      size="xs"
                      aria-label={`Select ${getString(row, 'metadata.name')}`}
                      checked={selected.has(key)}
                      onChange={() => undefined}
                      onClick={(e) => toggle(index, e.shiftKey)}
                    />
                  </span>
                  {columns.map((c) => (
                    <span
                      key={c.id}
                      role="gridcell"
                      className="kl-table-cell"
                      data-end={atEnd(c) || undefined}
                      data-badge={(c.id === 'status' && statusOf !== undefined) || undefined}
                      title={c.id === 'status' ? undefined : text(c, row)}
                    >
                      {cell(c, row)}
                    </span>
                  ))}
                  {rowActions && (
                    <span
                      role="gridcell"
                      className="kl-table-actions"
                      onDoubleClick={(e) => e.stopPropagation()}
                    >
                      {rowActions(row)}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {loading && (
        <div role="status" className="kl-table-loading">
          <VisuallyHidden>Loading…</VisuallyHidden>
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} h={10} w={`${40 + ((i * 17) % 35)}%`} radius="xl" />
          ))}
        </div>
      )}
      {!loading && rows.length === 0 && empty}
      {!loading && rows.length > 0 && shown.length === 0 && (
        <p className="kl-table-none">{`Nothing in the list contains “${filter.trim()}”.`}</p>
      )}
    </div>
  );
}
