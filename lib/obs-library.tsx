/**
 * burn-director — STREAM DIRECTOR component library.
 *
 * One contract with two consumers:
 *  - the server: librarySchema / promptOptions teach the model the DSL
 *  - the client: `library` drives <Renderer /> previews in the console chat
 *
 * Imported by BOTH server routes and the client page, so this file must stay
 * isomorphic: no "use client" directive, no browser-only top-level code, no
 * node-only imports. Previews are static and deterministic (no timers, no
 * Date.now()) so re-renders are stable.
 */

import React from "react";
import {
  createLibrary,
  defineAction,
  defineComponent,
  defineFunction,
} from "@openuidev/react-lang";
import { z } from "zod";

// ---------- broadcast theme (dark, signal-red accent) ----------

const T = {
  bg: "#12161f",
  panelBorder: "#232b3a",
  text: "#e8ecf4",
  dim: "#8b94a7",
  accent: "#ff3b4e", // signal red
  amber: "#ffb454",
  accentSoft: "rgba(255, 59, 78, 0.16)",
  amberSoft: "rgba(255, 180, 84, 0.16)",
} as const;

const panel: React.CSSProperties = {
  background: T.bg,
  border: `1px solid ${T.panelBorder}`,
  borderRadius: 8,
  color: T.text,
  fontFamily: "ui-sans-serif, system-ui, sans-serif",
  fontSize: 12,
  lineHeight: 1.4,
  padding: 10,
};

const mono: React.CSSProperties = {
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
};

const bar = (pct: number, color: string): React.CSSProperties => ({
  height: 6,
  width: `${Math.max(2, Math.min(100, pct))}%`,
  background: color,
  borderRadius: 3,
});

const tag = (bg: string, fg: string): React.CSSProperties => ({
  display: "inline-block",
  padding: "1px 6px",
  borderRadius: 4,
  fontSize: 9,
  fontWeight: 700,
  letterSpacing: "0.08em",
  background: bg,
  color: fg,
});

// Defensive list coercion: props may arrive partially during streaming.
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Normalize a series entry (plain object or element node) to { name, values }. */
const seriesData = (raw: unknown): { name: string; values: number[] }[] =>
  asArray(raw).map((s) => {
    const node = s as { props?: { name?: unknown; values?: unknown }; name?: unknown; values?: unknown };
    const p = node && typeof node === "object" && "props" in node ? node.props : node;
    return {
      name: typeof p?.name === "string" ? p.name : "",
      values: asArray(p?.values).filter((v): v is number => typeof v === "number"),
    };
  });

// ---------- components (leaf-first: refs must exist before use) ----------

const Poll = defineComponent({
  name: "Poll",
  description:
    "Live viewer poll with clickable options. Use for audience votes (MVP picks, next map, hype checks).",
  props: z.object({
    title: z.string().describe("Poll question shown as the header."),
    options: z.array(z.string()).describe("Answer choices, 2-4 short strings. Order is display order."),
    durationSeconds: z
      .number()
      .optional()
      .describe("How long the poll stays open, in seconds (e.g. 120). Omit for an open-ended poll."),
  }),
  component: ({ props }) => {
    const options = asArray(props.options).map(String);
    const total = Math.max(1, options.length);
    return (
      <div style={panel}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
          <span style={{ fontWeight: 700 }}>🗳 {props.title ?? "Poll"}</span>
          {props.durationSeconds !== undefined && (
            <span style={{ ...mono, color: T.amber, fontSize: 10 }}>{props.durationSeconds}s</span>
          )}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 6 }}>
          {options.map((opt, i) => {
            const fake = Math.round(((total - i) / total) * 100);
            return (
              <div key={i}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11 }}>
                  <span>{opt}</span>
                  <span style={{ ...mono, color: T.dim }}>{fake}%</span>
                </div>
                <div style={{ background: T.panelBorder, borderRadius: 3, marginTop: 2 }}>
                  <div style={bar(fake, T.accent)} />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  },
});

const LowerThird = defineComponent({
  name: "LowerThird",
  description: "Lower-third name strap: identifies a person on camera (caster, guest, winner).",
  props: z.object({
    name: z.string().describe("Primary strap text, usually a person's name."),
    role: z
      .string()
      .optional()
      .describe("Secondary strap line under the name, e.g. \"Play-by-play caster\". Omit when not needed."),
  }),
  component: ({ props }) => (
    <div style={{ display: "flex", alignItems: "stretch", gap: 8 }}>
      <div style={{ width: 4, borderRadius: 2, background: T.accent }} />
      <div style={{ ...panel, flex: 1, padding: "6px 10px" }}>
        <div style={{ fontWeight: 700 }}>{props.name ?? "—"}</div>
        {props.role !== undefined && <div style={{ color: T.dim, fontSize: 11 }}>{props.role}</div>}
      </div>
    </div>
  ),
});

const ALERT_META: Record<string, { label: string; fg: string; bg: string }> = {
  follow: { label: "FOLLOW", fg: T.amber, bg: T.amberSoft },
  subscribe: { label: "SUB", fg: T.amber, bg: T.amberSoft },
  donation: { label: "DONATION", fg: T.accent, bg: T.accentSoft },
  raid: { label: "RAID", fg: T.accent, bg: T.accentSoft },
};

const Alert = defineComponent({
  name: "Alert",
  description:
    "One-off event alert banner: follower, subscriber, donation or raid. Show the newest event briefly, not a list.",
  props: z.object({
    kind: z
      .enum(["follow", "subscribe", "donation", "raid"])
      .describe("Event type: follow | subscribe | donation | raid. Donation and raid render hottest."),
    message: z.string().describe("Alert text, e.g. \"ChaosByte donated $25 — thank you!\"."),
    durationSeconds: z
      .number()
      .optional()
      .describe("Seconds the banner stays on screen (5-30 typical). Omit for the default hold."),
  }),
  component: ({ props }) => {
    const meta = ALERT_META[String(props.kind)] ?? ALERT_META.follow;
    return (
      <div style={{ ...panel, display: "flex", alignItems: "center", gap: 8, padding: "6px 10px" }}>
        <span style={tag(meta.bg, meta.fg)}>{meta.label}</span>
        <span style={{ fontSize: 11, flex: 1 }}>{props.message ?? "—"}</span>
        {props.durationSeconds !== undefined && (
          <span style={{ ...mono, color: T.dim, fontSize: 10 }}>{props.durationSeconds}s</span>
        )}
      </div>
    );
  },
});

const Countdown = defineComponent({
  name: "Countdown",
  description:
    "Timer overlay for breaks and starts. Omit `endsAt` for a manually started timer; give an ISO " +
    "timestamp when the end moment is known.",
  props: z.object({
    label: z.string().describe("What the timer counts to, e.g. \"Show starts in\" or \"Back in\"."),
    endsAt: z
      .string()
      .optional()
      .describe('ISO 8601 timestamp for when the countdown ends (e.g. "2025-03-14T18:00:00Z"). Omit for a manual timer.'),
  }),
  component: ({ props }) => (
    <div style={{ ...panel, display: "flex", alignItems: "baseline", gap: 10, padding: "6px 10px" }}>
      <span style={{ fontWeight: 700 }}>{props.label ?? "Countdown"}</span>
      <span style={{ ...mono, fontSize: 16, color: T.amber, letterSpacing: "0.08em" }}>--:--</span>
    </div>
  ),
});

const Scoreboard = defineComponent({
  name: "Scoreboard",
  description: "Head-to-head team score strip for matches and series.",
  props: z.object({
    teamA: z.string().describe("Left team tag/name, kept short (e.g. \"Crimson Wolves\" or \"WLV\")."),
    scoreA: z.number().describe("Left team score, integer."),
    teamB: z.string().describe("Right team tag/name."),
    scoreB: z.number().describe("Right team score, integer."),
    label: z
      .string()
      .optional()
      .describe("Series context between teams, e.g. \"Best of 5\" or \"Map 2\". Omit when self-evident."),
  }),
  component: ({ props }) => (
    <div style={{ ...panel, display: "flex", alignItems: "center", justifyContent: "center", gap: 12, padding: "6px 10px" }}>
      <span style={{ fontWeight: 700 }}>{props.teamA ?? "A"}</span>
      <span style={{ ...mono, fontSize: 15, color: T.accent, fontWeight: 700 }}>
        {String(props.scoreA ?? 0)} : {String(props.scoreB ?? 0)}
      </span>
      <span style={{ fontWeight: 700 }}>{props.teamB ?? "B"}</span>
      {props.label !== undefined && <span style={{ color: T.dim, fontSize: 10 }}>({props.label})</span>}
    </div>
  ),
});

const Kpi = defineComponent({
  name: "Kpi",
  description: "One big-number stat for a KpiRow.",
  props: z.object({
    label: z.string().describe("Stat name, e.g. \"Live viewers\"."),
    value: z
      .string()
      .describe('Preformatted value text, e.g. "$1.2M" or "12,401". Format numbers yourself; use @Pct for shares.'),
    trend: z
      .enum(["up", "down"])
      .optional()
      .describe("Direction since the last checkpoint. Omit when flat or unknown."),
  }),
  component: ({ props }) => (
    <div style={{ ...panel, minWidth: 110, flex: 1, padding: "6px 10px" }}>
      <div style={{ color: T.dim, fontSize: 10 }}>{props.label ?? "KPI"}</div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
        <span style={{ ...mono, fontSize: 15, fontWeight: 700 }}>{props.value ?? "—"}</span>
        {props.trend === "up" && <span style={{ color: T.amber, fontSize: 11 }}>▲</span>}
        {props.trend === "down" && <span style={{ color: T.accent, fontSize: 11 }}>▼</span>}
      </div>
    </div>
  ),
});

const KpiRow = defineComponent({
  name: "KpiRow",
  description: "Horizontal strip of 2-4 Kpi stats. Put the row on one scene; do not nest rows.",
  props: z.object({
    children: z.array(Kpi.ref).describe("The Kpi blocks in this strip, left to right."),
  }),
  component: ({ props, renderNode }) => (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      {renderNode(asArray(props.children) as never)}
    </div>
  ),
});

const Series = defineComponent({
  name: "Series",
  description: "One data series for Chart: a name plus one numeric value per label. Only used inside Chart.",
  props: z.object({
    name: z.string().describe("Series name for the legend, e.g. \"Peak viewers\"."),
    values: z
      .array(z.number())
      .describe("Numeric values, one per chart label. Must match the label count."),
  }),
  component: () => null,
});

const Chart = defineComponent({
  name: "Chart",
  description:
    "Data chart rendered to OBS as a PNG image source. Provide labels plus one Series per line; " +
    "values are real numbers, not preformatted text.",
  props: z.object({
    title: z.string().describe("Chart title, e.g. \"Viewers last 5 rounds\"."),
    labels: z.array(z.string()).describe("Category labels along the axis, e.g. [\"R1\", \"R2\"]."),
    series: z.array(Series.ref).describe("One Series per line; each series has one value per label."),
  }),
  component: ({ props }) => {
    const labels = asArray(props.labels).map(String);
    const series = seriesData(props.series);
    const max = Math.max(1, ...series.flatMap((s) => s.values));
    return (
      <div style={panel}>
        <div style={{ fontWeight: 700, marginBottom: 6 }}>📈 {props.title ?? "Chart"}</div>
        {series.map((s, si) => (
          <div key={si} style={{ marginBottom: 4 }}>
            <div style={{ fontSize: 10, color: si === 0 ? T.accent : T.amber }}>{s.name || `Series ${si + 1}`}</div>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 4, height: 34 }}>
              {s.values.map((v, vi) => (
                <div key={vi} style={{ flex: 1, textAlign: "center" }}>
                  <div
                    style={{
                      height: Math.max(2, (v / max) * 28),
                      background: si === 0 ? T.accent : T.amber,
                      borderRadius: 2,
                    }}
                  />
                </div>
              ))}
            </div>
          </div>
        ))}
        <div style={{ display: "flex", gap: 4, ...mono, fontSize: 9, color: T.dim }}>
          {labels.map((l, i) => (
            <span key={i} style={{ flex: 1, textAlign: "center" }}>
              {l}
            </span>
          ))}
        </div>
      </div>
    );
  },
});

const Note = defineComponent({
  name: "Note",
  description: "Plain sticky text overlay: reminders, shout-outs, BRB lines. One short paragraph.",
  props: z.object({
    text: z.string().describe("The note text. Keep it to one or two short sentences."),
  }),
  component: ({ props }) => (
    <div style={{ ...panel, borderLeft: `3px solid ${T.amber}`, padding: "6px 10px", fontSize: 11 }}>
      {props.text ?? "—"}
    </div>
  ),
});

const Scene = defineComponent({
  name: "Scene",
  description:
    "One OBS scene. `name` becomes the OBS scene name — keep it short and stable across turns " +
    "(e.g. \"Pre-Show\", \"On Air\", \"Break\") because SwitchScene targets it by exact name.",
  props: z.object({
    name: z.string().describe("OBS scene name. 1-40 chars, stable across edits; SwitchScene switches to it verbatim."),
    children: z
      .array(
        z.union([
          Poll.ref,
          LowerThird.ref,
          Alert.ref,
          Countdown.ref,
          Scoreboard.ref,
          KpiRow.ref,
          Chart.ref,
          Note.ref,
        ]),
      )
      .describe("Overlay blocks layered on this scene. One or two hero blocks per scene reads best on stream."),
  }),
  component: ({ props, renderNode }) => (
    <div style={{ ...panel, borderLeft: `3px solid ${T.accent}` }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
        <span style={tag(T.accentSoft, T.accent)}>SCENE</span>
        <span style={{ fontWeight: 700, fontSize: 13 }}>{props.name ?? "—"}</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {renderNode(asArray(props.children) as never)}
      </div>
    </div>
  ),
});

const SceneSet = defineComponent({
  name: "SceneSet",
  description:
    "Root container for the whole broadcast: one SceneSet holds every OBS scene in the stream. " +
    "Always the entry point; put scenes in the order they exist in OBS.",
  props: z.object({
    children: z
      .array(Scene.ref)
      .describe("The scenes of this broadcast, in OBS scene order. Usually 2-5 scenes."),
  }),
  component: ({ props, renderNode }) => (
    <div style={panel}>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {renderNode(asArray(props.children) as never)}
      </div>
    </div>
  ),
});

// ---------- custom actions (host receives them in onAction) ----------

export const switchScene = defineAction({
  name: "SwitchScene",
  description: "Immediately put the named OBS scene on air.",
  params: z.object({
    scene: z.string().describe("Exact OBS scene name, e.g. \"Gameplay\". Must match a Scene name."),
  }),
});

export const fireAlert = defineAction({
  name: "FireAlert",
  description: "Flash a one-off alert banner on the current scene.",
  params: z.object({
    message: z.string().describe("Banner text, e.g. \"Raid incoming — 40 raiders!\"."),
    level: z.enum(["info", "warn", "hype"]).describe("Banner intensity: info | warn | hype."),
  }),
});

// ---------- custom function ----------

export const pct = defineFunction({
  name: "Pct",
  description: 'Format part / total as a whole percentage string, e.g. "42%". Returns "0%" when total is 0.',
  params: z.object({
    part: z.number().describe("Numerator."),
    total: z.number().describe("Denominator; must be >= 0."),
  }),
  returns: z.string(),
  fn: ({ part, total }) => (total === 0 ? "0%" : `${Math.round((part / total) * 100)}%`),
});

// ---------- library ----------

export const library = createLibrary({
  id: "burn-director-stream",
  root: "SceneSet",
  components: [SceneSet, Scene, Poll, LowerThird, Alert, Countdown, Scoreboard, KpiRow, Kpi, Chart, Series, Note],
  functions: [pct],
  actions: [switchScene, fireAlert],
});

export const librarySchema = library.toJSONSchema();

export const ROOT_NAME = "SceneSet";

// Convenience re-export: some routes import the demo program alongside the
// library. Canonical source is ./demo-program.
export { demoProgram } from "./demo-program";
