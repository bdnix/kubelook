import { Badge, Tabs as MantineTabs } from '@mantine/core';
import type { ReactNode } from 'react';

export interface Tab<T extends string = string> {
  id: T;
  title: string;
  /** A number shown in the tab, such as the events of an object. */
  count?: number;
  disabled?: boolean;
}

/** A named tab list and the panel of the chosen tab. The arrow keys move between tabs and choose them. */
export function Tabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
  children,
}: {
  label: string;
  tabs: Tab<T>[];
  value: T;
  onChange: (id: T) => void;
  /** The content of the chosen tab. */
  children: ReactNode;
}) {
  return (
    <MantineTabs value={value} onChange={(id) => id !== null && onChange(id as T)} keepMounted={false}>
      <MantineTabs.List aria-label={label}>
        {tabs.map((t) => (
          <MantineTabs.Tab
            key={t.id}
            value={t.id}
            disabled={t.disabled}
            rightSection={
              t.count === undefined ? undefined : (
                <Badge size="xs" variant="light" color="gray" circle>
                  {t.count}
                </Badge>
              )
            }
          >
            {t.title}
          </MantineTabs.Tab>
        ))}
      </MantineTabs.List>
      <MantineTabs.Panel value={value} pt="md">
        {children}
      </MantineTabs.Panel>
    </MantineTabs>
  );
}
