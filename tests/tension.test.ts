import * as assert from 'assert';
import { describe, it } from 'node:test';
import { computeTensionMetrics, resolveBasisSizePx } from '../src/engine/tension';
import { solveHtmlLayout } from '../src/engine/layoutSolver';
import { getFixtureById } from '../src/engine/fixtures';

describe('Hookean Spring Tension & Constraint Starvation Engine', () => {
  it('resolves CSS flex-basis values across px, %, 0, and auto fallback', () => {
    assert.strictEqual(resolveBasisSizePx('240px', 'auto', 100, 800), 240);
    assert.strictEqual(resolveBasisSizePx('50%', 'auto', 100, 800), 400);
    assert.strictEqual(resolveBasisSizePx('0', '300px', 100, 800), 0);
    assert.strictEqual(resolveBasisSizePx('auto', '180px', 100, 800), 180);
    assert.strictEqual(resolveBasisSizePx('auto', 'auto', 145, 800), 145);
  });

  it('detects FLEX-STARVE when an implicit min-width:auto nowrap child starves siblings', () => {
    const fixture = getFixtureById('flex-starvation')!;
    const solved = solveHtmlLayout(fixture.html, {
      viewportWidth: fixture.viewportWidth,
      viewportHeight: fixture.viewportHeight
    });

    const { metricsByNodeId, anomalies } = computeTensionMetrics(solved.nodes);
    const starveAnom = anomalies.find((a) => a.code === 'FLEX-STARVE');
    assert.ok(starveAnom, 'Expected FLEX-STARVE anomaly to be emitted');
    assert.strictEqual(starveAnom.selector, 'div#breadcrumb.trace-breadcrumb');
    assert.strictEqual(starveAnom.patch.declarationsToAdd['min-width'], '0');

    const breadcrumbTension = metricsByNodeId.get(starveAnom.nodeId)!;
    assert.strictEqual(breadcrumbTension.isStarvingSiblings, true);
    assert.strictEqual(breadcrumbTension.vector.regime, 'starved-lock');
    assert.ok(breadcrumbTension.stressScore >= 48);
  });

  it('detects GRID-TRACK-BLOWOUT when a 1fr column expands beyond the grid container', () => {
    const fixture = getFixtureById('grid-blowout-100vw')!;
    const solved = solveHtmlLayout(fixture.html, {
      viewportWidth: fixture.viewportWidth,
      viewportHeight: fixture.viewportHeight
    });

    const { anomalies } = computeTensionMetrics(solved.nodes);
    const gridBlowout = anomalies.find((a) => a.code === 'GRID-TRACK-BLOWOUT');
    assert.ok(gridBlowout, 'Expected GRID-TRACK-BLOWOUT anomaly on unconstrained 1fr column');
    assert.strictEqual(gridBlowout.selector, 'div#col-blowout.raw-dump-cell');
    assert.strictEqual(gridBlowout.patch.declarationsToAdd['min-width'], '0');
  });

  it('reports zero anomalies and equilibrium regime on a properly constrained layout', () => {
    const fixture = getFixtureById('equilibrium-clean')!;
    const solved = solveHtmlLayout(fixture.html, {
      viewportWidth: fixture.viewportWidth,
      viewportHeight: fixture.viewportHeight
    });

    const { anomalies } = computeTensionMetrics(solved.nodes);
    assert.strictEqual(anomalies.length, 0);
  });

  it('treats equal flex:1 (zero basis) siblings as equilibrium, not overstretch', () => {
    const solved = solveHtmlLayout(
      '<div style="display:flex;width:600px"><div style="flex:1;min-width:0">a</div><div style="flex:1">b</div></div>',
      { viewportWidth: 960, viewportHeight: 600 }
    );
    const { metricsByNodeId, anomalies } = computeTensionMetrics(solved.nodes);
    assert.strictEqual(anomalies.filter((a) => a.code === 'FLEX-OVERSTRETCH').length, 0);
    for (const metric of metricsByNodeId.values()) {
      assert.ok(metric.stressScore < 10, `Expected low stress, got ${metric.stressScore}`);
    }
  });
});
