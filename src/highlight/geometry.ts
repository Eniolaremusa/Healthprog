export type Line = { x0: number; x1: number; top: number; bottom: number };

const IGNORE = '[data-highlight-ignore]';

/**
 * Visual lines covered by `range`, in document order, relative to `container`.
 * Built from per-text-node client rects so block elements inside the range
 * don't contribute their full boxes.
 */
export function lineRects(range: Range, container: HTMLElement): Line[] {
  const origin = container.getBoundingClientRect();
  const fragments: DOMRect[] = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const sub = document.createRange();

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    if (!range.intersectsNode(text) || !text.data.trim()) continue;
    if (text.parentElement?.closest(IGNORE)) continue;
    sub.setStart(text, text === range.startContainer ? range.startOffset : 0);
    sub.setEnd(text, text === range.endContainer ? range.endOffset : text.length);
    if (sub.collapsed) continue;
    for (const r of sub.getClientRects()) if (r.width > 0.5) fragments.push(r);
  }

  const lines: Line[] = [];
  for (const r of fragments) {
    const x0 = r.left - origin.left;
    const x1 = r.right - origin.left;
    const top = r.top - origin.top;
    const bottom = r.bottom - origin.top;
    const prev = lines[lines.length - 1];
    const sameLine =
      prev && Math.abs((prev.top + prev.bottom) / 2 - (top + bottom) / 2) < 3 && x0 >= prev.x1 - 1 && x0 - prev.x1 < 8;
    if (sameLine) {
      prev.x1 = Math.max(prev.x1, x1);
      prev.top = Math.min(prev.top, top);
      prev.bottom = Math.max(prev.bottom, bottom);
    } else {
      lines.push({ x0, x1, top, bottom });
    }
  }
  return lines;
}

export function isBackward(sel: Selection) {
  if (!sel.anchorNode || !sel.focusNode) return false;
  const pos = sel.anchorNode.compareDocumentPosition(sel.focusNode);
  if (pos === 0) return sel.focusOffset < sel.anchorOffset;
  return Boolean(pos & Node.DOCUMENT_POSITION_PRECEDING);
}

export function sameRange(a: Range | null, b: Range | null) {
  if (!a || !b) return a === b;
  return (
    a.compareBoundaryPoints(Range.START_TO_START, b) === 0 && a.compareBoundaryPoints(Range.END_TO_END, b) === 0
  );
}
