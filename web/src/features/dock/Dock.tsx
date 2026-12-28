import { LogViewer } from '../logs/LogViewer';
import { ShellTab } from '../shell/ShellTab';
import { IconChevronDown, IconChevronUp, IconExternalLink, IconX } from '@tabler/icons-react';
import { useMemo, type ReactNode } from 'react';
import { Button, IconButton } from '../../components/Button';
import { useLayout } from '../../state/layout';
import './dock.css';
import { browserChannel, createPopout, DOCK_CHANNEL } from './popout';
import { dockStore, shellTab, useDock } from '../../state/dock';

/** The dock is only its bar when the user collapsed it, and when there is nothing but jobs nobody asked to see. */
export const isCollapsed = (collapsed: boolean, tabs: number, jobs: boolean) =>
  collapsed || (tabs === 0 && !jobs);

/**
 * The bottom dock: a bar with one tab per open log or shell, and the chosen one below it. Tabs stay mounted, also
 * while the dock is collapsed, so their streams keep running. The layout provides the region named "Dock".
 */
export function Dock({
  liveBufferLines,
  canPopOut = true,
  jobs,
  jobsSummary,
}: {
  liveBufferLines: number;
  /** False in the dock's own window, which can neither pop out nor collapse. */
  canPopOut?: boolean;
  /** The jobs panel, behind a button at the start of the bar. */
  jobs?: ReactNode;
  /** Beside that button: how many run and how many failed. */
  jobsSummary?: string;
}) {
  const { tabs, active, activate, close, open, jobs: jobsShown, showJobs: toggleJobs } = useDock();
  const popout = useMemo(
    () =>
      canPopOut && typeof BroadcastChannel !== 'undefined'
        ? createPopout({
            store: dockStore,
            openWindow: (url, name, features) => window.open(url, name, features),
            channel: browserChannel(DOCK_CHANNEL),
          })
        : undefined,
    [canPopOut],
  );
  const layout = useLayout();
  const showJobs = jobs !== undefined && jobsShown;
  const collapsed = canPopOut && isCollapsed(layout.dockCollapsed, tabs.length, showJobs);
  const collapse = (dockCollapsed: boolean) => layout.change({ dockCollapsed });
  if (tabs.length === 0 && !jobs) return null;
  return (
    <div className="dock">
      <div className="dock-bar">
        {jobs && (
          <button
            type="button"
            className="dock-jobs"
            aria-expanded={showJobs && !collapsed}
            onClick={() => toggleJobs(!showJobs || collapsed)}
          >
            Jobs {jobsSummary && <span className="kl-dim">{jobsSummary}</span>}
          </button>
        )}
        {tabs.length > 0 && (
          <div role="tablist" aria-label="Dock tabs" className="dock-tabs">
            {tabs.map((t) => (
              <span key={t.id} className="dock-tab" data-active={(t.id === active && !showJobs) || undefined}>
                <button
                  type="button"
                  role="tab"
                  id={`tab-${t.id}`}
                  aria-selected={t.id === active}
                  aria-controls={`panel-${t.id}`}
                  onClick={() => {
                    activate(t.id);
                    if (collapsed) collapse(false);
                  }}
                >
                  {t.title}
                </button>
                <IconButton
                  label={`Close ${t.title}`}
                  icon={<IconX size={14} />}
                  onClick={() => close(t.id)}
                />
              </span>
            ))}
          </div>
        )}
        {popout && active && (
          <Button kind="subtle" icon={<IconExternalLink size={14} />} onClick={() => popout.popOut([active])}>
            Pop out
          </Button>
        )}
        {canPopOut && (
          <IconButton
            label={collapsed ? 'Expand the dock' : 'Collapse the dock'}
            icon={collapsed ? <IconChevronUp size={16} /> : <IconChevronDown size={16} />}
            onClick={() => {
              if (collapsed && tabs.length === 0) toggleJobs(true);
              else collapse(!collapsed);
            }}
          />
        )}
      </div>
      <div className="dock-body" hidden={collapsed}>
        <div hidden={!showJobs}>{jobs}</div>
        {tabs.map((t) => (
          <div
            key={t.id}
            role="tabpanel"
            className="dock-panel"
            id={`panel-${t.id}`}
            aria-labelledby={`tab-${t.id}`}
            hidden={t.id !== active || showJobs}
          >
            {t.kind === 'logs' ? (
              <LogViewer {...t.props} maxLines={liveBufferLines} />
            ) : t.props.moved ? (
              <div>
                <p>A shell cannot move between windows.</p>
                <Button
                  onClick={() => {
                    const { moved: _moved, ...props } = t.props;
                    void _moved;
                    close(t.id);
                    open(shellTab(props, Date.now()));
                  }}
                >
                  Start a new shell
                </Button>
              </div>
            ) : (
              <ShellTab {...t.props} />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
