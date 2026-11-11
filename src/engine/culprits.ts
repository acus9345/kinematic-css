import {
  LayoutAnomaly,
  OverflowCulprit,
  RawDomNode,
  SubpixelReport,
  SubpixelAxisDrift
} from '../types/physics';
import { synthesizePatch } from './patches';

/**
 * Traces horizontal and vertical overflow bleed chains to pinpoint the exact descendant node
 * breaching its container or viewport, and analyzes subpixel quantization drift.
 */
export function analyzeCulpritsAndSubpixels(
  nodes: RawDomNode[],
  viewport: { width: number; height: number; devicePixelRatio: number }
): {
  overflowCulprits: OverflowCulprit[];
  subpixelByNodeId: Map<string, SubpixelReport>;
  anomalies: LayoutAnomaly[];
} {
  const nodeMap = new Map<string, RawDomNode>();
  for (const n of nodes) {
    nodeMap.set(n.id, n);
  }

  const overflowCulprits: OverflowCulprit[] = [];
  const subpixelByNodeId = new Map<string, SubpixelReport>();
  const anomalies: LayoutAnomaly[] = [];
  const dpr = Math.max(viewport.devicePixelRatio || 1, 1);

  for (const node of nodes) {
    // 1. Subpixel Quantization Analysis
    const drifts: SubpixelAxisDrift[] = [];
    const coords: Array<['x' | 'y' | 'width' | 'height', number]> = [
      ['x', node.rect.x],
      ['y', node.rect.y],
      ['width', node.rect.width],
      ['height', node.rect.height]
    ];

    let maxRemainder = 0;
    for (const [coord, rawVal] of coords) {
      const scaled = rawVal * dpr;
      const quantized = Math.round(scaled) / dpr;
      const remainder = Number(Math.abs(rawVal - quantized).toFixed(4));
      if (remainder >= 0.08 && remainder <= 0.92) {
        drifts.push({
          coordinate: coord,
          rawValue: Number(rawVal.toFixed(3)),
          quantizedValue: Number(quantized.toFixed(3)),
          remainderPx: remainder
        });
        if (remainder > maxRemainder) {
          maxRemainder = remainder;
        }
      }
    }

    const hasDrift = drifts.length > 0;
    subpixelByNodeId.set(node.id, {
      nodeId: node.id,
      hasDrift,
      maxRemainderPx: maxRemainder,
      drifts
    });

    if (hasDrift && maxRemainder >= 0.2) {
      const driftSummary = drifts
        .map((d) => `${d.coordinate}=${d.rawValue}px (Δ${d.remainderPx.toFixed(2)}px)`)
        .join(', ');
      const anomalyId = `anom-subpx-${node.id}`;
      anomalies.push({
        id: anomalyId,
        code: 'SUBPX-DRIFT',
        severity: 'info',
        nodeId: node.id,
        selector: node.selector,
        relatedNodeIds: node.parentId ? [node.parentId] : [],
        title: `Subpixel Quantization Drift (${driftSummary})`,
        mechanicalExplanation:
          `Node "${node.selector}" lands on non-device-pixel-aligned geometry [${driftSummary}] at ${dpr}x DPR. ` +
          `Fractional remainders cause anti-aliased 1px border blur and cumulative seam drift across sibling columns.`,
        measuredValue: driftSummary,
        thresholdValue: `Integer multiple of ${(1 / dpr).toFixed(2)}px`,
        patch: synthesizePatch('SUBPX-DRIFT', anomalyId, node, {})
      });
    }

    // 2. Classic 100vw Scrollbar Bleed Check
    const declaredWidth = (node.style.width || '').trim().toLowerCase();
    const parent = node.parentId ? nodeMap.get(node.parentId) ?? null : null;
    const parentClientW = parent ? parent.rect.width : viewport.width;
    if (
      declaredWidth === '100vw' &&
      (node.rect.width > parentClientW + 1 ||
        node.scrollWidth > viewport.width ||
        node.rect.x + node.rect.width > parentClientW + 1)
    ) {
      const bleedPx = Math.max(
        Math.round(node.rect.x + node.rect.width - parentClientW),
        16
      );
      const anomalyId = `anom-100vw-${node.id}`;
      anomalies.push({
        id: anomalyId,
        code: 'VIEWPORT-100VW',
        severity: 'warning',
        nodeId: node.id,
        selector: node.selector,
        relatedNodeIds: parent ? [parent.id] : [],
        title: `100vw Scrollbar Horizontal Bleed (+${bleedPx}px)`,
        mechanicalExplanation:
          `Node "${node.selector}" declares width:100vw (${Math.round(node.rect.width)}px), which evaluates to the full window innerWidth including the vertical scrollbar track (${Math.round(parentClientW)}px client box), ` +
          `forcing a ${bleedPx}px horizontal overflow bleed.`,
        measuredValue: `width: 100vw (+${bleedPx}px horizontal bleed)`,
        thresholdValue: `width: 100% (or max-width: 100%)`,
        patch: synthesizePatch('VIEWPORT-100VW', anomalyId, node, {})
      });
    }

    // 3. Container Overflow Culprit Attribution
    if (!parent) continue;

    const parentRight = parent.rect.x + parent.rect.width;
    const nodeRight = node.rect.x + node.rect.width;
    const bleedX = Number((nodeRight - parentRight).toFixed(2));

    const parentBottom = parent.rect.y + parent.rect.height;
    const nodeBottom = node.rect.y + node.rect.height;
    const bleedY = Number((nodeBottom - parentBottom).toFixed(2));

    if (bleedX > 2) {
      const rootCause = inferHorizontalOverflowCause(node, parent, bleedX);
      overflowCulprits.push({
        containerId: parent.id,
        containerSelector: parent.selector,
        culpritNodeId: node.id,
        culpritSelector: node.selector,
        overflowXBleedPx: bleedX,
        overflowYBleedPx: Math.max(0, bleedY),
        rootCause
      });

      const anomalyId = `anom-ovfx-${node.id}`;
      anomalies.push({
        id: anomalyId,
        code: 'OVF-BLEED-X',
        severity: 'critical',
        nodeId: node.id,
        selector: node.selector,
        relatedNodeIds: [parent.id],
        title: `Horizontal Boundary Breach (+${Math.round(bleedX)}px beyond "${parent.selector}")`,
        mechanicalExplanation:
          `Node "${node.selector}" extends ${Math.round(bleedX)}px past the right boundary of container "${parent.selector}" ` +
          `(node right edge: ${Math.round(nodeRight)}px vs container right edge: ${Math.round(parentRight)}px). Cause: ${rootCause}.`,
        measuredValue: `+${Math.round(bleedX)}px horizontal bleed`,
        thresholdValue: `0px bleed (right edge <= ${Math.round(parentRight)}px)`,
        patch: synthesizePatch('OVF-BLEED-X', anomalyId, node, {
          rootCause,
          parentSelector: parent.selector
        })
      });
    }

    const parentHasFixedHeight =
      parent.style.height.endsWith('px') ||
      parent.style.maxHeight.endsWith('px') ||
      parent.style.overflowY === 'hidden' ||
      parent.style.overflowY === 'clip';

    if (bleedY > 4 && parentHasFixedHeight && bleedX <= 2) {
      const rootCause = `Content height (${Math.round(node.rect.height)}px) exceeds fixed/clipped container "${parent.selector}" (${Math.round(parent.rect.height)}px)`;
      overflowCulprits.push({
        containerId: parent.id,
        containerSelector: parent.selector,
        culpritNodeId: node.id,
        culpritSelector: node.selector,
        overflowXBleedPx: 0,
        overflowYBleedPx: bleedY,
        rootCause
      });

      const anomalyId = `anom-ovfy-${node.id}`;
      anomalies.push({
        id: anomalyId,
        code: 'OVF-BLEED-Y',
        severity: 'warning',
        nodeId: node.id,
        selector: node.selector,
        relatedNodeIds: [parent.id],
        title: `Vertical Clipping / Overflow (+${Math.round(bleedY)}px beyond "${parent.selector}")`,
        mechanicalExplanation:
          `Node "${node.selector}" overflows the bottom edge of fixed-height container "${parent.selector}" by ${Math.round(bleedY)}px.`,
        measuredValue: `+${Math.round(bleedY)}px vertical bleed`,
        thresholdValue: `0px vertical bleed`,
        patch: synthesizePatch('OVF-BLEED-Y', anomalyId, node, {})
      });
    }
  }

  return { overflowCulprits, subpixelByNodeId, anomalies };
}

function inferHorizontalOverflowCause(
  node: RawDomNode,
  parent: RawDomNode,
  bleedX: number
): string {
  if (node.style.whiteSpace === 'nowrap') {
    return `Unbroken white-space:nowrap text run (${Math.round(node.rect.width)}px)`;
  }
  if (node.style.width === '100vw') {
    return `Viewport-relative width:100vw inside padded/scrolled ancestor`;
  }
  if (
    node.style.width.endsWith('px') &&
    parseFloat(node.style.width) > parent.rect.width
  ) {
    return `Hardcoded width:${node.style.width} exceeds container width (${Math.round(parent.rect.width)}px)`;
  }
  if (
    node.style.width === '100%' &&
    node.style.boxSizing === 'content-box' &&
    node.style.padding.left +
      node.style.padding.right +
      node.style.border.left +
      node.style.border.right >
      0
  ) {
    return `width:100% combined with box-sizing:content-box and horizontal padding/border`;
  }
  if (node.style.margin.right < 0 || node.style.margin.left < 0) {
    return `Negative horizontal margin pulling box outside container`;
  }
  return `Unconstrained intrinsic width exceeding parent by ${Math.round(bleedX)}px`;
}
