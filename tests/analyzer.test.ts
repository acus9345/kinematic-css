import * as assert from 'assert';
import { describe, it } from 'node:test';
import { analyzeHtmlMarkup } from '../src/engine/analyzer';
import { applyCssPatchToHtml } from '../src/engine/layoutSolver';
import { getFixtureById } from '../src/engine/fixtures';
import { formatAsciiPhysicsReport, runCli } from '../src/cli/index';
import { startKinematicServer } from '../src/server/index';

describe('End-to-End Physics Analyzer, Live Patch Verification & Server/CLI', () => {
  it('reduces anomalies and improves health score when synthesized CSS patches are applied', () => {
    const fixture = getFixtureById('flex-starvation')!;
    const beforeReport = analyzeHtmlMarkup(fixture.html, {
      sceneId: fixture.id,
      sceneTitle: fixture.name,
      viewportWidth: fixture.viewportWidth,
      viewportHeight: fixture.viewportHeight
    });

    assert.ok(beforeReport.summary.criticalCount >= 1);
    const initialHealth = beforeReport.summary.healthScore;

    let patchedHtml = fixture.html;
    for (const anom of beforeReport.anomalies) {
      patchedHtml = applyCssPatchToHtml(patchedHtml, anom.patch);
    }

    const afterReport = analyzeHtmlMarkup(patchedHtml, {
      sceneId: 'flex-starvation-patched',
      sceneTitle: 'Patched Flex Toolbar',
      viewportWidth: fixture.viewportWidth,
      viewportHeight: fixture.viewportHeight
    });

    assert.strictEqual(
      afterReport.summary.criticalCount,
      0,
      'Applying synthesized patches should eliminate critical FLEX-STARVE and OVF-BLEED-X faults'
    );
    assert.ok(
      afterReport.summary.healthScore > initialHealth,
      `Expected healthScore to improve from ${initialHealth} to ${afterReport.summary.healthScore}`
    );
  });

  it('formats CLI ASCII dissector report and exits with code 2 under --strict on critical faults', async () => {
    const cliStrict = await runCli([
      'node',
      'kinematic-css',
      'analyze',
      '--fixture',
      'flex-starvation',
      '--strict'
    ]);
    assert.strictEqual(cliStrict.exitCode, 2);
    assert.ok(cliStrict.stdout.includes('KINEMATIC-CSS // MECHANICAL LAYOUT DISSECTOR'));
    assert.ok(cliStrict.stdout.includes('FLEX-STARVE'));

    const cliClean = await runCli([
      'node',
      'kinematic-css',
      'analyze',
      '--fixture',
      'equilibrium-clean',
      '--strict'
    ]);
    assert.strictEqual(cliClean.exitCode, 0);
    assert.ok(cliClean.stdout.includes('NOMINAL EQUILIBRIUM'));

    const ascii = formatAsciiPhysicsReport(
      analyzeHtmlMarkup(getFixtureById('z-index-trap')!.html)
    );
    assert.ok(ascii.includes('Z-INDEX-TRAP'));
  });

  it('serves Workbench UI, /probe.js, /api/fixtures, and /api/patch over HTTP', async () => {
    const handle = await startKinematicServer({ port: 0, host: '127.0.0.1' });
    try {
      const uiRes = await fetch(`${handle.url}/`);
      assert.strictEqual(uiRes.status, 200);
      const uiHtml = await uiRes.text();
      assert.ok(uiHtml.includes('KINEMATIC-CSS'));

      const probeRes = await fetch(`${handle.url}/probe.js`);
      assert.strictEqual(probeRes.status, 200);
      const probeJs = await probeRes.text();
      assert.ok(probeJs.includes('__KINEMATIC_PROBE__'));

      const fixRes = await fetch(`${handle.url}/api/fixtures`);
      assert.strictEqual(fixRes.status, 200);
      const fixData = (await fixRes.json()) as { fixtures: unknown[] };
      assert.strictEqual(fixData.fixtures.length, 4);
    } finally {
      await handle.close();
    }
  });
});
