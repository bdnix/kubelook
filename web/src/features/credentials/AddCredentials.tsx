import { EmptyState } from '../../components/EmptyState';
import { Cards, Section } from '../../components/Page';
import { KubeconfigForm } from './KubeconfigForm';
import { VaultTokenForm } from './VaultTokenForm';

export interface AddCredentialsProps {
  features: { vault: boolean; kubeconfig: boolean };
}

/** The forms for adding credentials; each is shown only when the server offers it. */
export function AddCredentials({ features }: AddCredentialsProps) {
  if (!features.vault && !features.kubeconfig) {
    return (
      <EmptyState title="No credentials accepted">
        This server accepts no credentials. Ask an administrator.
      </EmptyState>
    );
  }
  return (
    <section aria-label="Add credentials">
      <Cards>
        {features.vault && (
          <Section card title="From Vault" label="Credentials from Vault">
            <p className="kl-dim">
              Every cluster your Vault policies allow appears after the token is added.
            </p>
            <VaultTokenForm />
          </Section>
        )}
        {features.kubeconfig && (
          <Section card title="From a kubeconfig" label="Credentials from a file">
            <p className="kl-dim">For clusters that are not in Vault. Its contexts become clusters.</p>
            <KubeconfigForm />
          </Section>
        )}
      </Cards>
    </section>
  );
}
