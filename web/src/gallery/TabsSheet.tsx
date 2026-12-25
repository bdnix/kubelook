import { Text } from '@mantine/core';
import { useState } from 'react';
import { Tabs } from '../components/Tabs';

type Id = 'overview' | 'logs' | 'events' | 'yaml' | 'files' | 'permissions';

/** The tabs of a pod's details, as the drawer shows them. */
export function TabsSheet() {
  const [tab, setTab] = useState<Id>('overview');
  return (
    <Tabs
      label="Details"
      value={tab}
      onChange={setTab}
      tabs={[
        { id: 'overview', title: 'Overview' },
        { id: 'logs', title: 'Logs' },
        { id: 'events', title: 'Events', count: 3 },
        { id: 'yaml', title: 'YAML' },
        { id: 'files', title: 'Files' },
        { id: 'permissions', title: 'Permissions', disabled: true },
      ]}
    >
      <Text size="sm" c="dimmed">
        The {tab} tab of pod web-6f8d2c4b7-q9tll.
      </Text>
    </Tabs>
  );
}
