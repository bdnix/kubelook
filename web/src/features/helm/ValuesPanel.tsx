import { Section } from '../../components/Page';
import { useState } from 'react';
import { Button } from '../../components/Button';
import { ErrorText } from '../../components/ErrorText';
import { useRevealValues } from './api';

/**
 * The values of a release. They are not loaded with the release: Reveal asks the audited endpoint, and
 * leaving the panel hides them again.
 */
export function ValuesPanel({
  cluster,
  namespace,
  name,
  revision,
}: {
  cluster: string;
  namespace: string;
  name: string;
  revision: number;
}) {
  const reveal = useRevealValues(cluster, namespace, name);
  const [shown, setShown] = useState(false);
  if (!shown || !reveal.data) {
    return (
      <div className="kl-stack">
        <p>
          The values may hold secrets, so they are shown only when you ask. Revealing them is recorded in the
          audit log.
        </p>
        <div>
          <Button
            onClick={() => reveal.mutate(revision, { onSuccess: () => setShown(true) })}
            disabled={reveal.isPending}
          >
            Reveal values
          </Button>
        </div>
        <ErrorText message={reveal.error?.message} />
      </div>
    );
  }
  return (
    <div className="kl-stack">
      <div>
        <Button onClick={() => setShown(false)}>Hide values</Button>
      </div>
      <Section level={3} title="Values you supplied">
        <pre>{reveal.data.userValues}</pre>
      </Section>
      <Section level={3} title="Computed values">
        <pre>{reveal.data.computedValues}</pre>
      </Section>
    </div>
  );
}
