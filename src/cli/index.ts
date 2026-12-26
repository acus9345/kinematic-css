#!/usr/bin/env node
import * as fs from 'fs';
import * as path from 'path';
import { analyzeHtmlMarkup } from '../engine/analyzer';
import { BUILTIN_FIXTURES, getFixtureById } from '../engine/fixtures';
import { startKinematicServer } from '../server/index';
import { ScenePhysicsReport } from '../types/physics';

export interface CliResult {
  exitCode: number;
  stdout: string;
}

/**
 * Formats a `ScenePhysicsReport` as a high-density utilitarian ASCII engineering table
 * inspired by Wireshark / tcpdump / hardware logic analyzers.
 */
export function formatAsciiPhysicsReport(report: ScenePhysicsReport): string {
  const lines: string[] = [];
  const hr = '+' + '-'.repeat(98) + '+';

  lines.push(hr);
  lines.push(
    `| KINEMATIC-CSS // MECHANICAL LAYOUT DISSECTOR ${padLeft(
      `[HEALTH: ${report.summary.healthScore}/100]`,
      51
    )} |`
  );
  lines.push(
    `| SCENE: ${padRight(report.sceneTitle.slice(0, 44), 44)} | VIEWPORT: ${padRight(
      `${report.viewport.width}x${report.viewport.height} @${report.viewport.devicePixelRatio}x`,
      20
    )} | NODES: ${padLeft(String(report.summary.totalNodes), 4)} |`
  );
  lines.push(
    `| CRIT: ${padRight(String(report.summary.criticalCount), 4)} | WARN: ${padRight(
      String(report.summary.warningCount),
      4
    )} | INFO: ${padRight(String(report.summary.infoCount), 4)} | STACKING CTX: ${padRight(
      String(report.summary.stackingContextCount),
      4
    )} | MAX STRESS: ${padLeft(`${report.summary.maxStressScore}/100`, 9)} |`
  );
  lines.push(hr);

  // Node Dissector Table Header
  lines.push(
    `| ${padRight('ID', 7)} | ${padRight('SELECTOR', 27)} | ${padRight(
      'BOX (X,Y,WxH)',
      21
    )} | ${padRight('BASIS->SOLVED', 15)} | ${padRight('FORCE', 9)} | ${padRight('STRESS', 6)} |`
  );
  lines.push(
    '|' +
      '-'.repeat(9) +
      '+' +
      '-'.repeat(29) +
      '+' +
      '-'.repeat(23) +
      '+' +
      '-'.repeat(17) +
      '+' +
      '-'.repeat(11) +
      '+' +
      '-'.repeat(8) +
      '|'
  );

  for (const item of report.nodes) {
    const r = item.node.rect;
    const boxStr = `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`;
    const t = item.tension;
    const basisSolved =
      t.axis === 'none'
        ? `${Math.round(t.solvedMainSize)}px (flow)`
        : `${Math.round(t.basisMainSize)}->${Math.round(t.solvedMainSize)}px`;
    const forceVal = t.axis === 'horizontal' ? t.vector.fx : t.vector.fy;
    const forceStr = `${forceVal >= 0 ? '+' : ''}${forceVal.toFixed(1)}lu`;
    const stressStr = `${t.stressScore}%`;

    lines.push(
      `| ${padRight(item.node.id, 7)} | ${padRight(item.node.selector.slice(0, 27), 27)} | ${padRight(
        boxStr.slice(0, 21),
        21
      )} | ${padRight(basisSolved.slice(0, 15), 15)} | ${padLeft(forceStr, 9)} | ${padLeft(
        stressStr,
        6
      )} |`
    );
  }
  lines.push(hr);

  if (report.anomalies.length === 0) {
    lines.push(`| STATUS: NOMINAL EQUILIBRIUM — 0 MECHANICAL ANOMALIES DETECTED                                    |`);
    lines.push(hr);
  } else {
    lines.push(
      `| DETECTED MECHANICAL ANOMALIES (${report.anomalies.length})                                                               |`
    );
    lines.push(hr);
    for (const anom of report.anomalies) {
      const badge = `[${anom.severity.toUpperCase()}:${anom.code}]`;
      lines.push(`| * ${padRight(`${badge} ${anom.title}`.slice(0, 94), 94)} |`);
      lines.push(`|   Target : ${padRight(`${anom.selector} (${anom.measuredValue})`.slice(0, 85), 85)} |`);
      const patchProps = Object.entries(anom.patch.declarationsToAdd)
        .map(([k, v]) => `${k}: ${v}`)
        .join('; ');
      lines.push(`|   Patch  : ${padRight(`${anom.patch.targetSelector} { ${patchProps} }`.slice(0, 85), 85)} |`);
      lines.push(hr);
    }
  }

  return lines.join('\n');
}

export async function runCli(argv: string[]): Promise<CliResult> {
  const args = argv.slice(2);
  const cmd = args[0] || 'help';

  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    return {
      exitCode: 0,
      stdout: [
        'kinematic-css — Mechanical CSS & Layout Physics Debugger',
        '',
        'Usage:',
        '  kinematic-css analyze <file.html> [--json] [--strict] [--viewport 960x600]',
        '  kinematic-css analyze --fixture <id> [--json] [--strict]',
        '  kinematic-css fixtures',
        '  kinematic-css serve [--port 4310]',
        '',
        'Built-in Fixtures:',
        ...BUILTIN_FIXTURES.map((f) => `  - ${padRight(f.id, 20)} ${f.name}`)
      ].join('\n')
    };
  }

  if (cmd === 'fixtures') {
    const out = BUILTIN_FIXTURES.map(
      (f) => `${padRight(f.id, 22)} | ${padRight(f.category, 24)} | ${f.name}`
    ).join('\n');
    return { exitCode: 0, stdout: out };
  }

  if (cmd === 'analyze') {
    const isJson = args.includes('--json');
    const isStrict = args.includes('--strict');
    const fixtureIdx = args.indexOf('--fixture');
    const viewportIdx = args.indexOf('--viewport');

    let viewportWidth = 960;
    let viewportHeight = 600;
    if (viewportIdx !== -1 && args[viewportIdx + 1]) {
      const parts = args[viewportIdx + 1].toLowerCase().split('x');
      viewportWidth = parseInt(parts[0], 10) || 960;
      viewportHeight = parseInt(parts[1], 10) || 600;
    }

    let html = '';
    let sceneId = 'cli-input';
    let sceneTitle = 'CLI Target HTML';

    if (fixtureIdx !== -1 && args[fixtureIdx + 1]) {
      const fId = args[fixtureIdx + 1];
      const fixture = getFixtureById(fId);
      if (!fixture) {
        return {
          exitCode: 1,
          stdout: `Error: Unknown fixture "${fId}". Run "kinematic-css fixtures" to list available fixtures.`
        };
      }
      html = fixture.html;
      sceneId = fixture.id;
      sceneTitle = fixture.name;
      viewportWidth = fixture.viewportWidth;
      viewportHeight = fixture.viewportHeight;
    } else {
      const positional = args.find(
        (a, i) => i > 0 && !a.startsWith('-') && i !== viewportIdx + 1
      );
      if (!positional) {
        return {
          exitCode: 1,
          stdout: 'Error: Provide an HTML file path or "--fixture <id>".'
        };
      }
      const resolvedPath = path.resolve(process.cwd(), positional);
      if (!fs.existsSync(resolvedPath)) {
        return {
          exitCode: 1,
          stdout: `Error: File not found: ${resolvedPath}`
        };
      }
      html = fs.readFileSync(resolvedPath, 'utf8');
      sceneId = path.basename(resolvedPath);
      sceneTitle = path.basename(resolvedPath);
    }

    const report = analyzeHtmlMarkup(html, {
      sceneId,
      sceneTitle,
      viewportWidth,
      viewportHeight
    });

    const output = isJson
      ? JSON.stringify(report, null, 2)
      : formatAsciiPhysicsReport(report);

    const exitCode = isStrict && report.summary.criticalCount > 0 ? 2 : 0;
    return { exitCode, stdout: output };
  }

  if (cmd === 'serve' || cmd === 'inspect') {
    const portIdx = args.indexOf('--port');
    const port = portIdx !== -1 && args[portIdx + 1] ? parseInt(args[portIdx + 1], 10) : 4310;
    const handle = await startKinematicServer({ port });
    return {
      exitCode: 0,
      stdout: `KINEMATIC-CSS Workbench listening on ${handle.url}\nDrop-in Live Browser Probe: <script src="${handle.url}/probe.js"></script>`
    };
  }

  return {
    exitCode: 1,
    stdout: `Unknown command "${cmd}". Run "kinematic-css --help" for usage.`
  };
}

function padRight(str: string, len: number): string {
  return str.length >= len ? str.slice(0, len) : str + ' '.repeat(len - str.length);
}

function padLeft(str: string, len: number): string {
  return str.length >= len ? str.slice(0, len) : ' '.repeat(len - str.length) + str;
}

if (require.main === module) {
  runCli(process.argv)
    .then((res) => {
      console.log(res.stdout);
      if (process.argv[2] !== 'serve' && process.argv[2] !== 'inspect') {
        process.exit(res.exitCode);
      }
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
