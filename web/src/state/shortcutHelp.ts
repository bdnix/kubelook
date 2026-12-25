import { create } from 'zustand';

/** Whether the keyboard shortcuts are shown: the `?` key and the account menu both open them. */
export const useShortcutHelp = create<{ open: boolean; show: (open: boolean) => void }>((set) => ({
  open: false,
  show: (open) => set({ open }),
}));
