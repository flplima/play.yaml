import { ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { linter, lintGutter } from '@codemirror/lint';
import { yaml } from '@codemirror/lang-yaml';
import type { EditorView } from '@codemirror/view';
import { redo, undo } from '@codemirror/commands';
import { compileDoc, errorDiagnostic, CompiledSong, encodeMidi } from '@play.yaml/core';
import type { Diagnostic, TextEdit } from '@play.yaml/core';
import {
  ChevronDown,
  Download,
  FileMusic,
  FileText,
  FolderOpen,
  Music,
  Link2,
  PanelRight,
  Pause,
  Play,
  Save,
  Square,
  SquareTerminal,
} from 'lucide-react';
import { DEFAULT_CONTENT, DEFAULT_EXAMPLE, EXAMPLES, LISTED_EXAMPLES, loadExample } from './examples';
import SongPicker, { SongSheet } from './SongPicker';
import PianoRoll from './PianoRoll';
import HarmonyView from './HarmonyView';
import ScoreView from './ScoreView';
import OutputPanel, { OutputMode } from './OutputPanel';
import RoutingPanel, { SampleEntry } from './RoutingPanel';
import TrackMonitor from './TrackMonitor';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { playSong, PlaybackHandle } from './player';
import PracticeControls, { PracticeMenu } from './PracticeControls';
import { snapToBar, SPEEDS, stepBar } from './transport';
import { useTransportKeys } from './useTransportKeys';
import { loadRoutes, routeKey, saveRoutes, MidiRoute, RouteMap } from './routes';
import { encodeMp3, renderSong } from './render';
import { renderScore, scoreXml } from './score';
import { barAtCursor, buildNoteSpans, findNoteSpan, NoteSpan, NotePick } from './noteSpans';
import { trackColor } from './palette';
import { barRangesAt, flash, swapFlashExtension, SwapLanding } from './swapFlash';
import CommandPalette, { openCommandPalette, paletteKeys, redoKeys, type Command } from './CommandPalette';
import type { TrackPath } from './VisualEditor';
import { codeAssist, liveKeys, LiveKeys } from './codeExtensions';
import { revealRange, showDiagnostics } from './diagnostics';
import { parseScore } from './parseScore';
import { scrubNumbers } from './scrub';
import DiagnosticsStatus from './DiagnosticsStatus';
import { playingNoteExtension, setPlayhead, setPlayingNotes } from './highlight';
import { PageTurner } from './pageTurn';
import FollowButton from './FollowButton';
import VisualEditor from './VisualEditor';
import { leadTrack } from './chords';
import { auditionTracks } from './timelineModel';
import { gruvboxEditorTheme } from './editorTheme';
import { useMidi } from './useMidi';
import { clearShareHash, decodeShareHash, encodeShareHash, isShareHash } from './share';
import { usePersisted } from './storage';
import { GithubMark } from './icons';
import { isIOS, usePhone, useVisualViewport } from './usePhone';
import { PhoneHeader, PhoneTabBar, PlayerBar, SymbolBar, type MainTab } from './PhoneBars';
import SoundSheet from './SoundSheet';
import MoreSheet from './MoreSheet';
import { AiConsent, AiWaiting, FixButton } from './AiControls';
import { useAi, type BarTarget } from './useAi';
import { confirmDiscard, useUnloadGuard } from './unsaved';

/** Stable, so the editor is not reconfigured on every render (that would drop the lint state). `linter(null)` is the state `setDiagnostics` writes to. */
const editorExtensions = [yaml(), codeAssist, playingNoteExtension, swapFlashExtension, linter(null), lintGutter()];

type Source =
  | { kind: 'example'; name: string }
  /** No handle where the browser can't write files back (iOS, Firefox): Save downloads it. */
  | { kind: 'file'; name: string; handle: FileSystemFileHandle | null }
  | { kind: 'shared' };

/** One parse with the source table, one compile: errors and warnings come back with their ranges. */
function compile(text: string): { song: CompiledSong | null; diagnostics: Diagnostic[] } {
  try {
    const { doc, source } = parseScore(text);
    const song = compileDoc(doc, { source });
    return { song, diagnostics: song.diagnostics ?? song.warnings.map((message) => ({ severity: 'warning' as const, message })) };
  } catch (err) {
    return { song: null, diagnostics: [errorDiagnostic(err)] };
  }
}

/** Offer a blob as a download. */
function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  // A large file (a PDF of a long score) is still being read when click() returns.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

const canOpenFiles = 'showOpenFilePicker' in window;

/**
 * The toolbar is a row of small icon-ish controls, so every one of them needs
 * its explanation somewhere. `title` used to carry it; a tooltip reads the same
 * but is styled with the rest and shows up on keyboard focus too.
 */
function Hint({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export default function App() {
  // The last selected example survives reloads. (Opened files can't — the
  // File System Access handle doesn't fit in localStorage.)
  const [exampleName, setExampleName] = usePersisted('example', DEFAULT_EXAMPLE?.name ?? '', String);
  // A stored pointer to a score the picker no longer lists falls back to the default.
  const firstExample = LISTED_EXAMPLES.find((e) => e.name === exampleName) ?? DEFAULT_EXAMPLE;
  const [source, setSource] = useState<Source>({ kind: 'example', name: firstExample?.name ?? '' });
  // The default score's text is in the main chunk; any other stored score is
  // fetched right after the first paint (see the effect below).
  const [text, setText] = useState(firstExample === DEFAULT_EXAMPLE ? DEFAULT_CONTENT : '');
  // What a file or a shared score held when it was opened or last saved. Examples
  // keep their edits in memory instead (exampleEdits).
  const [savedText, setSavedText] = useState('');
  const dirty = source.kind !== 'example' && text !== savedText;
  // One number per loaded score. It keys the editor, so each score gets its own
  // undo history: Ctrl+Z never brings another score's text into this one.
  const [scoreId, setScoreId] = useState(0);
  const latest = useRef({ scoreId, text, dirty });
  latest.current = { scoreId, text, dirty };
  // Counts the loads asked for. A slow one that lands after a newer one is dropped.
  const loadRequest = useRef(0);
  /** The only way another score gets into the editor. */
  const showScore = useCallback((next: Source, content: string) => {
    latest.current = { scoreId: latest.current.scoreId + 1, text: content, dirty: false };
    setScoreId(latest.current.scoreId);
    setSource(next);
    setText(content);
    setSavedText(content);
    setEditorFocused(false);
  }, []);
  useEffect(() => {
    if (!firstExample || firstExample === DEFAULT_EXAMPLE) return;
    let live = true;
    loadExample(firstExample.name)
      .then((content) => {
        // Not over another score, or over something already typed.
        if (live && content != null && latest.current.scoreId === 0 && latest.current.text === '') {
          showScore({ kind: 'example', name: firstExample.name }, content);
        }
      })
      .catch(() => setStatus(`Could not load ${firstExample.title ?? firstExample.name}`));
    return () => {
      live = false;
    };
    // Once, for the score the page opened on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [status, setStatus] = useState<string | null>(null);
  // The editor's keys are bound once; this holds what they do on the latest render.
  const keys = useRef<LiveKeys>({ run: () => {}, stop: () => {} });
  const extensions = useMemo(
    () => [...editorExtensions, scrubNumbers(setStatus), liveKeys(() => keys.current)],
    [],
  );
  // A status line is news, not state: it clears itself after a few seconds.
  // A running job ("Rendering MP3...") waits for the status that replaces it,
  // and a failure stays until the next action.
  useEffect(() => {
    if (!status || status.endsWith('…') || /^Could not|failed/i.test(status)) return;
    // The AI's note is a sentence to read: it stays longer.
    const timer = window.setTimeout(() => setStatus(null), status.startsWith('AI') ? 8000 : 4000);
    return () => window.clearTimeout(timer);
  }, [status]);
  const [playing, setPlaying] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [makingPdf, setMakingPdf] = useState(false);
  const [loop, setLoop] = useState(true);
  const [metronome, setMetronome] = useState(false);
  // Practice: a speed and a loop over bars, for the preview only. Kept here, not in the
  // handle, so they carry over a Stop and a hot-swap.
  const [speed, setSpeed] = useState(1);
  const [loopOn, setLoopOn] = useState(false);
  const [loopFrom, setLoopFrom] = useState(1);
  const [loopTo, setLoopTo] = useState(4);
  const [paused, setPaused] = useState(false);
  // Where Play starts: set by a click while stopped.
  const startBeat = useRef(0);
  const [showPanel, setShowPanel] = useState(true);
  const [mainTab, setMainTab] = useState<MainTab>('code');
  // A phone gets one column: bars top and bottom, and the panels as sheets.
  const phone = usePhone();
  useVisualViewport(phone);
  const [sheet, setSheet] = useState<null | 'songs' | 'sound' | 'more'>(null);
  const sheetProps = (name: 'songs' | 'sound' | 'more') => ({
    open: sheet === name,
    onOpenChange: (open: boolean) => setSheet(open ? name : null),
  });
  // While the editor has focus on a phone, the symbol row stands in for the player and the tabs.
  const [editorFocused, setEditorFocused] = useState(false);
  const typing = phone && editorFocused && mainTab === 'code';
  const fileInput = useRef<HTMLInputElement>(null);
  const [currentBeat, setCurrentBeat] = useState(0);
  // The player polls this ref every beat, so toggling works mid-playback.
  const metronomeRef = useRef(false);

  // In-session edits to examples survive switching between them, but are never
  // written anywhere.
  const exampleEdits = useRef(new Map<string, string>());
  /** Each edited example as it was, so undoing every change leaves nothing to lose. */
  const exampleOriginals = useRef(new Map<string, string>());
  useUnloadGuard(dirty || exampleEdits.current.size > 0);
  const playback = useRef<PlaybackHandle | null>(null);
  const editorView = useRef<EditorView | null>(null);
  // The editor turns its pages with the playback until you scroll it yourself.
  const pageTurner = useRef<PageTurner | null>(null);
  const [editorFollowing, setEditorFollowing] = useState(true);
  const followEditor = () => {
    pageTurner.current?.resume();
    setEditorFollowing(true);
  };
  const noteSpans = useRef<NoteSpan[]>([]);
  const highlightRaf = useRef(0);

  const [routes, setRoutes] = useState<RouteMap>(loadRoutes);
  const [outputMode, setOutputMode] = usePersisted<OutputMode>('output-mode', 'builtin', (raw) =>
    raw === 'midi' ? 'midi' : 'builtin',
  );
  const midi = useMidi(outputMode === 'midi');
  const [masterVolume, setMasterVolume] = usePersisted('master-volume', 80, Number);

  const handleVolumeChange = (vol: number) => {
    const clamped = Math.max(0, Math.min(100, vol));
    setMasterVolume(clamped);
    playback.current?.setVolume(clamped / 100);
  };

  const { song, diagnostics } = useMemo(() => compile(text), [text]);
  useEffect(() => {
    if (editorView.current) showDiagnostics(editorView.current, diagnostics);
  }, [diagnostics]);

  /** Select a range of the text, on the Code tab. */
  const revealText = (from: number, to: number) => {
    setMainTab('code');
    // The tab is hidden until React has shown it: scrolling a hidden editor measures nothing.
    window.setTimeout(() => {
      if (editorView.current) revealRange(editorView.current, from, to, !phone);
    }, 60);
  };
  const revealDiagnostic = (d: Diagnostic) => {
    if (d.range) revealText(d.range.start.offset, Math.max(d.range.end.offset, d.range.start.offset));
  };
  /** A note clicked in the roll or the score: its token in the text. */
  const revealNote = (pick: NotePick) => {
    const span = findNoteSpan(buildNoteSpans(text), pick);
    if (span) revealText(span.from, span.to);
  };
  // The side panel keeps showing the last score that compiled while an edit is mid-way.
  const [lastGoodSong, setLastGoodSong] = useState<CompiledSong | null>(null);
  useEffect(() => {
    if (song) setLastGoodSong(song);
  }, [song]);

  const samples = useMemo<SampleEntry[]>(() => {
    const byName = new Map<string, SampleEntry>();
    for (const track of lastGoodSong?.tracks ?? []) {
      const name = routeKey(track);
      if (!byName.has(name)) byName.set(name, { name, defaultChannel: track.channel });
    }
    return [...byName.values()];
  }, [lastGoodSong]);

  /** Forget a playback: whether it ended on its own or was stopped. */
  const releasePlayback = useCallback(() => {
    playback.current = null;
    cancelAnimationFrame(highlightRaf.current);
    editorView.current?.dispatch({ effects: setPlayingNotes.of([]) });
    setPlaying(false);
    setPaused(false);
    startBeat.current = 0;
    setCurrentBeat(0);
  }, []);

  const stop = useCallback(() => {
    playback.current?.stop();
    releasePlayback();
  }, [releasePlayback]);

  // A remount (Fast Refresh) must not leave the transport running with no handle.
  useEffect(() => () => playback.current?.stop(), []);

  const handleEdit = (value: string) => {
    setText(value);
    if (source.kind === 'example') {
      const { name } = source;
      if (!exampleOriginals.current.has(name)) exampleOriginals.current.set(name, text);
      if (value === exampleOriginals.current.get(name)) exampleEdits.current.delete(name);
      else exampleEdits.current.set(name, value);
    }
    clearShareHash(); // an edited score no longer matches the link in the address bar
    // Re-anchor highlights to the edited text so they stay accurate mid-playback.
    if (playback.current) noteSpans.current = buildNoteSpans(value);
  };

  /**
   * The Editor tab's way to change the score: through the Code tab's editor,
   * so a visual edit is one entry in the same undo history and runs the same
   * path as typing (handleEdit, hot-swap).
   */
  const applyEdits = (edits: readonly TextEdit[]) => {
    const view = editorView.current;
    if (!view || edits.length === 0) return;
    view.dispatch({
      changes: edits.map((e) => ({ from: e.from, to: e.to, insert: e.insert })),
      userEvent: 'input.visual',
    });
  };

  // AI: fix the compile errors, or rewrite the bar the Notes panel shows.
  const ai = useAi({ editorView, applyEdits, setStatus });
  const [aiBar, setAiBar] = useState<BarTarget | null>(null);
  const hasError = diagnostics.some((d) => d.severity === 'error');

  // Hot-swap: while playing, an edit that compiles cleanly splices into the
  // running transport at an upcoming bar boundary — no Stop→Play. Debounced
  // so a burst of keystrokes schedules one splice.
  const liveSong = useRef<CompiledSong | null>(null);
  const [landing, setLanding] = useState<SwapLanding | null>(null);
  const hotSwap = (handle: PlaybackHandle, next: CompiledSong) => {
    liveSong.current = next;
    void handle.update(next).then((bar) => {
      if (bar == null || playback.current !== handle) return;
      setStatus(`↻ live update from bar ${bar}`);
      // The bar it landed on flashes, here and on the timeline.
      const beat = (bar - 1) * next.measureBeats;
      setLanding({ beat, at: performance.now() });
      const view = editorView.current;
      if (view) flash(view, barRangesAt(view.state.doc.toString(), beat));
    });
  };
  useEffect(() => {
    const handle = playback.current;
    if (!handle || !song || song === liveSong.current) return;
    const timer = window.setTimeout(() => {
      // Ctrl+Enter may have sent it already.
      if (playback.current === handle && song !== liveSong.current) hotSwap(handle, song);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [song]);

  const selectExample = async (name: string) => {
    const request = ++loadRequest.current;
    const example = EXAMPLES.find((e) => e.name === name);
    if (!example) return;
    // A score never opened online is not in the offline cache: say so, don't throw.
    const content = exampleEdits.current.get(name) ?? (await loadExample(name).catch(() => undefined));
    if (request !== loadRequest.current) return;
    if (content == null) {
      setStatus(`Could not load ${example.title ?? name}`);
      return;
    }
    if (!confirmDiscard(latest.current.dirty)) return;
    stop();
    clearShareHash();
    setExampleName(name);
    showScore({ kind: 'example', name }, content);
    setStatus(null);
  };

  // A share link carries the whole score in its hash — load it on arrival
  // (initial visit or a hash pasted into the running tab).
  useEffect(() => {
    const loadFromHash = async () => {
      if (!isShareHash()) return;
      const request = ++loadRequest.current;
      try {
        const shared = await decodeShareHash(location.hash);
        if (shared == null || request !== loadRequest.current) return;
        if (!confirmDiscard(latest.current.dirty)) {
          clearShareHash(); // the address bar must not name a score that isn't on screen
          return;
        }
        stop();
        showScore({ kind: 'shared' }, shared);
        setStatus('Loaded score from share link');
      } catch {
        setStatus('Could not read the share link — it may be truncated');
      }
    };
    void loadFromHash();
    const onHashChange = () => void loadFromHash();
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [stop, showScore]);

  const shareLink = async () => {
    const hash = await encodeShareHash(text);
    const url = `${location.origin}${location.pathname}${hash}`;
    history.replaceState(null, '', hash);
    try {
      await navigator.clipboard.writeText(url);
      setStatus(`Share link copied (${url.length.toLocaleString()} chars)`);
    } catch {
      setStatus('Share link is in the address bar (clipboard unavailable)');
    }
  };

  const openFile = async () => {
    if (!canOpenFiles) {
      fileInput.current?.click();
      return;
    }
    try {
      const [handle] = await window.showOpenFilePicker({
        types: [{ description: 'play.yaml score', accept: { 'application/yaml': ['.yaml', '.yml'] } }],
      });
      const request = ++loadRequest.current;
      const file = await handle.getFile();
      const content = await file.text();
      if (request !== loadRequest.current || !confirmDiscard(latest.current.dirty)) return;
      stop();
      clearShareHash();
      showScore({ kind: 'file', name: file.name, handle }, content);
      setStatus(null);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return; // picker dismissed
      setStatus(`Could not open file: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  /** The picker's choice where there is no File System Access: read once, saved as a download. */
  const openPicked = async (file: File | undefined) => {
    if (!file) return;
    const request = ++loadRequest.current;
    try {
      const content = await file.text();
      if (request !== loadRequest.current || !confirmDiscard(latest.current.dirty)) return;
      stop();
      clearShareHash();
      showScore({ kind: 'file', name: file.name, handle: null }, content);
      setStatus(null);
    } catch (err) {
      setStatus(`Could not open file: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const saveFile = useCallback(async () => {
    if (source.kind !== 'file') return;
    if (!source.handle) {
      download(new Blob([text], { type: 'text/yaml' }), source.name);
      setSavedText(text);
      setStatus(`Downloaded ${source.name}`);
      return;
    }
    try {
      const writable = await source.handle.createWritable();
      await writable.write(text);
      await writable.close();
      // Only what was written is saved: text typed during the write stays unsaved.
      // And not if another score was opened meanwhile.
      if (latest.current.scoreId === scoreId) setSavedText(text);
      setStatus(`Saved ${source.name}`);
    } catch (err) {
      setStatus(`Could not save: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [source, text, scoreId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        void saveFile();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [saveFile]);

  // A second Play (a double tap, a key and a click) while the first is still loading would start a
  // second run from the top and leave the first one playing, unreachable.
  const starting = useRef(false);
  const play = async () => {
    if (!song || starting.current) return;
    starting.current = true;
    const from = startBeat.current; // stop() forgets it
    stop();

    const outputById = new Map(midi.outputs.map((o) => [o.id, o]));
    // Built-in mode parks the MIDI routes: everything renders in the browser.
    let handle: PlaybackHandle;
    try {
      handle = await playSong(song, outputMode === 'midi' ? routes : {}, outputById, {
        loop,
        speed,
        startBeat: from,
        loopBars: loopOn ? { from: loopFrom, to: loopTo } : null,
        volume: masterVolume / 100,
        metronome: () => metronomeRef.current,
        onOrchestraFallback: (names) =>
          setStatus(
            `Orchestra samples not found — ${names.join(', ')} on synth presets. ` +
              'Install the Virtual Playing Orchestra to hear them sampled (see README).',
          ),
      });
    } catch (err) {
      starting.current = false;
      setStatus(`Could not start playback: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    starting.current = false;
    playback.current = handle;
    liveSong.current = song;
    setPlaying(true);
    setPaused(false);
    followEditor();
    const lead = leadTrack(song);

    // Strudel-style highlighting: an rAF loop reads the transport's beat
    // position and lights up the beat tokens currently sounding.
    noteSpans.current = buildNoteSpans(text);
    let lastKey = '';
    let lastBeatValue = -1;
    // Each track's colour, as on the piano roll; redone when a live edit swaps the song.
    let coloured: CompiledSong | null = null;
    let colorOf = new Map<string, string>();
    // The piano roll reaches the screen a frame after this read (React renders,
    // then draws), so the clock leads by one frame more: 8 ms at 120 Hz, 33 ms
    // on a phone that manages 30 fps.
    let lastFrameAt = 0;
    let frameSec = 1 / 60;
    const tick = (now: number) => {
      if (playback.current !== handle) return;
      if (lastFrameAt) frameSec += (Math.min(0.1, (now - lastFrameAt) / 1000) - frameSec) * 0.1;
      lastFrameAt = now;
      const beat = handle.getPositionBeats(frameSec);
      // Every frame the beat moves. A 0.02-beat threshold skipped every other
      // frame at 72 bpm and slower, and the piano keys lagged behind.
      if (beat !== lastBeatValue) {
        lastBeatValue = beat;
        setCurrentBeat(beat);
      }
      const active = noteSpans.current.filter((s) => beat >= s.startBeat && beat < s.endBeat);
      const live = liveSong.current ?? song;
      if (live !== coloured) {
        coloured = live;
        colorOf = new Map(live.tracks.map((t, i) => [t.name, trackColor(i)]));
        lastKey = '';
      }
      const key = active.map((s) => `${s.kind}:${s.from}-${s.to}`).join(',');
      if (key !== lastKey) {
        lastKey = key;
        editorView.current?.dispatch({
          effects: setPlayingNotes.of(
            active.map(({ from, to, kind, startBeat, endBeat, track }) => ({
              from, to, kind, startBeat, endBeat,
              color: track !== undefined ? colorOf.get(track) : live.tracks.length === 1 ? trackColor(0) : undefined,
            })),
          ),
        });
      }
      if (editorView.current) setPlayhead(editorView.current, beat);
      pageTurner.current?.frame(
        active.filter((s) => s.kind === 'note').map((s) => ({ from: s.from, to: s.to, lead: s.track === lead })),
        now,
      );
      highlightRaf.current = requestAnimationFrame(tick);
    };
    highlightRaf.current = requestAnimationFrame(tick);

    void handle.done.then(() => {
      if (playback.current === handle) releasePlayback();
    });
  };

  // ── transport: seek, pause, loop bars, speed ─────────────────────────
  const shown = song ?? lastGoodSong;
  const measure = shown?.measureBeats ?? 4;
  const length = shown?.lengthBeats ?? 0;
  const bars = Math.max(1, Math.ceil(length / Math.max(1, measure)));
  // The range follows the score: edits that shorten it pull the range in.
  const rangeFrom = Math.min(loopFrom, bars);
  const rangeTo = Math.max(rangeFrom, Math.min(loopTo, bars));

  useEffect(() => {
    playback.current?.setLoopBars(loopOn ? { from: rangeFrom, to: rangeTo } : null);
  }, [loopOn, rangeFrom, rangeTo]);
  useEffect(() => {
    playback.current?.setSpeed(speed);
  }, [speed]);

  /** Put the playhead at the bar nearest `beat`: now while playing, or where Play will start. */
  const seekTo = (beat: number) => {
    const at = snapToBar(beat, measure, length);
    // A click outside the loop leaves the loop: it would otherwise pull the playhead back.
    if (loopOn && (at < (rangeFrom - 1) * measure || at >= rangeTo * measure)) setLoopOn(false);
    const handle = playback.current;
    if (handle) handle.seek(at);
    else {
      startBeat.current = at;
      setCurrentBeat(at);
    }
  };
  const togglePlay = () => {
    const handle = playback.current;
    if (!handle) void play();
    else if (handle.isPaused()) {
      handle.resume();
      setPaused(false);
    } else {
      handle.pause();
      setPaused(true);
    }
  };
  const restart = () => {
    seekTo(0);
    if (!playback.current) void play();
    else if (playback.current.isPaused()) togglePlay();
  };
  const stepBars = (delta: -1 | 1) => {
    const now = playback.current ? playback.current.getPositionBeats() : startBeat.current;
    seekTo(stepBar(now, delta, measure, length));
  };
  useTransportKeys({ toggle: togglePlay, restart, step: stepBars });

  // ── the Editor tab's loop range and track audition ───────────────────
  const setLoopRange = (range: { from: number; to: number } | null) => {
    if (!range) {
      setLoopOn(false);
      return;
    }
    setLoopFrom(Math.max(1, Math.min(range.from, range.to)));
    setLoopTo(Math.max(range.from, range.to));
    setLoopOn(true);
  };
  /** Play one track alone between two beats, then stop. */
  const audition = (track: TrackPath, fromBeat: number, toBeat: number) => {
    if (!song || starting.current || !(toBeat > fromBeat)) return;
    const only = auditionTracks(song, text, track);
    if (!only.length) return;
    // What runs now stops; the timeline's mute and solo stay as they are for the next Play.
    stop();
    starting.current = true;
    const outputById = new Map(midi.outputs.map((o) => [o.id, o]));
    void playSong(song, outputMode === 'midi' ? routes : {}, outputById, {
      startBeat: fromBeat,
      endBeat: toBeat,
      only: new Set(only),
      speed,
      volume: masterVolume / 100,
      onOrchestraFallback: (names) => setStatus(`Orchestra samples not found — ${names.join(', ')} on synth presets.`),
    }).then(
      (handle) => {
        starting.current = false;
        playback.current = handle;
        liveSong.current = song;
        setPlaying(true);
        setPaused(false);
        const tick = () => {
          if (playback.current !== handle) return;
          setCurrentBeat(handle.getPositionBeats());
          highlightRaf.current = requestAnimationFrame(tick);
        };
        highlightRaf.current = requestAnimationFrame(tick);
        void handle.done.then(() => {
          if (playback.current === handle) releasePlayback();
        });
      },
      (err) => {
        starting.current = false;
        setStatus(`Could not audition: ${err instanceof Error ? err.message : String(err)}`);
      },
    );
  };

  // ── the command palette (Ctrl/Cmd+K) ──────────────────────────────────
  // Rebuilt every render, so each one sees the studio as it is now. Most of
  // these functions are declared further down: always call them from an arrow.
  const toEditor = (act: (view: EditorView) => void) => () => {
    const view = editorView.current;
    if (view) act(view);
  };
  const showTab = (tab: MainTab) => () => {
    // As a click on the tab would: the keys don't stay with a view that is now hidden.
    (document.activeElement as HTMLElement | null)?.blur();
    setMainTab(tab);
  };
  const commands: Command[] = [
    playing
      ? { id: 'stop', title: 'Stop', keys: 'Mod+.', keywords: 'transport end halt', run: () => stop() }
      : { id: 'play', title: 'Play', keys: 'Space', keywords: 'transport start listen', run: () => void play() },
    ...(playing
      ? [{ id: 'pause', title: paused ? 'Resume' : 'Pause', keys: 'Space', keywords: 'transport pause resume', run: () => togglePlay() }]
      : []),
    {
      id: 'play-cursor',
      title: playing ? 'Apply the edit now' : 'Play from the cursor',
      keys: 'Mod+Enter',
      keywords: 'transport live run bar',
      run: toEditor((view) => keys.current.run(view.state.selection.main.head)),
    },
    { id: 'restart', title: 'Restart from the top', keys: 'Shift+Space', keywords: 'transport beginning rewind', run: () => restart() },
    { id: 'bar-back', title: 'Step back a bar', keys: '←', keywords: 'transport previous measure seek', run: () => stepBars(-1) },
    { id: 'bar-forward', title: 'Step forward a bar', keys: '→', keywords: 'transport next measure seek', run: () => stepBars(1) },

    ...([['code', 'Code'], ['editor', 'Editor'], ['roll', 'Piano roll'], ['score', 'Score'], ['harmony', 'Harmony']] as const).map(
      ([id, label]) => ({
        id: `tab-${id}`,
        title: `Show ${label} tab`,
        keywords: id === 'score' ? 'view go sheet music notation' : id === 'harmony' ? 'view go chords' : 'view go',
        run: showTab(id),
      }),
    ),
    {
      id: 'focus-editor',
      title: 'Focus the code editor',
      keywords: 'type write yaml cursor',
      run: () => {
        setMainTab('code');
        // The tab is hidden until React has shown it.
        window.setTimeout(() => editorView.current?.focus(), 60);
      },
    },
    phone
      ? { id: 'sound', title: 'Sound settings', keywords: 'volume output midi routing', run: () => setSheet('sound') }
      : { id: 'side-panel', title: showPanel ? 'Hide the side panel' : 'Show the side panel', keywords: 'toggle sidebar volume output midi routing', run: () => setShowPanel((v) => !v) },

    { id: 'undo', title: 'Undo', keys: 'Mod+Z', keywords: 'edit revert', run: toEditor(undo) },
    { id: 'redo', title: 'Redo', keys: redoKeys, keywords: 'edit again', run: toEditor(redo) },

    ...(!ai.available
      ? []
      : ai.busy
        ? [{ id: 'ai-cancel', title: 'AI: cancel', keys: 'Esc', keywords: 'stop abort', run: () => ai.cancel() }]
        : [
            ...(hasError ? [{ id: 'ai-fix', title: 'Fix errors with AI', keywords: 'repair compile claude', run: () => ai.fix() }] : []),
            // "This bar" is the one the Notes panel shows.
            ...(mainTab === 'editor' && aiBar && song
              ? (['vary', 'simplify', 'ornament'] as const).map((action) => ({
                  id: `ai-${action}`,
                  title: `AI: ${action} this bar`,
                  keywords: 'claude rewrite measure notes',
                  run: () => ai.bar(action, aiBar),
                }))
              : []),
          ]),

    { id: 'loop', title: loop ? 'Turn loop off' : 'Turn loop on', keywords: 'toggle repeat song', run: () => setLoop(!loop) },
    {
      id: 'loop-bars',
      title: loopOn ? 'Stop looping bars' : `Loop bars ${rangeFrom} to ${rangeTo}`,
      keywords: 'toggle practice repeat range',
      run: () => setLoopOn(!loopOn),
    },
    {
      id: 'metronome',
      title: metronome ? 'Turn metronome off' : 'Turn metronome on',
      keywords: 'toggle click practice',
      run: () => handleMetronomeChange(!metronome),
    },
    ...SPEEDS.map((s) => ({
      id: `speed-${s}`,
      title: `Practice speed ${s}×`,
      keywords: `tempo ${s < 1 ? 'slow slower half' : s > 1 ? 'fast faster' : 'normal'}`,
      run: () => setSpeed(s),
    })),

    ...(song
      ? [
          { id: 'download-midi', title: 'Download MIDI', keywords: 'export save .mid', run: () => downloadMid() },
          { id: 'download-mp3', title: 'Download MP3', keywords: 'export save audio render', run: () => void downloadMp3() },
          { id: 'download-pdf', title: 'Download PDF', keywords: 'export save sheet music print score', run: () => void downloadPdf() },
        ]
      : []),
    ...(text
      ? [
          { id: 'download-yaml', title: 'Download play.yaml', keywords: 'export save text score', run: () => downloadYaml() },
          { id: 'share', title: 'Share a link', keywords: 'copy url send', run: () => void shareLink() },
        ]
      : []),
    { id: 'open-file', title: 'Open a file…', keywords: 'load disk play.yaml', run: () => void openFile() },
    ...(source.kind === 'file'
      ? [{ id: 'save-file', title: `Save ${source.name}`, keys: 'Mod+S', keywords: 'file write', run: () => void saveFile() }]
      : []),

    ...LISTED_EXAMPLES.map((e) => ({
      id: `example-${e.name}`,
      title: `Open example: ${e.title ?? e.name}`,
      keywords: `song score load ${e.composer ?? ''} ${e.category ?? ''} ${e.name}`,
      run: () => void selectExample(e.name),
    })),
  ];

  // Live-coding keys, while the editor has focus.
  keys.current = {
    // Stopped: play from the cursor's bar. Playing: send the edit now instead
    // of after the typing pause, and never jump: the music keeps its place.
    run: (cursor) => {
      if (!song) {
        setStatus('Could not run: fix the error in the score first');
        return;
      }
      const handle = playback.current;
      if (!handle) {
        startBeat.current = barAtCursor(text, cursor);
        setCurrentBeat(startBeat.current);
        void play();
        return;
      }
      if (song !== liveSong.current) hotSwap(handle, song);
      else setStatus('✓ already live');
      if (handle.isPaused()) togglePlay();
    },
    stop,
  };

  const practice = (large: boolean) => (
    <PracticeControls
      bars={bars}
      speed={speed}
      onSpeedChange={setSpeed}
      loopOn={loopOn}
      onLoopOnChange={setLoopOn}
      from={rangeFrom}
      to={rangeTo}
      onRangeChange={(from, to) => {
        setLoopFrom(from);
        setLoopTo(to);
      }}
      large={large}
    />
  );

  const downloadSlug = () => {
    const raw =
      song?.title ??
      (source.kind === 'example'
        ? source.name
        : source.kind === 'file'
          ? source.name.replace(/(?:\.play)?\.ya?ml$/i, '')
          : 'song');
    return raw.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'song';
  };

  const downloadMid = () => {
    if (!song) return;
    try {
      const bytes = encodeMidi(song);
      const name = `${downloadSlug()}.mid`;
      download(new Blob([bytes as BlobPart], { type: 'audio/midi' }), name);
      setStatus(`Downloaded ${name} (${(bytes.byteLength / 1024).toFixed(1)} KB)`);
    } catch (err) {
      setStatus(`MIDI export failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const downloadYaml = () => {
    const name = `${downloadSlug()}.play.yaml`;
    download(new Blob([text], { type: 'text/yaml' }), name);
    setStatus(`Downloaded ${name}`);
  };

  const downloadMp3 = async () => {
    if (!song || rendering) return;
    setRendering(true);
    setStatus('Rendering MP3…');
    try {
      const blob = await encodeMp3(await renderSong(song));
      download(blob, `${downloadSlug()}.mp3`);
      setStatus(`Rendered ${(blob.size / 1e6).toFixed(1)} MB MP3`);
    } catch (err) {
      setStatus(`Render failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setRendering(false);
    }
  };

  const downloadPdf = async () => {
    if (!song || makingPdf) return;
    setMakingPdf(true);
    setStatus('Engraving PDF…');
    try {
      // Engraved afresh rather than read from the Score tab, so this works
      // when that tab was never opened. Both libraries load on first use.
      const { xml } = scoreXml(text);
      const { pages } = await renderScore(xml);
      const { scorePdf } = await import('./pdf');
      const blob = await scorePdf(pages, song.title);
      download(blob, `${downloadSlug()}.pdf`);
      setStatus(`Engraved a ${pages.length}-page PDF (${(blob.size / 1024).toFixed(0)} KB)`);
    } catch (err) {
      setStatus(`PDF export failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setMakingPdf(false);
    }
  };

  const handleRouteChange = (preset: string, route: MidiRoute | undefined) => {
    setRoutes((prev) => {
      const next = { ...prev };
      if (route) next[preset] = route;
      else delete next[preset];
      saveRoutes(next);
      return next;
    });
  };

  const handleMetronomeChange = (on: boolean) => {
    metronomeRef.current = on;
    setMetronome(on);
  };

  // What the phone's top row says: the piece and its composer, or the file and its title.
  const example = source.kind === 'example' ? EXAMPLES.find((e) => e.name === source.name) : undefined;
  const songTitle =
    source.kind === 'example'
      ? (example?.title ?? source.name)
      : source.kind === 'file'
        ? source.name
        : (lastGoodSong?.title ?? 'Shared score');
  const songSubtitle =
    source.kind === 'example' ? example?.composer : source.kind === 'file' ? lastGoodSong?.title : 'from a share link';
  const edited = source.kind === 'example' ? exampleEdits.current.has(source.name) : dirty;

  return (
    <TooltipProvider delayDuration={400} skipDelayDuration={200}>
    {/*
      One <Tabs> around the whole studio, so the phone's tab bar at the bottom
      and the desktop's row on top drive the same four views.
    */}
    <Tabs
      value={mainTab}
      onValueChange={(v) => setMainTab(v as MainTab)}
      className={cn(
        'gap-0 bg-background text-foreground',
        // On a phone the studio is pinned to the visible part of the page (see useVisualViewport).
        phone
          ? 'fixed inset-x-0 top-[var(--vv-top,0px)] h-[var(--vv-h,100dvh)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]'
          : 'h-full',
      )}
    >
      {phone ? (
        <PhoneHeader
          title={songTitle}
          subtitle={songSubtitle}
          edited={edited}
          onOpenSongs={() => setSheet('songs')}
          onShare={() => void shareLink()}
          canShare={!!text}
          onOpenMore={() => setSheet('more')}
        />
      ) : (
      <header className="flex flex-wrap items-center gap-2 border-b border-border bg-card px-4 py-2.5">
        <h1 className="text-sm font-semibold tracking-tight">
          <button
            type="button"
            aria-label={playing ? 'Stop' : 'Play'}
            onClick={playing ? stop : () => void play()}
            disabled={!playing && !song}
            className="cursor-pointer rounded-sm px-1 -mx-1 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:hover:bg-transparent"
          >
            play<span className="text-primary">.yaml</span>
          </button>
        </h1>

        <Separator orientation="vertical" className="mx-1" />

        <SongPicker
          value={source.kind === 'example' ? source.name : ''}
          placeholder={source.kind === 'shared' ? '— shared link —' : undefined}
          onSelect={selectExample}
        />

        <Hint label={canOpenFiles ? 'Open a .play.yaml file from disk' : 'Open a .play.yaml file (Save downloads a copy)'}>
          <Button onClick={() => void openFile()} aria-label="Open a file">
            <FolderOpen />
            <span className="max-lg:hidden">Open…</span>
          </Button>
        </Hint>

        {source.kind === 'file' && (
          <>
            <span className="max-w-48 truncate text-xs text-muted-foreground" title={source.name}>
              {source.name}
              {dirty && <span className="ml-1 text-warning">●</span>}
            </span>
            <Hint label={source.handle ? 'Save to the opened file (Ctrl+S)' : "Download it: this browser can't write back to the file (Ctrl+S)"}>
              <Button onClick={() => void saveFile()} disabled={!!source.handle && !dirty}>
                <Save />
                Save
              </Button>
            </Hint>
          </>
        )}

        <div className="flex-1" />

        <PracticeMenu speed={speed} loopOn={loopOn} from={rangeFrom} to={rangeTo}>
          {practice(false)}
        </PracticeMenu>

        <Hint label={playing ? 'Stop (Ctrl/⌘+. in the editor). Space pauses' : 'Play from the start or from the bar you clicked (Space). In the editor, Ctrl/⌘+Enter plays from the cursor'}>
          <Button
            variant={playing ? 'destructive' : 'default'}
            size="lg"
            className="font-semibold"
            onClick={playing ? stop : () => void play()}
            disabled={!playing && !song}
          >
            {playing ? <Square className="fill-current" /> : <Play className="fill-current" />}
            {playing ? 'Stop' : 'Play'}
          </Button>
        </Hint>
        {playing && (
          <Hint label={paused ? 'Resume playback (Space). Shift+Space restarts, ← → step a bar' : 'Pause playback (Space). Shift+Space restarts, ← → step a bar'}>
            <Button variant="secondary" size="lg" aria-label={paused ? 'Resume' : 'Pause'} onClick={togglePlay}>
              {paused ? <Play className="fill-current" /> : <Pause className="fill-current" />}
              {paused ? 'Resume' : 'Pause'}
            </Button>
          </Hint>
        )}

        <DropdownMenu>
          <Hint label="Download this score as MIDI, MP3, a PDF of the sheet music or the play.yaml text">
            <DropdownMenuTrigger asChild>
              <Button disabled={!text} aria-label="Download">
                <Download />
                <span className="max-lg:hidden">{rendering ? 'Rendering…' : makingPdf ? 'Engraving…' : 'Download'}</span>
                <ChevronDown className="opacity-50" />
              </Button>
            </DropdownMenuTrigger>
          </Hint>
          <DropdownMenuContent align="end">
            <DropdownMenuItem disabled={!song} onSelect={downloadMid}>
              <Music />
              MIDI (.mid)
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!song || rendering} onSelect={() => void downloadMp3()}>
              <FileMusic />
              {rendering ? 'Rendering MP3…' : 'MP3'}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!song || makingPdf} onSelect={() => void downloadPdf()}>
              <FileText />
              {makingPdf ? 'Engraving PDF…' : 'PDF (sheet music)'}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!text} onSelect={downloadYaml}>
              <FileText />
              play.yaml
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <Hint label="Copy a link that carries this whole score in the URL — no server involved">
          <Button onClick={() => void shareLink()} disabled={!text} aria-label="Share">
            <Link2 />
            <span className="max-lg:hidden">Share</span>
          </Button>
        </Hint>

        <Hint label="The source, the docs and the format reference">
          <Button asChild variant="ghost">
            <a href="https://github.com/flplima/play.yaml" target="_blank" rel="noreferrer" aria-label="GitHub">
              <GithubMark />
              <span className="max-lg:hidden">GitHub</span>
            </a>
          </Button>
        </Hint>

        <Hint label={`Command palette: every action and score (${paletteKeys})`}>
          <Button size="icon" variant="ghost" aria-label="Command palette" onClick={openCommandPalette}>
            <SquareTerminal />
          </Button>
        </Hint>

        <Hint label={showPanel ? 'Hide the side panel' : 'Show the side panel'}>
          <Button
            size="icon"
            variant={showPanel ? 'secondary' : 'ghost'}
            aria-pressed={showPanel}
            onClick={() => setShowPanel((v) => !v)}
          >
            <PanelRight />
          </Button>
        </Hint>

      </header>
      )}

      <main className="flex min-h-0 flex-1">
        <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
          {/*
            Four views of the same score. The editor is what it says; the roll
            is what it does; the score is how a musician would read it; the
            harmony tab is the chords under it. All stay mounted (forceMount):
            CodeMirror is expensive to rebuild and would lose its scroll and
            selection, and the canvases are cheap to leave sitting there, so
            the inactive ones are hidden with CSS rather than unmounted.
          */}
          {!phone && (
          <TabsList
            variant="line"
            aria-label="Main view"
            className="h-auto w-full shrink-0 justify-start gap-0 rounded-none border-b border-border bg-card p-0"
          >
            {([['code', 'Code'], ['editor', 'Editor'], ['roll', 'Piano roll'], ['score', 'Score'], ['harmony', 'Harmony']] as const).map(([id, label]) => (
              <TabsTrigger
                key={id}
                value={id}
                className="h-auto flex-none rounded-none px-4 py-1.5 text-xs group-data-[orientation=horizontal]/tabs:after:bottom-0 after:bg-primary data-[state=active]:text-foreground"
              >
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
          )}
          <TabsContent value="editor" forceMount className="min-h-0 data-[state=inactive]:hidden">
            <VisualEditor
              landing={landing}
              text={text}
              song={song}
              currentBeat={currentBeat}
              playing={playing}
              visible={mainTab === 'editor'}
              playback={playback}
              onEdit={applyEdits}
              onUndo={(redoIt) => {
                const view = editorView.current;
                if (view) (redoIt ? redo : undo)(view);
              }}
              onSeek={seekTo}
              onReveal={revealText}
              setStatus={setStatus}
              loopRange={loopOn ? { from: rangeFrom, to: rangeTo } : null}
              onLoopRange={setLoopRange}
              onAudition={audition}
              ai={ai.available ? { busy: !!ai.busy, run: ai.bar, onTarget: setAiBar } : undefined}
            />
          </TabsContent>
          <TabsContent
            value="code"
            forceMount
            // 13 px on a phone, as in the prototype: a bar's line still runs off the right, and scrolls.
            className={cn('relative min-h-0 overflow-hidden data-[state=inactive]:hidden', phone && '[&_.cm-scroller]:text-[13px]')}
          >
            {playing && !editorFollowing && <FollowButton onClick={followEditor} />}
            <CodeMirror
              key={scoreId}
              value={text}
              onChange={handleEdit}
              onCreateEditor={(view) => {
                editorView.current = view;
                pageTurner.current?.destroy();
                pageTurner.current = new PageTurner(view, () => setEditorFollowing(false));
                showDiagnostics(view, diagnostics);
              }}
              theme={gruvboxEditorTheme}
              height="100%"
              style={{ height: '100%' }}
              extensions={extensions}
              onUpdate={(update) => {
                if (update.focusChanged) setEditorFocused(update.view.hasFocus);
              }}
            />
          </TabsContent>
          <TabsContent value="roll" forceMount className="min-h-0 data-[state=inactive]:hidden">
            <PianoRoll song={song} currentBeat={currentBeat} onSeek={seekTo} onNote={revealNote} />
          </TabsContent>
          <TabsContent value="harmony" forceMount className="min-h-0 data-[state=inactive]:hidden">
            <HarmonyView song={song} currentBeat={currentBeat} compact={phone} onSeek={seekTo} />
          </TabsContent>
          <TabsContent value="score" forceMount className="min-h-0 data-[state=inactive]:hidden">
            <ScoreView text={text} visible={mainTab === 'score'} playing={playing} currentBeat={currentBeat} onNote={revealNote} />
          </TabsContent>

        {/* Compile errors, warnings and the last action's status, only when there is one. */}
        {(diagnostics.length > 0 || status || ai.busy) && (
          <div className="pointer-events-none absolute inset-x-3 bottom-3 z-10 flex flex-col items-start gap-1.5">
            <DiagnosticsStatus
              diagnostics={diagnostics}
              onReveal={revealDiagnostic}
              errorAction={ai.available && <FixButton busy={!!ai.busy} onClick={ai.fix} />}
            />
            {ai.busy && <AiWaiting onCancel={ai.cancel} />}
            {status && (
              <span
                className={cn(
                  'pointer-events-auto max-w-full rounded-md border border-border bg-card px-2.5 py-1 text-xs text-muted-foreground',
                  status.startsWith('AI') ? 'line-clamp-3' : 'truncate',
                )}
              >
                {status}
              </span>
            )}
          </div>
        )}
        </div>
        {/*
          The side panel stays mounted and animates its width: the fixed-width
          inner column slides while the outer one shrinks, so nothing reflows
          inside it. The canvases' ResizeObservers redraw as the main area
          resizes, and once more at the final size.
        */}
        {!phone && (
        <div
          className={cn(
            'shrink-0 overflow-hidden border-l border-border bg-card transition-[width,border-color,visibility] duration-200 ease-in-out motion-reduce:transition-none',
            showPanel ? 'w-80' : 'invisible w-0 border-transparent',
          )}
        >
          <aside
            className={cn(
              'flex h-full w-80 flex-col overflow-y-auto transition-transform duration-200 ease-in-out motion-reduce:transition-none',
              showPanel ? 'translate-x-0' : 'translate-x-full',
            )}
          >
            <OutputPanel
              outputMode={outputMode}
              onOutputModeChange={setOutputMode}
              masterVolume={masterVolume}
              onVolumeChange={handleVolumeChange}
              loop={loop}
              onLoopChange={setLoop}
              metronome={metronome}
              onMetronomeChange={handleMetronomeChange}
            />
            <RoutingPanel
              samples={samples}
              midi={midi}
              routes={routes}
              onRouteChange={handleRouteChange}
              disabled={outputMode === 'builtin'}
            />
            <TrackMonitor song={lastGoodSong} currentBeat={currentBeat} playing={playing} />
          </aside>
        </div>
        )}
      </main>

      {phone &&
        (typing ? (
          <SymbolBar
            view={() => editorView.current}
            playing={playing}
            canPlay={!!song}
            onPlay={() => void play()}
            onStop={stop}
          />
        ) : (
          <>
            <PlayerBar
              song={song ?? lastGoodSong}
              playing={playing}
              currentBeat={currentBeat}
              onPlay={() => void play()}
              onStop={stop}
              paused={paused}
              onTogglePause={togglePlay}
              onSeek={seekTo}
              loopRange={loopOn ? { from: rangeFrom, to: rangeTo } : null}
              loop={loop}
              onLoopChange={setLoop}
              onOpenSound={() => setSheet('sound')}
            />
            <PhoneTabBar />
          </>
        ))}
    </Tabs>

    {phone && (
      <>
        <SongSheet
          {...sheetProps('songs')}
          value={source.kind === 'example' ? source.name : ''}
          onSelect={(name) => void selectExample(name)}
        />
        <SoundSheet
          {...sheetProps('sound')}
          midiSupported={midi.supported}
          outputMode={outputMode}
          onOutputModeChange={setOutputMode}
          masterVolume={masterVolume}
          onVolumeChange={handleVolumeChange}
          loop={loop}
          onLoopChange={setLoop}
          metronome={metronome}
          onMetronomeChange={handleMetronomeChange}
          routing={
            <RoutingPanel samples={samples} midi={midi} routes={routes} onRouteChange={handleRouteChange} disabled={false} />
          }
          practice={practice(true)}
          monitor={<TrackMonitor song={lastGoodSong} currentBeat={currentBeat} playing={playing} />}
        />
        <MoreSheet
          {...sheetProps('more')}
          onOpenFile={() => void openFile()}
          openHint={isIOS ? 'from Files, iCloud or Downloads' : 'from this device'}
          file={source.kind === 'file' ? { name: source.name, dirty, inPlace: !!source.handle } : null}
          onSave={() => void saveFile()}
          hasSong={!!song}
          hasText={!!text}
          rendering={rendering}
          makingPdf={makingPdf}
          onMidi={downloadMid}
          onMp3={() => void downloadMp3()}
          onPdf={() => void downloadPdf()}
          onYaml={downloadYaml}
          onShare={() => void shareLink()}
        />
      </>
    )}

    {/*
      Open, where the browser has no File System Access (iOS, Firefox). No
      `accept`: iOS greys out files whose type it doesn't know, and .yaml is one.
    */}
    <input
      ref={fileInput}
      type="file"
      hidden
      onChange={(e) => {
        void openPicked(e.target.files?.[0]);
        e.target.value = ''; // the same file again is still a change
      }}
    />
      <CommandPalette commands={commands} />
      <AiConsent open={ai.asking} onAnswer={ai.answerConsent} />
    </TooltipProvider>
  );
}
