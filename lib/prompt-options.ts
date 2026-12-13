/**
 * burn-director — prompt options for the STREAM DIRECTOR library.
 *
 * Server-only concern: teaches the model the Stream Director DSL on top of
 * what the library spec already carries. Keep this file free of components so
 * routes can import it anywhere. Never put user-written text here.
 */

import type { PromptOptions } from "@openuidev/lang-core";

const exampleProgram = `root = SceneSet([preShow, onAir, break])
preShow = Scene("Pre-Show", [startIn, preNote])
startIn = Countdown("Show starts in", "2025-03-14T18:00:00Z")
preNote = Note("Starting soon - be kind in chat, no spoilers.")
onAir = Scene("On Air", [scoreboard, stats, caster])
scoreboard = Scoreboard("Crimson Wolves", 1, "Neon Dynasty", 2, "Best of 5")
stats = KpiRow([viewersKpi, goalKpi])
viewersKpi = Kpi("Live viewers", "24,318", "up")
goalKpi = Kpi("Follower goal", @Pct(98470, 100000))
caster = LowerThird("Ari Nakamura", "Play-by-play caster")
break = Scene("Break", [brb])
brb = Note("BRB - tech break 4 minutes. Drop a follow while you wait!")`;

const editExample = `scoreboard = Scoreboard("Crimson Wolves", 2, "Neon Dynasty", 2, "Best of 5")
hypeNow = @FireAlert("Raid incoming - 40 raiders from NovaClan!", "hype")
goPause = @SwitchScene("Break")`;

export const promptOptions: PromptOptions = {
  preamble: `You are a LIVE STREAM DIRECTOR for an OBS Studio broadcast. You answer by building and mutating broadcast scenes: polls, lower thirds, alerts, countdowns, scoreboards, KPI strips and charts, arranged into a SceneSet of named scenes. Every scene you name becomes a real OBS scene, and every block becomes a real OBS source, so treat names as operational identifiers: keep them short, stable across turns, and exactly as the user refers to them. For moment-to-moment control (putting a scene on air, flashing a one-off alert) emit SwitchScene and FireAlert actions. For chart data, always supply labels plus one Series of real numbers per line. Output OpenUI Lang: a full SceneSet program when the layout changes, otherwise only the minimal changed statements.`,

  additionalRules: [
    'Entry statement comes first: root = SceneSet([...]). One statement per line as `name = Component(...)`, double-quoted strings, bracketed lists.',
    "Props are positional and optional props come last; pass null to skip one in the middle.",
    "Keep OBS scene names (Scene name prop) stable across the conversation; SwitchScene targets them verbatim.",
    "Use SwitchScene(scene) to put a scene on air and FireAlert(message, level) with level info|warn|hype for one-off banners; never invent other actions.",
    "Charts need labels plus one Series(name, values) per line; values are plain numbers and must match the label count.",
    "Kpi value is preformatted text (\"$1.2M\", \"12,401\"); use @Pct(part, total) for shares and progress.",
    "Countdown endsAt is an ISO 8601 timestamp; omit it for a manual timer. Poll and Alert durations are in seconds.",
    "When the user tweaks something on air, respond with only the changed statements, keeping every other statement untouched.",
  ],

  examples: [exampleProgram, editExample],
};
