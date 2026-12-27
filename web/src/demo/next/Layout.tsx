import type { ComponentProps } from 'react';
import { useLocation } from 'react-router';
import { currentPage } from '../../features/shell/currentPage';
import { Layout as Frame } from '../../features/shell/Layout';
import { useNotYet } from './Roles';

/** The frame, without the resource list and the drawer until the cluster is open with the chosen role. */
export function Layout(props: ComponentProps<typeof Frame>) {
  const waiting = useNotYet(currentPage(useLocation().pathname).cluster);
  return <Frame {...props} {...(waiting && { resourceNav: false, drawer: false })} />;
}
