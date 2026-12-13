/**
 * lib/driver.ts — frame-batched execution of ObsOps against OBS Studio
 * via obs-websocket-js v5. Singleton; lazily connects on first use and
 * auto-spawns the mock OBS (scripts/mock-obs.mjs) if nothing is listening.
 *
 * Safe for Next.js route import: no top-level await, no side effects,
 * native/ws modules are imported dynamically at runtime.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import type { ObsDriver, ObsOp, OpLogEntry } from "./contracts";

// ---------- chart rasterization (standalone, also used by tests) ----------

export const CHART_DIR = "/tmp/burn-director-charts";

const CHART_COLORS = ["#ff3b4e", "#ffb454", "#4ea1ff", "#54e08e"];
const CHART_W = 900;
const CHART_H = 500;
const PLOT = { x: 60, y: 90, w: 560, h: 340 }; // plot area inside the canvas

type ChartOp = {
  kind: "ChartPng";
  name: string;
  title: string;
  chartType: "bar" | "line" | "pie";
  labels: string[];
  series: { name: string; values: number[] }[];
};

type NapiCanvas = typeof import("@napi-rs/canvas");

/**
 * Rasterize a ChartPng op to CHART_DIR/<sha1>.png (cache by content hash)
 * and return the absolute file path. Errors propagate to the caller.
 */
export async function renderChartPng(op: ChartOp): Promise<string> {
  const hash = createHash("sha1")
    .update(
      JSON.stringify({
        title: op.title,
        chartType: op.chartType,
        labels: op.labels,
        series: op.series,
      }),
    )
    .digest("hex");
  const file = path.join(CHART_DIR, `${hash}.png`);
  if (existsSync(file)) return file; // cache hit

  const { createCanvas } = (await import("@napi-rs/canvas")) as NapiCanvas;
  const canvas = createCanvas(CHART_W, CHART_H);
  const ctx = canvas.getContext("2d");

  // background
  ctx.fillStyle = "#12161f";
  ctx.fillRect(0, 0, CHART_W, CHART_H);
  // title
  ctx.fillStyle = "#e8ecf4";
  ctx.font = "bold 26px sans-serif";
  ctx.textBaseline = "top";
  ctx.fillText(op.title, 24, 20);

  const maxVal = Math.max(
    1,
    ...op.series.flatMap((s) => s.values.map((v) => Number(v) || 0)),
  );

  if (op.chartType === "pie") {
    const values = op.series[0]?.values ?? [];
    const total = values.reduce((a, b) => a + (Number(b) || 0), 0) || 1;
    const cx = 300;
    const cy = 290;
    const r = 170;
    let angle = -Math.PI / 2;
    for (let i = 0; i < values.length; i++) {
      const frac = (Number(values[i]) || 0) / total;
      const next = angle + frac * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r, angle, next);
      ctx.closePath();
      ctx.fillStyle = CHART_COLORS[i % CHART_COLORS.length];
      ctx.fill();
      angle = next;
    }
    // legend
    const legend = op.series[0] ? op.labels : [];
    ctx.font = "16px sans-serif";
    legend.forEach((label, i) => {
      const ly = 120 + i * 30;
      ctx.fillStyle = CHART_COLORS[i % CHART_COLORS.length];
      ctx.fillRect(520, ly, 16, 16);
      ctx.fillStyle = "#c9d2e0";
      ctx.fillText(`${label} — ${values[i] ?? 0}`, 546, ly + 1);
    });
  } else if (op.chartType === "line") {
    // axes
    ctx.strokeStyle = "#2a3244";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PLOT.x, PLOT.y);
    ctx.lineTo(PLOT.x, PLOT.y + PLOT.h);
    ctx.lineTo(PLOT.x + PLOT.w, PLOT.y + PLOT.h);
    ctx.stroke();
    const n = Math.max(1, op.labels.length - 1);
    for (const [si, series] of op.series.entries()) {
      ctx.strokeStyle = CHART_COLORS[si % CHART_COLORS.length];
      ctx.lineWidth = 3;
      ctx.beginPath();
      series.values.forEach((v, i) => {
        const x = PLOT.x + (PLOT.w * i) / n;
        const y = PLOT.y + PLOT.h - ((Number(v) || 0) / maxVal) * PLOT.h;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }
    // x labels
    ctx.fillStyle = "#9aa3b2";
    ctx.font = "14px sans-serif";
    op.labels.forEach((label, i) => {
      const x = PLOT.x + (PLOT.w * i) / n;
      ctx.fillText(String(label).slice(0, 10), x - 20, PLOT.y + PLOT.h + 10);
    });
  } else {
    // bar
    ctx.strokeStyle = "#2a3244";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PLOT.x, PLOT.y);
    ctx.lineTo(PLOT.x, PLOT.y + PLOT.h);
    ctx.lineTo(PLOT.x + PLOT.w, PLOT.y + PLOT.h);
    ctx.stroke();
    const groupW = PLOT.w / Math.max(1, op.labels.length);
    const barW =
      (groupW * 0.7) / Math.max(1, op.series.length);
    op.series.forEach((series, si) => {
      ctx.fillStyle = CHART_COLORS[si % CHART_COLORS.length];
      series.values.forEach((v, li) => {
        const h = ((Number(v) || 0) / maxVal) * PLOT.h;
        const x = PLOT.x + groupW * li + groupW * 0.15 + barW * si;
        const y = PLOT.y + PLOT.h - h;
        ctx.fillRect(x, y, barW - 2, h);
      });
    });
    // labels + series values on top of first series bars
    ctx.fillStyle = "#9aa3b2";
    ctx.font = "14px sans-serif";
    op.labels.forEach((label, li) => {
      const x = PLOT.x + groupW * li + groupW / 2;
      ctx.fillText(String(label).slice(0, 10), x - 24, PLOT.y + PLOT.h + 10);
    });
  }

  const buf = await canvas.encode("png");
  await fsp.mkdir(CHART_DIR, { recursive: true });
  await fsp.writeFile(file, buf);
  return file;
}

// ---------- driver ----------

const LOG_CAP = 500;
const FLUSH_INTERVAL_MS = 33;

type QueuedOp = { seq: number; op: ObsOp };

function transformFromBounds(b: { x: number; y: number; w: number; h: number }) {
  // obs-websocket v5 SceneItemTransform: position + bounds box.
  return {
    position: { x: b.x, y: b.y },
    bounds: { type: "OBS_BOUNDS_STRETCH", x: b.w, y: b.h },
  };
}

class ObsDriverImpl implements ObsDriver {
  private client: import("obs-websocket-js/json").OBSWebSocket | null = null;
  private connected = false;
  private endpoint = "";
  private connecting: Promise<{
    connected: boolean;
    endpoint: string;
    error?: string;
  }> | null = null;

  private queue: QueuedOp[] = [];
  private seq = 0;
  private flusher: ReturnType<typeof setInterval> | null = null;
  private flushing = false;
  private waiters: Array<() => void> = [];
  private log: OpLogEntry[] = [];

  /** sceneItemId bookkeeping per "scene::inputName" */
  private itemIds = new Map<string, number>();
  /** inputs we know we already created (for ChartPng create-vs-update) */
  private createdInputs = new Set<string>();
  /** last scene name we saw (ChartPng ops carry no scene field) */
  private currentScene: string | null = null;

  // ----- lifecycle -----

  async connect(): Promise<{
    connected: boolean;
    endpoint: string;
    error?: string;
  }> {
    if (this.connected) return { connected: true, endpoint: this.endpoint };
    if (this.connecting) return this.connecting;

    const url = process.env.OBS_WS_URL ?? "ws://127.0.0.1:4455";
    const password = process.env.OBS_PASSWORD ?? "test";

    this.connecting = (async () => {
      let lastError: string | undefined;
      try {
        await this.establish(url, password);
        return { connected: true, endpoint: url };
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
      }
      // Connection refused (or auth failed): try spawning the mock once.
      this.spawnMock();
      await new Promise((r) => setTimeout(r, 1200));
      try {
        await this.establish(url, password);
        return { connected: true, endpoint: url };
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
        return { connected: false, endpoint: url, error: lastError };
      }
    })().finally(() => {
      this.connecting = null;
    });

    return this.connecting;
  }

  isConnected(): boolean {
    return this.connected;
  }

  // ----- queue -----

  async execute(ops: ObsOp[]): Promise<void> {
    for (const op of ops) {
      this.queue.push({ seq: this.seq++, op });
    }
    this.ensureFlusher();
    if (ops.length === 0) return;
    await new Promise<void>((resolve) => {
      this.waiters.push(resolve);
    });
  }

  async switchScene(scene: string): Promise<void> {
    await this.execute([{ kind: "SetCurrentProgramScene", scene }]);
  }

  tail(n: number): OpLogEntry[] {
    return n <= 0 ? [] : this.log.slice(-n);
  }

  // ----- internals -----

  private async establish(url: string, password: string): Promise<void> {
    // NOTE: the package default entry negotiates the `obswebsocket.msgpack`
    // subprotocol; the mock OBS (scripts/mock-obs.mjs) and this project use
    // the JSON wire format (`obswebsocket.json`), which real OBS also accepts.
    const { OBSWebSocket } = await import("obs-websocket-js/json");
    this.client = this.client ?? new OBSWebSocket();
    // Verified against node_modules/obs-websocket-js/dist/base-*.d.ts:
    // connect(url?, password?, { rpcVersion }) ; per-request: call(requestType, requestData)
    // Guard against a server that accepts the socket but stalls the handshake.
    // NOTE: the timeout must be cleared on success — attaching .catch(disconnect)
    // to the losing race arm would close the socket ~4s AFTER a successful connect.
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("connect timeout")), 4000);
      timer.unref?.();
      this.client!
        .connect(url, password, { rpcVersion: 1 })
        .then(() => {
          clearTimeout(timer);
          resolve();
        })
        .catch((e: unknown) => {
          clearTimeout(timer);
          reject(e);
        });
    });
    this.connected = true;
    this.endpoint = url;
  }

  private spawnMock(): void {
    try {
      const repoRoot = path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        "..",
      );
      const child = spawn(
        process.execPath,
        ["scripts/mock-obs.mjs"],
        { cwd: repoRoot, stdio: "ignore", detached: true },
      );
      child.unref();
      child.on("error", () => {
        /* mock may not exist yet; connect() reports connected:false */
      });
    } catch {
      // Spawn failure is non-fatal: caller sees connected:false.
    }
  }

  private ensureFlusher(): void {
    if (this.flusher) return;
    this.flusher = setInterval(() => {
      void this.flush();
    }, FLUSH_INTERVAL_MS);
    this.flusher.unref?.();
  }

  private async flush(): Promise<void> {
    if (this.flushing) return;
    if (this.queue.length === 0 && this.waiters.length === 0) return;
    this.flushing = true;
    const batch = this.queue;
    this.queue = [];
    try {
      for (const item of batch) {
        let entry: OpLogEntry;
        try {
          entry = await this.executeOne(item.op);
        } catch (e) {
          // executeOne never throws by design; belt-and-suspenders anyway.
          const msg = e instanceof Error ? e.message : String(e);
          entry = {
            t: Date.now(),
            op: { kind: (item.op as { kind?: string }).kind ?? "Unknown", note: msg } as unknown as ObsOp,
            ok: false,
            latencyMs: 0,
          };
        }
        this.pushLog(entry);
      }
    } finally {
      this.flushing = false;
      const waiters = this.waiters;
      this.waiters = [];
      for (const w of waiters) w();
    }
  }

  private pushLog(entry: OpLogEntry): void {
    this.log.push(entry);
    if (this.log.length > LOG_CAP) {
      this.log.splice(0, this.log.length - LOG_CAP);
    }
  }

  private note(op: ObsOp, note: string): ObsOp {
    // OpLogEntry.op allows { kind, note } for driver-internal diagnostics.
    return { ...(op as object), kind: op.kind, note } as unknown as ObsOp;
  }

  private async executeOne(op: ObsOp): Promise<OpLogEntry> {
    const t0 = performance.now();
    const entry = (ok: boolean): OpLogEntry => ({
      t: Date.now(),
      op,
      ok,
      latencyMs: Math.round((performance.now() - t0) * 100) / 100,
    });

    try {
      switch (op.kind) {
        case "CreateScene": {
          this.currentScene = this.currentScene ?? op.scene;
          await this.call("CreateScene", { sceneName: op.scene });
          return entry(true);
        }
        case "SetCurrentProgramScene": {
          this.currentScene = op.scene;
          await this.call("SetCurrentProgramScene", { sceneName: op.scene });
          return entry(true);
        }
        case "CreateInput": {
          const resp = await this.call("CreateInput", {
            sceneName: op.scene,
            inputName: op.name,
            inputKind: op.inputKind,
            inputSettings: op.settings,
          });
          // CreateInput response carries sceneItemId — cache it for transforms.
          if (typeof resp?.sceneItemId === "number") {
            this.itemIds.set(`${op.scene}::${op.name}`, resp.sceneItemId);
          }
          this.createdInputs.add(`${op.scene}::${op.name}`);
          await this.applyTransform(op.scene, op.name, op.bounds);
          return entry(true);
        }
        case "SetInputSettings": {
          await this.call("SetInputSettings", {
            inputName: op.name,
            inputSettings: op.settings,
            overlay: true,
          });
          return entry(true);
        }
        case "RemoveInput": {
          await this.call("RemoveInput", { inputName: op.name });
          for (const key of [...this.itemIds.keys()]) {
            if (key.endsWith(`::${op.name}`)) this.itemIds.delete(key);
          }
          this.createdInputs.delete(op.name);
          return entry(true);
        }
        case "SetSceneItemEnabled": {
          const id = await this.resolveItemId(op.scene, op.name);
          await this.call("SetSceneItemEnabled", {
            sceneName: op.scene,
            sceneItemId: id,
            sceneItemEnabled: op.enabled,
          });
          return entry(true);
        }
        case "SetSceneItemTransform": {
          await this.applyTransform(op.scene, op.name, op.bounds);
          return entry(true);
        }
        case "ChartPng": {
          // 1) Rasterize (works even without a live OBS connection).
          const file = await renderChartPng(op);
          // 2) Push the PNG as an image_source, if OBS is reachable.
          if (this.connected && this.client) {
            const scene = await this.pickScene();
            const key = `${scene}::${op.name}`;
            if (this.createdInputs.has(key)) {
              await this.call("SetInputSettings", {
                inputName: op.name,
                inputSettings: { file },
                overlay: true,
              });
              await this.applyTransform(scene, op.name, {
                x: 1010,
                y: 60,
                w: CHART_W,
                h: CHART_H,
              });
            } else {
              const resp = await this.call("CreateInput", {
                sceneName: scene,
                inputName: op.name,
                inputKind: "image_source",
                inputSettings: { file },
              });
              if (typeof resp?.sceneItemId === "number") {
                this.itemIds.set(key, resp.sceneItemId);
              }
              this.createdInputs.add(key);
              await this.applyTransform(scene, op.name, {
                x: 1010,
                y: 60,
                w: CHART_W,
                h: CHART_H,
              });
            }
          }
          const e = entry(true);
          // note where the png landed
          e.op = { kind: "ChartPng", note: file } as unknown as ObsOp;
          return e;
        }
        default: {
          const e = entry(false);
          e.op = {
            kind: (op as { kind?: string }).kind ?? "Unknown",
            note: "unknown op kind",
          } as unknown as ObsOp;
          return e;
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Socket died mid-call: mark disconnected so the next execute() attempt
      // surfaces the failure until connect() is called again.
      if (/socket|closed|not open|connection|not connected/i.test(msg)) this.connected = false;
      const e = entry(false);
      e.op = this.note(op, msg);
      return e;
    }
  }

  private async call<K extends keyof import("obs-websocket-js/json").OBSRequestTypes>(
    requestType: K,
    requestData?: Record<string, unknown>,
  ): Promise<import("obs-websocket-js/json").OBSResponseTypes[K]> {
    if (!this.client || !this.connected) {
      throw new Error("OBS not connected");
    }
    // obs-websocket-js expects type-fest JsonObject; our payloads are plain JSON-safe objects.
    return await this.client.call(
      requestType,
      requestData as unknown as import("obs-websocket-js/json").OBSRequestTypes[K],
    );
  }

  private async pickScene(): Promise<string> {
    if (this.currentScene) return this.currentScene;
    const list = await this.call("GetSceneList");
    const first = list.scenes[0] as { sceneName?: string } | undefined;
    const name = first?.sceneName ?? "Director/On_Air";
    this.currentScene = name;
    return name;
  }

  private async resolveItemId(scene: string, inputName: string): Promise<number> {
    const cached = this.itemIds.get(`${scene}::${inputName}`);
    if (typeof cached === "number") return cached;
    const list = await this.call("GetSceneItemList", { sceneName: scene });
    const items = (list?.sceneItems ?? []) as Array<{
      sceneItemId?: number;
      sourceName?: string;
    }>;
    const found = items.find((it) => it.sourceName === inputName);
    if (typeof found?.sceneItemId !== "number") {
      throw new Error(`scene item not found: ${inputName} in ${scene}`);
    }
    this.itemIds.set(`${scene}::${inputName}`, found.sceneItemId);
    return found.sceneItemId;
  }

  private async applyTransform(
    scene: string,
    inputName: string,
    bounds: { x: number; y: number; w: number; h: number },
  ): Promise<void> {
    const id = await this.resolveItemId(scene, inputName);
    await this.call("SetSceneItemTransform", {
      sceneName: scene,
      sceneItemId: id,
      sceneItemTransform: transformFromBounds(bounds),
    });
  }
}

// ---------- singleton ----------

let instance: ObsDriver | null = null;

export function getDriver(): ObsDriver {
  if (!instance) instance = new ObsDriverImpl();
  return instance;
}
