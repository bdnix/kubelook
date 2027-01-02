import { useEffect, useState } from 'react';
import { Banner } from '../../components/Banner';
import { appActivity, type Activity } from '../../state/activity';

/** How long before the end the user is warned; half of a short idle time. */
const WARNING_MS = 2 * 60_000;
const SECOND = 1000;

/** What is left of the idle time, once it is time to say so; undefined before. */
function useIdleCountdown(idleTimeoutMs: number, activity: Activity): number | undefined {
  const [left, setLeft] = useState<number>();
  useEffect(() => {
    const warning = Math.min(WARNING_MS, idleTimeoutMs / 2);
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Asleep until the warning could be due: what the user does in between needs no work here.
    const look = () => {
      clearTimeout(timer);
      const remaining = idleTimeoutMs - activity.idleMs();
      const due = remaining <= warning;
      setLeft(due ? Math.max(0, remaining) : undefined);
      timer = setTimeout(look, due ? SECOND : remaining - warning);
    };
    look();
    // While the warning shows, using the page takes it away at once.
    let shown = false;
    const off = activity.subscribe(() => {
      shown = idleTimeoutMs - activity.idleMs() <= warning;
      setLeft((was) => (was === undefined || shown ? was : undefined));
    });
    return () => {
      clearTimeout(timer);
      off();
    };
  }, [idleTimeoutMs, activity]);
  return left;
}

/** Counts down to the end of a session that nobody uses. Anything the user does takes it away. */
export function IdleWarning({
  idleSeconds,
  activity = appActivity(),
}: {
  idleSeconds: number;
  activity?: Activity;
}) {
  const left = useIdleCountdown(idleSeconds * SECOND, activity);
  if (left === undefined) return null;
  const s = Math.ceil(left / SECOND);
  const clock = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  return (
    <Banner kind="warning" title={s > 0 ? `You will be signed out in ${clock}` : 'Signing you out…'}>
      Nobody has used Kubelook for a while. Move the mouse or press a key to stay signed in.
    </Banner>
  );
}
