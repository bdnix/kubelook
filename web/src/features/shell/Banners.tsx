import { Banner } from '../../components/Banner';
import { useNow } from '../../lib/clock';
import { useVaultStatus, type VaultStatus } from '../../state/vaultStatus';
import { useRenew } from '../credentials/useRenew';
import type { Source } from '../clusters/useClusters';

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
  /** The address of the server's Vault while the server cannot reach it (`GET /api/v1/status`). */
  vaultDown?: string | undefined;
}

/** Everything the app wants the user to know at the top of the page. */
export function Banners({
  maintenanceBanner,
  sources,
  vaultWarningSeconds,
  notices,
  vaultDown,
}: BannersProps) {
  const { vaults } = useVaultStatus();
  const down = new Set(
    (sources ?? []).filter((s) => s.type === 'vault' && s.status === 'unreachable').map((s) => s.label),
  );
  if (vaultDown !== undefined) down.add(vaultDown.replace(/^\w+:\/\//, ''));
  return (
    <>
      {maintenanceBanner !== '' && <Banner kind="info">{maintenanceBanner}</Banner>}
      {notices.map((n) => (
        <Banner key={n} kind="warning">
          {n}
        </Banner>
      ))}
      {[...down].map((v) => (
        <Banner key={v} kind="error">
          {vaultDownText(v)}
        </Banner>
      ))}
      {vaults.map((v) => (
        <VaultExpiry key={v.id} status={v} warningSeconds={vaultWarningSeconds} />
      ))}
    </>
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
