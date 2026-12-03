/**
 * codeExtensions.ts: codeAssist.ts put into CodeMirror, plus the live-coding
 * keys.
 */
import { closeCompletion } from '@codemirror/autocomplete';
import { yamlLanguage } from '@codemirror/lang-yaml';
import { Prec } from '@codemirror/state';
import type { Extension } from '@codemirror/state';
import { hoverTooltip, keymap } from '@codemirror/view';
import { completeScore, hoverScore } from './codeAssist';

const hoverDocs = hoverTooltip((view, pos) => {
  const hover = hoverScore(view.state.doc.toString(), pos);
  if (!hover) return null;
  return {
    pos: hover.from,
    end: hover.to,
    above: true,
    create: () => {
      const dom = document.createElement('div');
      dom.className = 'cm-doc-hover';
      const title = document.createElement('strong');
      title.textContent = hover.title;
      dom.append(title, ` ${hover.body}`);
      return { dom };
    },
  };
});

export const codeAssist: Extension = [yamlLanguage.data.of({ autocomplete: completeScore }), hoverDocs];

export interface LiveKeys {
  /** Ctrl/⌘+Enter, with the cursor's offset. */
  run: (cursor: number) => void;
  /** Ctrl/⌘+. */
  stop: () => void;
}

/** Ahead of the default keymaps: Mod-Enter would otherwise open a blank line. */
export function liveKeys(keys: () => LiveKeys): Extension {
  return Prec.highest(
    keymap.of([
      {
        key: 'Mod-Enter',
        preventDefault: true,
        run: (view) => {
          closeCompletion(view);
          keys().run(view.state.selection.main.head);
          return true;
        },
      },
      {
        key: 'Mod-.',
        preventDefault: true,
        run: () => {
          keys().stop();
          return true;
        },
      },
    ]),
  );
}
