/**
 * AiControls.tsx: what the AI features put on screen outside the Notes panel:
 * the "Fix with AI" button, the waiting line with its Cancel, and the consent
 * dialog shown before the first request.
 */
import * as Dialog from '@radix-ui/react-dialog';
import { LoaderCircle, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function FixButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <Button size="sm" className="pointer-events-auto h-8 shrink-0 gap-1 px-2 text-xs max-sm:h-11" disabled={busy} onClick={onClick}>
      {busy ? <LoaderCircle className="animate-spin" /> : <Sparkles />}
      Fix with AI
    </Button>
  );
}

export function AiWaiting({ onCancel }: { onCancel: () => void }) {
  return (
    <div
      role="status"
      className="pointer-events-auto flex items-center gap-2 rounded-md border border-border bg-card py-1 pr-1 pl-2.5 text-xs text-muted-foreground"
    >
      <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
      Asking AI…
      <Button size="sm" variant="ghost" className="h-7 px-2 text-xs max-sm:h-11" title="Cancel (Escape)" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

export function AiConsent({ open, onAnswer }: { open: boolean; onAnswer: (yes: boolean) => void }) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onAnswer(false)}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[60] bg-black/60" />
        <Dialog.Content
          aria-modal="true"
          className="fixed top-1/2 left-1/2 z-[60] w-[min(24rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-2xl outline-none"
        >
          <Dialog.Title className="text-sm font-semibold">Use AI?</Dialog.Title>
          <Dialog.Description className="mt-2 text-sm text-muted-foreground">
            This sends your score to Claude (Anthropic) through the play.yaml AI proxy. Nothing is stored. To keep bots out, it also loads Google reCAPTCHA.
          </Dialog.Description>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => onAnswer(false)}>
              Cancel
            </Button>
            <Button onClick={() => onAnswer(true)}>Continue</Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
