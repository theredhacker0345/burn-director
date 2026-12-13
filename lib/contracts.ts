/**
 * burn-director — shared contracts.
 * EVERY module codes against these types. Do not redefine them locally.
 * Architecture: model streams OpenUI Lang -> server-side streaming parse ->
 * compile program tree to OBS-native ops -> frame-batched execution via
 * obs-websocket-js 5 -> console UI shows the ops ticker live.
 */

// ---------- OBS ops (the compiler output; driver's input) ----------

export type ObsSourceKind = "text_gdiplus" | "image_source" | "color_source";

export type ObsOp =
  | { kind: "CreateScene"; scene: string }
  | { kind: "SetCurrentProgramScene"; scene: string }
  | {
      kind: "CreateInput";
      scene: string;
      name: string;
      inputKind: ObsSourceKind;
      settings: Record<string, unknown>;
      /** scene-item placement in the 1920x1080 canvas */
      bounds: ObsBounds;
    }
  | { kind: "SetInputSettings"; name: string; settings: Record<string, unknown> }
  | { kind: "RemoveInput"; name: string }
  | { kind: "SetSceneItemEnabled"; scene: string; name: string; enabled: boolean }
  | {
      kind: "SetSceneItemTransform";
      scene: string;
      name: string;
      bounds: ObsBounds;
    }
  | {
      /** compiler-internal: rasterize chart PNG to CHART_DIR, then emit CreateInput/SetInputSettings for it */
      kind: "ChartPng";
      name: string;
      title: string;
      chartType: "bar" | "line" | "pie";
      labels: string[];
      series: { name: string; values: number[] }[];
    };

export interface ObsBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

// ---------- compile pipeline (lib/ops.ts) ----------

/**
 * A statement tree node as extracted from the parsed OpenUI Lang program.
 * decoupled from @openuidev internals so ops.ts stays testable.
 */
export interface ProgramNode {
  component: string;
  props: Record<string, unknown>; // resolved values; child arrays are ProgramNode[]
}

export interface CompileResult {
  /** ops for the NEW program state, in execution order */
  ops: ObsOp[];
  /** scene names that appear in the program (for driver bookkeeping) */
  scenes: string[];
}

/**
 * Compile a full parsed program into ops. The compiler is STATEFUL across
 * calls: createObsCompiler() keeps the previous op list and returns only the
 * DIFF on each call (Create/SetInputSettings only for changed inputs,
 * RemoveInput for vanished ones). First call emits everything.
 */
export interface ObsCompiler {
  compile(tree: ProgramNode | null): CompileResult;
  reset(): void;
}

// ---------- SSE protocol (app/api/chat/route.ts <-> console) ----------

export type ChatSseEvent =
  | { type: "token"; text: string } // OpenUI Lang chunk (client accumulates + renders)
  | { type: "ops"; ops: ObsOp[]; latencyMs: number } // ops that just fired at OBS -> ticker
  | { type: "status"; connected: boolean; endpoint: string } // OBS link state
  | { type: "done"; fullText: string }
  | { type: "error"; message: string };

// ---------- custom actions (library -> host onAction -> /api/obs-action) ----------

export type ObsActionEvent =
  | { type: "SwitchScene"; params: { scene: string } }
  | { type: "FireAlert"; params: { message: string; level: "info" | "warn" | "hype" } };

// ---------- driver (lib/driver.ts) ----------

export interface OpLogEntry {
  t: number; // epoch ms
  op: ObsOp | { kind: string; note: string };
  ok: boolean;
  latencyMs: number; // request round-trip to OBS
}

export interface ObsDriver {
  /** idempotent; auto-spawns the mock OBS if connect fails (sandbox demo). */
  connect(): Promise<{ connected: boolean; endpoint: string; error?: string }>;
  /** execute a batch of ops, frame-batched; resolves after enqueue */
  execute(ops: ObsOp[]): Promise<void>;
  /** imperative scene switch from a custom action */
  switchScene(scene: string): Promise<void>;
  isConnected(): boolean;
  /** recent op log (bounded ring buffer) for the ticker */
  tail(n: number): OpLogEntry[];
}
