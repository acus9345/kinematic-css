export interface LayoutFixture {
  id: string;
  name: string;
  category: string;
  description: string;
  viewportWidth: number;
  viewportHeight: number;
  html: string;
}

export const BUILTIN_FIXTURES: LayoutFixture[] = [
  {
    id: 'flex-starvation',
    name: 'Flexbox Implicit Minimum Starvation & Crush',
    category: 'Flex Tension & Overflow',
    description:
      'A classic telemetry toolbar where a nowrap trace path lacks min-width:0, locking at its 772px min-content width, crushing the sibling rollout button from 130px down to 48px, and breaching the 560px container.',
    viewportWidth: 960,
    viewportHeight: 600,
    html: `<style>
  .toolbar-shell {
    display: flex;
    flex-direction: row;
    gap: 12px;
    width: 560px;
    padding: 12px;
    border: 1px solid #2b323d;
    box-sizing: border-box;
  }
  .badge-status {
    flex: 0 0 88px;
    height: 32px;
  }
  .trace-breadcrumb {
    flex: 1 1 220px;
    white-space: nowrap;
  }
  .btn-deploy {
    flex: 0 1 130px;
    min-width: 48px;
    height: 32px;
  }
</style>
<body>
  <div id="toolbar" class="toolbar-shell">
    <div id="status-pill" class="badge-status">SYNC-OK</div>
    <div id="breadcrumb" class="trace-breadcrumb">cluster-ap-southeast-1://prod-ingress-gateway/shard-09/telemetry-stream-dispatcher-worker-node-7748</div>
    <button id="deploy-action" class="btn-deploy">Trigger Rollout</button>
  </div>
</body>`
  },
  {
    id: 'z-index-trap',
    name: 'Stacking Context Ceiling Trap & Inert Z-Index',
    category: '3D Stacking & Occlusion',
    description:
      'A popover menu with z-index:9999 is sealed inside a header bar that applies transform:translateZ(0) (creating an isolated z:0 stacking context), causing the adjacent sticky filter bar (z-index:20) to occlude the interactive popover.',
    viewportWidth: 960,
    viewportHeight: 600,
    html: `<style>
  .workspace-frame {
    position: relative;
    width: 760px;
    height: 360px;
  }
  .header-composited {
    position: relative;
    transform: translateZ(0);
    width: 720px;
    height: 56px;
  }
  .popover-menu {
    position: absolute;
    top: 28px;
    left: 40px;
    width: 280px;
    height: 140px;
    z-index: 9999;
  }
  .sticky-filter-bar {
    position: absolute;
    top: 48px;
    left: 24px;
    width: 680px;
    height: 64px;
    z-index: 20;
  }
  .static-badge-inert {
    position: static;
    z-index: 500;
    width: 140px;
    height: 28px;
  }
</style>
<body>
  <div id="app-shell" class="workspace-frame">
    <header id="top-header" class="header-composited">
      <button id="dropdown-popover" class="popover-menu">Confirm Production Key Rotation</button>
      <div id="inert-badge" class="static-badge-inert">STATIC-Z-500</div>
    </header>
    <aside id="filter-overlay" class="sticky-filter-bar">Active Filter Layer (z-index: 20)</aside>
  </div>
</body>`
  },
  {
    id: 'grid-blowout-100vw',
    name: '100vw Scrollbar Bleed & 1fr Grid Track Blowout',
    category: 'Grid Physics & Subpixel',
    description:
      'Combines a 100vw top banner that bleeds past the vertical scrollbar with a 3-column 1fr CSS Grid where an unshrunk preformatted dump expands column 2 and fractional track division introduces 0.333px subpixel drift.',
    viewportWidth: 960,
    viewportHeight: 640,
    html: `<style>
  .full-bleed-banner {
    width: 100vw;
    height: 44px;
    box-sizing: border-box;
  }
  .metrics-grid {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr;
    gap: 10px;
    width: 500px;
    padding: 10px;
    box-sizing: border-box;
  }
  .grid-card {
    height: 80px;
  }
  .raw-dump-cell {
    white-space: nowrap;
    height: 80px;
  }
</style>
<body>
  <section id="top-banner" class="full-bleed-banner">GLOBAL TELEMETRY BANNER (100VW)</section>
  <main id="dashboard-grid" class="metrics-grid">
    <div id="col-alpha" class="grid-card">Node Alpha</div>
    <div id="col-blowout" class="raw-dump-cell">0x7fff5fbff8c0_SEGFAULT_UNCONSTRAINED_GRID_MIN_AUTO_PAYLOAD_BUFFER_OVERFLOW_0x0049A</div>
    <div id="col-gamma" class="grid-card">Node Gamma</div>
  </main>
</body>`
  },
  {
    id: 'equilibrium-clean',
    name: 'Balanced Mechanical Equilibrium (Zero Anomalies)',
    category: 'Reference Baseline',
    description:
      'A properly constrained 960px engineering layout using border-box sizing, explicit min-width:0 on fluid flex tracks, integer pixel columns, and clean stacking isolation.',
    viewportWidth: 960,
    viewportHeight: 600,
    html: `<style>
  .clean-shell {
    display: flex;
    flex-direction: row;
    gap: 16px;
    width: 640px;
    padding: 16px;
    box-sizing: border-box;
  }
  .nav-rail {
    flex: 0 0 160px;
    height: 120px;
  }
  .fluid-work-pane {
    flex: 1 1 280px;
    min-width: 0;
    height: 120px;
  }
  .inspector-rail {
    flex: 0 0 136px;
    height: 120px;
  }
</style>
<body>
  <div id="clean-frame" class="clean-shell">
    <nav id="left-rail" class="nav-rail">Navigation</nav>
    <section id="main-pane" class="fluid-work-pane">Primary Fluid Workspace</section>
    <aside id="right-rail" class="inspector-rail">Telemetry</aside>
  </div>
</body>`
  }
];

export function getFixtureById(id: string): LayoutFixture | undefined {
  return BUILTIN_FIXTURES.find((f) => f.id === id);
}
