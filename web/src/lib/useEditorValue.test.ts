import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { useEditorValue } from './useEditorValue';

function setup() {
  return renderHook(() => {
    const [text, setText] = useState('a');
    return { text, setText, editor: useEditorValue(text, setText) };
  }).result;
}

describe('useEditorValue', () => {
  it('does not send typed text back to the editor', () => {
    const r = setup();
    expect(r.current.editor.value).toBe('a');
    act(() => r.current.editor.onChange('ab'));
    expect(r.current.text).toBe('ab');
    expect(r.current.editor.value).toBeUndefined();
    expect(r.current.editor.defaultValue).toBe('ab');
  });

  it('sends a value from elsewhere, also one that was typed before', () => {
    const r = setup();
    act(() => r.current.editor.onChange('ab'));
    act(() => r.current.setText('a'));
    expect(r.current.editor.value).toBe('a');
    act(() => r.current.setText('ab'));
    expect(r.current.editor.value).toBe('ab');
  });

  it('takes an emptied editor as empty text', () => {
    const r = setup();
    act(() => r.current.editor.onChange(undefined));
    expect(r.current.text).toBe('');
    expect(r.current.editor.value).toBeUndefined();
  });
});
