import { useComputedColorScheme } from '@mantine/core';
import { editor } from 'monaco-editor';

/** Monaco's themes on the surfaces of the brand: the dark one is navy, not grey. */
editor.defineTheme('kubelook', {
  base: 'vs',
  inherit: true,
  rules: [],
  colors: { 'editor.background': '#ffffff', 'editorLineNumber.foreground': '#62758f' },
});
editor.defineTheme('kubelook-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'type', foreground: '4adbe6' },
    { token: 'string', foreground: '9ccbff' },
    { token: 'number', foreground: 'fbbf24' },
  ],
  colors: {
    'editor.background': '#0d1830',
    'editor.foreground': '#e8eef8',
    'editorLineNumber.foreground': '#56698c',
    'editorLineNumber.activeForeground': '#c4d0e2',
    'editor.lineHighlightBorder': '#1c2c4c',
    'editorIndentGuide.background1': '#1c2c4c',
    'editorWidget.background': '#111e38',
  },
});

export function useEditorTheme(): string {
  return useComputedColorScheme('light') === 'dark' ? 'kubelook-dark' : 'kubelook';
}
