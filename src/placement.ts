/** Selection bounds relative to the positioning container. */
export type Anchor = { left: number; right: number; top: number; bottom: number; lineCount: number };
export type Placement = 'above' | 'below';

/** Space for the selection handles' dots, so the gap is measured from what's visible. */
export const HANDLE_CLEARANCE = 6;
/** Minimum distance from the viewport and container edges. */
const EDGE_MARGIN = 8;

/**
 * Positions a floating element (toolbar, hint) centred on the selection, on the preferred
 * side, flipping when that side would clip the viewport and clamping inside the container.
 */
export function placeNearSelection(
  anchor: Anchor,
  container: HTMLElement,
  size: { width: number; height: number },
  preferred: Placement,
  selectionGap: number,
) {
  const box = container.getBoundingClientRect();
  const gap = selectionGap + HANDLE_CLEARANCE;
  const aboveY = anchor.top - gap - size.height;
  const belowY = anchor.bottom + gap;

  let placement = preferred;
  if (placement === 'above' && box.top + aboveY < EDGE_MARGIN) placement = 'below';
  else if (placement === 'below' && box.top + belowY + size.height > window.innerHeight - EDGE_MARGIN)
    placement = 'above';

  const minX = Math.max(EDGE_MARGIN, EDGE_MARGIN - box.left);
  const maxX = Math.min(box.width, window.innerWidth - box.left) - EDGE_MARGIN - size.width;
  const x = Math.min(Math.max((anchor.left + anchor.right) / 2 - size.width / 2, minX), Math.max(minX, maxX));

  return { placement, x, y: placement === 'above' ? aboveY : belowY };
}
