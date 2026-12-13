# Burn Director

<p align="center">
  <b>AI-native stream direction: from prompt to broadcast.</b><br/>
  An OpenUI Lang &rarr; OBS compiler with a live vision-mixer console.
</p>

<p align="center">
  <a href="#license"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg" /></a>
  <a href="#quickstart"><img alt="Node: &gt;= 20" src="https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg" /></a>
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.x-3178c6.svg" />
  <img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-black.svg" />
  <a href="#contributing"><img alt="PRs welcome" src="https://img.shields.io/badge/PRs-welcome-ff4557.svg" /></a>
</p>

---

Directing a live OBS Studio broadcast by hand means dragging sources around and retyping text mid-show. **Burn Director flips the workflow:** you describe the broadcast, a model streams an [OpenUI Lang](https://github.com/openuidev) program token-by-token, and the server compiles that stream into OBS-native operations — scenes, text sources, charts, alerts — applying each delta to the live scene graph *while the model is still writing*.

The result is a vision-mixer console where the chat transcript and the broadcast state mutate together, at token speed.

## How it works

```mermaid
flowchart LR
  U["You"] -->|"prompt"| G["Thesys gateway"]
  G -->|"OpenUI Lang tokens"| P["Streaming parser"]
  P -->|"ProgramNode delta"| C["Stateful compiler<br/>(emits only the diff)"]
  C -->|"ObsOps"| D["Frame-batched driver<br/>(33 ms flush)"]
  D -->|"obs-websocket 5 (JSON)"| O[("OBS Studio<br/>or built-in mock")]
  D -.->|"SSE: token / ops / status"| W["Console UI"]
```

Three design decisions make this work at streaming speed:

1. **Stateful diff compiler.** `lib/ops.ts` keeps a memo of the previous `ProgramNode` tree per scene. Every compile emits *only the delta* — no full rebuilds, no scene thrash: unchanged inputs are never touched, removals happen in reverse creation order, scene switches are emitted only on change.
2. **Frame-batched execution.** `lib/driver.ts` queues ops and flushes on a 33 ms interval (~one frame at 30 fps), so a burst of 40 ops from one token lands as a single batch. It lazily connects to OBS via `obs-websocket-js` (JSON wire format, `rpcVersion 1`) and auto-spawns the mock server when nothing is listening.
3. **Deterministic rasterization.** `Chart` nodes are compiled to a single `ChartPng` op and rasterized server-side with `@napi-rs/canvas` (900×500, content-hash cached), then pushed into OBS as an `image_source`.

## Features

- **Streaming pipeline** — server-side parse of the OpenUI Lang token stream into a live `ProgramNode` tree; every compile round-trips through the diff compiler and the OBS driver before the next chunk arrives.
- **Vision-mixer console** — program monitor with live item geometry, scene bus buttons with tally lights, an ops ticker with per-batch latency, and a kill-switch meter that trips above 500 ms.
- **Typed ops contract** — a single `ObsOp` union (`CreateScene`, `CreateInput`, `SetInputSettings`, `SetSceneItemTransform`, `SetSceneItemEnabled`, `RemoveInput`, `SetCurrentProgramScene`, `ChartPng`) shared by the compiler, the driver, the API and the UI.
- **Custom actions** — `@SwitchScene` and `@FireAlert` surface as renderer actions and hit `POST /api/obs-action`, which drives OBS imperatively.
- **Runs without OBS** — `scripts/mock-obs.mjs` implements the obs-websocket 5 protocol (hello/identify auth handshake, single + batch requests, program-scene events) so the full pipeline runs anywhere.
- **End-to-end latency test** — `npm run test:pipeline` drives 9 real requests (including a 3-request `callBatch`) against the mock and exits non-zero on any failure.

## Quickstart

```bash
git clone https://github.com/theredhacker0345/burn-director.git
cd burn-director
npm install

# Demo mode — no OBS, no API key needed
npm run dev
```

Open `http://localhost:3000`, pick **DEMO**, and send a prompt: the built-in program streams through the exact same parser → compiler → driver path as live mode.

To drive a real model:

```bash
# generate a key: npx @openuidev/cli@latest generate-api-key
echo 'THESYS_API_KEY=sk-...' >> .env.local
npm run dev   # switch to LIVE in the console
```

To point at real OBS Studio instead of the mock:

```bash
OBS_WS_URL=ws://127.0.0.1:4455 OBS_PASSWORD=yourpass npm run dev
```

## The overlay DSL

A broadcast is one `SceneSet` of `Scene` nodes. Each scene carries overlay blocks:

| Component | Purpose | OBS mapping |
| --- | --- | --- |
| `SceneSet` / `Scene` | broadcast root / one scene each | scene + scene items |
| `Poll` | viewer vote with options | text sources per option |
| `LowerThird` | name + role strap | color source bg + text |
| `Alert` | follow / sub / donation / raid | amber text banner |
| `Countdown` | show start / break timer | text source |
| `Scoreboard` | head-to-head score strip | large text source |
| `KpiRow` / `Kpi` | 2–4 big-number stats | two-column text grid |
| `Chart` + `Series` | bar / line / pie | rasterized PNG `image_source` |
| `Note` | sticky reminder text | small text source |

Plus the `Pct(part, total)` function and `@SwitchScene` / `@FireAlert` actions.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `OBS_WS_URL` | `ws://127.0.0.1:4455` | obs-websocket endpoint |
| `OBS_PASSWORD` | `test` | obs-websocket password |
| `THESYS_API_KEY` | — | required for LIVE mode |
| `OPENUI_MODEL` | `openai/gpt-5-free` | gateway model |
| `MOCK_OBS_PORT` | `4455` | mock server port |
| `MOCK_OBS_PASSWORD` | `test` | empty string disables mock auth |

## Development

```bash
npm run mock          # start the mock obs-websocket server (JSON wire format)
npm run dev           # Next.js dev server
npm run build && npm start
npm run test:pipeline # e2e latency test against the mock (9 requests + batch)
```

## Project structure

```
app/                    # Next.js app router: page, layout, design system
  api/chat/             # POST → SSE stream (token / ops / status / done / error)
  api/obs-action/       # POST → imperative SwitchScene / FireAlert
  api/obs-status/       # GET  → connection state + op tail for the console
components/             # Console shell, chat pane, ops ticker, monitor
lib/
  obs-library.tsx       # DSL definition (server + client, isomorphic)
  contracts.ts          # ObsOp union, ChatSseEvent, ObsDriver interfaces
  ops.ts                # stateful ProgramNode → op-diff compiler
  driver.ts             # frame-batched obs-websocket executor + chart rasterizer
  demo-program.ts       # canned program for demo mode
  prompt-options.ts     # system prompt preamble + rules + few-shots
scripts/
  mock-obs.mjs          # obs-websocket 5 protocol mock (auth, batch, events)
  test-pipeline.mjs     # latency e2e test (exit 1 on any failure)
skills/                 # AI-assistant guardrails: OpenUI + design SKILL.md files
```

## Contributing

PRs are welcome. Keep the isomorphic contract: `lib/contracts.ts` and `lib/obs-library.tsx` are imported by both server routes and the client — no `"use client"`, no node-only imports, no browser-only top-level code. Run `npm run build && npm run test:pipeline` before submitting.

## License

[MIT](LICENSE)
