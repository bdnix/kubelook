import { Button } from '@mantine/core';
import { IconBrandGithub, IconBrandGoogle } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import '../../components/page.css';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { useApi } from '../../api/context';
import { ErrorText } from '../../components/ErrorText';
import { Mark, Word } from '../../components/Brand';
import { signinErrorMessage } from './signinErrors';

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
    queryFn: () => api.get<{ providers: string[]; local?: boolean }>('/auth/providers'),
  });
  const error = signinErrorMessage(params.get('signin_error'));

  return (
    <main className="signin">
      <div className="signin-card">
        <h1 aria-label="Kubelook">
          <Mark size={104} />
          <Word height={40} />
        </h1>
        <p className="signin-tag">Kubernetes cluster explorer</p>
        <ErrorText message={error} />
        {providers.isError && <p>The sign-in options could not be loaded.</p>}
        {providers.data?.local && (
          <p>
            Go to the terminal where Kubelook runs, press Enter, and open the link it prints. If Kubelook has
            stopped, start it again with <code>kubelook local</code>.
          </p>
        )}
        {providers.data?.providers.length === 0 && !providers.data.local && (
          <p>No sign-in provider is configured.</p>
        )}
        <ul>
          {providers.data?.providers.map((p) => (
            <li key={p}>
              <Button
                component="a"
                href={`/auth/${encodeURIComponent(p)}/login`}
                variant="filled"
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
