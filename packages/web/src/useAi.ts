/**
 * useAi.ts: the studio's two AI actions, fixing compile errors and rewriting
 * one bar. One request at a time, asked for only after consent, cancelled by
 * Escape, and applied as one undo step only if the score still compiles.
 */
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { EditorView } from '@codemirror/view';
import { compileDoc, errorDiagnostic } from '@play.yaml/core';
import type { Diagnostic, TextEdit } from '@play.yaml/core';
import { LIMITS } from '../../ai-proxy/src/contract';
import type { BarAction } from '../../ai-proxy/src/contract';
import { aiUrl, failureMessage, requestBar, requestFix } from './ai';
import { barEdit, budgetSuffix, ifCompiles, lineEdits, scoreErrors } from './aiEdits';
import { parseScore } from './parseScore';
import { storageKey } from './storage';

/** The bar the Notes panel shows. */
export interface BarTarget {
  /** Its key under `tracks:`, or "" for the document's own play. */
  track: string;
  /** 1-based. */
  bar: number;
  /** Where its measure string is written. */
  from: number;
  to: number;
  measure: string;
}

const CONSENT = storageKey('ai-consent');
const CHANGED = 'AI: the score changed while it was working, so nothing was applied';

/** One line, whatever came back. */
const oneLine = (note: unknown) => (typeof note === 'string' ? note.replace(/\s+/g, ' ').trim().slice(0, 200) : '');

function errorsOf(text: string): Diagnostic[] {
  try {
    const { doc, source } = parseScore(text);
    compileDoc(doc, { source });
    return [];
  } catch (error) {
    return [errorDiagnostic(error)];
  }
}

interface Options {
  editorView: MutableRefObject<EditorView | null>;
  applyEdits: (edits: readonly TextEdit[]) => void;
  setStatus: (message: string | null) => void;
}

type Work = (signal: AbortSignal) => Promise<string>;

export function useAi({ editorView, applyEdits, setStatus }: Options) {
  const [available] = useState(() => aiUrl() != null);
  const [busy, setBusy] = useState<null | 'fix' | 'bar'>(null);
  /** What waits for the consent dialog's answer. */
  const [asking, setAsking] = useState<null | { kind: 'fix' | 'bar'; work: Work }>(null);
  const running = useRef<AbortController | null>(null);

  const cancel = () => {
    if (!running.current) return;
    running.current.abort();
    running.current = null;
    setBusy(null);
    setStatus('AI cancelled');
  };

  const run = async (kind: 'fix' | 'bar', work: Work) => {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setBusy(kind);
    setStatus(null);
    let message: string;
    try {
      message = await work(controller.signal);
    } catch (error) {
      message = failureMessage(error);
    }
    // Cancelled: cancel() has said so already.
    if (running.current !== controller) return;
    running.current = null;
    setBusy(null);
    setStatus(message);
  };

  const start = (kind: 'fix' | 'bar', work: Work) => {
    if (!available || running.current) return;
    if (localStorage.getItem(CONSENT)) void run(kind, work);
    else setAsking({ kind, work });
  };

  const answerConsent = (yes: boolean) => {
    const pending = asking;
    setAsking(null);
    if (!yes || !pending) return;
    localStorage.setItem(CONSENT, '1');
    void run(pending.kind, pending.work);
  };

  const score = () => editorView.current?.state.doc.toString() ?? '';

  const fix = () =>
    start('fix', async (signal) => {
      const sent = score();
      const errors = scoreErrors(sent, errorsOf(sent));
      if (!errors.length) return 'AI: there is no error to fix';
      if (sent.length > LIMITS.score) return `AI takes scores up to ${LIMITS.score.toLocaleString('en')} characters`;
      const answer = await requestFix({ score: sent, errors }, signal);
      if (signal.aborted) return '';
      if (score() !== sent) return CHANGED;
      const left = budgetSuffix(answer.budgetLeft);
      const edits = ifCompiles(sent, lineEdits(sent, answer.edits));
      if (!edits?.length) return `AI's fix didn't compile: nothing changed${left}`;
      applyEdits(edits);
      // The button is gone with the error: put the keys where Ctrl+Z undoes the fix.
      const view = editorView.current;
      if (view?.dom.offsetParent && !matchMedia('(pointer: coarse)').matches) view.focus();
      return `AI: ${oneLine(answer.note) || 'fixed'}${left}`;
    });

  const bar = (action: BarAction, target: BarTarget) =>
    start('bar', async (signal) => {
      const sent = score();
      if (sent.slice(target.from, target.to) !== target.measure) return CHANGED;
      if (sent.length > LIMITS.score) return `AI takes scores up to ${LIMITS.score.toLocaleString('en')} characters`;
      if (target.measure.length > LIMITS.measure) return `AI takes bars up to ${LIMITS.measure} characters`;
      const { track, bar: number, measure } = target;
      const answer = await requestBar({ score: sent, track, bar: number, measure, action }, signal);
      if (signal.aborted) return '';
      if (score() !== sent) return CHANGED;
      const left = budgetSuffix(answer.budgetLeft);
      if (answer.measure === measure) return `AI left bar ${number} as it was${left}`;
      const edit = barEdit(sent, target.from, target.to, answer.measure);
      const edits = ifCompiles(sent, edit && [edit], true);
      if (!edits) return `AI's bar didn't compile: nothing changed${left}`;
      applyEdits(edits);
      return `AI: ${oneLine(answer.note) || `rewrote bar ${number}`}${left}`;
    });

  // Escape cancels, unless something nearer (a menu, a dialog) took the key.
  useEffect(() => {
    if (!busy) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if ((e.target as Element | null)?.closest?.('[role="dialog"], [role="menu"]')) return;
      cancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });
  useEffect(() => () => running.current?.abort(), []);

  return { available, busy, asking: asking != null, answerConsent, fix, bar, cancel };
}
