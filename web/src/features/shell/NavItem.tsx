import type { Icon } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { decode, listPath } from './currentPage';

/** A link of the resource sidebar, marked while its page, or an object of its list, is in view. */
export function NavItem({ to, icon: Icon, children }: { to: string; icon?: Icon; children: ReactNode }) {
  const current = listPath(useLocation().pathname) === decode(to);
  return (
    <li>
      <Link to={to} className="nav-item" aria-current={current ? 'page' : undefined}>
        {Icon && <Icon size={16} stroke={1.75} aria-hidden />}
        <span>{children}</span>
      </Link>
    </li>
  );
}
