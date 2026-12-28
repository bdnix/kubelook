import { UnstyledButton } from '@mantine/core';
import { IconArrowLeft, IconChevronRight, IconFileText, IconKey, type Icon } from '@tabler/icons-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { IconBadge } from '../../components/Dashboard';
import { EmptyState } from '../../components/EmptyState';
import { Section } from '../../components/Page';
import { toast } from '../../components/Toasts';
import { KubeconfigForm } from './KubeconfigForm';
import { VaultTokenForm } from './VaultTokenForm';

export interface AddCredentialsProps {
  features: { vault: boolean; kubeconfig: boolean };
}

interface CredentialType {
  id: 'vault' | 'kubeconfig';
  title: string;
  note: string;
  added: string;
  icon: Icon;
  colour: string;
  form: (onAdded: () => void) => ReactNode;
}

const TYPES: CredentialType[] = [
  {
    id: 'vault',
    title: 'Vault token',
    note: 'Every cluster your Vault policies allow appears after the token is added.',
    added: 'Added the Vault token',
    icon: IconKey,
    colour: 'var(--series-4)',
    form: (onAdded) => <VaultTokenForm onAdded={onAdded} />,
  },
  {
    id: 'kubeconfig',
    title: 'Kubeconfig',
    note: 'For clusters that are not in Vault. Its contexts become clusters.',
    added: 'Added the kubeconfig',
    icon: IconFileText,
    colour: 'var(--series-1)',
    form: (onAdded) => <KubeconfigForm onAdded={onAdded} />,
  },
];

/** Asks for the type of the credentials first, then only for what that type needs. An only type is not asked for. */
export function AddCredentials({ features }: AddCredentialsProps) {
  const offered = TYPES.filter((t) => features[t.id]);
  const [chosen, setChosen] = useState<CredentialType['id']>();
  const only = offered.length === 1 ? offered[0] : undefined;
  const type = only ?? offered.find((t) => t.id === chosen);

  // The button that was pressed is gone after each step, so the focus moves on: into the form, or back to the choice.
  const body = useRef<HTMLDivElement>(null);
  const last = useRef<CredentialType['id']>(undefined);
  useEffect(() => {
    if (last.current === chosen) return;
    const target = chosen ? 'input, textarea' : `[data-type="${last.current ?? ''}"]`;
    last.current = chosen;
    body.current?.querySelector<HTMLElement>(target)?.focus();
  }, [chosen]);

  if (offered.length === 0) {
    return (
      <EmptyState title="No credentials accepted">
        This server accepts no credentials. Ask an administrator.
      </EmptyState>
    );
  }
  return (
    <div ref={body} className="kl-credentials">
      <Section
        card
        title={type ? type.title : 'Which type of credentials?'}
        label="Add credentials"
        actions={
          type &&
          !only && (
            <Button kind="subtle" icon={<IconArrowLeft size={14} />} onClick={() => setChosen(undefined)}>
              Choose another type
            </Button>
          )
        }
      >
        {type ? (
          <>
            <p className="kl-dim">{type.note}</p>
            {type.form(() => {
              toast({ title: type.added });
              setChosen(undefined);
            })}
          </>
        ) : (
          <ul className="kl-choices">
            {offered.map(({ id, title, note, icon, colour }) => (
              <li key={id}>
                <UnstyledButton
                  data-type={id}
                  aria-label={title}
                  aria-describedby={`credentials-${id}`}
                  onClick={() => setChosen(id)}
                >
                  <IconBadge icon={icon} colour={colour} size={36} />
                  <span>
                    <strong>{title}</strong>
                    <span id={`credentials-${id}`}>{note}</span>
                  </span>
                  <IconChevronRight size={16} aria-hidden />
                </UnstyledButton>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
