import * as assert from 'assert';
import * as http from 'http';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, it } from 'node:test';
import { runCli } from '../src/cli/index';
import { analyzeHtmlMarkup } from '../src/engine/analyzer';
import { applyCssPatchToHtml, solveHtmlLayout } from '../src/engine/layoutSolver';
import { startKinematicServer } from '../src/server/index';

/** Solved width of the element with id="t" */
function widthOf(css: string, body: string, viewportWidth = 960): number {
  const { nodes } = solveHtmlLayout(`<style>${css}</style><body>${body}</body>`, { viewportWidth });
  const node = nodes.find((n) => n.selector.includes('#t'));
  assert.ok(node, 'target element not found');
  return node.rect.width;
}

const DIV = '<div class="p"><div id="t" class="c md:w-1/2">x</div></div>';

describe('HTML & CSS parsing', () => {
  it('applies @media rules only when the viewport matches', () => {
    const css = '.c { width: 300px } @media (max-width: 600px) { .p { height: 9px } .c { width: 100px } }';
    assert.strictEqual(widthOf(css, DIV, 960), 300);
    assert.strictEqual(widthOf(css, DIV, 500), 100);
    const range = '.c { width: 300px } @media screen and (width >= 40rem) { .c { width: 200px } }';
    assert.strictEqual(widthOf(range, DIV, 640), 200);
    assert.strictEqual(widthOf(range, DIV, 639), 300);
    assert.strictEqual(widthOf('.c { width: 300px } @media print { .p {} .c { width: 1px } }', DIV), 300);
  });

  it('does not apply pseudo-class, pseudo-element and attribute rules to the plain element', () => {
    const css = '.c { width: 300px } .c:hover { width: 1px } .c::before { width: 2px } .c[hidden] { width: 3px }';
    assert.strictEqual(widthOf(css, DIV), 300);
  });

  it('matches child and sibling combinators', () => {
    assert.strictEqual(widthOf('.p > .c { width: 300px }', DIV), 300);
    assert.strictEqual(widthOf('.c { width: 300px } .p>.x>.c { width: 1px }', DIV), 300);
    assert.strictEqual(widthOf('h1 + .c { width: 300px }', `<h1>a</h1>${DIV.slice(15)}`), 300);
    assert.strictEqual(widthOf('.c { width: 300px } h1 + .c { width: 1px }', DIV), 300);
  });

  it('gives !important declarations priority', () => {
    assert.strictEqual(widthOf('.c { width: 300px !important } #t { width: 1px }', DIV), 300);
  });

  it('resolves rem and em lengths', () => {
    assert.strictEqual(widthOf('.c { width: 20rem }', DIV), 320);
    assert.strictEqual(widthOf('.p { width: 400px; padding: 0 2em }', DIV), 336);
  });

  it('reads attributes by their exact name, with any quoting', () => {
    assert.strictEqual(widthOf('#t { width: 300px }', '<div data-id="7" title="a > b" id=t>x</div>'), 300);
    assert.strictEqual(widthOf('', `<div id="t" style="font-family: 'A'; width: 300px">x</div>`), 300);
  });

  it('keeps the tree intact around void and unclosed tags', () => {
    const { nodes } = solveHtmlLayout('<!doctype html><ul id="u"><li>a<wbr>b<li>c</ul><p id="t">d</p>');
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const target = nodes.find((n) => n.selector === 'p#t')!;
    assert.strictEqual(byId.get(target.parentId!)!.tagName, 'body');
    assert.strictEqual(nodes[0].textLength, 0);
  });

  it('escapes class names so a patch for them applies', () => {
    const html = `<style>.c { width: 2000px }</style><body>${DIV.replace('c md:w-1/2', 'md:w-1/2 c')}</body>`;
    const { anomalies } = analyzeHtmlMarkup(html);
    const bleed = anomalies.find((a) => a.code === 'OVF-BLEED-X')!;
    assert.strictEqual(bleed.patch.targetSelector, 'div#t.md\\:w-1\\/2.c');
    const patched = analyzeHtmlMarkup(applyCssPatchToHtml(html, bleed.patch));
    assert.strictEqual(patched.anomalies.filter((a) => a.code === 'OVF-BLEED-X').length, 0);
  });
});

describe('Flex and grid solving', () => {
  const codes = (html: string): string[] => analyzeHtmlMarkup(html).anomalies.map((a) => a.code);

  it('splits repeat() around a nested minmax()', () => {
    assert.strictEqual(
      widthOf('.p { display: grid; width: 600px; grid-template-columns: repeat(3, minmax(0, 1fr)) }', DIV),
      200
    );
  });

  it('reads the two-value flex shorthand', () => {
    const css = '.p { display: flex; width: 600px } .c { flex: 0 200px }';
    assert.strictEqual(widthOf(css, DIV), 200);
    assert.strictEqual(widthOf(css.replace('0 200px', '1 auto'), DIV), 600);
    assert.strictEqual(widthOf(css.replace('0 200px', '1 1'), DIV), 600);
  });

  it('leaves room for item margins', () => {
    const item = '<div style="flex:1;margin:0 10px">a</div>';
    assert.deepStrictEqual(codes(`<div style="display:flex;width:600px">${item}${item}</div>`), []);
  });

  it('lets a clipping item shrink below its content', () => {
    const title = '<div style="flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">';
    assert.deepStrictEqual(
      codes(`<div style="display:flex;width:200px">${title}${'long title '.repeat(12)}</div></div>`),
      []
    );
  });

  it('resets the property that causes a stacking trap', () => {
    const html =
      '<style>.bar { backdrop-filter: blur(4px) }</style><div class="bar"><div style="position:relative;z-index:50">menu</div></div>';
    const trap = analyzeHtmlMarkup(html).anomalies.find((a) => a.code === 'Z-INDEX-TRAP')!;
    assert.deepStrictEqual(trap.patch.declarationsToAdd, { 'backdrop-filter': 'none' });
    assert.ok(!analyzeHtmlMarkup(applyCssPatchToHtml(html, trap.patch)).anomalies.length);
  });
});

describe('CLI and server input', () => {
  it('accepts --viewport before the file', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinematic-'));
    const file = path.join(dir, 'page.html');
    fs.writeFileSync(file, '<p>x</p>');
    try {
      const result = await runCli(['node', 'kinematic-css', 'analyze', '--viewport', '800x600', file]);
      assert.strictEqual(result.exitCode, 0, result.stdout);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('survives an odd request path and answers 400 to invalid JSON', async () => {
    const handle = await startKinematicServer({ port: 0 });
    try {
      const status = (method: string, target: string, body = ''): Promise<number | undefined> =>
        new Promise((resolve, reject) => {
          const req = http.request({ host: '127.0.0.1', port: handle.port, path: target, method }, (res) => {
            res.resume();
            resolve(res.statusCode);
          });
          req.setTimeout(3000, () => req.destroy(new Error('timed out')));
          req.on('error', reject);
          req.end(body);
        });
      assert.strictEqual(await status('GET', '//'), 404);
      assert.strictEqual(await status('POST', '/api/analyze', '{nope'), 400);
    } finally {
      await handle.close();
    }
  });
});

describe('Server access', () => {
  it('refuses other websites but lets the probe in from local apps', async () => {
    const handle = await startKinematicServer({ port: 0 });
    const port = handle.port;
    const ask = (method: string, path: string, headers: Record<string, string> = {}) =>
      new Promise<[number | undefined, string | undefined]>((resolve, reject) => {
        http
          .request({ host: '127.0.0.1', port, method, path, headers, agent: false }, (res) => {
            res.resume();
            res.on('end', () => resolve([res.statusCode, res.headers['access-control-allow-origin']]));
          })
          .on('error', reject)
          .end();
      });
    try {
      assert.deepStrictEqual(await ask('GET', '/api/latest'), [200, undefined]);
      assert.deepStrictEqual(await ask('GET', '/api/latest', { origin: 'https://evil.example' }), [403, undefined]);
      assert.deepStrictEqual(await ask('GET', '/api/latest', { host: 'evil.example' }), [403, undefined]);
      assert.deepStrictEqual(await ask('OPTIONS', '/api/ingest', { origin: 'http://localhost:5173' }), [204, 'http://localhost:5173']);
      assert.deepStrictEqual(await ask('OPTIONS', '/api/ingest', { origin: 'http://shop.test' }), [204, 'http://shop.test']);
    } finally {
      await handle.close();
    }
  });
});
