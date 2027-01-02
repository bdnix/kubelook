import { IconCopy, IconDots, IconFileCode, IconFileText } from '@tabler/icons-react';
import { useState } from 'react';
import { IconButton } from '../../components/Button';
import { useWholeObject } from '../../api/objects';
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
 * The menu at the end of a list row. The user's permissions and the whole object, which the actions start from, are read
 * only when the menu is opened, so a list of a thousand rows costs no requests.
 */
export function RowActions({ onEdit, actions, ...target }: Props) {
  const [used, setUsed] = useState(false);
  const whole = useWholeObject(target, target.object, used);
  const dock = useDock();
  const { cluster, group, kind } = target;
  const object = whole.data ?? target.object;
  const name = getString(object, 'metadata.name');
  const label = `Actions for ${name}`;
  const icon = <IconDots size={16} />;
  if (!used || whole.isPending)
    return (
      <IconButton
        label={label}
        icon={icon}
        aria-haspopup="menu"
        aria-busy={used}
        onClick={() => setUsed(true)}
      />
    );
  const containers = getArray(object, 'spec.containers')
    .map((c) => getString(c, 'name'))
    .filter((n) => n !== '');
  return (
    <ActionMenu
      {...target}
      object={object}
      // An action must not start from values that nobody read.
      disabled={whole.isError}
      onOpen={() => void whole.refetch()}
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
