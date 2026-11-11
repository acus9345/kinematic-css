import * as assert from 'assert';
import { describe, it } from 'node:test';
import { analyzeCulpritsAndSubpixels } from '../src/engine/culprits';
import { solveHtmlLayout } from '../src/engine/layoutSolver';
import { getFixtureById } from '../src/engine/fixtures';

describe('Overflow Culprit Attribution & Subpixel Quantization Analyzer', () => {
  it('detects VIEWPORT-100VW and OVF-BLEED-X on 100vw banner and grid blowout', () => {
    const fixture = getFixtureById('grid-blowout-100vw')!;
    const solved = solveHtmlLayout(fixture.html, {
      viewportWidth: fixture.viewportWidth,
      viewportHeight: fixture.viewportHeight
    });

    const { overflowCulprits, anomalies } = analyzeCulpritsAndSubpixels(
      solved.nodes,
      solved.viewport
    );

    const vwAnom = anomalies.find((a) => a.code === 'VIEWPORT-100VW');
    assert.ok(vwAnom, 'Expected VIEWPORT-100VW anomaly on 100vw banner');
    assert.strictEqual(vwAnom.selector, 'section#top-banner.full-bleed-banner');
    assert.strictEqual(vwAnom.patch.declarationsToAdd['width'], '100%');

    const bleedAnom = anomalies.find(
      (a) => a.code === 'OVF-BLEED-X' && a.selector.includes('col-blowout')
    );
    assert.ok(bleedAnom, 'Expected OVF-BLEED-X on grid blowout cell');
    assert.ok(overflowCulprits.length >= 1);
  });

  it('detects fractional subpixel remainders on 3-column 1fr division', () => {
    const html = `<style>
      .grid-3 { display: grid; grid-template-columns: 1fr 1fr 1fr; width: 500px; }
      .cell { height: 40px; }
    </style>
    <body>
      <div id="g" class="grid-3">
        <div id="c1" class="cell">A</div>
        <div id="c2" class="cell">B</div>
        <div id="c3" class="cell">C</div>
      </div>
    </body>`;

    const solved = solveHtmlLayout(html, { viewportWidth: 960, viewportHeight: 600 });
    const { subpixelByNodeId, anomalies } = analyzeCulpritsAndSubpixels(
      solved.nodes,
      solved.viewport
    );

    const subpxAnom = anomalies.find((a) => a.code === 'SUBPX-DRIFT');
    assert.ok(subpxAnom, 'Expected SUBPX-DRIFT anomaly on 500px / 3 fractional track');
    const c1Sub = Array.from(subpixelByNodeId.values()).find((r) => r.hasDrift);
    assert.ok(c1Sub && c1Sub.maxRemainderPx >= 0.3);
  });
});
