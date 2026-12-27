import { useParams } from 'react-router';
import { ClusterPage as OpenedPage } from '../../features/clusters/ClusterPage';
import { ChooseRole, useUndecided } from './Roles';

/** The pages of a cluster, after the role is chosen when there are several. */
export function ClusterPage() {
  const undecided = useUndecided(useParams()['cluster']);
  return undecided ? <ChooseRole cluster={undecided} /> : <OpenedPage />;
}
