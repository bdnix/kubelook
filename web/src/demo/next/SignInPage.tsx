import { Button } from '@mantine/core';
import { IconBrandGithub, IconBrandGoogle } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import '../../components/page.css';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { useApi } from '../../api/context';
import { ErrorText } from '../../components/ErrorText';
import { Mark, Word } from './Brand';
import { signinErrorMessage } from '../../features/auth/signinErrors';

const PROVIDER_NAMES: ReadonlyMap<string, string> = new Map([
  ['google', 'Google'],
  ['github', 'GitHub'],
]);

const ICONS: ReadonlyMap<string, ReactNode> = new Map([
  ['google', <IconBrandGoogle key="google" size={18} />],
  ['github', <IconBrandGithub key="github" size={18} />],
]);

/** The page signed-out visitors see: one button per configured provider. */
export function SignInPage() {
  const api = useApi();
  const [params] = useSearchParams();
  const providers = useQuery({
    queryKey: ['auth', 'providers'],
    queryFn: () => api.get<{ providers: string[] }>('/auth/providers'),
  });
  const error = signinErrorMessage(params.get('signin_error'));

  return (
    <main className="signin nx-signin">
      <div className="signin-card">
        <h1 aria-label="Kubelook">
          <Mark size={104} />
          <Word height={40} />
        </h1>
        <p className="nx-tag">Kubernetes cluster explorer</p>
        <ErrorText message={error} />
        {providers.isError && <p>The sign-in options could not be loaded.</p>}
        {providers.data?.providers.length === 0 && <p>No sign-in provider is configured.</p>}
        <ul>
          {providers.data?.providers.map((p) => (
            <li key={p}>
              <Button
                component="a"
                href={`/auth/${encodeURIComponent(p)}/login`}
                variant="default"
                fullWidth
                size="md"
                leftSection={ICONS.get(p)}
              >
                Sign in with {PROVIDER_NAMES.get(p) ?? p}
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
