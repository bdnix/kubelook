import { useState, type ReactNode } from 'react';
import { toast } from '../../components/Toasts';
import { useAccess, type AccessCheck } from '../../api/access';
import { Menu, type MenuItem } from '../../components/Menu';
import { ACTIONS, missingPermission } from '../../kinds/actions';
import { getArray, getString } from '../../lib/path';
import type { K8sObject } from '../../state/live';
import { kubectlCommand } from '../editor/kubectlCommand';
import { useRefreshJobs } from '../jobs/useJobs';
import { EMPTY_DIR_NOTE } from './BulkConfirm';
import { ConfirmDialog, type Clipboard } from './ConfirmDialog';
import { ExpandDialog } from './ExpandDialog';
import { RollbackDialog, type Revision } from './RollbackDialog';
import { ScaleDialog } from './ScaleDialog';
import { SetImageDialog, type ContainerChoice } from './SetImageDialog';
import { TaintDialog, type Taint } from './TaintDialog';
import { useAction } from './useAction';

export interface ActionMenuProps {
  cluster: string;
  object: K8sObject;
  group: string;
  version: string;
  resource: string;
  kind: string;
  /** The action ids the kind offers (`KindDescriptor.actions`). Unknown ids are ignored. */
  actions: string[];
  /** Everything is disabled, for an object that is gone. */
  disabled?: boolean;
  /** The Deployment's earlier revisions for the rollback dialog. */
  revisions?: Revision[];
  clipboard?: Clipboard;
  /** Items in front of the actions, such as "View logs" in the menu of a row. */
  extra?: MenuItem[];
  /** The accessible name of the button; with an icon the button shows only that. */
  label?: string;
  icon?: ReactNode;
  defaultOpened?: boolean;
  /** Called each time the menu is opened. */
  onOpen?: () => void;
}

/** What the toast says when an action has been accepted. */
const DONE: Record<string, string> = {
  scale: 'Scaled',
  restart: 'Restarted',
  setImage: 'Image set',
  rollback: 'Rolled back',
  delete: 'Deleted',
  evict: 'Evicted',
  cordon: 'Cordoned',
  uncordon: 'Uncordoned',
  drain: 'Drain started',
  taintAdd: 'Taint added',
  taintRemove: 'Taint removed',
  expandPVC: 'Expansion requested',
  cronjobTrigger: 'Job started',
  cronjobSuspend: 'Suspended',
  cronjobResume: 'Resumed',
  pause: 'Rollout paused',
  resume: 'Rollout resumed',
};

function containerChoices(o: K8sObject): ContainerChoice[] {
  const pick = (path: string, init: boolean) =>
    getArray(o, path).map((c) => ({ name: getString(c, 'name'), image: getString(c, 'image'), init }));
  return [
    ...pick('spec.template.spec.containers', false),
    ...pick('spec.template.spec.initContainers', true),
  ];
}

/** The "Actions" menu of an object: each action is enabled by the user's own RBAC, and dialogs collect parameters. */
export function ActionMenu({
  cluster,
  object,
  group,
  version,
  resource,
  kind,
  actions,
  disabled = false,
  revisions = [],
  clipboard,
  extra = [],
  label = 'Actions',
  icon,
  defaultOpened,
  onOpen,
}: ActionMenuProps) {
  const [active, setActive] = useState<string>();
  const { run, busy, error, reset } = useAction(cluster);
  const refreshJobs = useRefreshJobs();
  const name = getString(object, 'metadata.name');
  const namespace = getString(object, 'metadata.namespace');
  const known = actions.filter((a) => ACTIONS[a] !== undefined);
  const target = { group, resource, namespace, name };
  const checks: AccessCheck[] = known.map((a) => (ACTIONS[a] as (typeof ACTIONS)[string]).access(target));
  const access = useAccess(cluster, checks, known.length > 0);
  if (known.length === 0 && extra.length === 0) return null;

  const ref = { group, version, resource, namespace, name };
  const close = () => {
    setActive(undefined);
    reset();
  };
  const exec = async (action: string, params?: unknown) => {
    if (await run(action, ref, params)) {
      close();
      toast({ title: `${DONE[action] ?? 'Done'}: ${kind} ${name}` });
      if (action === 'drain') void refreshJobs();
    }
  };
  const kubectl = (a: 'delete' | 'evict' | 'restart'): string => {
    const r = resource.replace(/s$/, '');
    if (a === 'evict') return kubectlCommand({ type: 'evict', name, namespace });
    return kubectlCommand(
      a === 'delete'
        ? { type: 'delete', resource: r, name, namespace }
        : { type: 'restart', resource: r, name, namespace },
    );
  };

  const choose = (id: string) => {
    const def = ACTIONS[id];
    const direct = !def?.destructive && !['scale', 'setImage', 'expandPVC', 'rollback', 'taint'].includes(id);
    if (direct) void exec(id);
    else setActive(id);
  };

  return (
    <>
      <Menu
        label={label}
        icon={icon}
        defaultOpened={defaultOpened}
        onOpen={onOpen}
        disabled={disabled}
        items={[
          ...extra,
          ...known.map((id, i) => {
            const denied = access.data?.[i]?.allowed === false;
            return {
              label: (ACTIONS[id] as (typeof ACTIONS)[string]).label,
              onClick: () => choose(id),
              disabled: denied,
              title: denied ? missingPermission(checks[i] as AccessCheck) : undefined,
              danger: id === 'delete',
            };
          }),
        ]}
      />
      {active === 'scale' && (
        <ScaleDialog
          kind={kind}
          resource={resource}
          name={name}
          namespace={namespace}
          current={Number((object.spec as { replicas?: number } | undefined)?.replicas ?? 1)}
          busy={busy}
          error={error}
          onConfirm={(replicas) => void exec('scale', { replicas })}
          onCancel={close}
          clipboard={clipboard}
        />
      )}
      {active === 'setImage' && (
        <SetImageDialog
          kind={kind}
          resource={resource}
          name={name}
          namespace={namespace}
          containers={containerChoices(object)}
          busy={busy}
          error={error}
          onConfirm={(p) => void exec('setImage', p)}
          onCancel={close}
          clipboard={clipboard}
        />
      )}
      {active === 'rollback' && (
        <RollbackDialog
          name={name}
          namespace={namespace}
          revisions={revisions}
          busy={busy}
          error={error}
          onConfirm={(revision) => void exec('rollback', { revision })}
          onCancel={close}
          clipboard={clipboard}
        />
      )}
      {active === 'expandPVC' && (
        <ExpandDialog
          name={name}
          namespace={namespace}
          current={getString(object, 'spec.resources.requests.storage')}
          busy={busy}
          error={error}
          onConfirm={(storage) => void exec('expandPVC', { storage })}
          onCancel={close}
          clipboard={clipboard}
        />
      )}
      {active === 'taint' && (
        <TaintDialog
          nodeName={name}
          taints={
            getArray(object, 'spec.taints').map((t) => ({
              key: getString(t, 'key'),
              value: getString(t, 'value') || undefined,
              effect: getString(t, 'effect'),
            })) satisfies Taint[]
          }
          busy={busy}
          error={error}
          onAdd={(t) =>
            void exec('taintAdd', { key: t.key, effect: t.effect, ...(t.value ? { value: t.value } : {}) })
          }
          onRemove={(t) => void exec('taintRemove', t)}
          onClose={close}
        />
      )}
      {active === 'drain' && (
        <ConfirmDialog
          title={`Drain ${kind} ${name}?`}
          confirmLabel="Drain"
          destructive
          busy={busy}
          error={error}
          kubectl={kubectlCommand({ type: 'drain', name })}
          onConfirm={() => void exec('drain')}
          onCancel={close}
          clipboard={clipboard}
        >
          <p>The node is cordoned first, then its pods are evicted. This runs as a job.</p>
          <p>{EMPTY_DIR_NOTE}</p>
        </ConfirmDialog>
      )}
      {(active === 'delete' || active === 'evict' || active === 'restart') && (
        <ConfirmDialog
          title={`${(ACTIONS[active] as (typeof ACTIONS)[string]).label.replace('Rollout restart', 'Restart')} ${kind} ${name}?`}
          confirmLabel={active === 'delete' ? 'Delete' : active === 'evict' ? 'Evict' : 'Restart'}
          destructive
          busy={busy}
          error={error}
          kubectl={kubectl(active)}
          onConfirm={() => void exec(active)}
          onCancel={close}
          clipboard={clipboard}
        >
          <p>{`This acts on ${kind} ${name}${namespace ? ` in ${namespace}` : ''}.`}</p>
        </ConfirmDialog>
      )}
    </>
  );
}
