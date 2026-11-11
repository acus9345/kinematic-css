/**
 * Core mechanical and geometric data structures for the CSS & Layout Physics Debugger.
 * Models DOM nodes as constrained rigid/elastic bodies subject to Flex/Grid tension,
 * stacking context isolation planes, and box-model boundary forces.
 */

export type LayoutMode = 'block' | 'flex' | 'inline-flex' | 'grid' | 'inline-grid' | 'inline' | 'positioned' | 'none';

export type FlexDirection = 'row' | 'row-reverse' | 'column' | 'column-reverse';

export type AnomalyCode =
  | 'FLEX-STARVE'        // Flex child with intrinsic content minimum refuses to shrink (missing min-width: 0)
  | 'FLEX-CRUSH'         // Flex child compressed >45% below its basis due to sibling pressure
  | 'FLEX-OVERSTRETCH'   // Asymmetric flex-grow causing extreme tensile elongation
  | 'GRID-TRACK-BLOWOUT' // Grid track expanded beyond container by fixed/min-content child
  | 'OVF-BLEED-X'        // Horizontal overflow bleeding outside clipping/scroll container
  | 'OVF-BLEED-Y'        // Vertical overflow bleeding outside fixed-height container
  | 'VIEWPORT-100VW'     // Classic 100vw horizontal overflow when vertical scrollbar is present
  | 'Z-INDEX-TRAP'       // High z-index trapped inside a lower ancestor stacking context
  | 'Z-INDEX-INERT'      // z-index declared on a static non-flex/grid element (has zero effect)
  | 'Z-OCCLUSION'        // Interactive element visually occluded by a non-ancestor stacking plane
  | 'SUBPX-DRIFT';       // Non-integer device pixel coordinates causing hairline blur or seam drift

export type SeverityLevel = 'critical' | 'warning' | 'info';

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface EdgeInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface ComputedStyleSnapshot {
  display: string;
  position: string;
  zIndex: string;
  opacity: number;
  transform: string;
  filter: string;
  backdropFilter: string;
  perspective: string;
  isolation: string;
  willChange: string;
  contain: string;
  mixBlendMode: string;
  clipPath: string;
  overflowX: string;
  overflowY: string;
  flexDirection: FlexDirection;
  flexWrap: string;
  flexGrow: number;
  flexShrink: number;
  flexBasis: string;
  justifyContent: string;
  alignItems: string;
  gap: number;
  rowGap: number;
  columnGap: number;
  gridTemplateColumns: string;
  gridTemplateRows: string;
  width: string;
  height: string;
  minWidth: string;
  minHeight: string;
  maxWidth: string;
  maxHeight: string;
  boxSizing: string;
  whiteSpace: string;
  margin: EdgeInsets;
  padding: EdgeInsets;
  border: EdgeInsets;
}

export interface RawDomNode {
  id: string;
  tagName: string;
  selector: string;
  parentId: string | null;
  childIds: string[];
  textLength: number;
  isInteractive: boolean;
  intrinsicMinWidth: number;
  intrinsicMinHeight: number;
  intrinsicPreferredWidth: number;
  intrinsicPreferredHeight: number;
  scrollWidth: number;
  scrollHeight: number;
  clientWidth: number;
  clientHeight: number;
  rect: BoundingBox;
  style: ComputedStyleSnapshot;
}

export interface ForceVector2D {
  /** Force along horizontal axis in layout-Newtons (lu). Positive = tensile stretch, Negative = compression */
  fx: number;
  /** Force along vertical axis in layout-Newtons (lu). Positive = tensile stretch, Negative = compression */
  fy: number;
  /** Resultant magnitude sqrt(fx^2 + fy^2) */
  magnitude: number;
  /** Primary mechanical regime of the element */
  regime: 'equilibrium' | 'tensile' | 'compressive' | 'starved-lock' | 'rigid-lock';
}

export interface TensionMetrics {
  nodeId: string;
  parentId: string | null;
  axis: 'horizontal' | 'vertical' | 'both' | 'none';
  /** Target basis size before flex/grid constraint solving (px) */
  basisMainSize: number;
  /** Solved size after layout pass (px) */
  solvedMainSize: number;
  /** Signed displacement from basis: solvedMainSize - basisMainSize (px) */
  displacementPx: number;
  /** Normalized strain ratio: (solved - basis) / max(basis, 1) */
  strainRatio: number;
  /** Hookean spring tension/compression stress score (0 to 100) */
  stressScore: number;
  /** Share of parent free/deficit space absorbed by this item (0 to 1) */
  spaceAbsorptionShare: number;
  /** True when item refuses to shrink below intrinsic content size despite negative free space */
  isStarvingSiblings: boolean;
  /** Force vector acting on the element's bounding box */
  vector: ForceVector2D;
}

export interface StackingContextTrigger {
  createsContext: boolean;
  reason: string | null;
  effectiveZIndex: number;
  declaredZIndex: number | null;
  isZIndexInert: boolean;
}

export interface StackingContextNode {
  id: string;
  domNodeId: string;
  selector: string;
  parentContextId: string | null;
  reason: string;
  effectiveZIndex: number;
  declaredZIndex: number | null;
  depth: number;
  rect: BoundingBox;
  childContextIds: string[];
}

export interface SubpixelAxisDrift {
  coordinate: 'x' | 'y' | 'width' | 'height';
  rawValue: number;
  quantizedValue: number;
  remainderPx: number;
}

export interface SubpixelReport {
  nodeId: string;
  hasDrift: boolean;
  maxRemainderPx: number;
  drifts: SubpixelAxisDrift[];
}

export interface OverflowCulprit {
  containerId: string;
  containerSelector: string;
  culpritNodeId: string;
  culpritSelector: string;
  overflowXBleedPx: number;
  overflowYBleedPx: number;
  rootCause: string;
}

export interface CssPatchSuggestion {
  anomalyId: string;
  targetNodeId: string;
  targetSelector: string;
  summary: string;
  declarationsToAdd: Record<string, string>;
  declarationsToRemove?: string[];
  expectedStressDelta: number;
}

export interface LayoutAnomaly {
  id: string;
  code: AnomalyCode;
  severity: SeverityLevel;
  nodeId: string;
  selector: string;
  relatedNodeIds: string[];
  title: string;
  mechanicalExplanation: string;
  measuredValue: string;
  thresholdValue: string;
  patch: CssPatchSuggestion;
}

export interface NodePhysicsTelemetry {
  node: RawDomNode;
  tension: TensionMetrics;
  stacking: StackingContextTrigger & {
    owningContextId: string;
    contextDepth: number;
  };
  subpixel: SubpixelReport;
  anomalyCodes: AnomalyCode[];
}

export interface ScenePhysicsReport {
  sceneId: string;
  sceneTitle: string;
  timestampIso: string;
  viewport: { width: number; height: number; devicePixelRatio: number };
  summary: {
    totalNodes: number;
    stackingContextCount: number;
    totalAnomalies: number;
    criticalCount: number;
    warningCount: number;
    infoCount: number;
    maxStressScore: number;
    meanStressScore: number;
    healthScore: number;
  };
  nodes: NodePhysicsTelemetry[];
  stackingTree: StackingContextNode[];
  overflowCulprits: OverflowCulprit[];
  anomalies: LayoutAnomaly[];
}
