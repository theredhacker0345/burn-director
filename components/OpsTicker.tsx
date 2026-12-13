"use client";

import type { ObsOp, ObsSourceKind } from "@/lib/contracts";

/** One line of the OBS OPS ticker (client-side view model). */
export interface TickerEntry {
  key: string;
  t: number; // epoch ms
  kind: string;
  args: string;
  latencyMs: number;
  ok: boolean;
}

/** Live model of one input inside a scene, reconstructed from the op stream. */
export interface MonitorItem {
  name: string;
  inputKind: ObsSourceKind;
  bounds: { x: number; y: number; w: number; h: number };
  enabled: boolean;
}

/** Full schematic model: scene name -> inputs on that scene. */
export type SceneModel = Map<string, Map<string, MonitorItem>>;

/** Stable identity of an op, used to de-dupe SSE ops against driver tail entries. */
export function opKey(op: ObsOp): string {
  switch (op.kind) {
    case "CreateScene":
      return `CreateScene ${op.scene}`;
    case "SetCurrentProgramScene":
      return `SetCurrentProgramScene ${op.scene}`;
    case "CreateInput":
      return `CreateInput ${op.name}`;
    case "SetInputSettings":
      return `SetInputSettings ${op.name} ${JSON.stringify(op.settings)}`;
    case "RemoveInput":
      return `RemoveInput ${op.name}`;
    case "SetSceneItemEnabled":
      return `SetSceneItemEnabled ${op.scene}/${op.name} ${op.enabled}`;
    case "SetSceneItemTransform":
      return `SetSceneItemTransform ${op.scene}/${op.name} ${JSON.stringify(op.bounds)}`;
    case "ChartPng":
      return `ChartPng ${op.name} ${op.chartType}`;
  }
}

/** Compact single-line rendering of an op's payload, e.g. `poll_title {"text":"Who wins?"}`. */
export function compactOpArgs(op: ObsOp): string {
  let s: string;
  switch (op.kind) {
    case "CreateScene":
      s = op.scene;
      break;
    case "SetCurrentProgramScene":
      s = op.scene;
      break;
    case "CreateInput":
      s = `${op.name} ${op.inputKind} ${JSON.stringify(op.settings)}`;
      break;
    case "SetInputSettings":
      s = `${op.name} ${JSON.stringify(op.settings)}`;
      break;
    case "RemoveInput":
      s = op.name;
      break;
    case "SetSceneItemEnabled":
      s = `${op.name} ${op.enabled}`;
      break;
    case "SetSceneItemTransform":
      s = `${op.name} ${JSON.stringify(op.bounds)}`;
      break;
    case "ChartPng":
      s = `${op.name} ${op.chartType} [${op.labels.join("|")}]`;
      break;
    default:
      s = "";
  }
  return s.length > 96 ? `${s.slice(0, 93)}...` : s;
}

function badgeClass(kind: string): string {
  if (kind === "CreateScene") return "tick-badge--scene";
  if (kind === "SetCurrentProgramScene") return "tick-badge--switch";
  if (kind === "CreateInput") return "tick-badge--input";
  if (kind === "ChartPng") return "tick-badge--chart";
  if (kind === "RemoveInput") return "tick-badge--switch";
  return "tick-badge--mutate"; // SetInputSettings / Enabled / Transform
}

function fmtTime(t: number): string {
  const d = new Date(t);
  const p = (n: number, l = 2) => String(n).padStart(l, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

export function OpsTicker({ entries }: { entries: TickerEntry[] }) {
  if (entries.length === 0) {
    return (
      <div className="ticker">
        <div className="tick-empty">waiting for ops…</div>
      </div>
    );
  }
  return (
    <ul className="ticker">
      {entries.map((e) => (
        <li key={e.key} className={`tick ${e.ok ? "" : "tick-fail"}`}>
          <span className="tick-time">{fmtTime(e.t)}</span>
          <span className={`tick-badge ${badgeClass(e.kind)}`}>{e.kind}</span>
          <span className="tick-args">{e.args}</span>
          <span className="tick-lat">{e.latencyMs.toFixed(1)}ms</span>
        </li>
      ))}
    </ul>
  );
}

export interface ProgramStateModel {
  scenes: string[];
  onAir: string | null;
  inputs: number;
  model: SceneModel;
}

/** Reduce one op into the schematic scene model (mutates the passed model copy). */
export function reduceSceneModel(model: SceneModel, op: ObsOp): void {
  switch (op.kind) {
    case "CreateScene":
      if (!model.has(op.scene)) model.set(op.scene, new Map());
      break;
    case "CreateInput":
      {
        let scene = model.get(op.scene);
        if (!scene) {
          scene = new Map();
          model.set(op.scene, scene);
        }
        scene.set(op.name, {
          name: op.name,
          inputKind: op.inputKind,
          bounds: op.bounds,
          enabled: true,
        });
      }
      break;
    case "SetSceneItemTransform":
      {
        const item = model.get(op.scene)?.get(op.name);
        if (item) item.bounds = op.bounds;
      }
      break;
    case "SetSceneItemEnabled":
      {
        const item = model.get(op.scene)?.get(op.name);
        if (item) item.enabled = op.enabled;
      }
      break;
    case "RemoveInput":
      for (const scene of model.values()) scene.delete(op.name);
      break;
    default:
      break;
  }
}

export function SceneSwitcher({
  scenes,
  onAir,
  model,
  onSwitch,
}: {
  scenes: string[];
  onAir: string | null;
  model: SceneModel;
  onSwitch: (scene: string) => void;
}) {
  if (scenes.length === 0) {
    return <div className="scene-empty">no scenes yet — ask the director to build one</div>;
  }
  return (
    <div className="scene-grid">
      {scenes.map((s) => {
        const count = model.get(s)?.size ?? 0;
        const on = s === onAir;
        return (
          <button
            key={s}
            type="button"
            className={`scene-tile ${on ? "scene-tile--onair" : ""}`}
            onClick={() => (on ? undefined : onSwitch(s))}
            title={on ? "currently on program" : `switch to ${s}`}
          >
            <span className="scene-tile-name">{s}</span>
            <span className="scene-tile-meta">
              {count} input{count === 1 ? "" : "s"}
            </span>
          </button>
        );
      })}
    </div>
  );
}

const CANVAS_W = 1920;
const CANVAS_H = 1080;

export function ProgramMonitor({
  model,
  onAir,
}: {
  model: SceneModel;
  onAir: string | null;
}) {
  const scene = onAir !== null ? model.get(onAir) : undefined;
  const items = scene ? Array.from(scene.values()) : [];

  return (
    <div>
      <div className="monitor-wrap">
      <div className={`monitor-frame ${onAir !== null ? "monitor-frame--live" : ""}`}>
        {onAir !== null ? (
          <>
            <div className="monitor-live-tag">PGM</div>
            <div className="monitor-scene-name">{onAir}</div>
            {items.length === 0 ? (
              <div className="monitor-empty">empty scene</div>
            ) : (
              items.map((it) => (
                <div
                  key={it.name}
                  className={`monitor-item monitor-item--${it.inputKind} monitor-item-enter ${
                    it.enabled ? "" : "monitor-item--disabled"
                  } ${it.bounds.h < 90 || it.bounds.w < 130 ? "monitor-item--tiny" : ""}`}
                  style={{
                    left: `${(it.bounds.x / CANVAS_W) * 100}%`,
                    top: `${(it.bounds.y / CANVAS_H) * 100}%`,
                    width: `${(it.bounds.w / CANVAS_W) * 100}%`,
                    height: `${(it.bounds.h / CANVAS_H) * 100}%`,
                  }}
                  title={`${it.name} · ${it.inputKind}`}
                >
                  <span>{it.name}</span>
                </div>
              ))
            )}
          </>
        ) : (
          <div className="monitor-slate">
            <div className="monitor-slate-bars" aria-hidden>
              <i className="sb-1" /><i className="sb-2" /><i className="sb-3" /><i className="sb-4" /><i className="sb-5" /><i className="sb-6" /><i className="sb-7" />
            </div>
            <div className="monitor-slate-bottom" aria-hidden>
              <i className="sb-b1" /><i className="sb-b2" /><i className="sb-b3" /><i className="sb-b4" /><i className="sb-b5" />
            </div>
            <div className="monitor-slate-msg">
              <b>No input</b>
              <span>Ask the director to build a scene — the monitor lights up when it goes on air.</span>
            </div>
          </div>
        )}
      </div>
      </div>
      <div className="monitor-legend">
        <span><i className="lg-text" />text</span>
        <span><i className="lg-image" />image</span>
        <span><i className="lg-color" />color</span>
      </div>
    </div>
  );
}

export interface LatencySample {
  t: number;
  ms: number;
}

export function LatencyMeter({ samples }: { samples: LatencySample[] }) {
  const now = Date.now();
  const recent = samples.filter((s) => now - s.t < 10_000);
  const max = recent.length > 0 ? Math.max(...recent.map((s) => s.ms)) : null;
  const slow = max !== null && max > 500;
  const idle = max === null;

  // sparkline: last 40 samples regardless of age (dimmed when idle)
  const points = samples.slice(-40);
  const W = 100;
  const H = 100;
  const path =
    points.length > 1
      ? points
          .map((s, i) => {
            const x = (i / (points.length - 1)) * W;
            const y = H - Math.min(s.ms / 500, 1.15) * H * 0.92;
            return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(" ")
      : null;
  const thresholdY = H - 1 * H * 0.92; // 500ms line

  return (
    <div className="killswitch">
      <div className="lat-head">
        <span className={`lat-val ${idle ? "lat-val--idle" : slow ? "lat-val--slow" : "lat-val--ok"}`}>
          {idle ? "—" : max!.toFixed(1)}
        </span>
        <span className="lat-unit">{idle ? "no ops in last 10s" : "ms peak (10s)"}</span>
        <span className={`lat-verdict ${idle ? "lat-verdict--idle" : slow ? "lat-verdict--slow" : "lat-verdict--ok"}`}>
          {idle ? "IDLE" : slow ? "SLOW" : "HEALTHY"}
        </span>
      </div>
      <svg className="spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
        <line
          x1="0"
          y1={thresholdY}
          x2={W}
          y2={thresholdY}
          stroke="rgba(255,180,84,0.45)"
          strokeWidth="1"
          strokeDasharray="3 3"
          vectorEffect="non-scaling-stroke"
        />
        {path !== null ? (
          <path
            d={path}
            fill="none"
            stroke={slow ? "#ffb454" : "#3fdf8a"}
            opacity={idle ? 0.35 : 1}
            strokeWidth="1.5"
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ) : null}
      </svg>
      <div className="lat-sub">Latency per operation batch. Kill switch trips above 500ms.</div>
    </div>
  );
}
