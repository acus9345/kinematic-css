import { analyzeHtmlMarkup } from '../engine/analyzer';
import { BUILTIN_FIXTURES, getFixtureById } from '../engine/fixtures';
import { applyCssPatchToHtml } from '../engine/layoutSolver';
import {
  CssPatchSuggestion,
  LayoutAnomaly,
  NodePhysicsTelemetry,
  ScenePhysicsReport
} from '../types/physics';

interface WorkbenchState {
  activeFixtureId: string;
  htmlBuffer: string;
  viewportWidth: number;
  viewportHeight: number;
  devicePixelRatio: number;
  zoom: number;
  selectedNodeId: string | null;
  filterQuery: string;
  layers: {
    vectors: boolean;
    springs: boolean;
    basis: boolean;
    bleed: boolean;
    subpx: boolean;
  };
  report: ScenePhysicsReport;
}

export function initWorkbenchApp(): void {
  const initialFixture = BUILTIN_FIXTURES[0];
  const initialReport = analyzeHtmlMarkup(initialFixture.html, {
    sceneId: initialFixture.id,
    sceneTitle: initialFixture.name,
    viewportWidth: initialFixture.viewportWidth,
    viewportHeight: initialFixture.viewportHeight,
    devicePixelRatio: 1
  });

  const state: WorkbenchState = {
    activeFixtureId: initialFixture.id,
    htmlBuffer: initialFixture.html,
    viewportWidth: initialFixture.viewportWidth,
    viewportHeight: initialFixture.viewportHeight,
    devicePixelRatio: 1,
    zoom: 0.9,
    selectedNodeId: initialReport.anomalies[0]?.nodeId ?? initialReport.nodes[1]?.node.id ?? null,
    filterQuery: '',
    layers: {
      vectors: true,
      springs: true,
      basis: true,
      bleed: true,
      subpx: true
    },
    report: initialReport
  };

  // Populate fixture selector
  const fixtureSelect = document.getElementById('fixture-select') as HTMLSelectElement;
  if (fixtureSelect) {
    fixtureSelect.innerHTML = BUILTIN_FIXTURES.map(
      (f) => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.name)}</option>`
    ).join('');
    fixtureSelect.addEventListener('change', () => {
      const f = getFixtureById(fixtureSelect.value);
      if (!f) return;
      state.activeFixtureId = f.id;
      state.htmlBuffer = f.html;
      state.viewportWidth = f.viewportWidth;
      state.viewportHeight = f.viewportHeight;
      syncInputsFromState(state);
      recomputePhysics(state, f.name);
      state.selectedNodeId =
        state.report.anomalies[0]?.nodeId ?? state.report.nodes[1]?.node.id ?? null;
      renderAll(state);
    });
  }

  // Viewport & zoom inputs
  const vpW = document.getElementById('vp-width') as HTMLInputElement;
  const vpH = document.getElementById('vp-height') as HTMLInputElement;
  const vpDpr = document.getElementById('vp-dpr') as HTMLSelectElement;
  const zoomSel = document.getElementById('zoom-select') as HTMLSelectElement;

  const onViewportChange = () => {
    state.viewportWidth = Math.max(240, parseInt(vpW.value, 10) || 960);
    state.viewportHeight = Math.max(200, parseInt(vpH.value, 10) || 600);
    state.devicePixelRatio = parseFloat(vpDpr.value) || 1;
    recomputePhysics(state);
    renderAll(state);
  };

  vpW?.addEventListener('change', onViewportChange);
  vpH?.addEventListener('change', onViewportChange);
  vpDpr?.addEventListener('change', onViewportChange);
  zoomSel?.addEventListener('change', () => {
    state.zoom = parseFloat(zoomSel.value) || 0.9;
    renderBlueprintSvg(state);
  });

  // Layer toggles
  const bindToggle = (id: string, key: keyof WorkbenchState['layers']) => {
    const el = document.getElementById(id) as HTMLInputElement | null;
    el?.addEventListener('change', () => {
      state.layers[key] = el.checked;
      renderBlueprintSvg(state);
    });
  };
  bindToggle('chk-vectors', 'vectors');
  bindToggle('chk-springs', 'springs');
  bindToggle('chk-basis', 'basis');
  bindToggle('chk-bleed', 'bleed');
  bindToggle('chk-subpx', 'subpx');

  // Top action buttons
  const htmlEditor = document.getElementById('html-buffer') as HTMLTextAreaElement;
  document.getElementById('btn-resolve')?.addEventListener('click', () => {
    if (htmlEditor) {
      state.htmlBuffer = htmlEditor.value;
    }
    recomputePhysics(state);
    renderAll(state);
  });

  document.getElementById('btn-reset-fixture')?.addEventListener('click', () => {
    const f = getFixtureById(state.activeFixtureId) || BUILTIN_FIXTURES[0];
    state.htmlBuffer = f.html;
    syncInputsFromState(state);
    recomputePhysics(state, f.name);
    renderAll(state);
  });

  document.getElementById('btn-autopatch')?.addEventListener('click', () => {
    if (state.report.anomalies.length === 0) return;
    let patched = state.htmlBuffer;
    for (const anom of state.report.anomalies) {
      patched = applyCssPatchToHtml(patched, anom.patch);
    }
    state.htmlBuffer = patched;
    syncInputsFromState(state);
    recomputePhysics(state, `${state.report.sceneTitle} [PATCHED]`);
    renderAll(state);
  });

  document.getElementById('btn-export')?.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state.report, null, 2)], {
      type: 'application/json'
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kinematic-report-${state.report.sceneId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  // Keyboard shortcut Ctrl+Enter / Cmd+Enter to solve buffer
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      if (htmlEditor) {
        state.htmlBuffer = htmlEditor.value;
      }
      recomputePhysics(state);
      renderAll(state);
    }
  });

  // Dissector filter input
  const filterInput = document.getElementById('dissector-filter') as HTMLInputElement;
  filterInput?.addEventListener('input', () => {
    state.filterQuery = filterInput.value.trim().toLowerCase();
    renderDissectorTable(state);
  });

  // View & Sidebar tab switching
  setupTabs('[data-view]', (val) => {
    document.getElementById('view-blueprint')?.classList.toggle('hidden', val !== 'blueprint');
    document.getElementById('view-stacking')?.classList.toggle('hidden', val !== 'stacking');
  });

  setupTabs('[data-side]', (val) => {
    document.getElementById('side-inspector')?.classList.toggle('hidden', val !== 'inspector');
    document.getElementById('side-mutator')?.classList.toggle('hidden', val !== 'mutator');
    document.getElementById('side-anomalies')?.classList.toggle('hidden', val !== 'anomalies');
  });

  syncInputsFromState(state);
  renderAll(state);
}

function syncInputsFromState(state: WorkbenchState): void {
  const htmlEditor = document.getElementById('html-buffer') as HTMLTextAreaElement | null;
  if (htmlEditor) htmlEditor.value = state.htmlBuffer;
  const vpW = document.getElementById('vp-width') as HTMLInputElement | null;
  if (vpW) vpW.value = String(state.viewportWidth);
  const vpH = document.getElementById('vp-height') as HTMLInputElement | null;
  if (vpH) vpH.value = String(state.viewportHeight);
}

function recomputePhysics(state: WorkbenchState, customTitle?: string): void {
  const f = getFixtureById(state.activeFixtureId);
  state.report = analyzeHtmlMarkup(state.htmlBuffer, {
    sceneId: state.activeFixtureId,
    sceneTitle: customTitle || f?.name || 'Custom Layout Frame',
    viewportWidth: state.viewportWidth,
    viewportHeight: state.viewportHeight,
    devicePixelRatio: state.devicePixelRatio
  });
}

function applySinglePatch(state: WorkbenchState, patch: CssPatchSuggestion): void {
  state.htmlBuffer = applyCssPatchToHtml(state.htmlBuffer, patch);
  syncInputsFromState(state);
  recomputePhysics(state, `${state.report.sceneTitle} [PATCHED]`);
  renderAll(state);
}

function renderAll(state: WorkbenchState): void {
  renderKpiStrip(state);
  renderBlueprintSvg(state);
  renderStackingView(state);
  renderNodeInspector(state);
  renderAnomalyCards(state);
  renderDissectorTable(state);
}

function renderKpiStrip(state: WorkbenchState): void {
  const s = state.report.summary;
  const f = getFixtureById(state.activeFixtureId);
  setText('kpi-health', `${s.healthScore}/100`);
  setText('kpi-nodes', String(s.totalNodes));
  setText('kpi-stacking', String(s.stackingContextCount));
  setText('kpi-max-stress', `${s.maxStressScore}%`);
  setText('kpi-mean-stress', `${s.meanStressScore}%`);
  setText('kpi-crit', String(s.criticalCount));
  setText('kpi-warn', String(s.warningCount));
  setText('kpi-scene-desc', f ? f.description : state.report.sceneTitle);
  setText('tab-fault-count', String(s.totalAnomalies));

  const led = document.getElementById('status-led');
  if (led) {
    led.className =
      'sys-led ' +
      (s.criticalCount > 0 ? 'led-crit' : s.warningCount > 0 ? 'led-warn' : '');
  }
}

function renderBlueprintSvg(state: WorkbenchState): void {
  const svg = document.getElementById('blueprint-svg');
  if (!svg) return;

  const padLeft = 36;
  const padTop = 28;
  const vpW = state.report.viewport.width;
  const vpH = state.report.viewport.height;

  // Determine max right/bottom in case of overflow bleed
  let maxX = vpW + 40;
  let maxY = vpH + 40;
  for (const item of state.report.nodes) {
    maxX = Math.max(maxX, item.node.rect.x + item.node.rect.width + 60);
    maxY = Math.max(maxY, item.node.rect.y + item.node.rect.height + 60);
  }

  const totalW = Math.round((maxX + padLeft) * state.zoom);
  const totalH = Math.round((maxY + padTop) * state.zoom);

  svg.setAttribute('width', String(totalW));
  svg.setAttribute('height', String(totalH));
  svg.setAttribute('viewBox', `0 0 ${maxX + padLeft} ${maxY + padTop}`);

  const parts: string[] = [];

  // SVG Defs for cross-hatch bleed pattern and vector arrowheads
  parts.push(`
    <defs>
      <pattern id="bleed-hatch" width="8" height="8" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
        <line x1="0" y1="0" x2="0" y2="8" stroke="#f43f5e" stroke-width="2" stroke-opacity="0.55" />
      </pattern>
      <marker id="arrow-tensile" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="#22d3ee" />
      </marker>
      <marker id="arrow-compress" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="#f59e0b" />
      </marker>
      <marker id="arrow-crit" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="#f43f5e" />
      </marker>
    </defs>
  `);

  // Top & Left CAD coordinate rulers
  parts.push(`<rect x="0" y="0" width="${maxX + padLeft}" height="${padTop}" fill="#0e131a" />`);
  parts.push(`<rect x="0" y="0" width="${padLeft}" height="${maxY + padTop}" fill="#0e131a" />`);
  for (let x = 0; x <= maxX; x += 100) {
    const sx = padLeft + x;
    parts.push(`<line x1="${sx}" y1="18" x2="${sx}" y2="${padTop}" stroke="#334155" stroke-width="1" />`);
    parts.push(`<text x="${sx + 3}" y="14" fill="#64748b" font-family="monospace" font-size="9">${x}px</text>`);
  }
  for (let y = 0; y <= maxY; y += 100) {
    const sy = padTop + y;
    parts.push(`<line x1="24" y1="${sy}" x2="${padLeft}" y2="${sy}" stroke="#334155" stroke-width="1" />`);
    parts.push(`<text x="3" y="${sy + 10}" fill="#64748b" font-family="monospace" font-size="9">${y}</text>`);
  }

  // Viewport Boundary Box
  parts.push(`
    <rect
      x="${padLeft}"
      y="${padTop}"
      width="${vpW}"
      height="${vpH}"
      fill="rgba(15, 23, 42, 0.35)"
      stroke="#334155"
      stroke-width="1"
      stroke-dasharray="4 2"
    />
    <text x="${padLeft + vpW - 115}" y="${padTop + vpH - 6}" fill="#475569" font-family="monospace" font-size="9">
      VIEWPORT ${vpW}×${vpH}px
    </text>
  `);

  // Render Overflow Bleed Hatch Zones first
  if (state.layers.bleed) {
    for (const culprit of state.report.overflowCulprits) {
      const container = state.report.nodes.find((n) => n.node.id === culprit.containerId)?.node;
      const offender = state.report.nodes.find((n) => n.node.id === culprit.culpritNodeId)?.node;
      if (container && offender && culprit.overflowXBleedPx > 0) {
        const bleedStartX = padLeft + container.rect.x + container.rect.width;
        const bleedY = padTop + offender.rect.y;
        const bleedW = culprit.overflowXBleedPx;
        const bleedH = offender.rect.height;
        parts.push(`
          <rect
            x="${bleedStartX}"
            y="${bleedY}"
            width="${bleedW}"
            height="${bleedH}"
            fill="url(#bleed-hatch)"
            stroke="#f43f5e"
            stroke-width="1.5"
          />
          <text
            x="${bleedStartX + 4}"
            y="${bleedY - 4}"
            fill="#f43f5e"
            font-family="monospace"
            font-size="9"
            font-weight="bold"
          >BLEED +${Math.round(bleedW)}px</text>
        `);
      }
    }
  }

  // Render each DOM Node
  for (const item of state.report.nodes) {
    const { node, tension, subpixel, anomalyCodes } = item;
    if (node.tagName === 'body' && node.id === 'node-0') continue;

    const rx = padLeft + node.rect.x;
    const ry = padTop + node.rect.y;
    const rw = Math.max(2, node.rect.width);
    const rh = Math.max(2, node.rect.height);

    const isSelected = state.selectedNodeId === node.id;
    const hasCrit = anomalyCodes.some((c) =>
      ['FLEX-STARVE', 'GRID-TRACK-BLOWOUT', 'OVF-BLEED-X', 'Z-INDEX-TRAP'].includes(c)
    );
    const hasWarn = anomalyCodes.length > 0 && !hasCrit;

    let strokeColor = '#475569';
    let fillColor = 'rgba(30, 41, 59, 0.42)';
    if (hasCrit) {
      strokeColor = '#f43f5e';
      fillColor = 'rgba(244, 63, 94, 0.12)';
    } else if (hasWarn) {
      strokeColor = '#f59e0b';
      fillColor = 'rgba(245, 158, 11, 0.10)';
    } else if (tension.vector.regime === 'tensile') {
      strokeColor = '#22d3ee';
      fillColor = 'rgba(34, 211, 238, 0.08)';
    } else if (tension.vector.regime === 'compressive') {
      strokeColor = '#f59e0b';
      fillColor = 'rgba(245, 158, 11, 0.08)';
    }

    if (isSelected) {
      strokeColor = '#38bdf8';
    }

    // 1. Basis Ghost Outline (shows where the element wanted to be before flex/grid stress)
    if (
      state.layers.basis &&
      tension.axis === 'horizontal' &&
      Math.abs(tension.displacementPx) > 4
    ) {
      const basisW = Math.max(4, tension.basisMainSize);
      parts.push(`
        <rect
          x="${rx}"
          y="${ry - 2}"
          width="${basisW}"
          height="${rh + 4}"
          fill="none"
          stroke="#38bdf8"
          stroke-width="1"
          stroke-dasharray="3 3"
          opacity="0.65"
        />
      `);
    }

    // 2. Solved Bounding Box
    parts.push(`
      <g class="svg-node" data-node-id="${escapeHtml(node.id)}" style="cursor:pointer">
        <rect
          x="${rx}"
          y="${ry}"
          width="${rw}"
          height="${rh}"
          fill="${fillColor}"
          stroke="${strokeColor}"
          stroke-width="${isSelected ? 2 : 1}"
        />
        <text
          x="${rx + 5}"
          y="${ry + 12}"
          fill="#e2e8f0"
          font-family="monospace"
          font-size="9.5"
        >${escapeHtml(node.selector.slice(0, 28))} [${Math.round(rw)}×${Math.round(rh)}]</text>
      </g>
    `);

    // 3. Mechanical Spring Coils along Flex/Grid axis
    if (
      state.layers.springs &&
      tension.axis === 'horizontal' &&
      (Math.abs(tension.displacementPx) > 4 || tension.isStarvingSiblings)
    ) {
      const midY = ry + rh / 2 + 4;
      const coilStartX = rx + 8;
      const coilEndX = rx + Math.max(24, Math.min(rw - 8, 180));
      const coilColor = tension.isStarvingSiblings
        ? '#f43f5e'
        : tension.displacementPx < 0
        ? '#f59e0b'
        : '#22d3ee';
      const coils = tension.displacementPx < 0 ? 10 : 6;
      const springPath = buildSpringSvgPath(coilStartX, midY, coilEndX, midY, coils, 4);
      parts.push(`<path d="${springPath}" fill="none" stroke="${coilColor}" stroke-width="1.2" opacity="0.85" />`);
    }

    // 4. Force Vector Arrow
    if (
      state.layers.vectors &&
      (tension.vector.magnitude >= 0.5 || tension.isStarvingSiblings)
    ) {
      const cy = ry + rh - 8;
      const cx = rx + rw / 2;
      const signedF = tension.vector.fx !== 0 ? tension.vector.fx : tension.vector.fy;
      const arrowLen = Math.min(60, Math.max(22, Math.abs(signedF) * 2.2));
      const dir = signedF >= 0 ? 1 : -1;
      const x2 = cx + dir * arrowLen;
      const marker = tension.isStarvingSiblings
        ? 'url(#arrow-crit)'
        : signedF >= 0
        ? 'url(#arrow-tensile)'
        : 'url(#arrow-compress)';
      const vecColor = tension.isStarvingSiblings
        ? '#f43f5e'
        : signedF >= 0
        ? '#22d3ee'
        : '#f59e0b';

      parts.push(`
        <line
          x1="${cx}"
          y1="${cy}"
          x2="${x2}"
          y2="${cy}"
          stroke="${vecColor}"
          stroke-width="1.5"
          marker-end="${marker}"
        />
        <text
          x="${cx + 4}"
          y="${cy - 3}"
          fill="${vecColor}"
          font-family="monospace"
          font-size="8.5"
        >${signedF >= 0 ? '+' : ''}${signedF}lu (σ:${tension.stressScore}%)</text>
      `);
    }

    // 5. Subpixel Quantization Callout
    if (state.layers.subpx && subpixel.hasDrift) {
      parts.push(`
        <rect x="${rx + rw - 46}" y="${ry + 2}" width="44" height="12" fill="#0f172a" stroke="#38bdf8" stroke-width="0.7" />
        <text x="${rx + rw - 43}" y="${ry + 10}" fill="#38bdf8" font-family="monospace" font-size="8">
          Δ${subpixel.maxRemainderPx.toFixed(2)}px
        </text>
      `);
    }
  }

  svg.innerHTML = parts.join('\n');

  // Attach click handlers on SVG nodes
  svg.querySelectorAll('.svg-node').forEach((g) => {
    g.addEventListener('click', () => {
      const id = g.getAttribute('data-node-id');
      if (id) {
        state.selectedNodeId = id;
        renderAll(state);
      }
    });
  });
}

function buildSpringSvgPath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  coils: number,
  amplitude: number
): string {
  const dx = x2 - x1;
  const step = dx / (coils * 2);
  let d = `M ${x1.toFixed(1)} ${y1.toFixed(1)}`;
  for (let i = 1; i <= coils * 2; i++) {
    const cx = x1 + step * i;
    const cy = i === coils * 2 ? y2 : y1 + (i % 2 === 1 ? -amplitude : amplitude);
    d += ` L ${cx.toFixed(1)} ${cy.toFixed(1)}`;
  }
  return d;
}

function renderStackingView(state: WorkbenchState): void {
  const container = document.getElementById('stacking-tree-container');
  if (!container) return;

  const trapAnoms = new Set(
    state.report.anomalies
      .filter((a) => a.code === 'Z-INDEX-TRAP')
      .map((a) => a.nodeId)
  );

  container.innerHTML = state.report.stackingTree
    .map((ctx) => {
      const isTrapped = trapAnoms.has(ctx.domNodeId);
      const indentPx = ctx.depth * 18;
      return `
        <div class="ctx-card ${isTrapped ? 'ctx-trap' : ''}" style="margin-left:${indentPx}px">
          <div>
            <strong>${escapeHtml(ctx.selector)}</strong>
            <div class="mono-dim">${escapeHtml(ctx.id)} (depth ${ctx.depth})</div>
          </div>
          <div>
            <span>Trigger: <code>${escapeHtml(ctx.reason)}</code></span>
            ${
              isTrapped
                ? `<div class="val-crit">TRAP: Declared z:${ctx.declaredZIndex} capped by ancestor plane</div>`
                : ''
            }
          </div>
          <div style="text-align:right">
            <div>EFF Z: <strong>${ctx.effectiveZIndex}</strong></div>
            <div class="mono-dim">DECL Z: ${ctx.declaredZIndex ?? 'auto'}</div>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderNodeInspector(state: WorkbenchState): void {
  const container = document.getElementById('node-inspector-content');
  if (!container) return;

  const item: NodePhysicsTelemetry | undefined =
    state.report.nodes.find((n) => n.node.id === state.selectedNodeId) ??
    state.report.nodes[0];

  if (!item) {
    container.innerHTML = `<div class="mono-dim">Select any node in the blueprint or dissector table.</div>`;
    return;
  }

  const { node, tension, stacking, subpixel } = item;
  const nodeAnoms = state.report.anomalies.filter(
    (a) => a.nodeId === node.id || a.patch.targetNodeId === node.id
  );

  container.innerHTML = `
    <div class="insp-section">
      <div class="insp-sec-title">
        <span>IDENTITY &amp; SOLVED GEOMETRY</span>
        <span>${escapeHtml(node.id)}</span>
      </div>
      <div class="insp-rows">
        <div class="insp-kv insp-kv-full"><span class="insp-k">SELECTOR</span><span class="insp-v">${escapeHtml(node.selector)}</span></div>
        <div class="insp-kv"><span class="insp-k">DISPLAY</span><span class="insp-v">${escapeHtml(node.style.display)}</span></div>
        <div class="insp-kv"><span class="insp-k">POSITION</span><span class="insp-v">${escapeHtml(node.style.position)}</span></div>
        <div class="insp-kv"><span class="insp-k">X / Y</span><span class="insp-v">${node.rect.x}px, ${node.rect.y}px</span></div>
        <div class="insp-kv"><span class="insp-k">WIDTH × HEIGHT</span><span class="insp-v">${node.rect.width}px × ${node.rect.height}px</span></div>
        <div class="insp-kv"><span class="insp-k">MIN-CONTENT W</span><span class="insp-v">${node.intrinsicMinWidth}px</span></div>
        <div class="insp-kv"><span class="insp-k">MAX-CONTENT W</span><span class="insp-v">${node.intrinsicPreferredWidth}px</span></div>
      </div>
    </div>

    <div class="insp-section">
      <div class="insp-sec-title">
        <span>HOOKEAN CONSTRAINT TENSION</span>
        <span>REGIME: ${escapeHtml(tension.vector.regime.toUpperCase())}</span>
      </div>
      <div class="insp-rows">
        <div class="insp-kv"><span class="insp-k">BASIS MAIN</span><span class="insp-v">${tension.basisMainSize}px</span></div>
        <div class="insp-kv"><span class="insp-k">SOLVED MAIN</span><span class="insp-v">${tension.solvedMainSize}px</span></div>
        <div class="insp-kv"><span class="insp-k">DISPLACEMENT (Δ)</span><span class="insp-v">${tension.displacementPx >= 0 ? '+' : ''}${tension.displacementPx}px</span></div>
        <div class="insp-kv"><span class="insp-k">STRAIN RATIO (ε)</span><span class="insp-v">${(tension.strainRatio * 100).toFixed(1)}%</span></div>
        <div class="insp-kv"><span class="insp-k">FORCE VECTOR</span><span class="insp-v">(${tension.vector.fx}, ${tension.vector.fy}) lu</span></div>
        <div class="insp-kv"><span class="insp-k">STRESS SCORE (σ)</span><span class="insp-v ${tension.stressScore >= 60 ? 'val-crit' : ''}">${tension.stressScore}/100</span></div>
        <div class="insp-kv"><span class="insp-k">FLEX GROW / SHRINK</span><span class="insp-v">${node.style.flexGrow} / ${node.style.flexShrink}</span></div>
        <div class="insp-kv"><span class="insp-k">MIN-WIDTH PROP</span><span class="insp-v">${escapeHtml(node.style.minWidth)}</span></div>
      </div>
    </div>

    <div class="insp-section">
      <div class="insp-sec-title">
        <span>STACKING CONTEXT &amp; SUBPIXEL</span>
        <span>CTX DEPTH: ${stacking.contextDepth}</span>
      </div>
      <div class="insp-rows">
        <div class="insp-kv"><span class="insp-k">CREATES CTX</span><span class="insp-v">${stacking.createsContext ? 'YES' : 'NO'}</span></div>
        <div class="insp-kv"><span class="insp-k">OWNING CTX</span><span class="insp-v">${escapeHtml(stacking.owningContextId)}</span></div>
        <div class="insp-kv"><span class="insp-k">DECLARED Z</span><span class="insp-v">${stacking.declaredZIndex ?? 'auto'}</span></div>
        <div class="insp-kv"><span class="insp-k">EFFECTIVE Z</span><span class="insp-v">${stacking.effectiveZIndex}${stacking.isZIndexInert ? ' (INERT)' : ''}</span></div>
        <div class="insp-kv insp-kv-full"><span class="insp-k">CTX TRIGGER</span><span class="insp-v">${escapeHtml(stacking.reason || 'none')}</span></div>
        <div class="insp-kv insp-kv-full"><span class="insp-k">SUBPIXEL DRIFT</span><span class="insp-v">${subpixel.hasDrift ? `MAX Δ ${subpixel.maxRemainderPx}px` : '0px (ALIGNED)'}</span></div>
      </div>
    </div>

    ${
      nodeAnoms.length > 0
        ? `<div class="insp-section">
            <div class="insp-sec-title"><span>NODE REMEDIATION PATCHES (${nodeAnoms.length})</span></div>
            <div style="padding:6px;display:flex;flex-direction:column;gap:6px">
              ${nodeAnoms
                .map(
                  (a) => `
                  <div class="anom-patch-box">
                    <span><strong>[${escapeHtml(a.code)}]</strong> ${escapeHtml(a.patch.summary)}</span>
                    <button class="sys-btn-xs btn-apply-patch" data-anom-id="${escapeHtml(a.id)}">APPLY PATCH</button>
                  </div>
                `
                )
                .join('')}
            </div>
          </div>`
        : ''
    }
  `;

  container.querySelectorAll('.btn-apply-patch').forEach((btn) => {
    btn.addEventListener('click', () => {
      const anomId = btn.getAttribute('data-anom-id');
      const anom = state.report.anomalies.find((a) => a.id === anomId);
      if (anom) {
        applySinglePatch(state, anom.patch);
      }
    });
  });
}

function renderAnomalyCards(state: WorkbenchState): void {
  const container = document.getElementById('anomaly-cards-container');
  if (!container) return;

  if (state.report.anomalies.length === 0) {
    container.innerHTML = `
      <div class="anom-item sev-info">
        <div class="anom-title val-ok">NOMINAL MECHANICAL EQUILIBRIUM</div>
        <div class="anom-desc">Zero constraint starvation locks, Z-index ceiling traps, or overflow bleeds detected in the current frame.</div>
      </div>
    `;
    return;
  }

  container.innerHTML = state.report.anomalies
    .map((anom: LayoutAnomaly) => {
      const cssDecl = Object.entries(anom.patch.declarationsToAdd)
        .map(([k, v]) => `${k}: ${v};`)
        .join(' ');
      return `
        <div class="anom-item sev-${anom.severity}">
          <div class="anom-top">
            <span class="anom-code">${escapeHtml(anom.code)}</span>
            <span class="mono-dim">${escapeHtml(anom.selector)}</span>
          </div>
          <div class="anom-title">${escapeHtml(anom.title)}</div>
          <div class="anom-desc">${escapeHtml(anom.mechanicalExplanation)}</div>
          <div class="anom-patch-box">
            <code>${escapeHtml(anom.patch.targetSelector)} { ${escapeHtml(cssDecl)} }</code>
            <button class="sys-btn-xs btn-card-patch" data-anom-id="${escapeHtml(anom.id)}">PATCH</button>
          </div>
        </div>
      `;
    })
    .join('');

  container.querySelectorAll('.btn-card-patch').forEach((btn) => {
    btn.addEventListener('click', () => {
      const anomId = btn.getAttribute('data-anom-id');
      const found = state.report.anomalies.find((a) => a.id === anomId);
      if (found) {
        applySinglePatch(state, found.patch);
      }
    });
  });
}

function renderDissectorTable(state: WorkbenchState): void {
  const tbody = document.getElementById('dissector-tbody');
  if (!tbody) return;

  const q = state.filterQuery;
  const filtered = state.report.nodes.filter((item) => {
    if (!q) return true;
    const hay = [
      item.node.id,
      item.node.selector,
      item.node.style.display,
      item.node.style.position,
      item.tension.vector.regime,
      ...item.anomalyCodes
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });

  setText('dissector-count', `${filtered.length} / ${state.report.nodes.length} NODES`);

  tbody.innerHTML = filtered
    .map((item) => {
      const { node, tension, stacking, subpixel, anomalyCodes } = item;
      const r = node.rect;
      const isSelected = state.selectedNodeId === node.id;
      const hasCrit = anomalyCodes.some((c) =>
        ['FLEX-STARVE', 'GRID-TRACK-BLOWOUT', 'OVF-BLEED-X', 'Z-INDEX-TRAP'].includes(c)
      );

      const delta = tension.displacementPx;
      const deltaStr = `${delta >= 0 ? '+' : ''}${Math.round(delta)}px`;
      const basisSolvedStr =
        tension.axis === 'none'
          ? `${Math.round(tension.solvedMainSize)}px (flow)`
          : `${Math.round(tension.basisMainSize)} → ${Math.round(tension.solvedMainSize)}px (${deltaStr})`;

      const strainPct = `${(tension.strainRatio * 100).toFixed(1)}%`;
      const fVal = tension.axis === 'horizontal' ? tension.vector.fx : tension.vector.fy;
      const forceStr = `${fVal >= 0 ? '+' : ''}${fVal.toFixed(1)} lu`;

      const badges =
        anomalyCodes.length === 0
          ? `<span class="mono-dim">NOMINAL</span>`
          : anomalyCodes
              .map((code) => {
                const cls = ['FLEX-STARVE', 'GRID-TRACK-BLOWOUT', 'OVF-BLEED-X', 'Z-INDEX-TRAP'].includes(code)
                  ? 'badge-crit'
                  : 'badge-warn';
                return `<span class="badge-code ${cls}">${escapeHtml(code)}</span>`;
              })
              .join('');

      return `
        <tr
          class="${isSelected ? 'row-selected' : ''} ${hasCrit ? 'row-crit' : ''}"
          data-row-node-id="${escapeHtml(node.id)}"
        >
          <td>${escapeHtml(node.id)}</td>
          <td><strong>${escapeHtml(node.selector)}</strong></td>
          <td>${escapeHtml(node.style.display)} / ${escapeHtml(node.style.position)}</td>
          <td class="num">${Math.round(r.x)}, ${Math.round(r.y)} (${Math.round(r.width)}×${Math.round(r.height)})</td>
          <td class="num">${escapeHtml(basisSolvedStr)}</td>
          <td class="num ${delta < -10 ? 'val-neg' : delta > 10 ? 'val-pos' : ''}">${strainPct}</td>
          <td class="num">${forceStr}</td>
          <td>${escapeHtml(tension.vector.regime.toUpperCase())}</td>
          <td class="num ${tension.stressScore >= 60 ? 'val-crit' : ''}">${tension.stressScore}%</td>
          <td>${escapeHtml(stacking.owningContextId)} (${stacking.effectiveZIndex}/${stacking.declaredZIndex ?? 'auto'})</td>
          <td class="num">${subpixel.hasDrift ? `${subpixel.maxRemainderPx.toFixed(2)}px` : '0'}</td>
          <td>${badges}</td>
        </tr>
      `;
    })
    .join('');

  tbody.querySelectorAll('tr[data-row-node-id]').forEach((tr) => {
    tr.addEventListener('click', () => {
      const id = tr.getAttribute('data-row-node-id');
      if (id) {
        state.selectedNodeId = id;
        renderAll(state);
      }
    });
  });
}

function setupTabs(selector: string, onSelect: (val: string) => void): void {
  const tabs = Array.from(document.querySelectorAll(selector));
  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      tabs.forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      const val =
        tab.getAttribute('data-view') ||
        tab.getAttribute('data-side') ||
        '';
      onSelect(val);
    });
  });
}

function setText(id: string, text: string): void {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function escapeHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initWorkbenchApp);
  } else {
    initWorkbenchApp();
  }
}
