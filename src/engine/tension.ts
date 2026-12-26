import {
  LayoutAnomaly,
  RawDomNode,
  TensionMetrics,
  ForceVector2D
} from '../types/physics';
import { isScrollContainer } from './layoutSolver';
import { synthesizePatch } from './patches';

/**
 * Parses a CSS length string (e.g. "240px", "auto", "50%", "0") into a numeric pixel estimate
 * given the parent main-axis size and the element's intrinsic preferred size.
 */
export function resolveBasisSizePx(
  basisRaw: string,
  declaredMainSizeRaw: string,
  intrinsicPreferredMain: number,
  parentClientMain: number
): number {
  const normalized = (basisRaw || 'auto').trim().toLowerCase();

  if (normalized.endsWith('px')) {
    const val = parseFloat(normalized);
    if (!Number.isNaN(val) && val >= 0) {
      return val;
    }
  }

  if (normalized.endsWith('%')) {
    const pct = parseFloat(normalized);
    if (!Number.isNaN(pct) && parentClientMain > 0) {
      return (pct / 100) * parentClientMain;
    }
  }

  if (normalized === '0' || normalized === '0%' || normalized === '0px') {
    return 0;
  }

  if (normalized === 'content' || normalized === 'max-content') {
    return intrinsicPreferredMain;
  }

  const declared = (declaredMainSizeRaw || 'auto').trim().toLowerCase();
  if (declared.endsWith('px')) {
    const val = parseFloat(declared);
    if (!Number.isNaN(val) && val >= 0) {
      return val;
    }
  }
  if (declared.endsWith('%')) {
    const pct = parseFloat(declared);
    if (!Number.isNaN(pct) && parentClientMain > 0) {
      return (pct / 100) * parentClientMain;
    }
  }

  return Math.max(intrinsicPreferredMain, 0);
}

/**
 * Computes Hookean spring tension, compressive stress, and flex/grid starvation metrics
 * for every node in the DOM tree.
 */
export function computeTensionMetrics(
  nodes: RawDomNode[]
): {
  metricsByNodeId: Map<string, TensionMetrics>;
  anomalies: LayoutAnomaly[];
} {
  const nodeMap = new Map<string, RawDomNode>();
  for (const n of nodes) {
    nodeMap.set(n.id, n);
  }

  const metricsByNodeId = new Map<string, TensionMetrics>();
  const anomalies: LayoutAnomaly[] = [];

  for (const node of nodes) {
    const parent = node.parentId ? nodeMap.get(node.parentId) ?? null : null;
    if (!parent) {
      metricsByNodeId.set(node.id, createNeutralTension(node.id, null, node.rect.width));
      continue;
    }

    const parentDisplay = parent.style.display.toLowerCase();
    const isParentFlex = parentDisplay === 'flex' || parentDisplay === 'inline-flex';
    const isParentGrid = parentDisplay === 'grid' || parentDisplay === 'inline-grid';

    if (!isParentFlex && !isParentGrid) {
      metricsByNodeId.set(node.id, createNeutralTension(node.id, parent.id, node.rect.width));
      continue;
    }

    if (isParentFlex) {
      const isRow =
        parent.style.flexDirection === 'row' ||
        parent.style.flexDirection === 'row-reverse';
      const axis = isRow ? 'horizontal' : 'vertical';
      const hPadBorder =
        parent.style.padding.left +
        parent.style.padding.right +
        parent.style.border.left +
        parent.style.border.right;
      const vPadBorder =
        parent.style.padding.top +
        parent.style.padding.bottom +
        parent.style.border.top +
        parent.style.border.bottom;
      const parentContentMain = isRow
        ? Math.max(0, parent.rect.width - hPadBorder)
        : Math.max(0, parent.rect.height - vPadBorder);

      const solvedMain = isRow ? node.rect.width : node.rect.height;
      const intrinsicMinMain = isRow ? node.intrinsicMinWidth : node.intrinsicMinHeight;
      const intrinsicPrefMain = isRow ? node.intrinsicPreferredWidth : node.intrinsicPreferredHeight;
      const declaredMain = isRow ? node.style.width : node.style.height;
      const minMainProp = (isRow ? node.style.minWidth : node.style.minHeight).trim().toLowerCase();

      const basisMain = resolveBasisSizePx(
        node.style.flexBasis,
        declaredMain,
        intrinsicPrefMain,
        parentContentMain
      );

      const siblings = parent.childIds
        .map((id) => nodeMap.get(id))
        .filter(
          (s): s is RawDomNode =>
            Boolean(s) &&
            s!.style.display !== 'none' &&
            s!.style.position !== 'absolute' &&
            s!.style.position !== 'fixed'
        );

      const gapSize = isRow
        ? parent.style.columnGap || parent.style.gap || 0
        : parent.style.rowGap || parent.style.gap || 0;
      const totalGaps = Math.max(0, siblings.length - 1) * gapSize;

      let totalDemandMain = 0;
      let totalSolvedMain = 0;
      let totalAbsorbedDelta = 0;
      for (const sib of siblings) {
        const sibPref = isRow ? sib.intrinsicPreferredWidth : sib.intrinsicPreferredHeight;
        const sibMin = isRow ? sib.intrinsicMinWidth : sib.intrinsicMinHeight;
        const sibDecl = isRow ? sib.style.width : sib.style.height;
        const sibSolved = isRow ? sib.rect.width : sib.rect.height;
        const sibBasis = resolveBasisSizePx(sib.style.flexBasis, sibDecl, sibPref, parentContentMain);
        totalDemandMain += Math.max(sibBasis, sibMin);
        totalSolvedMain += sibSolved;
        totalAbsorbedDelta += Math.abs(sibSolved - sibBasis);
      }

      // A zero flex-basis (e.g. `flex: 1`) deliberately hands all space out by flex-grow ratio,
      // so measure strain against that proportional fair share instead of the 0px basis.
      let referenceMain = basisMain;
      if (basisMain < 0.5 && node.style.flexGrow > 0) {
        const totalGrow = siblings.reduce((sum, s) => sum + Math.max(s.style.flexGrow, 0), 0);
        if (totalGrow > 0) {
          referenceMain = Math.max(parentContentMain - totalGaps, 0) * (node.style.flexGrow / totalGrow);
        }
      }
      const rawDisplacement = solvedMain - referenceMain;
      const effectiveBasis = Math.max(referenceMain, 1);
      const strainRatio = Number((rawDisplacement / effectiveBasis).toFixed(4));

      const kGrow = Math.max(node.style.flexGrow, 0.25);
      const kShrink = Math.max(node.style.flexShrink, 0.5);
      const stiffness = rawDisplacement >= 0 ? kGrow : kShrink * 1.35;

      // Detect Flex Starvation:
      // Total sibling demand (or total solved width) + gaps exceeds parent content box,
      // this child has min-width/min-height = 'auto', and its intrinsicMinMain locks it above its fair share
      const containerDeficit = Math.max(
        totalDemandMain + totalGaps - parentContentMain,
        totalSolvedMain + totalGaps - parentContentMain
      );
      const overflowMain = isRow ? node.style.overflowX : node.style.overflowY;
      const hasImplicitMinAuto =
        (minMainProp === 'auto' || minMainProp === '') && !isScrollContainer(overflowMain);
      const isClampedAtIntrinsicMin =
        containerDeficit > 4 &&
        hasImplicitMinAuto &&
        node.style.flexShrink > 0 &&
        intrinsicMinMain > 0 &&
        solvedMain >= intrinsicMinMain - 1 &&
        (intrinsicMinMain > basisMain ||
          solvedMain > parentContentMain * 0.55 ||
          siblings.some((s) => {
            if (s.id === node.id) return false;
            const sSolved = isRow ? s.rect.width : s.rect.height;
            const sPref = isRow ? s.intrinsicPreferredWidth : s.intrinsicPreferredHeight;
            return sPref > 20 && sSolved < sPref * 0.55;
          }));

      const rawStress = Math.min(
        100,
        Math.round(
          Math.abs(strainRatio) * 65 * stiffness + (isClampedAtIntrinsicMin ? 48 : 0)
        )
      );

      const absorptionShare =
        totalAbsorbedDelta > 0.01
          ? Number((Math.abs(rawDisplacement) / totalAbsorbedDelta).toFixed(4))
          : 0;

      const forceNewton = Number(((rawDisplacement / 10) * stiffness).toFixed(2));
      let regime: ForceVector2D['regime'] = 'equilibrium';
      if (isClampedAtIntrinsicMin) {
        regime = 'starved-lock';
      } else if (Math.abs(rawDisplacement) <= 1.5) {
        regime =
          node.style.flexGrow === 0 && node.style.flexShrink === 0
            ? 'rigid-lock'
            : 'equilibrium';
      } else if (rawDisplacement > 1.5) {
        regime = 'tensile';
      } else {
        regime = 'compressive';
      }

      const vector: ForceVector2D = {
        fx: isRow ? forceNewton : 0,
        fy: isRow ? 0 : forceNewton,
        magnitude: Math.abs(forceNewton),
        regime
      };

      const tensionMetric: TensionMetrics = {
        nodeId: node.id,
        parentId: parent.id,
        axis,
        basisMainSize: Number(basisMain.toFixed(2)),
        solvedMainSize: Number(solvedMain.toFixed(2)),
        displacementPx: Number(rawDisplacement.toFixed(2)),
        strainRatio,
        stressScore: rawStress,
        spaceAbsorptionShare: absorptionShare,
        isStarvingSiblings: isClampedAtIntrinsicMin,
        vector
      };
      metricsByNodeId.set(node.id, tensionMetric);

      if (isClampedAtIntrinsicMin) {
        const minPropName = isRow ? 'min-width' : 'min-height';
        const anomalyId = `anom-starve-${node.id}`;
        anomalies.push({
          id: anomalyId,
          code: 'FLEX-STARVE',
          severity: 'critical',
          nodeId: node.id,
          selector: node.selector,
          relatedNodeIds: siblings.filter((s) => s.id !== node.id).map((s) => s.id),
          title: `Flexbox Implicit Minimum Lock (${minPropName}: auto starvation)`,
          mechanicalExplanation:
            `Node "${node.selector}" has an intrinsic minimum content size of ${Math.round(intrinsicMinMain)}px along the ${axis} flex axis. ` +
            `Because "${minPropName}" defaults to "auto" in CSS Flexbox, the solver clamps compression at ${Math.round(solvedMain)}px despite ` +
            `a ${Math.round(containerDeficit)}px container deficit, starving sibling flex items or forcing horizontal bleed.`,
          measuredValue: `${Math.round(solvedMain)}px (locked at min-content ${Math.round(intrinsicMinMain)}px)`,
          thresholdValue: `<= ${Math.round(Math.max(parentContentMain - totalGaps, 0))}px container budget`,
          patch: synthesizePatch('FLEX-STARVE', anomalyId, node, { axis })
        });
      } else if (
        rawDisplacement < -20 &&
        strainRatio <= -0.45 &&
        solvedMain < intrinsicPrefMain * 0.55
      ) {
        const anomalyId = `anom-crush-${node.id}`;
        anomalies.push({
          id: anomalyId,
          code: 'FLEX-CRUSH',
          severity: 'warning',
          nodeId: node.id,
          selector: node.selector,
          relatedNodeIds: [parent.id],
          title: `High Compressive Crush (${Math.round(Math.abs(strainRatio) * 100)}% below basis)`,
          mechanicalExplanation:
            `Node "${node.selector}" is compressed from its ${Math.round(basisMain)}px basis down to ${Math.round(solvedMain)}px ` +
            `(strain ratio ${strainRatio}, compressive force ${Math.abs(forceNewton)} lu) due to competing sibling demand inside "${parent.selector}".`,
          measuredValue: `${Math.round(solvedMain)}px (${Math.round(strainRatio * 100)}% strain)`,
          thresholdValue: `>= ${Math.round(basisMain * 0.6)}px (-40% max strain)`,
          patch: synthesizePatch('FLEX-CRUSH', anomalyId, node, { axis, basisMain })
        });
      } else if (
        rawDisplacement > 160 &&
        strainRatio >= 2.25 &&
        node.style.flexGrow > 0 &&
        siblings.length > 1
      ) {
        const anomalyId = `anom-stretch-${node.id}`;
        anomalies.push({
          id: anomalyId,
          code: 'FLEX-OVERSTRETCH',
          severity: 'info',
          nodeId: node.id,
          selector: node.selector,
          relatedNodeIds: [parent.id],
          title: `Asymmetric Tensile Overstretch (+${Math.round(rawDisplacement)}px elongation)`,
          mechanicalExplanation:
            `Node "${node.selector}" absorbs ${Math.round(absorptionShare * 100)}% of parent free space with flex-grow:${node.style.flexGrow}, ` +
            `stretching ${Math.round(rawDisplacement)}px beyond its ${Math.round(basisMain)}px basis.`,
          measuredValue: `${Math.round(solvedMain)}px (+${Math.round(strainRatio * 100)}% elongation)`,
          thresholdValue: `<= ${Math.round(basisMain * 3)}px`,
          patch: synthesizePatch('FLEX-OVERSTRETCH', anomalyId, node, { axis, basisMain })
        });
      }
      continue;
    }

    // Parent is CSS Grid
    const parentWidth = parent.clientWidth || parent.rect.width;
    const solvedWidth = node.rect.width;
    const basisWidth = Math.max(node.intrinsicPreferredWidth, 1);
    const displacementPx = solvedWidth - basisWidth;
    const strainRatio = Number((displacementPx / basisWidth).toFixed(4));
    const minWidthRaw = node.style.minWidth.trim().toLowerCase();
    const isGridBlowout =
      node.intrinsicMinWidth > parentWidth &&
      (minWidthRaw === 'auto' || minWidthRaw === '') &&
      solvedWidth > parentWidth + 2;

    const stressScore = isGridBlowout
      ? 92
      : Math.min(100, Math.round(Math.abs(strainRatio) * 35));

    const forceX = Number((displacementPx / 12).toFixed(2));
    metricsByNodeId.set(node.id, {
      nodeId: node.id,
      parentId: parent.id,
      axis: 'horizontal',
      basisMainSize: Number(basisWidth.toFixed(2)),
      solvedMainSize: Number(solvedWidth.toFixed(2)),
      displacementPx: Number(displacementPx.toFixed(2)),
      strainRatio,
      stressScore,
      spaceAbsorptionShare: 0,
      isStarvingSiblings: isGridBlowout,
      vector: {
        fx: forceX,
        fy: 0,
        magnitude: Math.abs(forceX),
        regime: isGridBlowout
          ? 'starved-lock'
          : Math.abs(displacementPx) <= 2
          ? 'equilibrium'
          : displacementPx > 0
          ? 'tensile'
          : 'compressive'
      }
    });

    if (isGridBlowout) {
      const anomalyId = `anom-grid-blowout-${node.id}`;
      anomalies.push({
        id: anomalyId,
        code: 'GRID-TRACK-BLOWOUT',
        severity: 'critical',
        nodeId: node.id,
        selector: node.selector,
        relatedNodeIds: [parent.id],
        title: `Grid Track Intrinsic Blowout (1fr / auto minimum expansion)`,
        mechanicalExplanation:
          `Grid item "${node.selector}" has an intrinsic minimum width of ${Math.round(node.intrinsicMinWidth)}px inside grid "${parent.selector}" (${Math.round(parentWidth)}px). ` +
          `Because "1fr" resolves to "minmax(auto, 1fr)" unless clamped, the track expands to ${Math.round(solvedWidth)}px and blows out the grid container.`,
        measuredValue: `${Math.round(solvedWidth)}px track width`,
        thresholdValue: `<= ${Math.round(parentWidth)}px grid container width`,
        patch: synthesizePatch('GRID-TRACK-BLOWOUT', anomalyId, node, { axis: 'horizontal' })
      });
    }
  }

  return { metricsByNodeId, anomalies };
}

function createNeutralTension(
  nodeId: string,
  parentId: string | null,
  solvedWidth: number
): TensionMetrics {
  return {
    nodeId,
    parentId,
    axis: 'none',
    basisMainSize: Number(solvedWidth.toFixed(2)),
    solvedMainSize: Number(solvedWidth.toFixed(2)),
    displacementPx: 0,
    strainRatio: 0,
    stressScore: 0,
    spaceAbsorptionShare: 0,
    isStarvingSiblings: false,
    vector: {
      fx: 0,
      fy: 0,
      magnitude: 0,
      regime: 'equilibrium'
    }
  };
}
