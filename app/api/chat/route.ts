import {
  createStreamingParser,
  generateSystemPrompt,
  isElementNode,
  type CloudPromptOptions,
  type ElementNode,
  type LibrarySpec,
} from "@openuidev/lang-core";
import { demoProgram, librarySchema, ROOT_NAME } from "@/lib/obs-library";
import { promptOptions } from "@/lib/prompt-options";
import { createObsCompiler } from "@/lib/ops";
import { getDriver } from "@/lib/driver";
import type { ChatSseEvent, ProgramNode } from "@/lib/contracts";

export const dynamic = "force-dynamic";

const GATEWAY_URL = "https://api.thesys.dev/v1/chat/completions";
const MISSING_KEY_MSG =
  "THESYS_API_KEY not set. Create a key with `npx @openuidev/cli@latest generate-api-key` (Thesys Console) and add it to .env.local — server-side only.";

interface ChatBody {
  mode?: "demo" | "live";
  message?: string;
  history?: { role: string; content: string }[];
}

// ---------- ElementNode -> ProgramNode converter ----------
// ElementNode shape verified against @openuidev/lang-core dist typings:
// { type: "element", typeName: string, props: Record<string, unknown>, partial: boolean }
// Children live inside props (arrays mixing ElementNode with strings/values).

function convertPropValue(value: unknown): unknown {
  if (isElementNode(value)) return elementNodeToProgramNode(value);
  if (Array.isArray(value)) {
    if (value.some((v) => isElementNode(v))) {
      return value.map((v) => (isElementNode(v) ? elementNodeToProgramNode(v) : v));
    }
    return value;
  }
  return value;
}

function elementNodeToProgramNode(node: ElementNode): ProgramNode {
  const props: Record<string, unknown> = {};
  const raw = (node.props ?? {}) as Record<string, unknown>;
  for (const [key, value] of Object.entries(raw)) {
    props[key] = convertPropValue(value);
  }
  return { component: node.typeName, props };
}

// ---------- streaming pipeline ----------

interface ChunkCtx {
  parser: ReturnType<typeof createStreamingParser>;
  compiler: ReturnType<typeof createObsCompiler>;
  send: (ev: ChatSseEvent) => Promise<void>;
  full: string;
}

/** Feed one text chunk: SSE token + server-side parse -> compile -> execute OBS ops. */
async function processChunk(chunk: string, ctx: ChunkCtx): Promise<void> {
  ctx.full += chunk;
  await ctx.send({ type: "token", text: chunk });

  const t0 = performance.now();
  const result = ctx.parser.push(chunk);
  const tree: ProgramNode | null = result.root ? elementNodeToProgramNode(result.root) : null;
  const { ops } = ctx.compiler.compile(tree);
  const latencyMs = performance.now() - t0;

  if (ops.length > 0) {
    await getDriver().execute(ops);
    await ctx.send({ type: "ops", ops, latencyMs });
  }
}

/** Final parser flush (complete=true) so trailing partial statements are committed. */
async function flushParser(ctx: ChunkCtx): Promise<void> {
  try {
    const t0 = performance.now();
    const result = ctx.parser.push("", true);
    const tree: ProgramNode | null = result.root ? elementNodeToProgramNode(result.root) : null;
    const { ops } = ctx.compiler.compile(tree);
    const latencyMs = performance.now() - t0;
    if (ops.length > 0) {
      await getDriver().execute(ops);
      await ctx.send({ type: "ops", ops, latencyMs });
    }
  } catch {
    // trailing flush is best-effort
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Demo mode: slice the demo program into ~20-40 char chunks every ~18ms. */
async function* demoChunks(text: string): AsyncGenerator<string> {
  let i = 0;
  while (i < text.length) {
    const size = 20 + Math.floor(Math.random() * 21); // 20..40
    yield text.slice(i, i + size);
    i += size;
    await sleep(18);
  }
}

/** Live mode: yield content deltas from the gateway's OpenAI-compatible SSE. */
async function* upstreamDeltas(res: Response): AsyncGenerator<string> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") return;
      try {
        const json = JSON.parse(payload) as {
          choices?: { delta?: { content?: string } }[];
        };
        const delta = json.choices?.[0]?.delta?.content;
        if (typeof delta === "string" && delta.length > 0) yield delta;
      } catch {
        // ignore malformed frames
      }
    }
  }
}

export async function POST(req: Request): Promise<Response> {
  let body: ChatBody = {};
  try {
    body = (await req.json()) as ChatBody;
  } catch {
    body = {};
  }
  const mode: "demo" | "live" = body.mode === "live" ? "live" : "demo";

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = async (ev: ChatSseEvent): Promise<void> => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`));
      };
      try {
        // One initial OBS link status at stream start.
        const st = await getDriver().connect();
        await send({ type: "status", connected: st.connected, endpoint: st.endpoint });

        // ONE streaming parser for the whole response.
        const parser = createStreamingParser(librarySchema, ROOT_NAME);
        const compiler = createObsCompiler();
        const ctx: ChunkCtx = { parser, compiler, send, full: "" };

        if (mode === "demo") {
          for await (const chunk of demoChunks(demoProgram)) {
            await processChunk(chunk, ctx);
          }
        } else {
          if (!process.env.THESYS_API_KEY) {
            await send({ type: "error", message: MISSING_KEY_MSG });
            controller.close();
            return;
          }

          const messages: { role: string; content: string }[] = [
            {
              role: "system",
              content: generateSystemPrompt({
                cloud: true,
                library: librarySchema as unknown as LibrarySpec,
                promptOptions: promptOptions as CloudPromptOptions,
              }),
            },
          ];
          for (const h of (body.history ?? []).slice(-6)) {
            if (
              h &&
              (h.role === "user" || h.role === "assistant") &&
              typeof h.content === "string" &&
              h.content.length > 0
            ) {
              messages.push({ role: h.role, content: h.content });
            }
          }
          messages.push({
            role: "user",
            content:
              typeof body.message === "string" && body.message.length > 0
                ? body.message
                : "Build a scene for me.",
          });

          const res = await fetch(GATEWAY_URL, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${process.env.THESYS_API_KEY}`,
            },
            body: JSON.stringify({
              model: process.env.OPENUI_MODEL || "openai/gpt-5-free",
              messages,
              stream: true,
            }),
          });
          if (!res.ok || !res.body) {
            const detail = (await res.text().catch(() => "")).slice(0, 300);
            await send({
              type: "error",
              message: `Gateway error ${res.status}${res.statusText ? ` ${res.statusText}` : ""}${detail ? `: ${detail}` : ""}`,
            });
            controller.close();
            return;
          }

          for await (const delta of upstreamDeltas(res)) {
            await processChunk(delta, ctx);
          }
        }

        await flushParser(ctx);
        await send({ type: "done", fullText: ctx.full });
        controller.close();
      } catch (err) {
        try {
          await send({
            type: "error",
            message: err instanceof Error ? err.message : String(err),
          });
        } catch {
          // controller already closed
        }
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
