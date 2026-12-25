import { Textarea, TextInput } from '@mantine/core';
import type { InputHTMLAttributes, TextareaHTMLAttributes } from 'react';

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'size'>;
type AreaProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id'>;

export type FieldProps = (InputProps & { multiline?: false }) | (AreaProps & { multiline: true });

/** A labelled input or textarea, with optional hint text and an error that marks it invalid. */
export function Field({
  label,
  hint,
  error,
  ...rest
}: FieldProps & { label: string; hint?: string; error?: string }) {
  const shared = { label, description: hint, error, size: 'sm' } as const;
  if (rest.multiline) return <Textarea {...shared} autosize minRows={3} {...withoutMultiline(rest)} />;
  return <TextInput {...shared} {...withoutMultiline(rest)} />;
}

function withoutMultiline<T extends { multiline?: boolean }>(props: T): Omit<T, 'multiline'> {
  const rest = { ...props };
  delete rest.multiline;
  return rest;
}
