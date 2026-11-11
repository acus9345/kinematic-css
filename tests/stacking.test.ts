import * as assert from 'assert';
import { describe, it } from 'node:test';
import { analyzeStackingContexts } from '../src/engine/stacking';
import { solveHtmlLayout } from '../src/engine/layoutSolver';
import { getFixtureById } from '../src/engine/fixtures';

describe('W3C Stacking Context Hierarchy & Z-Index Trap Analyzer', () => {
  it('identifies Z-INDEX-TRAP when z-index:9999 child is sealed inside a transform ancestor', () => {
    const fixture = getFixtureById('z-index-trap')!;
    const solved = solveHtmlLayout(fixture.html, {
      viewportWidth: fixture.viewportWidth,
      viewportHeight: fixture.viewportHeight
    });

    const { stackingTree, anomalies } = analyzeStackingContexts(solved.nodes);
    assert.ok(stackingTree.length >= 3, 'Expected at least 3 stacking contexts in hierarchy');

    const trapAnom = anomalies.find((a) => a.code === 'Z-INDEX-TRAP');
    assert.ok(trapAnom, 'Expected Z-INDEX-TRAP anomaly for trapped popover');
    assert.strictEqual(trapAnom.selector, 'button#dropdown-popover.popover-menu');
    assert.strictEqual(trapAnom.patch.targetSelector, 'header#top-header.header-composited');
    assert.strictEqual(trapAnom.patch.declarationsToAdd['transform'], 'none');
  });

  it('flags Z-INDEX-INERT when z-index is declared on a static non-flex/grid element', () => {
    const fixture = getFixtureById('z-index-trap')!;
    const solved = solveHtmlLayout(fixture.html, {
      viewportWidth: fixture.viewportWidth,
      viewportHeight: fixture.viewportHeight
    });

    const { anomalies } = analyzeStackingContexts(solved.nodes);
    const inertAnom = anomalies.find((a) => a.code === 'Z-INDEX-INERT');
    assert.ok(inertAnom, 'Expected Z-INDEX-INERT anomaly on static badge');
    assert.strictEqual(inertAnom.selector, 'div#inert-badge.static-badge-inert');
    assert.strictEqual(inertAnom.patch.declarationsToAdd['position'], 'relative');
  });
});
