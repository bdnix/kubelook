import { Banner } from '../../components/Banner';
import { useNow } from '../../lib/clock';
import { useVaultStatus, type VaultStatus } from '../../state/vaultStatus';
import { useRenew } from '../credentials/useRenew';
import { useRefreshClusters, type Source } from '../clusters/useClusters';
import { IdleWarning } from './IdleWarning';
import { useSignOut } from './useSignOut';

const MINUTE = 60_000;
/** Shown while a Vault cannot be reached (also the reason its clusters cannot be opened). */
export const vaultDownText = (vault: string) =>
  `${vault} is unreachable. Its open clusters keep working until their credentials expire; closed ones can't be opened.`;
const NEW_TOKEN = 'Get a new one from that Vault and paste it in Settings.';

export interface BannersProps {
  maintenanceBanner: string;
  sources: Source[] | undefined;
  /** How long before expiry the Vault warning starts (from `me.limits`). */
  vaultWarningSeconds: number;
  /** One-off messages, such as what restoring the saved credentials found. */
  notices: string[];
  /** When the user has to sign in again (`me.sessionExpiresAt`). */
  sessionExpiresAt?: string | undefined;
  /** How long the user may do nothing (`me.limits.sessionIdleSeconds`). */
  sessionIdleSeconds?: number | undefined;
}

/** Everything the app wants the user to know at the top of the page. */
export function Banners({
  maintenanceBanner,
  sources,
  vaultWarningSeconds,
  notices,
  sessionExpiresAt,
  sessionIdleSeconds,
}: BannersProps) {
  const { vaults } = useVaultStatus();
  const down = new Set(
    (sources ?? []).filter((s) => s.type === 'vault' && s.status === 'unreachable').map((s) => s.label),
  );
  const refresh = useRefreshClusters();
  return (
    <>
      {maintenanceBanner !== '' && <Banner kind="info">{maintenanceBanner}</Banner>}
      {sessionIdleSeconds !== undefined && <IdleWarning idleSeconds={sessionIdleSeconds} />}
      {sessionExpiresAt !== undefined && <SessionEnd at={Date.parse(sessionExpiresAt)} />}
      {notices.map((n) => (
        <Banner key={n} kind="warning">
          {n}
        </Banner>
      ))}
      {[...down].map((v) => (
        <Banner
          key={v}
          kind="error"
          action={{ label: refresh.isPending ? 'Trying…' : 'Try again', onClick: () => refresh.mutate() }}
        >
          {vaultDownText(v)}
        </Banner>
      ))}
      {vaults.map((v) => (
        <VaultExpiry key={v.id} status={v} warningSeconds={vaultWarningSeconds} />
      ))}
    </>
  );
}

/** How long before its end the user hears of it: time to finish and save. */
const SESSION_WARNING = 10 * MINUTE;

/** Says that the session is about to end: it lasts a fixed time, whatever the user does. */
function SessionEnd({ at }: { at: number }) {
  const remaining = at - useNow(MINUTE);
  const signOut = useSignOut();
  if (remaining > SESSION_WARNING || remaining <= 0) return null;
  const minutes = Math.ceil(remaining / MINUTE);
  return (
    <Banner kind="warning" action={{ label: 'Sign in again now', onClick: () => void signOut() }}>
      {`Your session ends in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}. Open shells and logs close then, so save your changes. Jobs that are running finish.`}
    </Banner>
  );
}

function VaultExpiry({ status, warningSeconds }: { status: VaultStatus; warningSeconds: number }) {
  const now = useNow(MINUTE);
  const { renew, error } = useRenew(status.id);

  if (status.neverExpires) return null;
  const remaining = status.expiresAt === null ? 0 : Date.parse(status.expiresAt) - now;
  if (status.expired || remaining <= 0) {
    return <Banner kind="error">{`Your token for ${status.label} has expired. ${NEW_TOKEN}`}</Banner>;
  }
  if (remaining >= warningSeconds * 1000) return null;

  const minutes = Math.ceil(remaining / MINUTE);
  const text = `Your token for ${status.label} expires in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`;

  return (
    <Banner
      kind="warning"
      action={status.canRenew ? { label: 'Renew', onClick: () => void renew() } : undefined}
    >
      {status.canRenew ? text : `${text} ${NEW_TOKEN}`}
      {error && <span> {error}</span>}
    </Banner>
  );
}
