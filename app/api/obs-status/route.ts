import { getDriver } from "@/lib/driver";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const driver = getDriver();
  const status = await driver.connect();
  return Response.json({
    ...status,
    tail: driver.tail(40),
  });
}
