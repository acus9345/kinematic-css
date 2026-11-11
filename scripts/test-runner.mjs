import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { buildProject } from './build.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const testsDir = path.join(rootDir, 'tests');
const distTestsDir = path.join(rootDir, 'dist/__tests__');

const requireFromRoot = createRequire(
  fs.existsSync(path.join(rootDir, 'package.json'))
    ? path.join(rootDir, 'package.json')
    : '/usr/share/nodejs/'
);

function transpileTestFile(code, filename) {
  try {
    const ts = requireFromRoot('typescript');
    return ts.transpileModule(code, {
      fileName: filename,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        esModuleInterop: true,
        strict: true
      }
    }).outputText;
  } catch {
    const babelCore = requireFromRoot(
      fs.existsSync(path.join(rootDir, 'node_modules/@babel/core'))
        ? path.join(rootDir, 'node_modules/@babel/core')
        : '/usr/share/nodejs/@babel/core'
    );
    const presetTs = requireFromRoot(
      fs.existsSync(path.join(rootDir, 'node_modules/@babel/preset-typescript'))
        ? path.join(rootDir, 'node_modules/@babel/preset-typescript')
        : '/usr/share/nodejs/@babel/preset-typescript'
    );
    const pluginCjs = requireFromRoot(
      fs.existsSync(path.join(rootDir, 'node_modules/@babel/plugin-transform-modules-commonjs'))
        ? path.join(rootDir, 'node_modules/@babel/plugin-transform-modules-commonjs')
        : '/usr/share/nodejs/@babel/plugin-transform-modules-commonjs'
    );
    return babelCore.transformSync(code, {
      filename,
      presets: [[presetTs, { allowDeclareFields: true }]],
      plugins: [pluginCjs],
      retainLines: true
    }).code;
  }
}

buildProject();

fs.rmSync(distTestsDir, { recursive: true, force: true });
fs.mkdirSync(distTestsDir, { recursive: true });

const testFiles = fs
  .readdirSync(testsDir)
  .filter((f) => f.endsWith('.test.ts'))
  .map((f) => path.join(testsDir, f));

const compiledTestPaths = [];
for (const tf of testFiles) {
  const raw = fs.readFileSync(tf, 'utf8');
  // Rewrite ../src/... imports to ../... inside dist/__tests__
  const rewritten = raw.replace(/from\s+['"]\.\.\/src\/([^'"]+)['"]/g, "from '../$1'");
  const js = transpileTestFile(rewritten, tf);
  const outPath = path.join(distTestsDir, path.basename(tf).replace(/\.ts$/, '.js'));
  fs.writeFileSync(outPath, js, 'utf8');
  compiledTestPaths.push(outPath);
}

const run = spawnSync(process.execPath, ['--test', ...compiledTestPaths], {
  stdio: 'inherit',
  cwd: rootDir
});

fs.rmSync(distTestsDir, { recursive: true, force: true });
process.exit(run.status ?? 1);
