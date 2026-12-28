import { IconCopy, IconDots, IconFileCode, IconFileText } from '@tabler/icons-react';
import { useState } from 'react';
import { IconButton } from '../../components/Button';
import { getArray, getString } from '../../lib/path';
import { logTab, useDock } from '../../state/dock';
import { ActionMenu, type ActionMenuProps } from './ActionMenu';

type Props = Pick<
  ActionMenuProps,
  'cluster' | 'object' | 'group' | 'version' | 'resource' | 'kind' | 'actions'
> & {
  /** Opens the object's YAML. */
  onEdit: () => void;
};

/**
 * The menu at the end of a list row. The user's permissions are asked for only when a menu is opened, so a list of
 * a thousand rows costs no requests.
 */
export function RowActions({ onEdit, actions, ...target }: Props) {
  const [used, setUsed] = useState(false);
  const dock = useDock();
  const { cluster, object, group, kind } = target;
  const name = getString(object, 'metadata.name');
  const label = `Actions for ${name}`;
  const icon = <IconDots size={16} />;
  if (!used)
    return <IconButton label={label} icon={icon} aria-haspopup="menu" onClick={() => setUsed(true)} />;
  const containers = getArray(object, 'spec.containers')
    .map((c) => getString(c, 'name'))
    .filter((n) => n !== '');
  return (
    <ActionMenu
      {...target}
      // A rollback needs the earlier revisions, which only the details have.
      actions={actions.filter((a) => a !== 'rollback')}
      label={label}
      icon={icon}
      defaultOpened
      extra={[
        ...(group === '' && kind === 'Pod'
          ? [
              {
                label: 'View logs',
                icon: <IconFileText size={14} />,
                onClick: () =>
                  dock.open(
                    logTab({
                      cluster,
                      namespace: getString(object, 'metadata.namespace'),
                      pod: name,
                      containers: containers.length > 0 ? containers : [''],
                    }),
                  ),
              },
            ]
          : []),
        { label: 'Open YAML', icon: <IconFileCode size={14} />, onClick: onEdit },
        {
          label: 'Copy name',
          icon: <IconCopy size={14} />,
          onClick: () => void navigator.clipboard.writeText(name),
        },
      ]}
    />
  );
}
