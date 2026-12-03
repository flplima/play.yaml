/**
 * CommandPalette.tsx: Ctrl/Cmd+K opens a search over every studio action.
 */
export interface Command {
  id: string;
  title: string;
  /** Shown on the right, e.g. "Ctrl+Enter". */
  keys?: string;
  /** Extra words that should find it. */
  keywords?: string;
  run: () => void;
}

export default function CommandPalette(_props: { commands: Command[] }) {
  return null;
}
