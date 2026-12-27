import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import { analyzeHtmlMarkup, analyzeLayoutPhysics } from '../engine/analyzer';
import { BUILTIN_FIXTURES, getFixtureById } from '../engine/fixtures';
import { applyCssPatchToHtml } from '../engine/layoutSolver';
import { generateBrowserProbeScript } from '../probe/browserProbe';
import { CssPatchSuggestion, ScenePhysicsReport } from '../types/physics';

export interface KinematicServerOptions {
  port?: number;
  host?: string;
}

export interface KinematicServerHandle {
  server: http.Server;
  port: number;
  url: string;
  close: () => Promise<void>;
}

/** Hosts that only reach this computer: localhost, *.localhost, 127.x.x.x, [::1], and the reserved *.test. */
const LOCAL_HOST = /^(?:(?:.+\.)?localhost|.+\.test|127(?:\.\d{1,3}){3}|\[::1\])$/i;

/**
 * Whether the server may answer this request. A website can send requests to a local server, and with
 * DNS rebinding even under its own host name, so only pages served from this computer (any port) are let in.
 * Tools such as curl send no Origin. An allowed page gets the CORS header it needs to read the answer.
 */
function allowLocalRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  boundHost: string
): boolean {
  const host = req.headers.host ?? '';
  const onLoopback = LOCAL_HOST.test(boundHost) || boundHost === '::1';
  if (onLoopback && host !== '' && !LOCAL_HOST.test(host.replace(/:\d+$/, ''))) return false;
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  let page: URL;
  try {
    page = new URL(origin);
  } catch {
    return false;
  }
  if (!LOCAL_HOST.test(page.hostname) && page.host !== host) return false;
  res.setHeader('access-control-allow-origin', origin);
  res.setHeader('vary', 'Origin');
  return true;
}

/**
 * Starts the zero-dependency Node HTTP telemetry server that hosts:
 * - `/`               -> Dense Wireshark/Linear Engineering Workbench UI
 * - `/probe.js`       -> Drop-in DOM telemetry collector for live browser pages
 * - `/api/fixtures`   -> Built-in pathological CSS layout scenarios
 * - `/api/analyze`    -> POST HTML/CSS markup or raw DOM nodes -> returns `ScenePhysicsReport`
 * - `/api/patch`      -> POST HTML/CSS + `CssPatchSuggestion` -> returns patched HTML + updated `ScenePhysicsReport`
 * - `/api/ingest`     -> POST live browser DOM snapshot from `/probe.js`
 * - `/api/latest`     -> GET most recently ingested live snapshot report
 */
export function startKinematicServer(
  options: KinematicServerOptions = {}
): Promise<KinematicServerHandle> {
  const requestedPort = options.port ?? 4310;
  const host = options.host ?? '127.0.0.1';

  let latestReport: ScenePhysicsReport = analyzeHtmlMarkup(
    BUILTIN_FIXTURES[0].html,
    {
      sceneId: BUILTIN_FIXTURES[0].id,
      sceneTitle: BUILTIN_FIXTURES[0].name,
      viewportWidth: BUILTIN_FIXTURES[0].viewportWidth,
      viewportHeight: BUILTIN_FIXTURES[0].viewportHeight
    }
  );

  const uiDir = resolveUiDirectory();

  const server = http.createServer(async (req, res) => {
    const method = req.method || 'GET';
    const rawUrl = req.url || '/';
    const pathname = rawUrl.split(/[?#]/)[0];

    // Apps on any localhost port can stream to /api/ingest; other websites can't use the server.
    if (!allowLocalRequest(req, res, host)) {
      sendJson(res, 403, { error: 'Only pages on this computer can use this server' });
      return;
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      if (method === 'GET' && pathname === '/api/fixtures') {
        sendJson(res, 200, { fixtures: BUILTIN_FIXTURES });
        return;
      }

      if (method === 'GET' && pathname === '/api/latest') {
        sendJson(res, 200, { report: latestReport });
        return;
      }

      if (method === 'GET' && pathname === '/probe.js') {
        const address = server.address();
        const boundPort = typeof address === 'object' && address ? address.port : requestedPort;
        const script = generateBrowserProbeScript(`http://${host}:${boundPort}`);
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end(script);
        return;
      }

      if (method === 'POST' && pathname === '/api/analyze') {
        const body = await readJsonBody<{
          html?: string;
          fixtureId?: string;
          viewportWidth?: number;
          viewportHeight?: number;
          devicePixelRatio?: number;
        }>(req);

        let html = body.html;
        let title = 'Custom HTML/CSS Buffer';
        let id = 'custom-buffer';

        if (!html && body.fixtureId) {
          const found = getFixtureById(body.fixtureId);
          if (found) {
            html = found.html;
            title = found.name;
            id = found.id;
          }
        }

        if (!html) {
          sendJson(res, 400, { error: 'Missing html or valid fixtureId in request body' });
          return;
        }

        const report = analyzeHtmlMarkup(html, {
          sceneId: id,
          sceneTitle: title,
          viewportWidth: body.viewportWidth ?? 960,
          viewportHeight: body.viewportHeight ?? 600,
          devicePixelRatio: body.devicePixelRatio ?? 1
        });
        latestReport = report;
        sendJson(res, 200, { html, report });
        return;
      }

      if (method === 'POST' && pathname === '/api/patch') {
        const body = await readJsonBody<{
          html: string;
          patch?: CssPatchSuggestion;
          patches?: CssPatchSuggestion[];
          viewportWidth?: number;
          viewportHeight?: number;
          devicePixelRatio?: number;
        }>(req);

        if (!body.html) {
          sendJson(res, 400, { error: 'Missing html field' });
          return;
        }

        let mutatedHtml = body.html;
        const list = body.patches || (body.patch ? [body.patch] : []);
        for (const p of list) {
          mutatedHtml = applyCssPatchToHtml(mutatedHtml, p);
        }

        const report = analyzeHtmlMarkup(mutatedHtml, {
          sceneId: 'patched-scene',
          sceneTitle: 'Patched Layout Frame',
          viewportWidth: body.viewportWidth ?? 960,
          viewportHeight: body.viewportHeight ?? 600,
          devicePixelRatio: body.devicePixelRatio ?? 1
        });
        latestReport = report;
        sendJson(res, 200, { html: mutatedHtml, report });
        return;
      }

      if (method === 'POST' && pathname === '/api/ingest') {
        const body = await readJsonBody<{
          sceneId?: string;
          sceneTitle?: string;
          viewport?: { width: number; height: number; devicePixelRatio: number };
          nodes: any[];
        }>(req);

        if (!Array.isArray(body.nodes)) {
          sendJson(res, 400, { error: 'Expected nodes array in payload' });
          return;
        }

        latestReport = analyzeLayoutPhysics({
          sceneId: body.sceneId || 'live-browser-dom',
          sceneTitle: body.sceneTitle || 'Live Browser DOM Snapshot',
          viewport: body.viewport,
          nodes: body.nodes
        });
        sendJson(res, 200, { status: 'ok', report: latestReport });
        return;
      }

      // Serve static workbench UI assets
      if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        serveStaticFile(res, path.join(uiDir, 'index.html'), 'text/html; charset=utf-8');
        return;
      }
      if (method === 'GET' && pathname === '/styles.css') {
        serveStaticFile(res, path.join(uiDir, 'styles.css'), 'text/css; charset=utf-8');
        return;
      }
      if (method === 'GET' && pathname === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
      }
      if (method === 'GET' && pathname === '/app.js') {
        serveStaticFile(res, path.join(uiDir, 'app.js'), 'application/javascript; charset=utf-8');
        return;
      }

      sendJson(res, 404, { error: `Not found: ${pathname}` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendJson(res, err instanceof SyntaxError ? 400 : 500, { error: msg });
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, host, () => {
      const address = server.address();
      const actualPort = typeof address === 'object' && address ? address.port : requestedPort;
      resolve({
        server,
        port: actualPort,
        url: `http://${host}:${actualPort}`,
        close: () =>
          new Promise<void>((resClose, rejClose) => {
            if (typeof server.closeAllConnections === "function") server.closeAllConnections(); server.close((err) => (err ? rejClose(err) : resClose()));
          })
      });
    });
  });
}

function resolveUiDirectory(): string {
  const candidates = [
    path.resolve(__dirname, '../ui'),
    path.resolve(__dirname, '../../dist/ui'),
    path.resolve(__dirname, '../../src/ui')
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return candidates[0];
}

function serveStaticFile(
  res: http.ServerResponse,
  filePath: string,
  contentType: string
): void {
  if (!fs.existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`Missing static asset: ${path.basename(filePath)}`);
    return;
  }
  const content = fs.readFileSync(filePath);
  res.writeHead(200, { 'Content-Type': contentType });
  res.end(content);
}

function sendJson(res: http.ServerResponse, statusCode: number, payload: unknown): void {
  const raw = JSON.stringify(payload);
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(raw);
}

function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? (JSON.parse(raw) as T) : ({} as T));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}
