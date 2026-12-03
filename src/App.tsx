import {
  type CSSProperties,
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
  useVisualizationTriggerTuning,
} from "./tuning";
import { usePassagePreview } from "./usePassagePreview";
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

function PaperSection({
  section,
  side,
  active,
  showMarker,
  onVisualize,
  onPreviewStart,
  onPreviewEnd,
}: {
  section: Section;
  /** Version B only: the marker is the single visualization trigger. */
  showMarker: boolean;
  onPreviewStart: (body: HTMLElement, sectionId: string) => void;
  onPreviewEnd: () => void;
  /** Which page margin the marker sits in: the one beside this section's column. */
  side: "left" | "right";
  /** This passage is the one currently visualized. */
  active: boolean;
  onVisualize: (body: HTMLElement) => void;
}) {
  const bodyRef = useRef<HTMLParagraphElement>(null);
  return (
    <section
      className="section"
      data-section={section.id}
      data-visualizes={section.visualizes || undefined}
    >
      <h2 className="section-heading">{section.heading}</h2>
      <p ref={bodyRef} className="section-body">
        {section.body}
      </p>
      {section.visualizes && showMarker && (
        <button
          type="button"
          className="visualize-marker"
          data-side={side}
          data-active={active || undefined}
          data-highlight-ignore
          aria-label={
            active
              ? `Close ${section.heading.toLowerCase()} visualization`
              : `Visualize ${section.heading.toLowerCase()}`
          }
          aria-pressed={active}
          data-tooltip={active ? "Close" : "Visualize"}
          // Don't let the press disturb the reader's selection before the click lands.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => bodyRef.current && onVisualize(bodyRef.current)}
          // Hover (mouse/pen) or keyboard focus previews the passage; touch just taps.
          onPointerEnter={(e) => {
            if (e.pointerType !== "touch" && bodyRef.current)
              onPreviewStart(bodyRef.current, section.id);
          }}
          onPointerLeave={(e) => {
            if (e.pointerType !== "touch") onPreviewEnd();
          }}
          onFocus={(e) => {
            if (e.currentTarget.matches(":focus-visible") && bodyRef.current)
              onPreviewStart(bodyRef.current, section.id);
          }}
          onBlur={onPreviewEnd}
        >
          <span className="visualize-marker-icon" aria-hidden="true" />
        </button>
      )}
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
  const triggerTuning = useVisualizationTriggerTuning();
  /** Version B: hover the margin marker to preview, click it to visualize. No toolbar. */
  const versionB = triggerTuning.version === "b";
  const preview = usePassagePreview(triggerTuning);
  /** After a marker click, don't preview again until the pointer/focus leaves it. */
  const previewSuppressed = useRef(false);
  const transitionTuning = useDeliverTransitionTuning((path) => {
    if (path === "toggle") toggleDeliverRef.current();
  });
  const toggleDeliverRef = useRef(() => {});

  const screenRef = useRef(screen);
  screenRef.current = screen;
  const versionBRef = useRef(versionB);
  versionBRef.current = versionB;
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
    if (
      !(offersActions || showingVisualized) ||
      dragging ||
      !meaningful ||
      !paperEl
    )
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
  }, [offersActions, showingVisualized, dragging, range]);

  // Validated on release only (anchor is null while dragging): short selections get a
  // nudge instead of actions.
  const longEnough =
    anchor !== null && anchor.lineCount >= validationTuning.minimumLines;
  // Over the visualized passage the toolbar only offers to close the visualization.
  // Version B has no toolbar at all: the margin marker is the only trigger.
  const toolbarAnchor =
    !versionB && longEnough && !showingVisualized ? anchor : null;
  const closeAnchor = !versionB && showingVisualized ? anchor : null;
  const hintAnchor =
    !versionB && anchor && !longEnough && !showingVisualized ? anchor : null;

  // Identity of the selection, so the toolbar restarts its entrance only when it changes.
  const selectionCount = useRef(0);
  const anchorKey = useMemo(
    () => String(range ? ++selectionCount.current : 0),
    [range],
  );

  // The section the visualized passage belongs to, so its marker can show it's open.
  const activeSection =
    screen === "visualize" && visualized
      ? ((
          visualized.commonAncestorContainer instanceof Element
            ? visualized.commonAncestorContainer
            : visualized.commonAncestorContainer.parentElement
        )
          ?.closest("[data-section]")
          ?.getAttribute("data-section") ?? null)
      : null;

  const dismissSelection = () => window.getSelection()?.removeAllRanges();

  const openDeliver = (passage: Range) => {
    visualizedRef.current = passage;
    setVisualized(passage);
    setRange(passage);
    goTo("visualize");
    window.getSelection()?.removeAllRanges();
  };

  /**
   * Back to the Research-only view. A: the passage stays highlighted with its actions.
   * B: there are no actions, so the highlight clears with the preview's removal motion.
   */
  const closeDeliver = () => {
    const passage = visualizedRef.current;
    if (versionBRef.current) {
      const start = passage?.startContainer;
      const body = (
        start instanceof Element ? start : start?.parentElement
      )?.closest<HTMLElement>(".section-body");
      setRange(null);
      goTo("reading");
      if (body) preview.dismiss(body);
      return;
    }
    if (passage) setRange(passage);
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

  /** Margin marker: visualize the whole passage, or close it if it's the one showing. */
  const onMarker = (body: HTMLElement) => {
    previewSuppressed.current = true;
    if (activeSection && body.closest(`[data-section="${activeSection}"]`))
      return closeDeliver();
    // The preview hands over to the real visualized range in the same frame, so the
    // highlight carries straight through the Research → Deliver transition.
    preview.clear();
    const r = document.createRange();
    r.selectNodeContents(body);
    openDeliver(r);
  };

  const onPreviewStart = (body: HTMLElement, sectionId: string) => {
    if (!versionB || previewSuppressed.current || dragging) return;
    // Already highlighted as the visualized passage: nothing to preview.
    if (sectionId === activeSection) return;
    // A reader's own selection outside Deliver wins over a hover preview.
    if (range && screen !== "visualize") return;
    preview.start(body);
  };

  const onPreviewEnd = () => {
    previewSuppressed.current = false;
    preview.end();
  };

  // Switching versions applies immediately: drop any preview in flight.
  useEffect(() => {
    preview.clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versionB]);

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
              style={
                {
                  ...motionProps.style,
                  // Fade-mode preview drives the highlight layer's opacity.
                  "--hl-opacity": preview.fade.opacity,
                  "--hl-fade": `${preview.fade.ms}ms`,
                } as CSSProperties
              }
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
                range={preview.range ?? range}
                backward={preview.range ? false : backward}
                dragging={dragging || preview.sweeping}
                tone={
                  !preview.range && showingVisualized ? "active" : "pending"
                }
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
                      <PaperSection
                        key={s.id}
                        section={s}
                        side={i === 0 ? "left" : "right"}
                        active={activeSection === s.id}
                        showMarker={versionB}
                        onVisualize={onMarker}
                        onPreviewStart={onPreviewStart}
                        onPreviewEnd={onPreviewEnd}
                      />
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
              <SelectionToolbar
                variant="close"
                placement="below"
                anchor={closeAnchor}
                anchorKey={anchorKey}
                containerRef={paperRef}
                tuning={toolbarTuning}
                onAction={closeDeliver}
                onDismiss={closeDeliver}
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
