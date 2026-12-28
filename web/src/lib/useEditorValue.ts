import { useEffect, useState } from 'react';

/**
 * The value props of an editor whose text the caller keeps. The editor component writes `value` back in an effect that
 * runs a moment after the render; on a busy machine more has been typed by then, and writing the older text back
 * would lose it. So what the editor itself reported is not sent back to it: only a value that came from elsewhere is.
 */
export function useEditorValue(value: string, onChange: (value: string) => void) {
  const [reported, setReported] = useState<string>();
  // Once a value from elsewhere has been written, the last report no longer says what the editor holds.
  useEffect(() => {
    if (value !== reported) setReported(undefined);
  }, [value, reported]);
  return {
    // The editor loads later than this renders; it starts with the newest text.
    defaultValue: value,
    value: value === reported ? undefined : value,
    onChange: (next: string | undefined) => {
      setReported(next ?? '');
      onChange(next ?? '');
    },
  };
}
