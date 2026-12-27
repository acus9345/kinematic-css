# `kinematic-css` — Mechanical CSS & Layout Physics Debugger

`kinematic-css` is a TypeScript/Node layout dissector and visual CAD workbench that models DOM & CSS layout as a **2D + Z-axis mechanical constraint-force system**.

Standard browser DevTools show static computed values (`flex: 1 1 auto`, `z-index: 9999`, `width: 333.33px`) one element at a time after the layout pass has already finished. `kinematic-css` treats layout as a physical constraint solver—exposing Hookean spring tension along Flexbox and Grid axes, implicit `min-width: auto` starvation locks, W3C stacking context ceiling traps, overflow bleed culprit chains, and subpixel quantization drift.

## Key Capabilities

1. **Hookean Flex & Grid Spring Tension Solver (`src/engine/tension.ts`)**
   - Computes target basis geometry vs. solved post-layout dimensions, normalized strain ratio ($\varepsilon$), force vectors ($F_x, F_y$ in layout-Newtons `lu`), and compressive/tensile stress scores ($\sigma \in [0, 100]$).
   - Pinpoints **Implicit Minimum Starvation (`FLEX-STARVE`)** and **Grid Track Blowouts (`GRID-TRACK-BLOWOUT`)** where missing `min-width: 0` causes an element to clamp at its `min-content` width and crush sibling tracks.
2. **W3C Stacking Context & Z-Axis Isolation Dissector (`src/engine/stacking.ts`)**
   - Evaluates all W3C CSS Positioned Layout & Compositing triggers (`position` + `z-index`, flex/grid child `z-index`, `opacity < 1`, `transform`, `filter`, `backdrop-filter`, `perspective`, `isolation: isolate`, `contain`, `will-change`, `mix-blend-mode`, `clip-path`).
   - Detects **Stacking Context Ceiling Traps (`Z-INDEX-TRAP`)** (e.g., a `z-index: 9999` popover sealed inside an ancestor with `transform: translateZ(0)` at effective `z: 0`), **Inert Z-Index Declarations (`Z-INDEX-INERT`)**, and **Interactive Hit-Target Occlusions (`Z-OCCLUSION`)**.
3. **Overflow Culprit Chain & Subpixel Quantization Analyzer (`src/engine/culprits.ts`)**
   - Traces horizontal (`OVF-BLEED-X`), vertical (`OVF-BLEED-Y`), and scrollbar (`VIEWPORT-100VW`) overflow bleeds to the exact descendant node breaching container boundaries.
   - Detects non-integer device-pixel coordinates (`SUBPX-DRIFT`) that cause hairline border blur and cumulative grid column drift.
4. **Automated CSS Patch Synthesizer (`src/engine/patches.ts`)**
   - Generates minimal, deterministic CSS patches for every detected mechanical fault and verifies stress reduction in real time.
5. **Dense Utilitarian Engineering Workbench (`src/ui/`)**
   - Built in a strict Wireshark / Linear engineering aesthetic (`1px` structural borders, tabular monospace telemetry, interactive 2D CAD SVG blueprint with spring coils, force vectors, and cross-hatched bleed zones, plus a live HTML/CSS mutator).

## Install

```bash
npm install -g kinematic-css
kinematic-css analyze --fixture flex-starvation
kinematic-css serve   # Workbench UI at http://127.0.0.1:4310
```

## Quick Start (from source)

```bash
# Install dependencies
npm install

# Compile TypeScript source & bundle workbench UI
npm run build

# Run the unit & integration test suite
npm test

# Launch the interactive Workbench UI + Live Telemetry Server (http://127.0.0.1:4310)
npm start
```

## CLI Usage

```bash
# Inspect built-in pathological CSS layout fixtures in the terminal
npx kinematic-css analyze --fixture flex-starvation
npx kinematic-css analyze --fixture z-index-trap
npx kinematic-css analyze --fixture grid-blowout-100vw

# Analyze any HTML file with CI strict mode (exits with code 2 on critical faults)
npx kinematic-css analyze ./path/to/page.html --strict

# Export full JSON telemetry report
npx kinematic-css analyze --fixture flex-starvation --json
```

## Live Browser DOM Probe

When running `npx kinematic-css serve --port 4310`, inject the zero-dependency probe into any local web app to stream live `getComputedStyle` + `getBoundingClientRect` frames into the Workbench:

```html
<script src="http://127.0.0.1:4310/probe.js"></script>
```

The app has to be served from this computer (`localhost`, `127.0.0.1`, `*.test`, any port). Requests from other websites are refused.

## Repository Structure

```text
kinematic-css/
├── package.json
├── tsconfig.json
├── scripts/
│   ├── build.mjs          # TypeScript compiler & zero-dependency browser UI bundler
│   └── test-runner.mjs    # TypeScript test runner via node:test
├── src/
│   ├── index.ts           # Public library exports
│   ├── types/physics.ts   # Core TypeScript interfaces
│   ├── engine/
│   │   ├── tension.ts     # Hookean spring tension, compression & starvation solver
│   │   ├── stacking.ts    # W3C stacking context tree & Z-index trap detector
│   │   ├── culprits.ts    # Overflow culprit attribution & subpixel drift analyzer
│   │   ├── layoutSolver.ts# Deterministic HTML/CSS Flexbox, Grid & Box solver
│   │   ├── patches.ts     # Automated CSS remediation patch synthesizer
│   │   ├── fixtures.ts    # Built-in pathological layout test cases
│   │   └── analyzer.ts    # Master telemetry pipeline
│   ├── probe/
│   │   └── browserProbe.ts# Live browser DOM snapshot collector
│   ├── server/
│   │   └── index.ts       # Node HTTP server for Workbench UI & REST API
│   ├── cli/
│   │   └── index.ts       # Terminal ASCII dissector & CLI entry point
│   └── ui/
│       ├── index.html     # Utilitarian Wireshark/Linear engineering workbench
│       ├── styles.css     # 1px structural hairline stylesheet
│       └── app.ts         # CAD SVG blueprint renderer & packet dissector
└── tests/
    ├── tension.test.ts
    ├── stacking.test.ts
    ├── culprits.test.ts
    └── analyzer.test.ts
```

## License

MIT
