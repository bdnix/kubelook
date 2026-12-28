import { IconHeartbeat } from '@tabler/icons-react';
import { Panel, toneColour } from '../../components/Dashboard';
import { SEVERITY } from '../../components/StatusBadge';
import type { Severity } from '../../kinds/types';
import { formatAge } from '../../lib/age';
import { getString } from '../../lib/path';

/** Conditions that report a problem when they are true. */
const BAD_WHEN_TRUE = /Pressure$|Unavailable$|Failed$|Failure$|Failing$|Stalled$|^Drifted$|Error$|Conflict/;
/** Conditions that only describe a state: neither value is good or bad. */
const NEUTRAL =
  /^(Active|Fallback|Paused|Suspended|Suspend|Progressing|Reconciling|ScalingLimited|Consolidatable|Empty|FailureTarget|SuccessCriteriaMet)$/;

export function conditionTone(type: string, status: string): Severity {
  if (status === 'Unknown' || status === '') return 'unknown';
  if (NEUTRAL.test(type)) return type === 'Progressing' && status === 'False' ? 'error' : 'unknown';
  return BAD_WHEN_TRUE.test(type) === (status === 'False') ? 'ok' : 'error';
}

/** The `status.conditions` of an object, each with what it means as an icon. Renders nothing when there are none. */
export function Conditions({ conditions, now }: { conditions: unknown[]; now: number }) {
  if (conditions.length === 0) return null;
  return (
    <Panel title="Conditions" icon={IconHeartbeat} flush>
      <ul className="dash-rows">
        {conditions.map((c, i) => {
          const type = getString(c, 'type');
          const status = getString(c, 'status');
          const reason = getString(c, 'reason');
          const message = getString(c, 'message');
          const tone = conditionTone(type, status);
          const { Icon, label } = SEVERITY[tone];
          return (
            <li key={`${type}-${i}`}>
              <Icon size={17} stroke={1.75} color={toneColour(tone)} role="img" aria-label={label} />
              <span className="dash-grow">
                <strong>{type}</strong>{' '}
                <span className="kl-dim">{reason && reason !== type ? `${status} · ${reason}` : status}</span>
                {message && <span className="kl-sub">{message}</span>}
              </span>
              <span className="kl-dim">{formatAge(getString(c, 'lastTransitionTime'), now)}</span>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
