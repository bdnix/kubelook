/** What every editor looks like: no minimap, and a scrollbar that stays while there is more to see. */
export const LOOK = {
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  scrollbar: { vertical: 'visible', horizontal: 'visible' },
  overviewRulerBorder: false,
  hideCursorInOverviewRuler: true,
} as const;
