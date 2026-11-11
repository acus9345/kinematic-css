import {
  AnomalyCode,
  NodePhysicsTelemetry,
  RawDomNode,
  ScenePhysicsReport
} from '../types/physics';
import { computeTensionMetrics } from './tension';
import { analyzeStackingContexts } from './stacking';
import { analyzeCulpritsAndSubpixels } from './culprits';
import { solveHtmlLayout, SolveHtmlOptions } from './layoutSolver';

export interface AnalyzeSceneInput {
  sceneId?: string;
  sceneTitle?: string;
  nodes: RawDomNode[];
  viewport?: { width: number; height: number; devicePixelRatio: number };
}

/**
 * Runs the complete 3-stage CSS Layout Physics Engine over a DOM snapshot:
 * 1. Hookean Flex/Grid Spring Tension & Starvation Solver
 * 2. W3C Stacking Context Tree & Z-Index Isolation Trap Analyzer
 * 3. Overflow Culprit Attribution & Subpixel Quantization Drift Detector
 */
export function analyzeLayoutPhysics(input: AnalyzeSceneInput): ScenePhysicsReport {
  const viewport = input.viewport ?? {
    width: 960,
    height: 640,
    devicePixelRatio: 1
  };

  const tensionResult = computeTensionMetrics(input.nodes);
  const stackingResult = analyzeStackingContexts(input.nodes);
  const culpritResult = analyzeCulpritsAndSubpixels(input.nodes, viewport);

  const allAnomalies = [
    ...tensionResult.anomalies,
    ...stackingResult.anomalies,
    ...culpritResult.anomalies
  ];

  const anomalyCodesByNode = new Map<string, AnomalyCode[]>();
  for (const anom of allAnomalies) {
    const list = anomalyCodesByNode.get(anom.nodeId) ?? [];
    if (!list.includes(anom.code)) {
      list.push(anom.code);
    }
    anomalyCodesByNode.set(anom.nodeId, list);
  }

  let maxStressScore = 0;
  let stressSum = 0;

  const telemetryNodes: NodePhysicsTelemetry[] = input.nodes.map((node) => {
    const tension = tensionResult.metricsByNodeId.get(node.id)!;
    const stacking = stackingResult.nodeStackingMap.get(node.id) ?? {
      createsContext: false,
      reason: null,
      effectiveZIndex: 0,
      declaredZIndex: null,
      isZIndexInert: false,
      owningContextId: 'ctx-root',
      contextDepth: 0
    };
    const subpixel = culpritResult.subpixelByNodeId.get(node.id) ?? {
      nodeId: node.id,
      hasDrift: false,
      maxRemainderPx: 0,
      drifts: []
    };

    if (tension.stressScore > maxStressScore) {
      maxStressScore = tension.stressScore;
    }
    stressSum += tension.stressScore;

    return {
      node,
      tension,
      stacking,
      subpixel,
      anomalyCodes: anomalyCodesByNode.get(node.id) ?? []
    };
  });

  const criticalCount = allAnomalies.filter((a) => a.severity === 'critical').length;
  const warningCount = allAnomalies.filter((a) => a.severity === 'warning').length;
  const infoCount = allAnomalies.filter((a) => a.severity === 'info').length;
  const meanStressScore =
    input.nodes.length > 0 ? Number((stressSum / input.nodes.length).toFixed(1)) : 0;

  const penalty = criticalCount * 24 + warningCount * 10 + infoCount * 3 + Math.round(meanStressScore * 0.25);
  const healthScore = Math.max(0, Math.min(100, 100 - penalty));

  return {
    sceneId: input.sceneId || 'scene-live',
    sceneTitle: input.sceneTitle || 'DOM Layout Telemetry Frame',
    timestampIso: new Date().toISOString(),
    viewport,
    summary: {
      totalNodes: input.nodes.length,
      stackingContextCount: stackingResult.stackingTree.length,
      totalAnomalies: allAnomalies.length,
      criticalCount,
      warningCount,
      infoCount,
      maxStressScore,
      meanStressScore,
      healthScore
    },
    nodes: telemetryNodes,
    stackingTree: stackingResult.stackingTree,
    overflowCulprits: culpritResult.overflowCulprits,
    anomalies: allAnomalies
  };
}

/**
 * Convenience pipeline that parses raw HTML + CSS markup, solves box/flex/grid geometry,
 * and returns the complete `ScenePhysicsReport`.
 */
export function analyzeHtmlMarkup(
  html: string,
  options: SolveHtmlOptions & { sceneId?: string; sceneTitle?: string } = {}
): ScenePhysicsReport {
  const solved = solveHtmlLayout(html, options);
  return analyzeLayoutPhysics({
    sceneId: options.sceneId || 'html-fixture',
    sceneTitle: options.sceneTitle || 'HTML/CSS Static Solver Frame',
    nodes: solved.nodes,
    viewport: solved.viewport
  });
}
