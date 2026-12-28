import {
  IconActivity,
  IconBox,
  IconClock,
  IconDatabase,
  IconFileText,
  IconFolder,
  IconFolders,
  IconGitBranch,
  IconKey,
  IconLayoutDashboard,
  IconNetwork,
  IconPackage,
  IconPuzzle,
  IconServer,
  IconSettings,
  IconShieldLock,
  IconStack2,
  IconTimeline,
  IconTopologyStar3,
  IconUserCircle,
  type Icon,
} from '@tabler/icons-react';

/** The icon of a sidebar section, for its items without one of their own. */
const SECTION_ICONS: Record<string, Icon> = {
  Overview: IconLayoutDashboard,
  Workloads: IconStack2,
  Config: IconSettings,
  Network: IconNetwork,
  Storage: IconDatabase,
  Cluster: IconServer,
  'Access Control': IconShieldLock,
  Helm: IconPackage,
  FluxCD: IconGitBranch,
  'Resource Map': IconTopologyStar3,
  'Pod Files': IconFolder,
  Events: IconActivity,
};

/** By `<group>/<kind>`. */
const KIND_ICONS: Record<string, Icon> = {
  '/Pod': IconBox,
  'apps/StatefulSet': IconDatabase,
  'batch/Job': IconTimeline,
  'batch/CronJob': IconClock,
  '/ConfigMap': IconFileText,
  '/Secret': IconKey,
  '/Namespace': IconFolders,
  '/ServiceAccount': IconUserCircle,
};

/** The icon of a sidebar item. */
export function navIcon(section: string, key: string): Icon {
  return KIND_ICONS[key] ?? SECTION_ICONS[section] ?? IconPuzzle;
}
