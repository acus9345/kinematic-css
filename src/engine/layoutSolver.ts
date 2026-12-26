import {
  ComputedStyleSnapshot,
  CssPatchSuggestion,
  EdgeInsets,
  FlexDirection,
  RawDomNode
} from '../types/physics';

interface ParsedElement {
  id: string;
  tagName: string;
  attrId: string;
  classes: string[];
  inlineStyle: StyleDeclarations;
  text: string;
  parentId: string | null;
  childIds: string[];
}

interface CssRule {
  selector: string;
  declarations: StyleDeclarations;
  specificity: number;
}

/** Declarations of one rule or style attribute; `!important` ones are kept apart for the cascade. */
interface StyleDeclarations {
  normal: Record<string, string>;
  important: Record<string, string>;
}

export interface SolveHtmlOptions {
  viewportWidth?: number;
  viewportHeight?: number;
  devicePixelRatio?: number;
  hasVerticalScrollbar?: boolean;
}

const INTERACTIVE_TAGS = new Set(['button', 'a', 'input', 'select', 'textarea', 'summary']);

/**
 * Parses an HTML document (including <style> blocks and inline style attributes)
 * and executes a deterministic 2D Box + Flexbox (W3C §9.7) + Grid constraint solver
 * to produce `RawDomNode[]` with solved bounding boxes and intrinsic sizes.
 */
export function solveHtmlLayout(
  html: string,
  options: SolveHtmlOptions = {}
): {
  nodes: RawDomNode[];
  viewport: { width: number; height: number; devicePixelRatio: number };
} {
  const viewportWidth = options.viewportWidth ?? 960;
  const viewportHeight = options.viewportHeight ?? 640;
  const devicePixelRatio = options.devicePixelRatio ?? 1;
  const scrollbarWidth = options.hasVerticalScrollbar === false ? 0 : 16;
  const rootClientWidth = viewportWidth - scrollbarWidth;

  const styleRules = extractCssRules(html, viewportWidth, viewportHeight);
  const bodyHtml = extractBodyMarkup(html);
  const parsedElements = parseHtmlTree(bodyHtml);

  const styleMap = new Map<string, ComputedStyleSnapshot>();
  const rawPropsMap = new Map<string, Record<string, string>>();

  for (const el of parsedElements) {
    const matched = computeCascadedProps(el, parsedElements, styleRules);
    rawPropsMap.set(el.id, matched);
    styleMap.set(el.id, toComputedStyleSnapshot(matched, el.tagName));
  }

  const intrinsicMinW = new Map<string, number>();
  const intrinsicPrefW = new Map<string, number>();
  const intrinsicMinH = new Map<string, number>();
  const intrinsicPrefH = new Map<string, number>();

  const elMap = new Map<string, ParsedElement>();
  for (const el of parsedElements) {
    elMap.set(el.id, el);
  }

  for (let i = parsedElements.length - 1; i >= 0; i--) {
    const el = parsedElements[i];
    const st = styleMap.get(el.id)!;
    const hPadBorder = st.padding.left + st.padding.right + st.border.left + st.border.right;
    const vPadBorder = st.padding.top + st.padding.bottom + st.border.top + st.border.bottom;

    const cleanText = el.text.replace(/\s+/g, ' ').trim();
    const charWidth = 7.8;
    const textPrefWidth = cleanText.length * charWidth;
    const words = cleanText ? cleanText.split(' ') : [];
    const longestWordChars = words.reduce((m, w) => Math.max(m, w.length), 0);
    const textMinWidth =
      st.whiteSpace === 'nowrap'
        ? textPrefWidth
        : Math.max(longestWordChars * charWidth, cleanText.length > 0 ? 36 : 0);

    let childMinW = 0;
    let childPrefW = 0;
    let childMinH = 0;
    let childPrefH = 0;

    const isFlex = st.display === 'flex' || st.display === 'inline-flex';
    const isRow = st.flexDirection === 'row' || st.flexDirection === 'row-reverse';

    for (const cid of el.childIds) {
      const cMinW = intrinsicMinW.get(cid) ?? 0;
      const cPrefW = intrinsicPrefW.get(cid) ?? 0;
      const cMinH = intrinsicMinH.get(cid) ?? 0;
      const cPrefH = intrinsicPrefH.get(cid) ?? 0;
      const cSt = styleMap.get(cid)!;
      if (cSt.position === 'absolute' || cSt.position === 'fixed' || cSt.display === 'none') {
        continue;
      }
      if (isFlex && isRow) {
        const cEffMin = hasZeroAutoMinimum(cSt) ? 0 : cMinW;
        childMinW += cEffMin;
        childPrefW += cPrefW;
        childMinH = Math.max(childMinH, cMinH);
        childPrefH = Math.max(childPrefH, cPrefH);
      } else {
        childMinW = Math.max(childMinW, cMinW);
        childPrefW = Math.max(childPrefW, cPrefW);
        childMinH += cMinH;
        childPrefH += cPrefH;
      }
    }

    const gapCount = Math.max(0, el.childIds.length - 1);
    const rowGapPx = st.columnGap || st.gap || 0;
    if (isFlex && isRow && gapCount > 0) {
      childMinW += gapCount * rowGapPx;
      childPrefW += gapCount * rowGapPx;
    }

    const explicitW = parsePixelLength(st.width);
    const explicitMinW = parsePixelLength(st.minWidth);
    const explicitH = parsePixelLength(st.height);

    const baseMinW = Math.max(textMinWidth, childMinW) + hPadBorder;
    const basePrefW =
      explicitW !== null
        ? explicitW
        : Math.max(textPrefWidth, childPrefW) + hPadBorder;

    const finalMinW =
      st.minWidth === '0' || st.minWidth === '0px'
        ? 0
        : explicitMinW !== null
        ? explicitMinW
        : explicitW !== null
        ? explicitW
        : baseMinW;

    const textLines = cleanText.length > 0 ? 1 : 0;
    const baseH = Math.max(textLines * 22, childPrefH, 24) + vPadBorder;

    intrinsicMinW.set(el.id, Number(Math.max(finalMinW, st.minWidth === '0' || st.minWidth === '0px' ? 0 : baseMinW).toFixed(2)));
    intrinsicPrefW.set(el.id, Number(Math.max(basePrefW, finalMinW).toFixed(2)));
    intrinsicMinH.set(el.id, Number((explicitH ?? Math.max(childMinH + vPadBorder, 24)).toFixed(2)));
    intrinsicPrefH.set(el.id, Number((explicitH ?? baseH).toFixed(2)));
  }

  const rectMap = new Map<string, { x: number; y: number; width: number; height: number }>();

  function layoutSubtree(
    el: ParsedElement,
    availX: number,
    availY: number,
    availW: number
  ): { width: number; height: number } {
    const st = styleMap.get(el.id)!;
    const hMargin = st.margin.left + st.margin.right;
    const hPadBorder = st.padding.left + st.padding.right + st.border.left + st.border.right;
    const vPadBorder = st.padding.top + st.padding.bottom + st.border.top + st.border.bottom;

    const boxX = availX + st.margin.left;
    const boxY = availY + st.margin.top;
    let solvedW =
      rectMap.get(el.id)?.width ??
      resolveBoxWidth(st, availW - hMargin, viewportWidth, intrinsicPrefW.get(el.id) ?? 100);
    let solvedH = parsePixelLength(st.height) ?? (intrinsicPrefH.get(el.id) ?? 32);

    const minW = parsePixelLength(st.minWidth);
    const maxW = resolveMaxBound(st.maxWidth, availW - hMargin, viewportWidth);
    if (maxW !== null && solvedW > maxW) {
      solvedW = maxW;
    }
    if (minW !== null && solvedW < minW) {
      solvedW = minW;
    }

    const contentX = boxX + st.border.left + st.padding.left;
    const contentY = boxY + st.border.top + st.padding.top;
    const contentW = Math.max(0, solvedW - hPadBorder);

    const flowChildren = el.childIds
      .map((cid) => elMap.get(cid)!)
      .filter((c) => {
        const cst = styleMap.get(c.id)!;
        return cst.display !== 'none' && cst.position !== 'absolute' && cst.position !== 'fixed';
      });

    const absChildren = el.childIds
      .map((cid) => elMap.get(cid)!)
      .filter((c) => {
        const cst = styleMap.get(c.id)!;
        return cst.display !== 'none' && (cst.position === 'absolute' || cst.position === 'fixed');
      });

    const display = st.display.toLowerCase();

    if ((display === 'flex' || display === 'inline-flex') && flowChildren.length > 0) {
      const isRow = st.flexDirection === 'row' || st.flexDirection === 'row-reverse';
      const gap = isRow ? st.columnGap || st.gap || 0 : st.rowGap || st.gap || 0;
      // Item margins take main-axis space that flexing cannot use, just like gaps.
      const totalGaps =
        Math.max(0, flowChildren.length - 1) * gap +
        flowChildren.reduce((acc, child) => {
          const { margin } = styleMap.get(child.id)!;
          return acc + margin.left + margin.right;
        }, 0);

      if (isRow) {
        // W3C CSS Flexible Box Layout §9.7 Resolving Flexible Lengths:
        // 1. Determine the flex base size and hypothetical main size (clamped by min/max) of each item.
        const itemSpecs = flowChildren.map((child) => {
          const cst = styleMap.get(child.id)!;
          const prefW = intrinsicPrefW.get(child.id) ?? 80;
          const rawMinW = intrinsicMinW.get(child.id) ?? 40;
          const basis = resolveFlexItemBasis(cst.flexBasis, cst.width, prefW, contentW);
          const explicitMin = parsePixelLength(cst.minWidth);
          const minLock =
            hasZeroAutoMinimum(cst)
              ? 0
              : explicitMin !== null
              ? explicitMin
              : rawMinW;
          const maxLock = resolveMaxBound(cst.maxWidth, contentW, viewportWidth) ?? Infinity;
          const hypothetical = Math.min(maxLock, Math.max(minLock, basis));

          return {
            child,
            cst,
            basis,
            hypothetical,
            minLock,
            maxLock,
            grow: Math.max(0, cst.flexGrow),
            shrink: Math.max(0, cst.flexShrink),
            frozen: false,
            solved: hypothetical
          };
        });

        const sumHypothetical = itemSpecs.reduce((acc, it) => acc + it.hypothetical, 0);
        const usingFlexGrow = sumHypothetical + totalGaps <= contentW;

        // Freeze items that cannot flex in the active direction or violate min/max at basis
        for (const it of itemSpecs) {
          const factor = usingFlexGrow ? it.grow : it.shrink;
          if (
            factor === 0 ||
            (usingFlexGrow && it.basis > it.hypothetical) ||
            (!usingFlexGrow && it.basis < it.hypothetical)
          ) {
            it.frozen = true;
            it.solved = it.hypothetical;
          } else {
            it.solved = it.basis;
          }
        }

        // Iterative W3C §9.7 loop to resolve remaining free space & min/max violations
        for (let iter = 0; iter < 5; iter++) {
          const unfrozen = itemSpecs.filter((it) => !it.frozen);
          if (unfrozen.length === 0) break;

          const usedSpace =
            itemSpecs.reduce((acc, it) => acc + (it.frozen ? it.solved : it.basis), 0) +
            totalGaps;
          const remainingFreeSpace = contentW - usedSpace;

          if (usingFlexGrow) {
            const sumGrow = unfrozen.reduce((acc, it) => acc + it.grow, 0);
            if (sumGrow > 0 && remainingFreeSpace > 0) {
              for (const it of unfrozen) {
                it.solved = it.basis + (remainingFreeSpace * it.grow) / sumGrow;
              }
            }
          } else {
            const sumScaledShrink = unfrozen.reduce(
              (acc, it) => acc + it.shrink * Math.max(it.basis, 1),
              0
            );
            if (sumScaledShrink > 0 && remainingFreeSpace < 0) {
              for (const it of unfrozen) {
                const scaledFactor = (it.shrink * Math.max(it.basis, 1)) / sumScaledShrink;
                it.solved = it.basis - Math.abs(remainingFreeSpace) * scaledFactor;
              }
            }
          }

          let anyClamped = false;
          for (const it of unfrozen) {
            if (it.solved < it.minLock) {
              it.solved = it.minLock;
              it.frozen = true;
              anyClamped = true;
            } else if (it.solved > it.maxLock) {
              it.solved = it.maxLock;
              it.frozen = true;
              anyClamped = true;
            }
          }
          if (!anyClamped) {
            for (const it of unfrozen) {
              it.frozen = true;
            }
            break;
          }
        }

        let cursorX = contentX;
        let maxChildH = 0;
        for (const it of itemSpecs) {
          rectMap.set(it.child.id, {
            x: cursorX + it.cst.margin.left,
            y: contentY + it.cst.margin.top,
            width: Number(it.solved.toFixed(3)),
            height: intrinsicPrefH.get(it.child.id) ?? 32
          });
          const childDim = layoutSubtree(
            it.child,
            cursorX,
            contentY,
            it.solved + it.cst.margin.left + it.cst.margin.right
          );
          cursorX += it.solved + it.cst.margin.left + it.cst.margin.right + gap;
          maxChildH = Math.max(
            maxChildH,
            childDim.height + it.cst.margin.top + it.cst.margin.bottom
          );
        }

        if (parsePixelLength(st.height) === null) {
          solvedH = Math.max(solvedH, maxChildH + vPadBorder);
        }
      } else {
        let cursorY = contentY;
        for (const child of flowChildren) {
          const childDim = layoutSubtree(child, contentX, cursorY, contentW);
          const cst = styleMap.get(child.id)!;
          cursorY += childDim.height + cst.margin.top + cst.margin.bottom + gap;
        }
        if (parsePixelLength(st.height) === null) {
          solvedH = Math.max(solvedH, cursorY - contentY + vPadBorder);
        }
      }
    } else if ((display === 'grid' || display === 'inline-grid') && flowChildren.length > 0) {
      const colGap = st.columnGap || st.gap || 0;
      const rowGap = st.rowGap || st.gap || 0;
      const trackDefs = parseGridTracks(st.gridTemplateColumns, flowChildren.length);
      const colCount = Math.max(1, trackDefs.length);
      const totalColGaps = Math.max(0, colCount - 1) * colGap;
      const availForTracks = Math.max(0, contentW - totalColGaps);

      let fixedSum = 0;
      let frSum = 0;
      for (const td of trackDefs) {
        if (td.unit === 'px') fixedSum += td.value;
        else if (td.unit === '%') fixedSum += (td.value / 100) * contentW;
        else if (td.unit === 'fr') frSum += td.value;
      }
      const leftover = Math.max(0, availForTracks - fixedSum);

      const trackWidths = trackDefs.map((td, colIdx) => {
        let baseTrackW = 0;
        if (td.unit === 'px') baseTrackW = td.value;
        else if (td.unit === '%') baseTrackW = (td.value / 100) * contentW;
        else if (td.unit === 'fr')
          baseTrackW = frSum > 0 ? (leftover * td.value) / frSum : leftover;
        else baseTrackW = availForTracks / colCount;

        let colIntrinsicMin = 0;
        for (let i = colIdx; i < flowChildren.length; i += colCount) {
          const ch = flowChildren[i];
          const cst = styleMap.get(ch.id)!;
          const chMinLock =
            hasZeroAutoMinimum(cst)
              ? 0
              : intrinsicMinW.get(ch.id) ?? 0;
          if (td.unit === 'fr' && !td.isMinMaxZero && chMinLock > colIntrinsicMin) {
            colIntrinsicMin = chMinLock;
          }
        }
        return Math.max(baseTrackW, colIntrinsicMin);
      });

      let cursorY = contentY;
      for (let rowStart = 0; rowStart < flowChildren.length; rowStart += colCount) {
        let cursorX = contentX;
        let rowMaxH = 0;
        for (let colIdx = 0; colIdx < colCount; colIdx++) {
          const idx = rowStart + colIdx;
          if (idx >= flowChildren.length) break;
          const child = flowChildren[idx];
          const cst = styleMap.get(child.id)!;
          const trackW = trackWidths[colIdx];
          const maxLock = resolveMaxBound(cst.maxWidth, trackW, viewportWidth) ?? Infinity;
          const itemW = Math.min(trackW, maxLock);

          rectMap.set(child.id, {
            x: Number((cursorX + cst.margin.left).toFixed(3)),
            y: Number((cursorY + cst.margin.top).toFixed(3)),
            width: Number(itemW.toFixed(3)),
            height: intrinsicPrefH.get(child.id) ?? 36
          });
          const childDim = layoutSubtree(child, cursorX, cursorY, itemW);
          cursorX += trackW + colGap;
          rowMaxH = Math.max(
            rowMaxH,
            childDim.height + cst.margin.top + cst.margin.bottom
          );
        }
        cursorY += rowMaxH + rowGap;
      }

      if (parsePixelLength(st.height) === null) {
        solvedH = Math.max(solvedH, cursorY - contentY - rowGap + vPadBorder);
      }
    } else {
      let cursorY = contentY;
      for (const child of flowChildren) {
        const cst = styleMap.get(child.id)!;
        const childDim = layoutSubtree(child, contentX, cursorY, contentW);
        cursorY += childDim.height + cst.margin.top + cst.margin.bottom;
      }
      if (flowChildren.length > 0 && parsePixelLength(st.height) === null) {
        solvedH = Math.max(solvedH, cursorY - contentY + vPadBorder);
      }
    }

    for (const absChild of absChildren) {
      const rawProps = rawPropsMap.get(absChild.id) || {};
      const topOffset = parsePixelLength(rawProps['top'] || '0') ?? 0;
      const leftOffset = parsePixelLength(rawProps['left'] || '0') ?? 0;
      const absW =
        parsePixelLength(styleMap.get(absChild.id)!.width) ??
        intrinsicPrefW.get(absChild.id) ??
        180;
      const absH =
        parsePixelLength(styleMap.get(absChild.id)!.height) ??
        intrinsicPrefH.get(absChild.id) ??
        48;
      rectMap.set(absChild.id, {
        x: boxX + leftOffset,
        y: boxY + topOffset,
        width: absW,
        height: absH
      });
      layoutSubtree(absChild, boxX + leftOffset, boxY + topOffset, absW);
    }

    rectMap.set(el.id, {
      x: Number(boxX.toFixed(3)),
      y: Number(boxY.toFixed(3)),
      width: Number(solvedW.toFixed(3)),
      height: Number(solvedH.toFixed(3))
    });

    return { width: solvedW, height: solvedH };
  }

  const roots = parsedElements.filter((e) => e.parentId === null);
  let rootY = 0;
  for (const root of roots) {
    const dim = layoutSubtree(root, 0, rootY, rootClientWidth);
    rootY += dim.height;
  }

  const nodes: RawDomNode[] = parsedElements.map((el) => {
    const st = styleMap.get(el.id)!;
    const r = rectMap.get(el.id) ?? { x: 0, y: 0, width: rootClientWidth, height: 40 };
    const hBorder = st.border.left + st.border.right;
    const vBorder = st.border.top + st.border.bottom;

    let maxDescRight = r.x + r.width;
    let maxDescBottom = r.y + r.height;
    for (const cid of el.childIds) {
      const cr = rectMap.get(cid);
      if (cr) {
        maxDescRight = Math.max(maxDescRight, cr.x + cr.width);
        maxDescBottom = Math.max(maxDescBottom, cr.y + cr.height);
      }
    }

    // Preserve intrinsic un-clamped minimum width for telemetry even after min-width: 0 patch is applied
    const cleanText = el.text.replace(/\s+/g, ' ').trim();
    const rawUnclampedMin =
      st.whiteSpace === 'nowrap'
        ? Number((cleanText.length * 7.8).toFixed(2))
        : intrinsicMinW.get(el.id) ?? r.width;

    return {
      id: el.id,
      tagName: el.tagName,
      selector: formatSelector(el),
      parentId: el.parentId,
      childIds: [...el.childIds],
      textLength: cleanText.length,
      isInteractive:
        INTERACTIVE_TAGS.has(el.tagName) ||
        el.classes.some((c) => /btn|button|action|cta|trigger|link/i.test(c)),
      intrinsicMinWidth: rawUnclampedMin,
      intrinsicMinHeight: intrinsicMinH.get(el.id) ?? r.height,
      intrinsicPreferredWidth: intrinsicPrefW.get(el.id) ?? r.width,
      intrinsicPreferredHeight: intrinsicPrefH.get(el.id) ?? r.height,
      scrollWidth: Number(Math.max(r.width - hBorder, maxDescRight - r.x).toFixed(2)),
      scrollHeight: Number(Math.max(r.height - vBorder, maxDescBottom - r.y).toFixed(2)),
      clientWidth: Number(Math.max(0, r.width - hBorder).toFixed(2)),
      clientHeight: Number(Math.max(0, r.height - vBorder).toFixed(2)),
      rect: r,
      style: st
    };
  });

  return {
    nodes,
    viewport: {
      width: viewportWidth,
      height: viewportHeight,
      devicePixelRatio
    }
  };
}

/**
 * Applies a synthesized CSS patch directly to an HTML/CSS string by injecting an override rule
 * at the end of the <style> block (or creating one), allowing live re-evaluation of the solver.
 */
export function applyCssPatchToHtml(html: string, patch: CssPatchSuggestion): string {
  const declLines = Object.entries(patch.declarationsToAdd)
    .map(([prop, val]) => `  ${prop}: ${val};`)
    .join('\n');
  const ruleBlock = `\n/* [kinematic-css patch: ${patch.anomalyId}] */\n${patch.targetSelector} {\n${declLines}\n}\n`;

  if (/<\/style>/i.test(html)) {
    return html.replace(/<\/style>/i, () => `${ruleBlock}</style>`);
  }
  return `<style>${ruleBlock}</style>\n${html}`;
}

/** A flex or grid item may shrink to 0 with min-width:0, or with min-width:auto when it clips or scrolls. */
function hasZeroAutoMinimum(st: ComputedStyleSnapshot): boolean {
  return (
    st.minWidth === '0' ||
    st.minWidth === '0px' ||
    (st.minWidth === 'auto' && isScrollContainer(st.overflowX))
  );
}

export function isScrollContainer(overflow: string): boolean {
  return overflow === 'hidden' || overflow === 'auto' || overflow === 'scroll';
}

function resolveBoxWidth(
  st: ComputedStyleSnapshot,
  availContentW: number,
  viewportW: number,
  intrinsicPref: number
): number {
  const wRaw = (st.width || 'auto').trim().toLowerCase();
  const hPadBorder = st.padding.left + st.padding.right + st.border.left + st.border.right;

  if (wRaw === '100vw') {
    return st.boxSizing === 'content-box' ? viewportW + hPadBorder : viewportW;
  }
  if (wRaw.endsWith('vw')) {
    const vw = (parseFloat(wRaw) / 100) * viewportW;
    return st.boxSizing === 'content-box' ? vw + hPadBorder : vw;
  }
  if (wRaw.endsWith('px')) {
    const px = parseFloat(wRaw);
    return st.boxSizing === 'content-box' ? px + hPadBorder : px;
  }
  if (wRaw.endsWith('%')) {
    const pctW = (parseFloat(wRaw) / 100) * availContentW;
    return st.boxSizing === 'content-box' ? pctW + hPadBorder : pctW;
  }
  if (st.display === 'inline' || st.display === 'inline-block' || st.display === 'inline-flex') {
    return intrinsicPref;
  }
  if (st.whiteSpace === 'nowrap' && intrinsicPref > availContentW) {
    return intrinsicPref;
  }
  return Math.max(0, availContentW);
}

function resolveMaxBound(
  maxRaw: string,
  availW: number,
  viewportW: number
): number | null {
  const norm = (maxRaw || 'none').trim().toLowerCase();
  if (!norm || norm === 'none') return null;
  if (norm.endsWith('px')) return parseFloat(norm);
  if (norm.endsWith('%')) return (parseFloat(norm) / 100) * availW;
  if (norm.endsWith('vw')) return (parseFloat(norm) / 100) * viewportW;
  return null;
}

function resolveFlexItemBasis(
  basisRaw: string,
  widthRaw: string,
  prefW: number,
  parentW: number
): number {
  const b = (basisRaw || 'auto').trim().toLowerCase();
  if (b.endsWith('px')) return parseFloat(b);
  if (b.endsWith('%')) return (parseFloat(b) / 100) * parentW;
  if (b === '0' || b === '0px') return 0;

  const w = (widthRaw || 'auto').trim().toLowerCase();
  if (w.endsWith('px')) return parseFloat(w);
  if (w.endsWith('%')) return (parseFloat(w) / 100) * parentW;
  return prefW;
}

function parseGridTracks(
  templateRaw: string,
  childCount: number
): Array<{ value: number; unit: 'px' | '%' | 'fr' | 'auto'; isMinMaxZero: boolean }> {
  const norm = (templateRaw || '').trim();
  if (!norm || norm === 'none') {
    return [{ value: 1, unit: 'fr', isMinMaxZero: false }];
  }

  // The track part may hold one nested function, as in repeat(3, minmax(0, 1fr))
  const expanded = norm.replace(/repeat\(\s*(\d+)\s*,\s*((?:[^()]|\([^()]*\))+)\)/gi, (_, countStr, trackPart) => {
    const count = Math.min(12, Math.max(1, parseInt(countStr, 10)));
    return Array(count).fill(trackPart.trim()).join(' ');
  });

  const tokens: string[] = [];
  let current = '';
  let depth = 0;
  for (const ch of expanded) {
    if (ch === '(') depth++;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (/\s/.test(ch) && depth === 0) {
      if (current.trim()) tokens.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) tokens.push(current.trim());

  if (tokens.length === 0) {
    return Array(Math.max(1, childCount)).fill({ value: 1, unit: 'fr', isMinMaxZero: false });
  }

  return tokens.map((tok) => {
    const lower = tok.toLowerCase();
    if (lower.startsWith('minmax(')) {
      const inner = lower
        .slice(7, -1)
        .split(',')
        .map((s) => s.trim());
      const minPart = inner[0] || 'auto';
      const maxPart = inner[1] || '1fr';
      const isZero = minPart === '0' || minPart === '0px';
      if (maxPart.endsWith('fr')) {
        return { value: parseFloat(maxPart) || 1, unit: 'fr', isMinMaxZero: isZero };
      }
      if (maxPart.endsWith('px')) {
        return { value: parseFloat(maxPart) || 100, unit: 'px', isMinMaxZero: isZero };
      }
      return { value: 1, unit: 'fr', isMinMaxZero: isZero };
    }
    if (lower.endsWith('fr')) {
      return { value: parseFloat(lower) || 1, unit: 'fr', isMinMaxZero: false };
    }
    if (lower.endsWith('px')) {
      return { value: parseFloat(lower) || 0, unit: 'px', isMinMaxZero: true };
    }
    if (lower.endsWith('%')) {
      return { value: parseFloat(lower) || 0, unit: '%', isMinMaxZero: true };
    }
    return { value: 1, unit: 'auto', isMinMaxZero: false };
  });
}

function extractCssRules(html: string, viewportWidth: number, viewportHeight: number): CssRule[] {
  const rules: CssRule[] = [];
  const styleBlocks = html.match(/<style[^>]*>([\s\S]*?)<\/style>/gi) || [];

  for (const block of styleBlocks) {
    const cssText = block
      .replace(/<style[^>]*>/i, '')
      .replace(/<\/style>/i, '')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    collectCssRules(cssText, viewportWidth, viewportHeight, rules);
  }
  return rules;
}

function collectCssRules(
  cssText: string,
  viewportWidth: number,
  viewportHeight: number,
  rules: CssRule[]
): void {
  let pos = 0;
  while (pos < cssText.length) {
    const open = cssText.indexOf('{', pos);
    if (open === -1) return;
    let close = open + 1;
    for (let depth = 1; close < cssText.length && depth > 0; close++) {
      if (cssText[close] === '{') depth++;
      else if (cssText[close] === '}') depth--;
    }
    // Statements without a block (@import ...;) may come before the selector.
    const prelude = cssText.slice(pos, open).split(';').pop()!.trim();
    const body = cssText.slice(open + 1, close - 1);
    pos = close;

    if (prelude.startsWith('@')) {
      const media = prelude.match(/^@media\b([\s\S]*)/i);
      if (media ? mediaQueryMatches(media[1], viewportWidth, viewportHeight) : /^@(supports|layer)\b/i.test(prelude)) {
        collectCssRules(body, viewportWidth, viewportHeight, rules);
      }
      continue;
    }

    // Nested rules are not supported: drop them so their declarations don't land on the parent.
    const decls = parseStyleDeclarations(body.replace(/[^;{}]*\{[^{}]*\}/g, ''));
    for (const sel of prelude
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)) {
      rules.push({
        selector: sel,
        declarations: decls,
        specificity: computeSpecificity(sel)
      });
    }
  }
}

/** Evaluates media types and min/max width and height. Features it does not know count as not matching. */
function mediaQueryMatches(query: string, viewportWidth: number, viewportHeight: number): boolean {
  return query.split(',').some((alternative) =>
    alternative
      .trim()
      .toLowerCase()
      .split(/\s+and\s+/)
      .every((part) => {
        if (/^(only\s+)?(screen|all)$/.test(part)) return true;
        // (min-width: 600px) and (width >= 600px)
        const feature =
          part.match(/^\(\s*(min|max)-(width|height)\s*:\s*(\d*\.?\d+)(px|r?em)\s*\)$/) ??
          part.match(/^\(\s*(?=(?:width|height)\s*([<>]=?))(width|height)\s*[<>]=?\s*(\d*\.?\d+)(px|r?em)\s*\)$/);
        if (!feature) return false;
        const limit = parseFloat(feature[3]) * (feature[4] === 'px' ? 1 : 16);
        const actual = feature[2] === 'width' ? viewportWidth : viewportHeight;
        if (actual === limit) return !/^[<>]$/.test(feature[1]);
        return feature[1] === 'min' || feature[1][0] === '>' ? actual > limit : actual < limit;
      })
  );
}

function extractBodyMarkup(html: string): string {
  const withoutStyles = html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!doctype[^>]*>/i, '');
  const bodyMatch = withoutStyles.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  return (bodyMatch ? bodyMatch[1] : withoutStyles).trim();
}

function parseHtmlTree(markup: string): ParsedElement[] {
  const elements: ParsedElement[] = [];
  const stack: ParsedElement[] = [];
  const voidTags = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'
  ]);

  const rootEl: ParsedElement = {
    id: 'node-0',
    tagName: 'body',
    attrId: 'root-viewport',
    classes: ['viewport-root'],
    inlineStyle: { normal: { margin: '0px', padding: '0px', width: '100%' }, important: {} },
    text: '',
    parentId: null,
    childIds: []
  };
  elements.push(rootEl);
  stack.push(rootEl);

  const tokenRegex = /<\/?([a-zA-Z0-9-]+)((?:"[^"]*"|'[^']*'|[^'">])*)>|([^<]+)/g;
  let match: RegExpExecArray | null;
  let seq = 1;

  while ((match = tokenRegex.exec(markup)) !== null) {
    const fullToken = match[0];
    const tag = match[1]?.toLowerCase();
    const attrStr = match[2] || '';
    const textChunk = match[3];

    if (textChunk !== undefined) {
      const trimmed = textChunk.replace(/\s+/g, ' ').trim();
      if (trimmed && stack.length > 0) {
        stack[stack.length - 1].text +=
          (stack[stack.length - 1].text ? ' ' : '') + trimmed;
      }
      continue;
    }

    if (fullToken.startsWith('</')) {
      // Close up to the matching open tag, so <li> or <p> without an end tag stay inside their
      // parent, and ignore an end tag that matches nothing.
      let openIdx = stack.length - 1;
      while (openIdx > 0 && stack[openIdx].tagName !== tag) openIdx--;
      if (openIdx > 0) stack.length = openIdx;
      continue;
    }

    const attrs = parseAttributes(attrStr);

    const parent = stack[stack.length - 1] || null;
    const nodeId = `node-${seq++}`;
    const el: ParsedElement = {
      id: nodeId,
      tagName: tag,
      attrId: (attrs['id'] ?? '').trim(),
      classes: (attrs['class'] ?? '').trim().split(/\s+/).filter(Boolean),
      inlineStyle: parseStyleDeclarations(attrs['style'] ?? ''),
      text: '',
      parentId: parent ? parent.id : null,
      childIds: []
    };

    if (parent) {
      parent.childIds.push(nodeId);
    }
    elements.push(el);

    const isSelfClosing = fullToken.endsWith('/>') || voidTags.has(tag);
    if (!isSelfClosing) {
      stack.push(el);
    }
  }

  return elements;
}

function parseAttributes(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  const attrRegex = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = attrRegex.exec(raw)) !== null) {
    const name = m[1].toLowerCase();
    if (!(name in out)) out[name] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return out;
}

function parseStyleDeclarations(raw: string): StyleDeclarations {
  const out: StyleDeclarations = { normal: {}, important: {} };
  for (const part of raw.split(';')) {
    const colonIdx = part.indexOf(':');
    if (colonIdx === -1) continue;
    const prop = part.slice(0, colonIdx).trim().toLowerCase();
    const rawVal = part.slice(colonIdx + 1);
    const val = rawVal
      .replace(/!\s*important/gi, '')
      // The solver works in pixels: resolve font-relative lengths at the default 16px font size.
      .replace(/(^|[\s(,])(-?\d*\.?\d+)r?em(?![\w%-])/gi, (_, lead, n) => `${lead}${Number(n) * 16}px`)
      .trim();
    if (prop && val) {
      (/!\s*important/i.test(rawVal) ? out.important : out.normal)[prop] = val;
    }
  }
  return out;
}

const CSS_IDENT = '(?:[\\w\\u0080-\\uffff-]|\\\\.)+';

function computeSpecificity(selector: string): number {
  const count = (pattern: string): number => (selector.match(new RegExp(pattern, 'g')) || []).length;
  return (
    count(`#${CSS_IDENT}`) * 100 +
    count(`\\.${CSS_IDENT}`) * 10 +
    count(`(?:^|[\\s>+~])[a-zA-Z]`)
  );
}

/**
 * Matches one compound selector (tag, id and classes). Pseudo-classes, pseudo-elements and attribute
 * selectors match nothing: a static analysis has no hover state, and ::before is not the element itself.
 */
function matchesSingleSelector(el: ParsedElement, singleSel: string): boolean {
  if (singleSel === '*') return true;
  const compound = new RegExp(`^(\\*|[a-zA-Z][\\w-]*)?((?:[.#]${CSS_IDENT})*)$`).exec(singleSel);
  if (!compound || !singleSel) return false;
  if (compound[1] && compound[1] !== '*' && el.tagName !== compound[1].toLowerCase()) return false;
  return (compound[2].match(new RegExp(`[.#]${CSS_IDENT}`, 'g')) || []).every((part) => {
    const name = part
      .slice(1)
      .replace(/\\3(\d) /g, '$1')
      .replace(/\\(.)/g, '$1');
    return part[0] === '#' ? el.attrId === name : el.classes.includes(name);
  });
}

function matchesSelectorChain(
  el: ParsedElement,
  allElements: ParsedElement[],
  selector: string
): boolean {
  // ["nav", ">", "ul", " ", "li"]: compounds with the combinator between them
  const parts = selector
    .trim()
    .replace(/\\3\d /g, (escape) => escape.replace(' ', '\u0000'))
    .replace(/\s*([>+~])\s*/g, '$1')
    .split(/([>+~]|\s+)/)
    .map((part) => part.replace(/\u0000/g, ' '));
  const elMap = new Map(allElements.map((item) => [item.id, item]));

  const matchFrom = (current: ParsedElement, idx: number): boolean => {
    if (!matchesSingleSelector(current, parts[idx])) return false;
    if (idx === 0) return true;
    const parent = current.parentId ? elMap.get(current.parentId) : undefined;
    if (!parent) return false;
    const combinator = parts[idx - 1];
    if (combinator === '>') return matchFrom(parent, idx - 2);
    if (combinator === '+' || combinator === '~') {
      const before = parent.childIds.slice(0, parent.childIds.indexOf(current.id));
      return (combinator === '+' ? before.slice(-1) : before).some((id) => matchFrom(elMap.get(id)!, idx - 2));
    }
    for (let ancestor: ParsedElement | undefined = parent; ancestor; ) {
      if (matchFrom(ancestor, idx - 2)) return true;
      ancestor = ancestor.parentId ? elMap.get(ancestor.parentId) : undefined;
    }
    return false;
  };
  return matchFrom(el, parts.length - 1);
}

function computeCascadedProps(
  el: ParsedElement,
  allElements: ParsedElement[],
  rules: CssRule[]
): Record<string, string> {
  const matched = rules
    .map((rule, idx) => ({ rule, idx }))
    .filter(({ rule }) => matchesSelectorChain(el, allElements, rule.selector))
    .sort((a, b) => a.rule.specificity - b.rule.specificity || a.idx - b.idx);

  const merged: Record<string, string> = {};
  const layers = [...matched.map(({ rule }) => rule.declarations), el.inlineStyle];
  for (const layer of layers) Object.assign(merged, layer.normal);
  for (const layer of layers) Object.assign(merged, layer.important);

  if (merged['flex']) {
    const flexTokens = merged['flex'].trim().split(/\s+/);
    if (flexTokens.length === 1) {
      if (flexTokens[0] === 'none') {
        merged['flex-grow'] = merged['flex-grow'] ?? '0';
        merged['flex-shrink'] = merged['flex-shrink'] ?? '0';
        merged['flex-basis'] = merged['flex-basis'] ?? 'auto';
      } else if (flexTokens[0] === 'auto') {
        merged['flex-grow'] = merged['flex-grow'] ?? '1';
        merged['flex-shrink'] = merged['flex-shrink'] ?? '1';
        merged['flex-basis'] = merged['flex-basis'] ?? 'auto';
      } else if (/^\d+(\.\d+)?$/.test(flexTokens[0])) {
        merged['flex-grow'] = merged['flex-grow'] ?? flexTokens[0];
        merged['flex-shrink'] = merged['flex-shrink'] ?? '1';
        merged['flex-basis'] = merged['flex-basis'] ?? '0px';
      }
    } else if (flexTokens.length >= 2) {
      // <grow> <shrink>? <basis>?: the basis is the token with a unit or keyword, not always the third.
      const factors = flexTokens.filter((t) => /^\d*\.?\d+$/.test(t));
      const basis = flexTokens.length === 3 ? flexTokens[2] : flexTokens.find((t) => !factors.includes(t));
      merged['flex-grow'] = merged['flex-grow'] ?? factors[0] ?? '1';
      merged['flex-shrink'] = merged['flex-shrink'] ?? factors[1] ?? '1';
      merged['flex-basis'] = merged['flex-basis'] ?? basis ?? '0px';
    }
  }

  return merged;
}

function toComputedStyleSnapshot(
  props: Record<string, string>,
  tagName: string
): ComputedStyleSnapshot {
  const defaultDisplay =
    tagName === 'span' || tagName === 'a' || tagName === 'button' ? 'inline-block' : 'block';
  const gapVal = parsePixelLength(props['gap']) ?? 0;

  return {
    display: props['display'] || defaultDisplay,
    position: props['position'] || 'static',
    zIndex: props['z-index'] || 'auto',
    opacity: props['opacity'] !== undefined ? parseFloat(props['opacity']) : 1,
    transform: props['transform'] || 'none',
    filter: props['filter'] || 'none',
    backdropFilter: props['backdrop-filter'] || 'none',
    perspective: props['perspective'] || 'none',
    isolation: props['isolation'] || 'auto',
    willChange: props['will-change'] || 'auto',
    contain: props['contain'] || 'none',
    mixBlendMode: props['mix-blend-mode'] || 'normal',
    clipPath: props['clip-path'] || 'none',
    overflowX: props['overflow-x'] || props['overflow'] || 'visible',
    overflowY: props['overflow-y'] || props['overflow'] || 'visible',
    flexDirection: (props['flex-direction'] as FlexDirection) || 'row',
    flexWrap: props['flex-wrap'] || 'nowrap',
    flexGrow: props['flex-grow'] !== undefined ? parseFloat(props['flex-grow']) : 0,
    flexShrink: props['flex-shrink'] !== undefined ? parseFloat(props['flex-shrink']) : 1,
    flexBasis: props['flex-basis'] || 'auto',
    justifyContent: props['justify-content'] || 'flex-start',
    alignItems: props['align-items'] || 'stretch',
    gap: gapVal,
    rowGap: parsePixelLength(props['row-gap']) ?? gapVal,
    columnGap: parsePixelLength(props['column-gap']) ?? gapVal,
    gridTemplateColumns: props['grid-template-columns'] || 'none',
    gridTemplateRows: props['grid-template-rows'] || 'none',
    width: props['width'] || 'auto',
    height: props['height'] || 'auto',
    minWidth: props['min-width'] || 'auto',
    minHeight: props['min-height'] || 'auto',
    maxWidth: props['max-width'] || 'none',
    maxHeight: props['max-height'] || 'none',
    boxSizing: props['box-sizing'] || 'border-box',
    whiteSpace: props['white-space'] || 'normal',
    margin: parseBoxShorthand(props, 'margin'),
    padding: parseBoxShorthand(props, 'padding'),
    border: parseBorderShorthand(props)
  };
}

function parsePixelLength(val: string | undefined): number | null {
  if (!val) return null;
  const trimmed = val.trim().toLowerCase();
  if (trimmed === '0') return 0;
  if (trimmed.endsWith('px')) {
    const parsed = parseFloat(trimmed);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function parseBoxShorthand(
  props: Record<string, string>,
  prefix: 'margin' | 'padding'
): EdgeInsets {
  const raw = props[prefix];
  let top = 0;
  let right = 0;
  let bottom = 0;
  let left = 0;

  if (raw) {
    const nums = raw
      .trim()
      .split(/\s+/)
      .map((t) => parseFloat(t) || 0);
    if (nums.length === 1) {
      top = right = bottom = left = nums[0];
    } else if (nums.length === 2) {
      top = bottom = nums[0];
      right = left = nums[1];
    } else if (nums.length === 3) {
      top = nums[0];
      right = left = nums[1];
      bottom = nums[2];
    } else if (nums.length >= 4) {
      top = nums[0];
      right = nums[1];
      bottom = nums[2];
      left = nums[3];
    }
  }

  if (props[`${prefix}-top`]) top = parseFloat(props[`${prefix}-top`]) || 0;
  if (props[`${prefix}-right`]) right = parseFloat(props[`${prefix}-right`]) || 0;
  if (props[`${prefix}-bottom`]) bottom = parseFloat(props[`${prefix}-bottom`]) || 0;
  if (props[`${prefix}-left`]) left = parseFloat(props[`${prefix}-left`]) || 0;

  return { top, right, bottom, left };
}

function parseBorderShorthand(props: Record<string, string>): EdgeInsets {
  const b = props['border'] || props['border-width'] || '';
  const match = b.match(/(\d+(?:\.\d+)?)px/);
  const base = match ? parseFloat(match[1]) : 0;
  return { top: base, right: base, bottom: base, left: base };
}

function formatSelector(el: ParsedElement): string {
  let out = el.tagName;
  if (el.attrId) {
    out += `#${escapeCssIdent(el.attrId)}`;
  }
  if (el.classes.length > 0) {
    out += `.${el.classes.slice(0, 2).map(escapeCssIdent).join('.')}`;
  }
  return out;
}

/** Escapes names such as Tailwind's "md:w-1/2", which are not valid in a selector as they are. */
function escapeCssIdent(name: string): string {
  return name
    .replace(/[^\w\u0080-\uffff-]/g, '\\$&')
    .replace(/^(-?)(\d)/, (_, dash, digit) => `${dash}\\3${digit} `);
}
