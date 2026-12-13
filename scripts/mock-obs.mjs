#!/usr/bin/env node
/**
 * mock-obs.mjs — Mock obs-websocket 5.x protocol server (JSON wire format).
 *
 * Lets "burn-director" be tested end-to-end in a sandbox without OBS Studio.
 *
 * Usage: node scripts/mock-obs.mjs
 * Env:   MOCK_OBS_PORT      (default 4455)
 *        MOCK_OBS_PASSWORD  (default "test"; empty string => auth disabled,
 *                            unauthenticated clients are accepted)
 *
 * Log: one compact JSON line per client request, flushed immediately:
 *   {"t":<epoch ms>,"dir":"req","type":"<requestType>","name":"<input or scene name or empty>"}
 * plus a startup line:
 *   {"dir":"boot","port":<port>,"obsVersion":"30.0.0"}
 */

import { WebSocketServer } from "ws";
import crypto from "node:crypto";

const PORT = Number(process.env.MOCK_OBS_PORT || 4455);
const PASSWORD = process.env.MOCK_OBS_PASSWORD ?? "test";
const OBS_VERSION = "30.0.0";

// ---------- logging ----------

function log(obj) {
  // process.stdout.write flushes per call for pipes/files in Node; compact JSON.
  process.stdout.write(JSON.stringify(obj) + "\n");
}

// ---------- internal OBS-like state ----------

const state = {
  scenes: new Map(), // name -> { items: [sceneItem] }
  inputs: new Map(), // inputName -> { inputKind, settings }
  currentProgramScene: null,
  currentPreviewScene: null,
  studioMode: false,
  nextSceneItemId: 1,
};

function ensureScene(name) {
  if (!state.scenes.has(name)) {
    state.scenes.set(name, { items: [] });
  }
  return state.scenes.get(name);
}

function addSceneItem(sceneName, inputName, inputKind, enabled) {
  const scene = ensureScene(sceneName);
  const item = {
    sceneItemId: state.nextSceneItemId++,
    sceneItemName: inputName,
    sceneItemType: inputKind.startsWith("audio") ? "audio" : "source",
    sceneItemEnabled: enabled !== false,
    sceneItemIndex: scene.items.length,
    sceneItemTransform: {
      positionX: 0,
      positionY: 0,
      width: 1920,
      height: 1080,
    },
  };
  scene.items.push(item);
  return item;
}

// ---------- auth helpers (real obs-websocket 5 scheme) ----------

function sha256b64(str) {
  return crypto.createHash("sha256").update(str, "utf8").digest("base64");
}

function expectedAuth(password, salt, challenge) {
  return sha256b64(sha256b64(password + salt) + challenge);
}

// ---------- request handlers ----------
// Each handler receives d (requestData) and returns responseData (plain object).
// Throw { code, comment } for a failure result.

const handlers = {
  GetVersion() {
    return {
      obsVersion: OBS_VERSION,
      obsWebSocketVersion: "5.4.2-mock",
      rpcVersion: 1,
    };
  },

  GetStats() {
    return {
      cpuUsage: 7.5,
      memoryUsage: 812.3,
      activeFps: 60,
      renderSkippedFrames: 0,
      renderTotalFrames: 0,
      outputSkippedFrames: 0,
      outputTotalFrames: 0,
      averageFrameRenderTime: 1.2,
      freeDiskSpace: 512000,
      totalDiskSpace: 1024000,
    };
  },

  GetSceneList() {
    return {
      currentProgramSceneName: state.currentProgramScene,
      programSceneNames: [...state.scenes.keys()],
    };
  },

  GetSceneItemList(d) {
    const sceneName = d?.sceneName;
    const scene = sceneName ? state.scenes.get(sceneName) : null;
    return {
      sceneItems: scene
        ? scene.items.map((it) => ({
            sceneItemId: it.sceneItemId,
            sceneItemIndex: it.sceneItemIndex,
            sceneItemName: it.sceneItemName,
            sceneItemType: it.sceneItemType,
            sceneItemEnabled: it.sceneItemEnabled,
          }))
        : [],
    };
  },

  CreateScene(d) {
    const sceneName = d?.sceneName;
    if (!sceneName) throw { code: 300, comment: "sceneName required" };
    ensureScene(sceneName);
    return { sceneName };
  },

  RemoveScene(d) {
    const sceneName = d?.sceneName;
    if (!sceneName) throw { code: 300, comment: "sceneName required" };
    state.scenes.delete(sceneName);
    if (state.currentProgramScene === sceneName) state.currentProgramScene = null;
    if (state.currentPreviewScene === sceneName) state.currentPreviewScene = null;
    return {};
  },

  CreateInput(d) {
    const { sceneName, inputName, inputKind } = d || {};
    if (!inputName) throw { code: 300, comment: "inputName required" };
    state.inputs.set(inputName, {
      inputKind: inputKind || "text_gdiplus",
      settings: { ...(d?.inputSettings || {}) },
    });
    const item = addSceneItem(
      sceneName || state.currentProgramScene || "Director",
      inputName,
      d?.inputKind || "text_gdiplus",
      d?.sceneItemEnabled
    );
    return {
      sceneItemId: item.sceneItemId,
      inputName,
      inputKind: d?.inputKind || "text_gdiplus",
    };
  },

  RemoveInput(d) {
    const inputName = d?.inputName;
    if (!inputName) throw { code: 300, comment: "inputName required" };
    state.inputs.delete(inputName);
    for (const scene of state.scenes.values()) {
      scene.items = scene.items.filter((it) => it.sceneItemName !== inputName);
    }
    return {};
  },

  SetInputSettings(d) {
    const inputName = d?.inputName;
    const input = inputName ? state.inputs.get(inputName) : null;
    if (input) {
      input.settings = { ...input.settings, ...(d?.inputSettings || {}) };
    } else if (inputName) {
      // Lenient: create the input on the fly so downstream calls still work.
      state.inputs.set(inputName, {
        inputKind: d?.inputKind || "text_gdiplus",
        settings: { ...(d?.inputSettings || {}) },
      });
    }
    return { inputSettings: input ? input.settings : d?.inputSettings || {} };
  },

  GetInputSettings(d) {
    const input = d?.inputName ? state.inputs.get(d.inputName) : null;
    return {
      inputKind: input?.inputKind ?? "text_gdiplus",
      inputSettings: input?.settings ?? {},
    };
  },

  GetInputList(d) {
    return {
      inputs: [...state.inputs.entries()].map(([name, inp]) => ({
        inputName: name,
        inputKind: inp.inputKind,
        unmanagedInputKind: inp.inputKind,
        inputKindCaps: {},
      })).filter((inp) => !d?.inputKind || inp.inputKind === d.inputKind),
    };
  },

  SetSceneItemEnabled(d) {
    const { sceneName, sceneItemId } = d || {};
    const scene = sceneName ? state.scenes.get(sceneName) : null;
    const item = scene?.items.find((it) => it.sceneItemId === sceneItemId);
    if (item) item.sceneItemEnabled = d?.sceneItemEnabled !== false;
    return {};
  },

  SetSceneItemTransform(d) {
    const { sceneName, sceneItemId } = d || {};
    const scene = sceneName ? state.scenes.get(sceneName) : null;
    const item = scene?.items.find((it) => it.sceneItemId === sceneItemId);
    if (item && d?.sceneItemTransform) {
      item.sceneItemTransform = { ...item.sceneItemTransform, ...d.sceneItemTransform };
    }
    return {};
  },

  // Alias of SetSceneItemTransform (accept + ack only).
  SetSceneItemPosition(d) {
    return {};
  },

  SetCurrentProgramScene(d) {
    const sceneName = d?.sceneName;
    if (!sceneName) throw { code: 300, comment: "sceneName required" };
    ensureScene(sceneName);
    state.currentProgramScene = sceneName;
    return {};
  },

  GetCurrentProgramScene() {
    return { currentProgramSceneName: state.currentProgramScene };
  },

  SetCurrentPreviewScene(d) {
    const sceneName = d?.sceneName;
    if (!sceneName) throw { code: 300, comment: "sceneName required" };
    ensureScene(sceneName);
    state.currentPreviewScene = sceneName;
    return {};
  },

  TriggerStudioModeTransition() {
    state.studioMode = true;
    if (state.currentPreviewScene) {
      state.currentProgramScene = state.currentPreviewScene;
    }
    return {};
  },

  // Not a real obs-websocket request; accepted for the director's needs.
  GetSpecialInputs() {
    return {
      inputs: [...state.inputs.entries()]
        .filter(([name]) => name.startsWith("special_"))
        .map(([name, inp]) => ({ inputName: name, inputKind: inp.inputKind })),
    };
  },

  GetOutputList() {
    return {
      outputs: [
        {
          outputName: "adv_stream",
          outputKind: "rtmp_output",
          outputActive: false,
          outputWidth: 1920,
          outputHeight: 1080,
        },
        {
          outputName: "simple_file_output",
          outputKind: "ffmpeg_muxer",
          outputActive: false,
        },
      ],
    };
  },
};

// ---------- connection handling ----------

const wss = new WebSocketServer({ port: PORT });

function send(ws, op, d) {
  if (ws.readyState === 1) ws.send(JSON.stringify({ op, d }));
}

function eventNameToIntent(eventType) {
  // Coarse intent mapping; the mock does not enforce subscriptions.
  if (eventType.startsWith("Input")) return 1;
  if (eventType.startsWith("SceneItem")) return 64;
  if (eventType.startsWith("Current") || eventType.includes("SceneChanged")) return 8;
  return 4;
}

function broadcastEvent(eventType, eventData) {
  const msg = JSON.stringify({
    op: 5,
    d: { eventType, eventIntent: eventNameToIntent(eventType), eventData },
  });
  for (const client of wss.clients) {
    if (client.readyState === 1 && client.identified) client.send(msg);
  }
}

function logRequestLine(requestType, d) {
  const name =
    d?.inputName || d?.sceneName || d?.scene || "";
  log({
    t: Date.now(),
    dir: "req",
    type: requestType || "",
    name: typeof name === "string" ? name : "",
  });
}

function runRequest(requestType, requestData) {
  const handler = handlers[requestType];
  if (!handler) {
    // Leniency rule: unknown requestTypes succeed with an empty payload.
    return { result: true, code: 100, responseData: {} };
  }
  try {
    const responseData = handler(requestData || {}) || {};
    return { result: true, code: 100, responseData };
  } catch (err) {
    if (err && typeof err === "object" && "code" in err) {
      return { result: false, code: err.code, comment: err.comment || "", responseData: {} };
    }
    return { result: false, code: 500, comment: String(err), responseData: {} };
  }
}

function handleRequest(ws, requestType, requestId, requestData) {
  logRequestLine(requestType, requestData);
  const status = runRequest(requestType, requestData);

  if (status.result && requestType === "SetCurrentProgramScene" && requestData?.sceneName) {
    broadcastEvent("CurrentProgramSceneChanged", { sceneName: requestData.sceneName });
  }
  if (status.result && requestType === "TriggerStudioModeTransition" && state.currentProgramScene) {
    broadcastEvent("CurrentProgramSceneChanged", { sceneName: state.currentProgramScene });
  }

  send(ws, 7, {
    requestType,
    requestId,
    requestStatus: {
      result: status.result,
      code: status.code,
      ...(status.comment ? { comment: status.comment } : {}),
    },
    responseType: "Request",
    responseData: status.responseData,
  });
}

wss.on("connection", (ws) => {
  ws.identified = false;
  const useAuth = PASSWORD !== "";
  const salt = useAuth ? crypto.randomBytes(16).toString("base64") : null;
  const challenge = useAuth ? crypto.randomBytes(16).toString("base64") : null;

  // Server speaks first: Hello.
  // Auth material is offered in BOTH shapes:
  //  - d.authentication:{challenge,salt}  (what obs-websocket-js 5 expects; note
  //    the field is named `salt`, not `secret`)
  //  - d.hello:{secret,challenge}         (task-spec shape, harmless extra key)
  send(ws, 0, {
    obsVersion: OBS_VERSION,
    rpcVersion: 1,
    ...(useAuth
      ? { authentication: { challenge, salt }, hello: { secret: salt, challenge } }
      : { hello: true }),
  });

  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const { op, d } = msg || {};

    if (op === 1 && !ws.identified) {
      const authOk =
        !useAuth ||
        (d?.authentication &&
          d.authentication === expectedAuth(PASSWORD, salt, challenge));

      if (!authOk) {
        log({
          dir: "evt",
          type: "auth_failed",
          got: d?.authentication ?? null,
          want: expectedAuth(PASSWORD, salt, challenge),
          sentAuth: d?.authentication !== undefined,
        });
        // Reject per task spec: op:2 with a rejected marker, then close 4009.
        // (Protocol quirk: real OBS omits op:2 here; obs-websocket-js resolves
        // its identify promise on any op:2, so the close right after is what
        // surfaces the failure to the client.)
        send(ws, 2, {
          negotiatedRpcVersion: 1,
          rejected: true,
          reason: "authentication failed",
        });
        ws.close(4009, "Authentication failed.");
        return;
      }
      ws.identified = true;
      send(ws, 2, { negotiatedRpcVersion: 1 });
      return;
    }

    if (!ws.identified) return; // drop pre-identify traffic

    if (op === 6) {
      handleRequest(ws, d?.requestType, d?.requestId ?? "", d?.requestData || {});
    } else if (op === 8) {
      // Batch: execute requests in order, reply with op 9.
      const batchRequestId = d?.requestId ?? "";
      const requests = Array.isArray(d?.requests) ? d.requests : [];
      const results = requests.map((r) => {
        logRequestLine(r?.requestType, r?.requestData || {});
        const status = runRequest(r?.requestType, r?.requestData || {});
        return {
          requestType: r?.requestType ?? "",
          requestId: r?.requestId ?? "",
          requestStatus: {
            result: status.result,
            code: status.code,
            ...(status.comment ? { comment: status.comment } : {}),
          },
          responseData: status.responseData,
        };
      });
      send(ws, 9, { requestId: batchRequestId, results });
    }
    // op 3 (Reidentify) / op 3 heartbeat / anything else: ignored, lenient.
  });

  ws.on("error", () => {});
});

wss.on("error", (err) => {
  log({ dir: "boot", error: String(err) });
  process.exit(1);
});

log({ dir: "boot", port: PORT, obsVersion: OBS_VERSION, auth: useAuthFlag() });

function useAuthFlag() {
  return PASSWORD !== "";
}
