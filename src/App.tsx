import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { MotionConfig, motion } from "motion/react";
import { DialRoot } from "dialkit";
import "dialkit/styles.css";
import { paper, type Section } from "./document";
import { hepaticProgression } from "./progression";
import {
  SelectionToolbar,
  type Anchor,
  type ToolbarAction,
} from "./SelectionToolbar";
import {
  useHighlightTuning,
  useDeliverTransitionTuning,
  useSelectionValidationTuning,
  useToolbarTuning,
} from "./tuning";
import { DeliverSpread } from "./DeliverSpread";
import { SelectionHint } from "./SelectionHint";
import { DialNote } from "./dev/DialNote";
import { describeTransition } from "./dev/describeTransition";
import { VisualizationPanel } from "./VisualizationPanel";
import { HighlightLayer } from "./highlight/HighlightLayer";
import { isBackward, lineRects, sameRange } from "./highlight/geometry";

/** Screens from Figma: Desktop 18 → 19 → 20. */
const SCREENS = ["reading", "highlight", "visualize"] as const;
type Screen = (typeof SCREENS)[number];

/** Passage the static #highlight / #visualize screens preselect. */
const PRESET_SECTION = "hepatic";
const ACTIVE_HIGHLIGHT = "paper-active";

/** A selection needs at least this many non-space characters to offer actions. */
const MIN_SELECTION_CHARS = 2;

/** Interactions inside the DialKit panel must not clear the highlight being tuned. */
const isDialKit = (el: EventTarget | null) =>
  el instanceof Element && !!el.closest('[class*="dialkit"]');

const slugify = (label: string) => label.toLowerCase().replace(/\s+/g, "-");

/** Hash format: #reading | #highlight | #visualize[/<stage-slug>] */
function parseHash(): { screen: Screen; stage: number } {
  const [h, slug] = window.location.hash.slice(1).split("/");
  const screen = (SCREENS as readonly string[]).includes(h)
    ? (h as Screen)
    : "reading";
  const stage = hepaticProgression.stages.findIndex(
    (s) => slugify(s.label) === slug,
  );
  return { screen, stage: Math.max(0, stage) };
}

function PaperSection({ section }: { section: Section }) {
  return (
    <section className="section" data-section={section.id}>
      <h2 className="section-heading">{section.heading}</h2>
      <p className="section-body">{section.body}</p>
    </section>
  );
}

export function App() {
  const [route, setRoute] = useState(parseHash);
  const { screen, stage } = route;
  const [range, setRange] = useState<Range | null>(null);
  const [backward, setBackward] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const paperRef = useRef<HTMLElement>(null);
  const highlightTuning = useHighlightTuning();
  const toolbarTuning = useToolbarTuning();
  const validationTuning = useSelectionValidationTuning();
  const pointerInDialKit = useRef(false);
  /** The passage currently shown in Deliver; it stays highlighted while Deliver is open. */
  const [visualized, setVisualized] = useState<Range | null>(null);
  const visualizedRef = useRef(visualized);
  visualizedRef.current = visualized;
  const transitionTuning = useDeliverTransitionTuning((path) => {
    if (path === "toggle") toggleDeliverRef.current();
  });
  const toggleDeliverRef = useRef(() => {});

  const screenRef = useRef(screen);
  screenRef.current = screen;
  const rangeRef = useRef(range);
  rangeRef.current = range;

  /** Screen changes caused by interaction: update the hash without re-running presets. */
  const goTo = useCallback((next: Screen) => {
    history.replaceState(null, "", `#${next}`);
    setRoute({ screen: next, stage: 0 });
  }, []);

  // Hash navigation (switcher, number keys, first load) applies each screen's preset.
  useEffect(() => {
    const applyPreset = () => {
      const next = parseHash();
      setRoute(next);
      const sel = window.getSelection();
      const passage = paperRef.current?.querySelector(
        `[data-section="${PRESET_SECTION}"] .section-body`,
      );
      if (next.screen === "reading" || !passage) {
        sel?.removeAllRanges();
        setRange(null);
      } else if (next.screen === "highlight") {
        sel?.selectAllChildren(passage);
      } else {
        const r = document.createRange();
        r.selectNodeContents(passage);
        sel?.removeAllRanges();
        setBackward(false);
        setRange(r);
        visualizedRef.current = r;
        setVisualized(r);
      }
    };
    applyPreset();
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (
        t.closest?.('input, textarea, select, [contenteditable="true"]') ||
        isDialKit(t)
      )
        return;
      const i = Number(e.key) - 1;
      if (SCREENS[i] && !e.metaKey && !e.ctrlKey)
        window.location.hash = SCREENS[i];
    };
    window.addEventListener("hashchange", applyPreset);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("hashchange", applyPreset);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  // The real browser selection is the source of truth; the highlight layer only draws it.
  useEffect(() => {
    const onSelectionChange = () => {
      const sel = window.getSelection();
      const paperEl = paperRef.current;
      if (!sel || !paperEl) return;

      if (sel.rangeCount === 0 || sel.isCollapsed) {
        // Tuning in DialKit keeps the current highlight on screen.
        if (pointerInDialKit.current) return;
        // While Deliver is open, clearing a new selection returns to the visualized passage.
        if (screenRef.current === "visualize") {
          if (!sameRange(rangeRef.current, visualizedRef.current)) {
            setBackward(false);
            setRange(visualizedRef.current);
          }
          return;
        }
        setRange(null);
        if (screenRef.current === "highlight") goTo("reading");
        return;
      }

      const r = sel.getRangeAt(0);
      if (!paperEl.contains(r.commonAncestorContainer)) return;
      if (lineRects(r, paperEl).length === 0) return;
      if (sameRange(r, rangeRef.current)) return;

      setRange(r.cloneRange());
      setBackward(isBackward(sel));
      // Deliver stays open during a new selection: closing it would slide the text
      // out from under the reader's cursor mid-drag.
      if (screenRef.current === "reading") goTo("highlight");
    };
    document.addEventListener("selectionchange", onSelectionChange);
    return () =>
      document.removeEventListener("selectionchange", onSelectionChange);
  }, [goTo]);

  // Track drags so motion knows when the reader lets go.
  useEffect(() => {
    const down = (e: PointerEvent) =>
      (pointerInDialKit.current = isDialKit(e.target));
    window.addEventListener("pointerdown", down, true);
    const up = () => setDragging(false);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, []);

  const showingVisualized =
    screen === "visualize" && sameRange(range, visualized);
  const offersActions =
    screen === "highlight" || (screen === "visualize" && !showingVisualized);

  // Anchor the toolbar to the settled selection's bounds (never the cursor).
  useLayoutEffect(() => {
    const paperEl = paperRef.current;
    const meaningful =
      range &&
      range.toString().replace(/\s/g, "").length >= MIN_SELECTION_CHARS;
    if (!offersActions || dragging || !meaningful || !paperEl)
      return setAnchor(null);
    const lines = lineRects(range, paperEl);
    if (!lines.length) return setAnchor(null);
    setAnchor({
      left: Math.min(...lines.map((l) => l.x0)),
      right: Math.max(...lines.map((l) => l.x1)),
      top: Math.min(...lines.map((l) => l.top)),
      bottom: Math.max(...lines.map((l) => l.bottom)),
      lineCount: lines.length,
    });
  }, [offersActions, dragging, range]);

  // Validated on release only (anchor is null while dragging): short selections get a
  // nudge instead of actions.
  const longEnough =
    anchor !== null && anchor.lineCount >= validationTuning.minimumLines;
  const toolbarAnchor = longEnough ? anchor : null;
  const hintAnchor = anchor && !longEnough ? anchor : null;

  // Identity of the selection, so the toolbar restarts its entrance only when it changes.
  const selectionCount = useRef(0);
  const anchorKey = useMemo(
    () => String(range ? ++selectionCount.current : 0),
    [range],
  );

  // Visualized passage: white text over the active highlight, without touching the selection.
  useEffect(() => {
    const registry = (
      globalThis.CSS as unknown as { highlights?: Map<string, unknown> }
    ).highlights;
    if (!registry || typeof Highlight === "undefined") return;
    if (showingVisualized && range)
      registry.set(ACTIVE_HIGHLIGHT, new Highlight(range));
    else registry.delete(ACTIVE_HIGHLIGHT);
  }, [showingVisualized, range]);

  const dismissSelection = () => window.getSelection()?.removeAllRanges();

  const openDeliver = (passage: Range) => {
    visualizedRef.current = passage;
    setVisualized(passage);
    setRange(passage);
    goTo("visualize");
    window.getSelection()?.removeAllRanges();
  };

  /** Back to the Research-only view; the passage stays highlighted with its actions. */
  const closeDeliver = () => {
    if (visualizedRef.current) setRange(visualizedRef.current);
    goTo("highlight");
  };

  toggleDeliverRef.current = () => {
    if (screenRef.current === "visualize") return closeDeliver();
    const passage =
      rangeRef.current ??
      (() => {
        const p = paperRef.current?.querySelector(
          `[data-section="${PRESET_SECTION}"] .section-body`,
        );
        if (!p) return null;
        const r = document.createRange();
        r.selectNodeContents(p);
        return r;
      })();
    if (passage) openDeliver(passage);
  };

  // Escape returns to the Research-only view (the toolbar handles its own Escape).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || screenRef.current !== "visualize") return;
      const t = e.target as Element;
      if (t.closest?.(".selection-toolbar") || isDialKit(t)) return;
      closeDeliver();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const onToolbarAction = (action: ToolbarAction) => {
    if (action !== "visualize" || !rangeRef.current) return;
    openDeliver(rangeRef.current);
  };

  return (
    <MotionConfig reducedMotion="user">
      <main className="stage">
        <DeliverSpread
          open={screen === "visualize"}
          tuning={transitionTuning}
          research={(motionProps) => (
            <motion.article
              {...motionProps}
              ref={paperRef}
              className="paper"
              aria-label="Research document"
              onPointerDown={(e) => {
                if (
                  e.button === 0 &&
                  !(e.target as Element).closest("[data-highlight-ignore]")
                )
                  setDragging(true);
              }}
            >
              <HighlightLayer
                containerRef={paperRef}
                range={range}
                backward={backward}
                dragging={dragging}
                tone={showingVisualized ? "active" : "pending"}
                tuning={highlightTuning}
              />

              <h1 className="paper-title">
                {paper.title[0]}
                <br />
                {paper.title[1]}
              </h1>

              <section className="section" data-section="abstract">
                <h2 className="section-heading">Abstract</h2>
                <p className="section-body">{paper.abstract}</p>
              </section>

              <div className="paper-columns">
                {paper.columns.map((column, i) => (
                  <div
                    key={i}
                    className={
                      i === 0 ? "paper-column" : "paper-column is-tight"
                    }
                  >
                    {column.map((s) => (
                      <PaperSection key={s.id} section={s} />
                    ))}
                  </div>
                ))}
              </div>

              <SelectionHint
                anchor={hintAnchor}
                anchorKey={anchorKey}
                containerRef={paperRef}
                validation={validationTuning}
                toolbar={toolbarTuning}
              />
              <SelectionToolbar
                anchor={toolbarAnchor}
                anchorKey={anchorKey}
                containerRef={paperRef}
                tuning={toolbarTuning}
                active="visualize"
                onAction={onToolbarAction}
                onDismiss={dismissSelection}
              />
            </motion.article>
          )}
          deliver={
            <VisualizationPanel
              key={stage}
              title={hepaticProgression.title}
              stages={hepaticProgression.stages}
              initialStage={stage}
            />
          }
        />

        <nav className="screen-switcher" aria-label="Prototype screens">
          {SCREENS.map((s, i) => (
            <a
              key={s}
              href={`#${s}`}
              aria-current={s === screen ? "page" : undefined}
            >
              {i + 1}
            </a>
          ))}
        </nav>
      </main>
      <DialRoot position="top-right" />
      {import.meta.env.DEV && (
        <MotionNoteForToolbar motion={toolbarTuning.motion} />
      )}
    </MotionConfig>
  );
}

/** Plain-language reading of the toolbar's entrance curve, shown under its editor in DialKit. */
function MotionNoteForToolbar({
  motion,
}: {
  motion: Parameters<typeof describeTransition>[0];
}) {
  const note = describeTransition(motion, "The toolbar");
  return (
    <DialNote panel="Toolbar" folder="Motion">
      <p className="dial-note-motion">{note.motion}</p>
      <p className="dial-note-feel">{note.feel}</p>
    </DialNote>
  );
}
