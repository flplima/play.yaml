/**
 * CommandPalette.tsx: Ctrl/Cmd+K opens a search over every studio action.
 */
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { Command as Cmdk, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { searchCommands } from './commandSearch';
import { storageKey } from './storage';

export interface Command {
  id: string;
  title: string;
  /** Shown on the right, e.g. "Mod+Enter": "Mod" reads Ctrl, or ⌘ on a Mac. */
  keys?: string;
  /** Extra words that should find it. */
  keywords?: string;
  run: () => void;
}

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const OPEN_EVENT = 'play.yaml:command-palette';
const RECENT = storageKey('recent-commands');
const RECENT_SIZE = 5;

/** What a button calls to open the palette. */
export function openCommandPalette(): void {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

export const paletteKeys = isMac ? '⌘K' : 'Ctrl+K';

/** CodeMirror's redo differs between a Mac and the rest. */
export const redoKeys = isMac ? 'Mod+Shift+Z' : 'Mod+Y';

const keysLabel = (keys: string) => keys.replace(/Mod\+/g, isMac ? '⌘' : 'Ctrl+');

function loadRecent(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(RECENT) ?? '[]');
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export default function CommandPalette({ commands }: { commands: Command[] }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState('');
  const [recent, setRecent] = useState(loadRecent);
  /** What had focus before the palette, to hand it back. */
  const before = useRef<HTMLElement | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const isOpen = useRef(open);
  isOpen.current = open;

  const show = () => {
    before.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setQuery('');
    setActive('');
    setOpen(true);
  };
  /** Closed and unmounted by the time this returns, so focus can move again. */
  const close = () => {
    flushSync(() => setOpen(false));
    if (before.current?.isConnected && before.current !== document.body) before.current.focus({ preventScroll: true });
  };

  useEffect(() => {
    // Capture, and stopped here: neither the editor nor the browser (whose
    // Ctrl+K is its search bar) sees it. On a Mac, Ctrl+K stays the editor's
    // delete-to-end-of-line.
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!mod || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k') return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      if (isOpen.current) close();
      else show();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener(OPEN_EVENT, show);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener(OPEN_EVENT, show);
    };
    // Both only touch refs and state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = (command: Command) => {
    const next = [command.id, ...recent.filter((id) => id !== command.id)].slice(0, RECENT_SIZE);
    setRecent(next);
    localStorage.setItem(RECENT, JSON.stringify(next));
    // Closed first, and still inside the key press or click: audio, the
    // clipboard and the file picker all insist on that.
    close();
    command.run();
  };

  const found = open ? searchCommands(commands, query, recent) : [];
  // With nothing typed, the recently used sit apart at the top.
  const recentCount = query.trim() ? 0 : found.filter((c) => recent.includes(c.id)).length;

  const items = (shown: Command[]) =>
    shown.map((c) => (
      <CommandItem key={c.id} value={c.id} onSelect={() => run(c)} className="min-h-9 justify-between gap-3 px-3 text-sm max-sm:min-h-11">
        <span className="min-w-0 truncate">{c.title}</span>
        {c.keys && (
          <kbd className="shrink-0 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
            {keysLabel(c.keys)}
          </kbd>
        )}
      </CommandItem>
    ));

  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[60] bg-black/60" />
        <Dialog.Content
          aria-modal="true"
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            input.current?.focus();
          }}
          // close() has already put focus back, and a command may have moved it since.
          onCloseAutoFocus={(e) => e.preventDefault()}
          className="fixed top-[calc(var(--vv-top,0px)+min(12dvh,6rem))] left-1/2 z-[60] w-[min(36rem,calc(100vw-1rem))] -translate-x-1/2 overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl outline-none max-sm:top-[calc(var(--vv-top,0px)+0.5rem)]"
        >
          <Dialog.Title className="sr-only">Command palette</Dialog.Title>
          {/* vimBindings off: they would make Ctrl+K move up. */}
          <Cmdk label="Command palette" shouldFilter={false} vimBindings={false} loop value={active} onValueChange={setActive}>
            <div className="relative [&_[cmdk-input-wrapper]]:pr-12 [&_[cmdk-input-wrapper]]:pl-3">
              <CommandInput
                ref={input}
                value={query}
                onValueChange={(value) => {
                  setQuery(value);
                  if (list.current) list.current.scrollTop = 0;
                }}
                placeholder="Type a command or a score…"
                className="h-11 text-base sm:text-sm"
              />
              <Dialog.Close
                aria-label="Close"
                className="absolute inset-y-0 right-1 my-auto flex size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-4" />
              </Dialog.Close>
            </div>
            <CommandList ref={list} label="Commands" className="max-h-[min(26rem,calc(var(--vv-h,100dvh)-9rem))]">
              <CommandEmpty>No matching command</CommandEmpty>
              {recentCount > 0 ? (
                <>
                  <CommandGroup heading="Recently used">{items(found.slice(0, recentCount))}</CommandGroup>
                  <CommandGroup heading="All commands">{items(found.slice(recentCount))}</CommandGroup>
                </>
              ) : (
                items(found)
              )}
            </CommandList>
          </Cmdk>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
