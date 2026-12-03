import type { ReactNode } from 'react';
import { CircleX, TriangleAlert } from 'lucide-react';
import type { Diagnostic } from '@play.yaml/core';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

interface Props {
  diagnostics: Diagnostic[];
  /** Move the editor to the diagnostic's range (only called when it has one). */
  onReveal: (d: Diagnostic) => void;
  /** Shown beside a compile error (the AI's fix button). */
  errorAction?: ReactNode;
}

/**
 * The compile error, or else the warnings, in the status area. A message with
 * a range is a button that selects its text in the editor; with several
 * warnings, "+N more" opens a list with one button each.
 */
export default function DiagnosticsStatus({ diagnostics, onReveal, errorAction }: Props) {
  const error = diagnostics.find((d) => d.severity === 'error');
  const warnings = diagnostics.filter((d) => d.severity === 'warning');

  const message = (d: Diagnostic, tone: string) =>
    d.range ? (
      <button
        type="button"
        className={`text-left underline-offset-2 hover:underline ${tone}`}
        title="Show in the editor"
        onClick={() => onReveal(d)}
      >
        {d.message}
      </button>
    ) : (
      <span className={tone}>{d.message}</span>
    );

  if (error) {
    return (
      <div className="flex max-w-full items-end gap-1.5">
        <Alert variant="destructive" className="pointer-events-auto max-h-32 w-auto min-w-0 overflow-auto py-2 text-xs">
          <CircleX />
          <AlertDescription className="text-xs text-destructive">{message(error, 'text-destructive')}</AlertDescription>
        </Alert>
        {errorAction}
      </div>
    );
  }
  if (!warnings.length) return null;
  // A score with unreadable tokens still plays: they just went silent.
  // Say which bar, so a mistyped mark is visible instead of just heard.
  return (
    <Alert className="pointer-events-auto w-auto max-w-full py-2 text-xs text-warning">
      <TriangleAlert />
      <AlertDescription className="text-xs text-warning">
        {message(warnings[0], 'text-warning')}
        {warnings.length > 1 && (
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" className="ml-1 underline-offset-2 hover:underline">
                (+{warnings.length - 1} more)
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="max-h-60 w-80 max-w-[90vw] overflow-auto p-2 text-xs">
              <ul className="flex flex-col gap-1.5">
                {warnings.map((w, i) => (
                  <li key={i}>{message(w, 'text-warning')}</li>
                ))}
              </ul>
            </PopoverContent>
          </Popover>
        )}
      </AlertDescription>
    </Alert>
  );
}
