"use client";

import { useRef, useState } from "react";
import { Renderer } from "@openuidev/react-lang";
import { library } from "@/lib/obs-library";

export type Mode = "demo" | "live";

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  streaming?: boolean;
}

interface ActionLike {
  type: string;
  params?: unknown;
  humanFriendlyMessage?: string;
}

interface ChatPaneProps {
  messages: ChatMessage[];
  mode: Mode;
  onModeChange: (mode: Mode) => void;
  onSend: (text: string) => void;
  streaming: boolean;
  onAction: (event: ActionLike) => void;
}

const SUGGESTIONS = [
  { ic: "BUILD", text: "Build a full esports broadcast with a score bug, poll and charts" },
  { ic: "POLL", text: "Add a viewer poll asking which map we play next" },
  { ic: "CUT", text: "Switch to the interview scene and show a lower third" },
];

export default function ChatPane({
  messages,
  mode,
  onModeChange,
  onSend,
  streaming,
  onAction,
}: ChatPaneProps) {
  const [text, setText] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const send = (override?: string) => {
    const t = (override ?? text).trim();
    if (!t || streaming) return;
    setText("");
    onSend(t);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  const handleRendererAction = (event: {
    type: string;
    params?: unknown;
    humanFriendlyMessage?: string;
  }) => {
    onAction(event);
  };

  const isEmpty = messages.length === 0;

  return (
    <>
      <div className="chat-scroll">
        {isEmpty ? (
          <div className="empty">
            <h1>
              Direct the stream.
              <br />
              <em>The answer is the scene.</em>
            </h1>
            <p className="empty-sub">
              Every reply is an <b>OpenUI Lang program</b> that compiles to{" "}
              <b>OBS-native operations</b> — scenes, text sources, charts, alerts —
              mutating your live broadcast as tokens arrive. The right panel is your
              multiviewer: watch each operation land in real time.
            </p>
            <div className="suggestions">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s.ic}
                  type="button"
                  className="suggestion"
                  onClick={() => send(s.text)}
                  disabled={streaming}
                >
                  <span className="suggestion-key">{s.ic}</span>
                  {s.text}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m, i) =>
            m.role === "user" ? (
              <div key={i} className="msg-user">
                <div className="bubble">{m.text}</div>
              </div>
            ) : (
              <div key={i} className="msg-assistant">
                <div className="renderer-card">
                  <div className="renderer-card-head">
                    <span>OpenUI Lang program</span>
                    {m.streaming ? (
                      <span className="renderer-card-head-live">
                        <span className="stream-ind" /> streaming
                      </span>
                    ) : (
                      <span>compiled</span>
                    )}
                  </div>
                  <div className="renderer-body">
                    <Renderer
                      response={m.text.length > 0 ? m.text : null}
                      library={library}
                      isStreaming={m.streaming ?? false}
                      onAction={handleRendererAction}
                    />
                  </div>
                </div>
                <details className="rawsrc">
                  <summary>Source · OpenUI Lang</summary>
                  <pre className="rawcode">
                    {m.text}
                    {m.streaming ? <span className="cursor" /> : null}
                  </pre>
                </details>
              </div>
            ),
          )
        )}
      </div>

      <div className="input-row">
        <div className="mode-row">
          <div className="seg" role="group" aria-label="mode">
            <button
              type="button"
              className={`seg-btn ${mode === "demo" ? "seg-btn--active" : ""}`}
              onClick={() => onModeChange("demo")}
            >
              DEMO
            </button>
            <button
              type="button"
              className={`seg-btn ${mode === "live" ? "seg-btn--active" : ""}`}
              onClick={() => onModeChange("live")}
            >
              {mode === "live" ? <span className="stream-ind" /> : null}
              LIVE
            </button>
          </div>
          <span className="seg-hint">
            <kbd>↵</kbd> send
            <kbd>⇧↵</kbd> new line
          </span>
        </div>
        <div className="composer">
          <textarea
            ref={textareaRef}
            className="textarea"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={2}
            placeholder={
              mode === "demo"
                ? "Describe a scene — demo mode replays the built-in program"
                : "Tell the director what to build in OBS…"
            }
          />
          <button
            type="button"
            className="btn-send"
            onClick={() => send()}
            disabled={streaming || text.trim().length === 0}
          >
            SEND
          </button>
        </div>
      </div>
    </>
  );
}
