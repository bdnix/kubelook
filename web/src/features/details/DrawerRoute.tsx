import { useCallback } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { clusterPath } from '../../lib/paths';
import { DetailsDrawer, type TabId } from './DetailsDrawer';

/** The drawer for the deep link `/c/<cluster>/[ns/<ns>/]<group>/<kind>/<name>`; closing returns to the list. */
export function DrawerRoute() {
  const { cluster = '', namespace = '', group = 'core', kind = '', name = '' } = useParams();
  const navigate = useNavigate();
  const { tab } = (useLocation().state ?? {}) as { tab?: TabId };
  const close = useCallback(
    () => void navigate(`${clusterPath(cluster)}/${encodeURIComponent(group)}/${encodeURIComponent(kind)}`),
    [navigate, cluster, group, kind],
  );
  return (
    <DetailsDrawer
      key={`${cluster}/${namespace}/${group}/${kind}/${name}`}
      cluster={cluster}
      group={group === 'core' ? '' : group}
      kind={kind}
      namespace={namespace}
      name={name}
      onClose={close}
      initialTab={tab}
    />
  );
}
