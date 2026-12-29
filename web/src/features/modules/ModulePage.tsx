import { ModuleKindSection } from './ModuleKindSection';
import { EmptyState } from '../../components/EmptyState';
import { PageHeader, Section } from '../../components/Page';
import { Link, useParams } from 'react-router';
import { GatewayPage } from '../gateway/GatewayPage';
import { ServiceAccountPermissions } from '../permissions/ServiceAccountPermissions';
import { TrivyPage } from '../trivy/TrivyPage';
import { KarpenterPage } from '../karpenter/KarpenterPage';
import { clusterPath } from '../../lib/paths';
import { ModuleGate } from './ModuleGate';
import { MODULE_ENTRIES } from './registry';
import { useModules } from './useModules';

/** The modules with views of their own; the others show the objects of their kinds. */
const WITH_VIEWS = ['karpenter', 'permissions', 'trivy'];

/** The page of one module. */
export function ModulePage({ cluster }: { cluster: string }) {
  const { name = '' } = useParams();
  const entry = MODULE_ENTRIES.find((e) => e.name === name);
  const modules = useModules(cluster);
  const kinds = modules?.find((m) => m.name === name)?.kinds ?? [];
  return (
    <ModuleGate
      cluster={cluster}
      name={entry ? name : ''}
      fallback={<EmptyState title="This cluster does not have this module." />}
    >
      <PageHeader title={entry?.title ?? ''} />
      <div className="kl-stack">
        {name === 'karpenter' && <KarpenterPage cluster={cluster} />}
        {name === 'permissions' && <ServiceAccountPermissions cluster={cluster} />}
        {name === 'trivy' && <TrivyPage cluster={cluster} kinds={kinds} />}
        {name === 'gatewayApi' && <GatewayPage cluster={cluster} kinds={kinds} />}
        {!WITH_VIEWS.includes(name) &&
          kinds.map((k) => <ModuleKindSection key={`${k.group}/${k.kind}`} cluster={cluster} kind={k} />)}
        {WITH_VIEWS.includes(name) && kinds.length > 0 && (
          <Section title="Lists">
            <ul className="kl-chips">
              {kinds.map((k) => (
                <li key={`${k.group}/${k.kind}`}>
                  <Link to={`${clusterPath(cluster)}/${k.group || 'core'}/${k.kind}`}>{k.kind}</Link>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
    </ModuleGate>
  );
}
