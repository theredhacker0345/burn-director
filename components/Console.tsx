"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatSseEvent, ObsOp } from "@/lib/contracts";
import ChatPane, { type ChatMessage, type Mode } from "./ChatPane";
import {
  LatencyMeter,
  OpsTicker,
  ProgramMonitor,
  SceneSwitcher,
  compactOpArgs,
  opKey,
  reduceSceneModel,
  type LatencySample,
  type SceneModel,
  type TickerEntry,
} from "./OpsTicker";

type PillState = "onair" | "linking" | "offline";

const TICKER_CAP = 60;
const STATUS_POLL_MS = 2000;

interface ObsStatusResponse {
  connected: boolean;
  endpoint: string;
  error?: string;
  tail?: { t: number; op: ObsOp | { kind: string; note: string }; ok: boolean; latencyMs: number }[];
}

function cloneModel(prev: SceneModel): SceneModel {
  const next: SceneModel = new Map();
  for (const [scene, items] of prev) next.set(scene, new Map(items));
  return next;
}

export default function Console() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [mode, setMode] = useState<Mode>("demo");
  const [pill, setPill] = useState<PillState>("linking");
  const [obs, setObs] = useState<{ connected: boolean; endpoint: string }>({
    connected: false,
    endpoint: "—",
  });
  const [entries, setEntries] = useState<TickerEntry[]>([]);
  const [sceneModel, setSceneModel] = useState<SceneModel>(new Map());
  const [onAir, setOnAir] = useState<string | null>(null);
  const [latencies, setLatencies] = useState<LatencySample[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);

  const streamingRef = useRef(false);
  const seenKeys = useRef<Set<string>>(new Set());
  const messagesRef = useRef<ChatMessage[]>([]);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    if (toast === null) return;
    const id = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(id);
  }, [toast]);

  const showToast = useCallback((msg: string) => setToast(msg), []);

  /** Push one entry into the ticker (de-duped against SSE/tail double-reporting). */
  const ingestEntry = useCallback(
    (entry: Omit<TickerEntry, "key">, dedupeKey: string) => {
      const key = `${dedupeKey}@${Math.round(entry.t / 150)}`;
      if (seenKeys.current.has(key)) return;
      seenKeys.current.add(key);
      setEntries((prev) => [{ ...entry, key }, ...prev].slice(0, TICKER_CAP));
    },
    [],
  );

  /** Apply a batch of ops: scene model + ticker + (optionally) latency meter. */
  const ingestOps = useCallback(
    (ops: ObsOp[], latencyMs: number, t: number, ok: boolean, recordLatency: boolean) => {
      if (ops.length > 0) {
        setSceneModel((prev) => {
          const next = cloneModel(prev);
          for (const op of ops) reduceSceneModel(next, op);
          return next;
        });
        for (const op of ops) {
          if (op.kind === "SetCurrentProgramScene") setOnAir(op.scene);
        }
      }
      for (const op of ops) {
        ingestEntry(
          { t, kind: op.kind, args: compactOpArgs(op), latencyMs, ok },
          opKey(op),
        );
      }
      if (recordLatency && ok) {
        setLatencies((prev) => [...prev.slice(-120), { t, ms: latencyMs }]);
      }
    },
    [ingestEntry],
  );

  const handleEvent = useCallback(
    (ev: ChatSseEvent) => {
      switch (ev.type) {
        case "status":
          setObs({ connected: ev.connected, endpoint: ev.endpoint });
          setPill(ev.connected ? "onair" : "offline");
          break;
        case "token":
          setMessages((prev) => {
            const next = [...prev];
            for (let i = next.length - 1; i >= 0; i--) {
              if (next[i].role === "assistant") {
                next[i] = { ...next[i], text: next[i].text + ev.text };
                break;
              }
            }
            return next;
          });
          break;
        case "ops":
          ingestOps(ev.ops, ev.latencyMs, Date.now(), true, true);
          break;
        case "done":
          setMessages((prev) =>
            prev.map((m, i) =>
              i === prev.length - 1 && m.role === "assistant"
                ? { ...m, text: ev.fullText, streaming: false }
                : m,
            ),
          );
          break;
        case "error":
          showToast(ev.message);
          setMessages((prev) =>
            prev.map((m, i) =>
              i === prev.length - 1 && m.streaming ? { ...m, streaming: false } : m,
            ),
          );
          break;
      }
    },
    [ingestOps, showToast],
  );

  const pollStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/obs-status", { cache: "no-store" });
      if (!res.ok) throw new Error(`status ${res.status}`);
      const data = (await res.json()) as ObsStatusResponse;
      setObs({ connected: data.connected, endpoint: data.endpoint });
      setPill(data.connected ? "onair" : "offline");
      for (const e of data.tail ?? []) {
        const op = e.op;
        if ("note" in op) {
          ingestEntry(
            { t: e.t, kind: op.kind, args: op.note, latencyMs: e.latencyMs, ok: e.ok },
            `${op.kind} note ${op.note}`,
          );
        } else {
          ingestOps([op as ObsOp], e.latencyMs, e.t, e.ok, false);
        }
      }
    } catch {
      setPill((p) => (p === "linking" ? "offline" : p));
    }
  }, [ingestOps, ingestEntry]);

  useEffect(() => {
    void pollStatus();
    const id = setInterval(() => void pollStatus(), STATUS_POLL_MS);
    return () => clearInterval(id);
  }, [pollStatus]);

  const sendMessage = useCallback(
    async (text: string) => {
      if (streamingRef.current) return;
      streamingRef.current = true;
      setStreaming(true);
      setMessages((prev) => [
        ...prev,
        { role: "user", text },
        { role: "assistant", text: "", streaming: true },
      ]);

      const history = messagesRef.current
        .filter((m) => m.text.length > 0 && !m.streaming)
        .slice(-6)
        .map((m) => ({ role: m.role, content: m.text }));

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode, message: text, history }),
        });
        if (!res.ok || !res.body) throw new Error(`chat stream failed (${res.status})`);

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        let finished = false;
        while (!finished) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let sep: number;
          while ((sep = buf.indexOf("\n\n")) !== -1) {
            const frame = buf.slice(0, sep);
            buf = buf.slice(sep + 2);
            const dataLine = frame.split("\n").find((l) => l.startsWith("data:"));
            if (!dataLine) continue;
            const payload = dataLine.slice(5).trim();
            if (!payload) continue;
            let ev: ChatSseEvent;
            try {
              ev = JSON.parse(payload) as ChatSseEvent;
            } catch {
              continue;
            }
            handleEvent(ev);
            if (ev.type === "done") finished = true;
          }
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "chat stream failed");
      } finally {
        streamingRef.current = false;
        setStreaming(false);
        setMessages((prev) =>
          prev.map((m, i) =>
            i === prev.length - 1 && m.role === "assistant" && m.streaming
              ? { ...m, streaming: false }
              : m,
          ),
        );
      }
    },
    [mode, handleEvent, showToast],
  );

  const handleAction = useCallback(
    async (event: { type: string; params?: unknown; humanFriendlyMessage?: string }) => {
      try {
        const res = await fetch("/api/obs-action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ event: { type: event.type, params: event.params ?? {} } }),
        });
        const data = (await res.json()) as { ok: boolean; note?: string; error?: string };
        showToast(
          data.ok
            ? `${event.type}: ${data.note ?? "sent to OBS"}`
            : `${event.type} failed — ${data.error ?? "unknown error"}`,
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : "action failed");
      }
    },
    [showToast],
  );

  /** Clicking a scene tile = imperative SwitchScene action. */
  const handleSceneSwitch = useCallback(
    (scene: string) => void handleAction({ type: "SwitchScene", params: { scene } }),
    [handleAction],
  );

  const handlePillClick = useCallback(() => {
    setPill("linking");
    void pollStatus();
  }, [pollStatus]);

  const sceneNames = Array.from(sceneModel.keys());

  return (
    <div className="app">
      <header className="header">
        <div className="wordmark">
          <span className={`wordmark-lamp ${obs.connected ? "wordmark-lamp--live" : ""}`} />
          Burn Director
        </div>
        <div className="status-cluster">
          <span className="status-kv">
            OBS<b>{obs.connected ? "Linked" : "Unlinked"}</b>
          </span>
          <span className="status-sep" />
          <span className="status-kv">
            Mode<b>{mode === "demo" ? "Demo" : "Live"}</b>
          </span>
        </div>
        <button
          type="button"
          className={`pill pill--${pill}`}
          onClick={handlePillClick}
          title={obs.endpoint}
        >
          {pill === "onair" ? "ON AIR" : pill === "linking" ? "LINKING" : "OFFLINE"}
        </button>
      </header>

      <main className="main">
        <section className="panel">
          <ChatPane
            messages={messages}
            mode={mode}
            onModeChange={setMode}
            onSend={(t) => void sendMessage(t)}
            streaming={streaming}
            onAction={(e) => void handleAction(e)}
          />
        </section>

        <section className="panel side-panel">
          <div className="panel-block">
            <h2 className="panel-title">Program Monitor</h2>
            <ProgramMonitor model={sceneModel} onAir={onAir} />
          </div>
          <div className="panel-block">
            <h2 className="panel-title">
              Scenes <span className="panel-title-count">{sceneNames.length}</span>
            </h2>
            <SceneSwitcher
              scenes={sceneNames}
              onAir={onAir}
              model={sceneModel}
              onSwitch={handleSceneSwitch}
            />
          </div>
          <div className="panel-block panel-block--grow">
            <h2 className="panel-title">
              OBS Ops <span className="panel-title-count">{entries.length}</span>
            </h2>
            <OpsTicker entries={entries} />
          </div>
          <div className="panel-block">
            <h2 className="panel-title">Kill-Switch</h2>
            <LatencyMeter samples={latencies} />
          </div>
        </section>
      </main>

      {toast !== null ? <div className="toast">{toast}</div> : null}
    </div>
  );
}
