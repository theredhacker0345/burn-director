import { getDriver } from "@/lib/driver";
import type { ObsActionEvent } from "@/lib/contracts";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  let body: { event?: unknown };
  try {
    body = (await req.json()) as { event?: unknown };
  } catch {
    return Response.json({ ok: false, error: "invalid JSON body" }, { status: 400 });
  }

  const event = body?.event as ObsActionEvent | undefined;
  const eventType = (event as { type?: unknown } | undefined)?.type;
  if (!event || typeof eventType !== "string") {
    return Response.json({ ok: false, error: "missing event.type" }, { status: 400 });
  }

  if (event.type === "SwitchScene") {
    const scene = (event.params as { scene?: string } | undefined)?.scene;
    if (typeof scene !== "string" || scene.length === 0) {
      return Response.json({ ok: false, error: "missing event.params.scene" }, { status: 400 });
    }
    try {
      await getDriver().connect();
      await getDriver().switchScene(scene);
      return Response.json({ ok: true });
    } catch (err) {
      return Response.json(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        { status: 500 },
      );
    }
  }

  if (event.type === "FireAlert") {
    return Response.json({
      ok: true,
      note: "alert is rendered declaratively by the program",
    });
  }

  return Response.json(
    { ok: false, error: `unsupported event type: ${eventType}` },
    { status: 400 },
  );
}
