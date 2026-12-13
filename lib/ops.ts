/**
 * lib/ops.ts — OpenUI Lang ProgramNode tree -> minimal OBS op diff.
 *
 * Deterministic layout on a 1920x1080 canvas. The compiler is STATEFUL across
 * compile() calls: only the delta vs the previous tree is emitted.
 * ChartPng ops are emitted here but rasterized by the driver (lib/driver.ts).
 */
import type {
  CompileResult,
  ObsBounds,
  ObsCompiler,
  ObsOp,
  ProgramNode,
} from "./contracts";

// ---------- exported layout types ----------

export interface SceneLayoutItem {
  name: string;
  inputKind: string;
  settings: Record<string, unknown>;
  bounds: ObsBounds;
}

export interface SceneLayout {
  scene: string;
  items: SceneLayoutItem[];
}

// ---------- constants ----------

const WHITE = 16777215; // 0xFFFFFF
const ACCENT_RED = 0xff3b4e >>> 0; // lower third background (ARGB)
const AMBER = 0xffb454 >>> 0; // alert text (ARGB)

const BASE_X = 60;
const BASE_Y = 60;
const COL2_X = 720; // second column for KpiRow

// ---------- helpers ----------

/** Sanitize a user-facing scene name for OBS. */
function sanitizeSceneName(name: string): string {
  const clean = name.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
  return clean.length > 0 ? clean : "Scene";
}

/** Deterministic JSON (sorted keys) so setting diffs are order-independent. */
function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, v) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const sorted: Record<string, unknown> = {};
      for (const k of Object.keys(v).sort()) sorted[k] = v[k];
      return sorted;
    }
    return v;
  });
}

function sameBounds(a: ObsBounds, b: ObsBounds): boolean {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

function asString(v: unknown, fallback = ""): string {
  return v === undefined || v === null ? fallback : String(v);
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

/** Child ProgramNodes of a node stored in props.children. */
function childNodes(node: ProgramNode): ProgramNode[] {
  return asArray(node.props.children).filter(
    (c): c is ProgramNode =>
      typeof c === "object" && c !== null && "component" in c,
  );
}

// ---------- layout ----------

function textSettings(
  text: string,
  fontSize: number,
  color: number,
  outline: boolean,
): Record<string, unknown> {
  // Fixed key order keeps stableStringify diffs deterministic.
  return { text, font_size: fontSize, color, outline };
}

/**
 * Lay out one scene's overlay children on the canvas.
 * Left column for most overlays; KpiRow uses two columns.
 */
function layoutSceneChildren(children: ProgramNode[]): SceneLayoutItem[] {
  const items: SceneLayoutItem[] = [];
  let y = BASE_Y;
  let noteIdx = 0;
  let chartIdx = 0;

  for (const child of children) {
    const p = child.props ?? {};
    switch (child.component) {
      case "Poll": {
        items.push({
          name: "poll_title",
          inputKind: "text_gdiplus",
          settings: textSettings(asString(p.title, "Poll"), 42, WHITE, true),
          bounds: { x: BASE_X, y, w: 600, h: 70 },
        });
        y += 100;
        const options = asArray(p.options);
        for (let i = 0; i < options.length; i++) {
          items.push({
            name: `poll_opt_${i}`,
            inputKind: "text_gdiplus",
            settings: textSettings(`• ${asString(options[i])}`, 32, WHITE, true),
            bounds: { x: BASE_X + 20, y, w: 560, h: 60 },
          });
          y += 80;
        }
        break;
      }
      case "LowerThird": {
        // Background first (created earlier => behind the text in OBS z-order).
        items.push({
          name: "lower_third_bg",
          inputKind: "color_source",
          settings: { color: ACCENT_RED },
          bounds: { x: BASE_X, y, w: 660, h: 90 },
        });
        const role = p.role === undefined ? "" : asString(p.role);
        items.push({
          name: "lower_third",
          inputKind: "text_gdiplus",
          settings: textSettings(
            `${asString(p.name)}  |  ${role}`,
            36,
            WHITE,
            true,
          ),
          bounds: { x: BASE_X + 20, y: y + 18, w: 620, h: 54 },
        });
        y += 130;
        break;
      }
      case "Alert": {
        const kind = asString(p.kind, "info").toUpperCase();
        items.push({
          name: "alert",
          inputKind: "text_gdiplus",
          settings: textSettings(
            `[${kind}] ${asString(p.message)}`,
            40,
            AMBER,
            true,
          ),
          bounds: { x: BASE_X, y, w: 800, h: 70 },
        });
        y += 110;
        break;
      }
      case "Countdown": {
        const endsAt = p.endsAt === undefined ? "manual" : asString(p.endsAt);
        items.push({
          name: "countdown",
          inputKind: "text_gdiplus",
          settings: textSettings(
            `${asString(p.label, "Countdown")} — ${endsAt}`,
            36,
            WHITE,
            true,
          ),
          bounds: { x: BASE_X, y, w: 600, h: 70 },
        });
        y += 110;
        break;
      }
      case "Scoreboard": {
        items.push({
          name: "scoreboard",
          inputKind: "text_gdiplus",
          settings: textSettings(
            `${asString(p.teamA)} ${asString(p.scoreA)}  —  ${asString(p.teamB)} ${asString(p.scoreB)}`,
            56,
            WHITE,
            true,
          ),
          bounds: { x: BASE_X, y, w: 800, h: 90 },
        });
        y += 130;
        break;
      }
      case "KpiRow": {
        const kpis = childNodes(child).filter((c) => c.component === "Kpi");
        for (let i = 0; i < kpis.length; i++) {
          const kp = kpis[i].props ?? {};
          const col = i % 2;
          const row = Math.floor(i / 2);
          const trend = kp.trend === undefined ? "-" : asString(kp.trend);
          items.push({
            name: `kpi_${i}`,
            inputKind: "text_gdiplus",
            settings: textSettings(
              `${asString(kp.label)}: ${asString(kp.value)} (${trend})`,
              30,
              WHITE,
              true,
            ),
            bounds: {
              x: BASE_X + col * COL2_X,
              y: y + row * 90,
              w: 600,
              h: 60,
            },
          });
        }
        y += Math.max(1, Math.ceil(kpis.length / 2)) * 90;
        break;
      }
      case "Chart": {
        // Compiler only emits the op; the driver rasterizes + pushes the image.
        const series = childNodes(child)
          .filter((c) => c.component === "Series")
          .map((s) => ({
            name: asString(s.props.name, "series"),
            values: asArray(s.props.values).map((v) => Number(v) || 0),
          }));
        const chartType =
          p.chartType === "line" || p.chartType === "pie" ? p.chartType : "bar";
        items.push({
          name: `chart_${chartIdx}`,
          inputKind: "__chart__", // sentinel: emitted as ChartPng op, not CreateInput
          settings: {
            __op: {
              kind: "ChartPng",
              name: `chart_${chartIdx}`,
              title: asString(p.title, "Chart"),
              chartType,
              labels: asArray(p.labels).map((l) => asString(l)),
              series,
            } satisfies ObsOp,
          },
          bounds: { x: 1010, y: BASE_Y, w: 900, h: 500 },
        });
        chartIdx++;
        y += 520; // keep the left column clear below the chart band
        break;
      }
      case "Note": {
        items.push({
          name: `note_${noteIdx}`,
          inputKind: "text_gdiplus",
          settings: textSettings(asString(p.text), 24, WHITE, false),
          bounds: { x: BASE_X, y, w: 700, h: 50 },
        });
        noteIdx++;
        y += 70;
        break;
      }
      default:
        // Unknown overlay component: not rendered (orphan semantics).
        break;
    }
    if (y > 1080) y = 1080; // clamp, keep deterministic
  }
  return items;
}

// ---------- compiler state ----------

interface ItemState {
  inputKind: string;
  settings: Record<string, unknown>;
  bounds: ObsBounds;
}

interface SceneState {
  items: Map<string, ItemState>;
  order: string[]; // creation order for reverse-removal
}

class ObsCompilerImpl implements ObsCompiler {
  private scenes = new Map<string, SceneState>();
  private activeScene: string | undefined;

  compile(tree: ProgramNode | null): CompileResult {
    // Null tree: previous scenes stay alive in OBS, but the memo resets so the
    // next non-null compile re-emits the full program (CreateScene is
    // idempotent-ish in practice: OBS errors are logged ok:false and skipped).
    if (tree === null) {
      const prev = [...this.scenes.keys()];
      this.scenes = new Map();
      this.activeScene = undefined;
      return { ops: [], scenes: prev };
    }

    const layouts = this.buildLayouts(tree);
    const ops: ObsOp[] = [];

    for (const layout of layouts) {
      const prev = this.scenes.get(layout.scene);
      if (!prev) {
        ops.push({ kind: "CreateScene", scene: layout.scene });
        for (const item of layout.items) {
          ops.push(this.createInputOp(layout.scene, item));
        }
      } else {
        // Removals first, in reverse creation order.
        const keep = new Set(layout.items.map((i) => i.name));
        for (let i = prev.order.length - 1; i >= 0; i--) {
          const name = prev.order[i];
          if (!keep.has(name)) ops.push({ kind: "RemoveInput", name });
        }
        for (const item of layout.items) {
          const p = prev.items.get(item.name);
          if (!p) {
            ops.push(this.createInputOp(layout.scene, item));
          } else {
            if (stableStringify(item.settings) !== stableStringify(p.settings)) {
              ops.push({
                kind: "SetInputSettings",
                name: item.name,
                settings: item.settings,
              });
            }
            if (!sameBounds(item.bounds, p.bounds)) {
              ops.push({
                kind: "SetSceneItemTransform",
                scene: layout.scene,
                name: item.name,
                bounds: item.bounds,
              });
            }
          }
        }
      }
      // Update memo for this scene.
      this.scenes.set(layout.scene, {
        items: new Map(
          layout.items.map((i) => [
            i.name,
            {
              inputKind: i.inputKind,
              settings: i.settings,
              bounds: i.bounds,
            } satisfies ItemState,
          ]),
        ),
        order: layout.items.map((i) => i.name),
      });
    }

    // Scenes that vanished from the tree: keep the scene alive, remove its
    // inputs (reverse order), memo becomes empty.
    const present = new Set(layouts.map((l) => l.scene));
    for (const [name, st] of this.scenes) {
      if (!present.has(name) && st.order.length > 0) {
        for (let i = st.order.length - 1; i >= 0; i--) {
          ops.push({ kind: "RemoveInput", name: st.order[i] });
        }
        st.items = new Map();
        st.order = [];
      }
    }

    // Active scene = first Scene in the tree; emit switch only on change.
    const active = layouts.length > 0 ? layouts[0].scene : undefined;
    if (active && active !== this.activeScene) {
      ops.push({ kind: "SetCurrentProgramScene", scene: active });
      this.activeScene = active;
    }

    return { ops, scenes: layouts.map((l) => l.scene) };
  }

  reset(): void {
    this.scenes = new Map();
    this.activeScene = undefined;
  }

  // ---------- private ----------

  private buildLayouts(tree: ProgramNode): SceneLayout[] {
    let sceneNodes: ProgramNode[];
    if (tree.component === "SceneSet") {
      sceneNodes = childNodes(tree).filter((c) => c.component === "Scene");
    } else if (tree.component === "Scene") {
      sceneNodes = [tree];
    } else {
      sceneNodes = [];
    }
    return sceneNodes.map((sceneNode, i) => {
      const rawName = asString(sceneNode.props.name, `Scene ${i + 1}`);
      return {
        scene: `Director/${sanitizeSceneName(rawName)}`,
        items: layoutSceneChildren(childNodes(sceneNode)),
      };
    });
  }

  private createInputOp(scene: string, item: SceneLayoutItem): ObsOp {
    // Chart sentinel -> ChartPng op (driver rasterizes).
    if (item.inputKind === "__chart__") {
      return item.settings.__op as ObsOp;
    }
    return {
      kind: "CreateInput",
      scene,
      name: item.name,
      inputKind: item.inputKind as "text_gdiplus" | "image_source" | "color_source",
      settings: item.settings,
      bounds: item.bounds,
    };
  }
}

export function createObsCompiler(): ObsCompiler {
  return new ObsCompilerImpl();
}
