import {
  BoundingBox,
  LayoutAnomaly,
  RawDomNode,
  StackingContextNode,
  StackingContextTrigger
} from '../types/physics';
import { synthesizePatch } from './patches';

/**
 * Evaluates W3C CSS Positioned Layout & Compositing rules to determine whether a DOM node
 * establishes a new stacking context, and whether its declared z-index is active or inert.
 */
export function evaluateStackingTrigger(
  node: RawDomNode,
  parent: RawDomNode | null
): StackingContextTrigger {
  const s = node.style;
  const pos = (s.position || 'static').trim().toLowerCase();
  const zRaw = (s.zIndex || 'auto').trim().toLowerCase();
  const parsedZ = zRaw !== 'auto' && zRaw !== '' ? parseInt(zRaw, 10) : null;
  const declaredZIndex = parsedZ !== null && !Number.isNaN(parsedZ) ? parsedZ : null;

  const parentDisplay = parent ? parent.style.display.trim().toLowerCase() : '';
  const isFlexOrGridChild =
    parentDisplay === 'flex' ||
    parentDisplay === 'inline-flex' ||
    parentDisplay === 'grid' ||
    parentDisplay === 'inline-grid';

  const reasons: string[] = [];

  if (parent === null) {
    reasons.push('root element');
  }
  if ((pos === 'relative' || pos === 'absolute' || pos === 'fixed' || pos === 'sticky') && declaredZIndex !== null) {
    reasons.push(`positioned (${pos}) + z-index:${declaredZIndex}`);
  } else if (pos === 'fixed' || pos === 'sticky') {
    reasons.push(`position:${pos}`);
  }
  if (isFlexOrGridChild && declaredZIndex !== null) {
    reasons.push(`flex/grid item + z-index:${declaredZIndex}`);
  }
  if (typeof s.opacity === 'number' && s.opacity < 1) {
    reasons.push(`opacity:${s.opacity}`);
  }
  if (s.transform && s.transform !== 'none') {
    reasons.push(`transform:${s.transform}`);
  }
  if (s.filter && s.filter !== 'none') {
    reasons.push(`filter:${s.filter}`);
  }
  if (s.backdropFilter && s.backdropFilter !== 'none') {
    reasons.push(`backdrop-filter:${s.backdropFilter}`);
  }
  if (s.perspective && s.perspective !== 'none') {
    reasons.push(`perspective:${s.perspective}`);
  }
  if (s.isolation === 'isolate') {
    reasons.push('isolation:isolate');
  }
  if (s.mixBlendMode && s.mixBlendMode !== 'normal') {
    reasons.push(`mix-blend-mode:${s.mixBlendMode}`);
  }
  if (s.clipPath && s.clipPath !== 'none') {
    reasons.push(`clip-path:${s.clipPath}`);
  }
  if (s.contain && /\b(layout|paint|strict|content)\b/.test(s.contain)) {
    reasons.push(`contain:${s.contain}`);
  }
  if (s.willChange && /\b(transform|opacity|filter|perspective|backdrop-filter)\b/.test(s.willChange)) {
    reasons.push(`will-change:${s.willChange}`);
  }

  const isPositioned = pos !== 'static';
  const isZIndexInert = declaredZIndex !== null && !isPositioned && !isFlexOrGridChild;
  const createsContext = reasons.length > 0;
  const effectiveZIndex = !isZIndexInert && declaredZIndex !== null ? declaredZIndex : 0;

  return {
    createsContext,
    reason: createsContext ? reasons.join(', ') : null,
    effectiveZIndex,
    declaredZIndex,
    isZIndexInert
  };
}

/**
 * Builds the complete W3C Stacking Context Hierarchy and detects:
 * 1. Z-INDEX-INERT: z-index set on static non-flex/grid element.
 * 2. Z-INDEX-TRAP: Element with high z-index trapped inside an ancestor stacking context
 *    created by side-effect properties (transform, opacity < 1, filter) that sits below another layer.
 * 3. Z-OCCLUSION: Interactive element physically overlapped by a higher stacking plane.
 */
export function analyzeStackingContexts(
  nodes: RawDomNode[]
): {
  stackingTree: StackingContextNode[];
  nodeStackingMap: Map<
    string,
    StackingContextTrigger & { owningContextId: string; contextDepth: number }
  >;
  anomalies: LayoutAnomaly[];
} {
  const nodeMap = new Map<string, RawDomNode>();
  for (const n of nodes) {
    nodeMap.set(n.id, n);
  }

  const stackingTree: StackingContextNode[] = [];
  const contextById = new Map<string, StackingContextNode>();
  const nodeStackingMap = new Map<
    string,
    StackingContextTrigger & { owningContextId: string; contextDepth: number }
  >();
  const anomalies: LayoutAnomaly[] = [];

  function visit(
    node: RawDomNode,
    currentContextId: string,
    currentDepth: number
  ): void {
    const parent = node.parentId ? nodeMap.get(node.parentId) ?? null : null;
    const trigger = evaluateStackingTrigger(node, parent);

    let activeContextId = currentContextId;
    let activeDepth = currentDepth;

    if (trigger.createsContext) {
      const ctxId = `ctx-${node.id}`;
      const parentCtx = currentContextId ? contextById.get(currentContextId) ?? null : null;
      const newDepth = parentCtx ? parentCtx.depth + 1 : 0;
      const ctxNode: StackingContextNode = {
        id: ctxId,
        domNodeId: node.id,
        selector: node.selector,
        parentContextId: parentCtx ? parentCtx.id : null,
        reason: trigger.reason || 'root',
        effectiveZIndex: trigger.effectiveZIndex,
        declaredZIndex: trigger.declaredZIndex,
        depth: newDepth,
        rect: { ...node.rect },
        childContextIds: []
      };
      stackingTree.push(ctxNode);
      contextById.set(ctxId, ctxNode);
      if (parentCtx) {
        parentCtx.childContextIds.push(ctxId);
      }
      activeContextId = ctxId;
      activeDepth = newDepth;
    }

    nodeStackingMap.set(node.id, {
      ...trigger,
      owningContextId: activeContextId,
      contextDepth: activeDepth
    });

    if (trigger.isZIndexInert && trigger.declaredZIndex !== null) {
      const anomalyId = `anom-zinert-${node.id}`;
      anomalies.push({
        id: anomalyId,
        code: 'Z-INDEX-INERT',
        severity: 'warning',
        nodeId: node.id,
        selector: node.selector,
        relatedNodeIds: parent ? [parent.id] : [],
        title: `Inert z-index:${trigger.declaredZIndex} on static element`,
        mechanicalExplanation:
          `Node "${node.selector}" declares z-index:${trigger.declaredZIndex} while its position is "static" ` +
          `and its parent (${parent?.selector || 'root'}) is "${parent?.style.display || 'block'}". ` +
          `Per CSS Positioned Layout Level 3, z-index has zero mechanical effect here.`,
        measuredValue: `z-index: ${trigger.declaredZIndex} (effective: auto/0)`,
        thresholdValue: `position != static OR flex/grid parent`,
        patch: synthesizePatch('Z-INDEX-INERT', anomalyId, node, {})
      });
    }

    for (const childId of node.childIds) {
      const child = nodeMap.get(childId);
      if (child) {
        visit(child, activeContextId, activeDepth);
      }
    }
  }

  const roots = nodes.filter((n) => n.parentId === null || !nodeMap.has(n.parentId));
  for (const root of roots) {
    visit(root, '', 0);
  }

  for (const ctx of stackingTree) {
    if (!ctx.parentContextId || ctx.declaredZIndex === null || ctx.declaredZIndex < 10) {
      continue;
    }
    const ancestorCtx = contextById.get(ctx.parentContextId);
    if (!ancestorCtx || ancestorCtx.parentContextId === null) {
      continue;
    }

    const isImplicitTrapReason =
      /\b(transform|opacity|filter|backdrop-filter|perspective|will-change|contain|isolation)\b/.test(
        ancestorCtx.reason
      );

    const competingContexts = stackingTree.filter(
      (other) =>
        other.id !== ctx.id &&
        other.id !== ancestorCtx.id &&
        other.parentContextId === ancestorCtx.parentContextId &&
        other.effectiveZIndex >= ancestorCtx.effectiveZIndex &&
        other.effectiveZIndex < (ctx.declaredZIndex ?? 0) &&
        boxesOverlap(ctx.rect, other.rect)
    );

    if (isImplicitTrapReason && (competingContexts.length > 0 || ancestorCtx.effectiveZIndex === 0)) {
      const node = nodeMap.get(ctx.domNodeId);
      const ancestorNode = nodeMap.get(ancestorCtx.domNodeId);
      if (node && ancestorNode) {
        const anomalyId = `anom-ztrap-${node.id}`;
        const rivalDesc =
          competingContexts.length > 0
            ? `sibling layer "${competingContexts[0].selector}" (z-index:${competingContexts[0].effectiveZIndex})`
            : `external sibling stacking planes`;
        anomalies.push({
          id: anomalyId,
          code: 'Z-INDEX-TRAP',
          severity: 'critical',
          nodeId: node.id,
          selector: node.selector,
          relatedNodeIds: [
            ancestorNode.id,
            ...competingContexts.map((c) => c.domNodeId)
          ],
          title: `Stacking Context Ceiling Trap (z-index:${ctx.declaredZIndex} flattened by ${ancestorNode.selector})`,
          mechanicalExplanation:
            `Node "${node.selector}" declares z-index:${ctx.declaredZIndex}, but is sealed inside ancestor "${ancestorNode.selector}" ` +
            `which creates an isolated stacking context via [${ancestorCtx.reason}] at effective z-index:${ancestorCtx.effectiveZIndex}. ` +
            `Consequently, "${node.selector}" cannot escape above ${rivalDesc}.`,
          measuredValue: `Declared z:${ctx.declaredZIndex} -> Capped at ancestor z:${ancestorCtx.effectiveZIndex}`,
          thresholdValue: `Unisolated ancestor or hoisted portal`,
          patch: synthesizePatch('Z-INDEX-TRAP', anomalyId, ancestorNode, {
            trappedChildSelector: node.selector,
            trapReason: ancestorCtx.reason
          })
        });
      }
    }
  }

  const interactiveNodes = nodes.filter((n) => n.isInteractive && n.style.display !== 'none');
  for (const target of interactiveNodes) {
    const targetStack = nodeStackingMap.get(target.id);
    if (!targetStack) continue;
    const targetCtx = contextById.get(targetStack.owningContextId);
    if (!targetCtx) continue;

    for (const other of nodes) {
      if (other.id === target.id || other.style.display === 'none') continue;
      if (isAncestor(target.id, other.id, nodeMap) || isAncestor(other.id, target.id, nodeMap)) {
        continue;
      }
      if (!boxesOverlap(target.rect, other.rect, 6)) {
        continue;
      }

      const otherStack = nodeStackingMap.get(other.id);
      if (!otherStack) continue;
      const otherCtx = contextById.get(otherStack.owningContextId);
      if (!otherCtx) continue;

      if (otherCtx.id !== targetCtx.id && otherCtx.effectiveZIndex > targetCtx.effectiveZIndex) {
        const alreadyTrapped = anomalies.some(
          (a) => a.code === 'Z-INDEX-TRAP' && (a.nodeId === target.id || a.relatedNodeIds.includes(other.id))
        );
        if (!alreadyTrapped) {
          const anomalyId = `anom-zocclude-${target.id}-by-${other.id}`;
          anomalies.push({
            id: anomalyId,
            code: 'Z-OCCLUSION',
            severity: 'warning',
            nodeId: target.id,
            selector: target.selector,
            relatedNodeIds: [other.id],
            title: `Interactive Hit-Target Occluded by "${other.selector}"`,
            mechanicalExplanation:
              `Interactive control "${target.selector}" (context z:${targetCtx.effectiveZIndex}) intersects with ` +
              `higher stacking plane "${other.selector}" (context z:${otherCtx.effectiveZIndex}), intercepting pointer events over the overlap region.`,
            measuredValue: `Target z:${targetCtx.effectiveZIndex} < Occluder z:${otherCtx.effectiveZIndex}`,
            thresholdValue: `Target z > ${otherCtx.effectiveZIndex} or non-overlapping geometry`,
            patch: synthesizePatch('Z-OCCLUSION', anomalyId, target, {
              occluderZ: otherCtx.effectiveZIndex
            })
          });
          break;
        }
      }
    }
  }

  return { stackingTree, nodeStackingMap, anomalies };
}

function boxesOverlap(a: BoundingBox, b: BoundingBox, minOverlapPx = 1): boolean {
  const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return overlapX >= minOverlapPx && overlapY >= minOverlapPx;
}

function isAncestor(
  candidateAncestorId: string,
  nodeId: string,
  nodeMap: Map<string, RawDomNode>
): boolean {
  let curr = nodeMap.get(nodeId);
  while (curr && curr.parentId) {
    if (curr.parentId === candidateAncestorId) {
      return true;
    }
    curr = nodeMap.get(curr.parentId);
  }
  return false;
}
