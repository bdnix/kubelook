import { useEffect } from 'react';
import { useMe } from '../../api/me';
import { dockStore } from '../../state/dock';
import { IdleWarning } from '../shell/IdleWarning';
import { useConnection } from '../shell/useConnection';
import { Dock } from './Dock';
import { browserChannel, createPopoutPage, DOCK_CHANNEL } from './popout';

/** `/dock`: the dock in a window of its own. It takes over the tabs of the main window and returns them on close. */
export function DockPage() {
  const me = useMe();
  useConnection();
  useEffect(() => {
    const channel = browserChannel(DOCK_CHANNEL);
    let hide: () => void = () => undefined;
    createPopoutPage({ store: dockStore, channel, onPageHide: (fn) => (hide = fn) });
    const onHide = () => hide();
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      channel.close();
    };
  }, []);
  const lines = me.state === 'signedIn' ? me.me.limits.logsLiveBufferLines : 10000;
  const idle = me.state === 'signedIn' ? me.me.limits.sessionIdleSeconds : undefined;
  return (
    <>
      {idle !== undefined && <IdleWarning idleSeconds={idle} />}
      <Dock liveBufferLines={lines} canPopOut={false} />
    </>
  );
}
