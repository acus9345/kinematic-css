import * as fs from 'fs';
import * as path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const srcDir = path.join(rootDir, 'src');
const distDir = path.join(rootDir, 'dist');

const requireFromRoot = createRequire(
  fs.existsSync(path.join(rootDir, 'package.json'))
    ? path.join(rootDir, 'package.json')
    : '/usr/share/nodejs/'
);

function loadTranspiler() {
  // Prefer local/global typescript if installed, otherwise use @babel/core + @babel/preset-typescript
  try {
    const ts = requireFromRoot('typescript');
    return (code, filename) => {
      const res = ts.transpileModule(code, {
        fileName: filename,
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.CommonJS,
          esModuleInterop: true,
          strict: true
        }
      });
      return res.outputText;
    };
  } catch {
    const babelPaths = [
      path.join(rootDir, 'node_modules/@babel/core'),
      '/usr/share/nodejs/@babel/core'
    ];
    const presetTsPaths = [
      path.join(rootDir, 'node_modules/@babel/preset-typescript'),
      '/usr/share/nodejs/@babel/preset-typescript'
    ];
    const pluginCjsPaths = [
      path.join(rootDir, 'node_modules/@babel/plugin-transform-modules-commonjs'),
      '/usr/share/nodejs/@babel/plugin-transform-modules-commonjs'
    ];

    const babelCore = requireFromRoot(babelPaths.find((p) => fs.existsSync(p)) || '@babel/core');
    const presetTs = requireFromRoot(
      presetTsPaths.find((p) => fs.existsSync(p)) || '@babel/preset-typescript'
    );
    const pluginCjs = requireFromRoot(
      pluginCjsPaths.find((p) => fs.existsSync(p)) || '@babel/plugin-transform-modules-commonjs'
    );

    return (code, filename) => {
      const out = babelCore.transformSync(code, {
        filename,
        presets: [[presetTs, { allowDeclareFields: true }]],
        plugins: [pluginCjs],
        retainLines: true
      });
      return out.code;
    };
  }
}

function collectFiles(dir, ext) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full, ext));
    } else if (entry.name.endsWith(ext)) {
      results.push(full);
    }
  }
  return results;
}

export function buildProject() {
  const transpile = loadTranspiler();
  fs.rmSync(distDir, { recursive: true, force: true });
  fs.mkdirSync(distDir, { recursive: true });

  const tsFiles = collectFiles(srcDir, '.ts');
  for (const file of tsFiles) {
    const rel = path.relative(srcDir, file);
    const outFile = path.join(distDir, rel.replace(/\.ts$/, '.js'));
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    const raw = fs.readFileSync(file, 'utf8');
    const hasShebang = raw.startsWith('#!');
    const body = hasShebang ? raw.replace(/^#![^\n]*\n/, '') : raw;
    const js = transpile(body, file);
    const finalJs = (hasShebang ? '#!/usr/bin/env node\n' : '') + js;
    fs.writeFileSync(outFile, finalJs, 'utf8');
    if (hasShebang) {
      fs.chmodSync(outFile, 0o755);
    }
  }

  // Copy UI static assets (index.html, styles.css) and build self-contained browser bundle dist/ui/app.js
  const uiOutDir = path.join(distDir, 'ui');
  fs.mkdirSync(uiOutDir, { recursive: true });
  fs.copyFileSync(path.join(srcDir, 'ui/index.html'), path.join(uiOutDir, 'index.html'));
  fs.copyFileSync(path.join(srcDir, 'ui/styles.css'), path.join(uiOutDir, 'styles.css'));

  // Bundle browser-side modules into a single zero-dependency IIFE in dist/ui/app.js
  const bundleOrder = [
    ['./types/physics', 'types/physics.js'],
    ['../types/physics', 'types/physics.js'],
    ['./patches', 'engine/patches.js'],
    ['../engine/patches', 'engine/patches.js'],
    ['./tension', 'engine/tension.js'],
    ['../engine/tension', 'engine/tension.js'],
    ['./stacking', 'engine/stacking.js'],
    ['../engine/stacking', 'engine/stacking.js'],
    ['./culprits', 'engine/culprits.js'],
    ['../engine/culprits', 'engine/culprits.js'],
    ['./layoutSolver', 'engine/layoutSolver.js'],
    ['../engine/layoutSolver', 'engine/layoutSolver.js'],
    ['./fixtures', 'engine/fixtures.js'],
    ['../engine/fixtures', 'engine/fixtures.js'],
    ['./analyzer', 'engine/analyzer.js'],
    ['../engine/analyzer', 'engine/analyzer.js'],
    ['./ui/app', 'ui/app.js']
  ];

  const uniqueModules = Array.from(new Set(bundleOrder.map(([, modPath]) => modPath)));
  const moduleEntries = uniqueModules.map((modPath) => {
    const abs = path.join(distDir, modPath);
    const code = fs.readFileSync(abs, 'utf8');
    return `${JSON.stringify(modPath)}: function(module, exports, require) {\n${code}\n}`;
  });

  const aliasMap = Object.fromEntries(bundleOrder);

  const browserBundle = `(function() {
  const aliasMap = ${JSON.stringify(aliasMap)};
  const registry = {
    ${moduleEntries.join(',\n    ')}
  };
  const cache = {};
  function requireModule(id) {
    const resolved = aliasMap[id] || id;
    if (cache[resolved]) return cache[resolved].exports;
    if (!registry[resolved]) throw new Error('Module not found in browser bundle: ' + id);
    const mod = { exports: {} };
    cache[resolved] = mod;
    registry[resolved](mod, mod.exports, requireModule);
    return mod.exports;
  }
  requireModule('ui/app.js');
})();\n`;

  fs.writeFileSync(path.join(uiOutDir, 'app.js'), browserBundle, 'utf8');
  console.log(`[build] Compiled ${tsFiles.length} TypeScript modules -> dist/ and bundled dist/ui/app.js`);
}

if (process.argv[1] === __filename) {
  buildProject();
}
