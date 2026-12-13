# burn-director

**OBS Stream Director** — an AI chat console whose answers are OpenUI Lang programs that build and mutate **live OBS Studio scenes** (polls, lower thirds, scoreboards, KPI strips, charts, alerts), executed frame-batched over `obs-websocket-js` v5.

Built for the **Burn The Chat** hackathon (OpenUI / Thesys, generative UI track).

## Architecture

```
model streams OpenUI Lang
        |
        v
server-side streaming parse (@openuidev/lang-core)
        |
        v
compile program tree -> OBS-native ops diff   (lib/ops.ts)
        |
        v
frame-batched execution via obs-websocket-js  (lib/driver.ts)
        |
        v
OBS Studio  (auto-spawns scripts/mock-obs.mjs if nothing is listening)
```

- **Demo mode first**: a canned OpenUI Lang program is streamed char-by-char via SSE so the full pipeline (stream -> parse -> ops -> OBS -> ticker) is provable without an API key.
- **Gateway mode** activates behind `THESYS_API_KEY` (server-only env var; you must generate the key yourself with `npx @openuidev/cli@latest generate-api-key`).
- Custom actions (`@SwitchScene`, `@FireAlert`) flow from the OpenUI library host to `POST /api/obs-action`.

## Run

```bash
npm install
npm run mock      # terminal 1: mock OBS on ws://localhost:4455
npm run dev       # terminal 2: console on http://localhost:3000
npm run test:pipeline   # end-to-end kill-switch latency test
```

## Layout

| Path | Purpose |
| --- | --- |
| `app/api/chat/route.ts` | SSE chat route: streams OpenUI Lang, compiles to ops |
| `app/api/obs-action/route.ts` | custom-action endpoint (SwitchScene / FireAlert) |
| `app/api/obs-status/route.ts` | OBS link health |
| `lib/contracts.ts` | shared types (ObsOp, SSE protocol, actions) |
| `lib/ops.ts` | stateful program -> ops DIFF compiler |
| `lib/driver.ts` | OBS driver + chart PNG rasterization (@napi-rs/canvas) |
| `lib/obs-library.tsx` | STREAM DIRECTOR component library (defineComponent) |
| `lib/prompt-options.ts` | DSL prompt rules for the model |
| `components/Console.tsx` | broadcast vision-mixer console UI (tally lights, PGM, ops ticker) |
| `scripts/mock-obs.mjs` | full OBS WebSocket protocol mock |
| `scripts/test-pipeline.mjs` | pipeline kill-switch latency test |

## Skills used (see `skills/`)

- `skills/openui-SKILL.md` — thesysdev/skills OpenUI skill (DSL + component library rules)
- `skills/frontend-design_SKILL.md` — Anthropic official frontend design skill
- `skills/ui-ux-pro-max_SKILL.md` — UI/UX pro-max design skill (search tool + references live in `design-skills/` locally)

## Visual QA tool

`TOOLS.md` documents the agent-browser headless-browser tool used for the 12-round screenshot -> critique -> improve UI/UX loop.
