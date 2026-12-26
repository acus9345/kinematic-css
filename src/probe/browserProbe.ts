/**
 * Generates the self-contained browser runtime probe script (`probe.js`) that can be injected
 * into any live web application via `<script src="http://localhost:4310/probe.js"></script>`
 * to stream real-time `RawDomNode[]` snapshots (`getComputedStyle` + `getBoundingClientRect`)
 * back to the Kinematic CSS Workbench.
 */
export function generateBrowserProbeScript(serverOrigin = 'http://localhost:4310'): string {
  return `(function () {
  const SERVER_ORIGIN = ${JSON.stringify(serverOrigin)};
  const INTERACTIVE = new Set(['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA', 'SUMMARY']);

  function parsePx(v) {
    const n = parseFloat(v || '0');
    return Number.isNaN(n) ? 0 : n;
  }

  function formatSelector(el) {
    let s = el.tagName.toLowerCase();
    if (el.id) s += '#' + CSS.escape(el.id);
    if (el.classList && el.classList.length > 0) {
      s += '.' + Array.from(el.classList).slice(0, 2).map((c) => CSS.escape(c)).join('.');
    }
    return s;
  }

  function captureDomSnapshot() {
    const nodes = [];
    const idMap = new WeakMap();
    let seq = 0;

    function walk(el, parentId) {
      if (!el || el.nodeType !== 1) return null;
      const tag = el.tagName.toLowerCase();
      if (tag === 'script' || tag === 'style' || tag === 'meta' || tag === 'link') return null;

      const id = 'dom-' + (seq++);
      idMap.set(el, id);

      const cs = window.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const childIds = [];

      const record = {
        id,
        tagName: tag,
        selector: formatSelector(el),
        parentId,
        childIds,
        textLength: (el.innerText || '').trim().length,
        isInteractive: INTERACTIVE.has(el.tagName) || cs.cursor === 'pointer',
        intrinsicMinWidth: Math.max(el.scrollWidth, rect.width),
        intrinsicMinHeight: Math.max(el.scrollHeight, rect.height),
        intrinsicPreferredWidth: Math.max(el.scrollWidth, rect.width),
        intrinsicPreferredHeight: Math.max(el.scrollHeight, rect.height),
        scrollWidth: el.scrollWidth,
        scrollHeight: el.scrollHeight,
        clientWidth: el.clientWidth,
        clientHeight: el.clientHeight,
        rect: {
          x: Number((rect.left + window.scrollX).toFixed(3)),
          y: Number((rect.top + window.scrollY).toFixed(3)),
          width: Number(rect.width.toFixed(3)),
          height: Number(rect.height.toFixed(3))
        },
        style: {
          display: cs.display,
          position: cs.position,
          zIndex: cs.zIndex,
          opacity: parseFloat(cs.opacity || '1'),
          transform: cs.transform,
          filter: cs.filter,
          backdropFilter: cs.backdropFilter || 'none',
          perspective: cs.perspective,
          isolation: cs.isolation,
          willChange: cs.willChange,
          contain: cs.contain || 'none',
          mixBlendMode: cs.mixBlendMode,
          clipPath: cs.clipPath,
          overflowX: cs.overflowX,
          overflowY: cs.overflowY,
          flexDirection: cs.flexDirection,
          flexWrap: cs.flexWrap,
          flexGrow: parseFloat(cs.flexGrow || '0'),
          flexShrink: parseFloat(cs.flexShrink || '1'),
          flexBasis: cs.flexBasis,
          justifyContent: cs.justifyContent,
          alignItems: cs.alignItems,
          gap: parsePx(cs.gap),
          rowGap: parsePx(cs.rowGap),
          columnGap: parsePx(cs.columnGap),
          gridTemplateColumns: cs.gridTemplateColumns,
          gridTemplateRows: cs.gridTemplateRows,
          width: cs.width,
          height: cs.height,
          minWidth: cs.minWidth,
          minHeight: cs.minHeight,
          maxWidth: cs.maxWidth,
          maxHeight: cs.maxHeight,
          boxSizing: cs.boxSizing,
          whiteSpace: cs.whiteSpace,
          margin: {
            top: parsePx(cs.marginTop),
            right: parsePx(cs.marginRight),
            bottom: parsePx(cs.marginBottom),
            left: parsePx(cs.marginLeft)
          },
          padding: {
            top: parsePx(cs.paddingTop),
            right: parsePx(cs.paddingRight),
            bottom: parsePx(cs.paddingBottom),
            left: parsePx(cs.paddingLeft)
          },
          border: {
            top: parsePx(cs.borderTopWidth),
            right: parsePx(cs.borderRightWidth),
            bottom: parsePx(cs.borderBottomWidth),
            left: parsePx(cs.borderLeftWidth)
          }
        }
      };

      nodes.push(record);
      for (const child of Array.from(el.children)) {
        const cid = walk(child, id);
        if (cid) childIds.push(cid);
      }
      return id;
    }

    walk(document.body, null);

    return {
      sceneId: 'browser-' + Date.now(),
      sceneTitle: document.title || window.location.pathname,
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
        devicePixelRatio: window.devicePixelRatio || 1
      },
      nodes
    };
  }

  async function pushSnapshot() {
    try {
      const payload = captureDomSnapshot();
      await fetch(SERVER_ORIGIN + '/api/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
    } catch (err) {
      console.warn('[kinematic-css probe] Failed to stream snapshot:', err);
    }
  }

  window.__KINEMATIC_PROBE__ = { captureDomSnapshot, pushSnapshot };
  if (document.readyState === 'complete') {
    pushSnapshot();
  } else {
    window.addEventListener('load', pushSnapshot);
  }
})();
`;
}
