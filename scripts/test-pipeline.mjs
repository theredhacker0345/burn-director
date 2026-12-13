#!/usr/bin/env node
/**
 * test-pipeline.mjs — End-to-end latency test against the mock obs-websocket server.
 *
 * NOTE on the import: the installed obs-websocket-js@5.0.8 build ships two wire
 * protocols. The default ESM entry ("obs-websocket-js") is the msgpack client;
 * the JSON wire format (what obs-websocket 5.x and our mock speak) is exported
 * under the "obs-websocket-js/json" subpath — verified against
 * node_modules/obs-websocket-js/package.json exports.
 *
 * Batch API: `callBatch(requests, options?)` — verified in
 * node_modules/obs-websocket-js/dist/base-*.d.ts.
 *
 * Exits 0 only if every call (incl. every batch sub-request) returned result:true.
 * The script only connects as a client; it kills nothing.
 */

import { OBSWebSocket } from "obs-websocket-js/json";

const URL_ = process.env.OBS_WS_URL || "ws://127.0.0.1:4455";
const PASSWORD = process.env.OBS_WS_PASSWORD || "test";

const rows = [];
let failures = 0;

function record(name, t0, ok, detail = "") {
  const ms = performance.now() - t0;
  rows.push({ name, ms, ok, detail });
  if (!ok) failures++;
  return ms;
}

// obs.call() resolves with responseData directly and THROWS OBSWebSocketError
// (code, comment) when requestStatus.result is false. Success == no throw.
async function call(obs, name, requestType, requestData) {
  const t0 = performance.now();
  try {
    const res = await obs.call(requestType, requestData);
    record(name, t0, true);
    return res;
  } catch (err) {
    record(name, t0, false, `code ${err?.code}: ${err?.message}`);
    return null;
  }
}

let obs;
try {
  obs = new OBSWebSocket();

  const tConnect = performance.now();
  await obs.connect(URL_, PASSWORD, { rpcVersion: 1 });
  const connectMs = performance.now() - tConnect;
  console.log(`connected: ${URL_} (negotiated rpcVersion 1, ${connectMs.toFixed(2)} ms incl. auth)`);

  // 1) GetVersion
  const version = await call(obs, "GetVersion", "GetVersion", {});

  // 2) CreateScene "Director"
  await call(obs, 'CreateScene "Director"', "CreateScene", { sceneName: "Director" });

  // 3) CreateInput on "Director"
  const created = await call(obs, 'CreateInput "poll_title"', "CreateInput", {
    sceneName: "Director",
    inputName: "poll_title",
    inputKind: "text_gdiplus",
    inputSettings: { text: "Who wins the series?" },
    sceneItemEnabled: true,
  });
  const sceneItemId = created?.sceneItemId;

  // 4) SetInputSettings "poll_title" (text changed)
  await call(obs, 'SetInputSettings "poll_title"', "SetInputSettings", {
    inputName: "poll_title",
    inputSettings: { text: "Who wins the series? — VOTE NOW" },
  });

  // 5) SetSceneItemTransform (use the id CreateInput returned; fall back to 1)
  await call(obs, "SetSceneItemTransform", "SetSceneItemTransform", {
    sceneName: "Director",
    sceneItemId: sceneItemId ?? 1,
    sceneItemTransform: {
      positionX: 320,
      positionY: 240,
      width: 1280,
      height: 720,
    },
  });

  // 6) SetCurrentProgramScene "Director"
  await call(obs, 'SetCurrentProgramScene "Director"', "SetCurrentProgramScene", {
    sceneName: "Director",
  });

  // 7) TriggerStudioModeTransition
  await call(obs, "TriggerStudioModeTransition", "TriggerStudioModeTransition", {});

  // 8) ONE batch (op 8) with 3 requests
  {
    const t0 = performance.now();
    try {
      const results = await obs.callBatch([
        { requestType: "GetSceneList" },
        { requestType: "GetInputList" },
        {
          requestType: "GetCurrentProgramScene",
        },
      ]);
      const allOk =
        Array.isArray(results) &&
        results.length === 3 &&
        results.every((r) => r?.requestStatus?.result === true);
      record("callBatch[3]", t0, allOk, allOk ? "" : `got ${results?.length} results`);
    } catch (err) {
      record("callBatch[3]", t0, false, String(err?.message ?? err));
    }
  }

  // table
  const total = rows.reduce((acc, r) => acc + r.ms, 0);
  const max = rows.reduce((acc, r) => Math.max(acc, r.ms), 0);

  console.log("");
  console.log("method".padEnd(32) + "latency ms");
  console.log("-".repeat(44));
  for (const r of rows) {
    const line = r.name.padEnd(32) + r.ms.toFixed(2).padStart(10) + (r.ok ? "" : "  FAIL " + r.detail);
    console.log(line);
  }
  console.log("-".repeat(44));
  console.log(`${"TOTAL".padEnd(32)}${total.toFixed(2).padStart(10)}`);
  console.log(`${"MAX".padEnd(32)}${max.toFixed(2).padStart(10)}`);
  console.log("");
  console.log(`obsVersion reported: ${version?.obsVersion ?? "n/a"}`);

  obs.disconnect?.();

  if (failures === 0) {
    console.log("PIPELINE OK");
    process.exit(0);
  } else {
    console.log(`PIPELINE FAILED: ${failures} call(s) failed`);
    process.exit(1);
  }
} catch (err) {
  console.log(`PIPELINE FAILED: ${err?.message ?? err}`);
  process.exit(1);
}
