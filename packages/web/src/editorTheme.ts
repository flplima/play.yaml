import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { GRUVBOX as g } from './palette';

/**
 * Gruvbox dark for the editor. The chrome (background, gutters, cursor,
 * selection) is an EditorView theme; the colours of the YAML tokens are a
 * HighlightStyle. The playing-note marks live in highlight.ts.
 */
const chrome = EditorView.theme(
  {
    // The same dark as the harmony tab's stage, so the tabs feel like one surface.
    '&': { color: g.fg, backgroundColor: g.bg0H },
    '.cm-content': { caretColor: g.fg },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: g.fg },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
      { backgroundColor: g.bg3 },
    // A tint rather than bg0S itself: the sounding notes are drawn on a layer
    // under the text (highlight.ts), and an opaque line would hide them.
    // 10% of fg over bg0H comes out at bg0S.
    '.cm-activeLine': { backgroundColor: `color-mix(in srgb, ${g.fg} 10%, transparent)` },
    '.cm-gutters': { backgroundColor: g.bg0H, color: g.bg4, border: 'none' },
    '.cm-activeLineGutter': { backgroundColor: g.bg0S, color: g.fg3 },
    '.cm-lineNumbers .cm-gutterElement': { padding: '0 10px 0 14px' },
    '.cm-foldPlaceholder': { backgroundColor: g.bg1, color: g.fg4, border: 'none' },
    '.cm-matchingBracket, .cm-nonmatchingBracket': { backgroundColor: g.bg2, outline: 'none' },
    '.cm-searchMatch': { backgroundColor: g.bg2, outline: `1px solid ${g.yellow}` },
    '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: g.bg3 },
    '.cm-tooltip': { backgroundColor: g.bg1, color: g.fg, border: `1px solid ${g.bg2}` },
    // Completions and hover docs (codeAssist.ts): never wider than a phone.
    '.cm-doc-hover, .cm-tooltip.cm-completionInfo': { maxWidth: 'min(22rem, 80vw)', padding: '4px 8px', lineHeight: '1.4' },
    '.cm-doc-hover strong': { color: g.blue },
    '.cm-tooltip.cm-tooltip-autocomplete > ul': { maxHeight: 'min(14em, 30vh)', maxWidth: '85vw', minWidth: 'min(14em, 85vw)' },
    '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: g.bg3, color: g.fg },
    // There is no room beside the list on a narrow screen.
    '@media (max-width: 767px)': { '.cm-tooltip.cm-completionInfo': { display: 'none' } },
    // Compile errors and warnings (diagnostics.ts): a wavy underline and a gutter dot.
    '.cm-lintRange': { backgroundImage: 'none', paddingBottom: '0' },
    '.cm-lintRange-error': { textDecoration: `underline wavy ${g.red}`, textUnderlineOffset: '3px' },
    '.cm-lintRange-warning': { textDecoration: `underline wavy ${g.yellow}`, textUnderlineOffset: '3px' },
    '.cm-lint-marker': { width: '0.8em', height: '0.8em' },
    '.cm-lint-marker-error': {
      content: 'none', borderRadius: '50%', backgroundColor: g.red,
    },
    '.cm-lint-marker-warning': {
      content: 'none', borderRadius: '50%', backgroundColor: g.yellow,
    },
    '.cm-tooltip-lint .cm-diagnostic': { borderLeftWidth: '4px' },
    '.cm-diagnostic-error': { borderLeftColor: g.red },
    '.cm-diagnostic-warning': { borderLeftColor: g.yellow },
    '.cm-panels': { backgroundColor: g.bg1, color: g.fg },
  },
  { dark: true },
);

const highlight = HighlightStyle.define([
  { tag: [t.propertyName, t.definition(t.propertyName)], color: g.blue },
  { tag: [t.string, t.special(t.string)], color: g.green },
  { tag: [t.number, t.integer, t.float], color: g.purple },
  { tag: [t.bool, t.null, t.atom, t.literal], color: g.purple },
  { tag: [t.lineComment, t.blockComment, t.comment], color: g.gray, fontStyle: 'italic' },
  { tag: [t.separator, t.punctuation, t.squareBracket, t.brace, t.bracket], color: g.fg4 },
  { tag: [t.meta, t.processingInstruction], color: g.aqua },
  { tag: [t.labelName, t.typeName, t.tagName], color: g.yellow },
  { tag: [t.keyword, t.operator], color: g.red },
  { tag: t.invalid, color: g.red },
]);

export const gruvboxEditorTheme = [chrome, syntaxHighlighting(highlight)];
