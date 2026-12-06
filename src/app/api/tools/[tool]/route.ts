import { timingSafeEqual } from "node:crypto";
import { getDb } from "@/lib/db/client";
import { readToolInput } from "@/lib/tools/input";
import { isToolName, runTool } from "@/lib/tools/registry";

/** Accepts `Authorization: Bearer <key>` or `x-api-key: <key>` (both are Sarvam auth options). */
function authorized(req: Request): boolean {
  const expected = process.env.TOOL_API_KEY;
  if (!expected) return false;
  const given = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? req.headers.get("x-api-key") ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handle(req: Request, { params }: { params: Promise<{ tool: string }> }) {
  if (!process.env.TOOL_API_KEY) {
    return Response.json({ ok: false, code: "SERVER_MISCONFIGURED", message: "TOOL_API_KEY is not set." }, { status: 500 });
  }
  if (!authorized(req)) return Response.json({ ok: false, code: "UNAUTHORIZED" }, { status: 401 });

  const { tool } = await params;
  if (!isToolName(tool)) return Response.json({ ok: false, code: "UNKNOWN_TOOL", message: `No tool named ${tool}.` }, { status: 404 });

  const { input, shape } = await readToolInput(req);

  try {
    const result = await runTool(await getDb(), tool, input);
    // Field names only (never values), to help wire up a new voice platform.
    if (result.code === "BAD_CONTEXT") {
      Object.assign(result, { received: { content_type: shape.contentType, body_fields: shape.bodyKeys, field_types: shape.fieldTypes, query_fields: shape.queryKeys } });
    }
    // Always 200 for tool outcomes, so the voice platform hands the reply to the agent to speak.
    return Response.json(result);
  } catch (e) {
    // Only authorised callers reach this point, so the reason is safe to return.
    console.error(`[tools/${tool}]`, e);
    return Response.json(
      {
        ok: false,
        simulated: true,
        code: "SERVICE_UNAVAILABLE",
        message: "The bank system is not responding right now.",
        next_step: "Apologise, say it did not go through, and offer a transfer to a human agent.",
        reason: e instanceof Error ? e.message : String(e),
      },
      { status: 503 },
    );
  }
}

export const POST = handle;
export const GET = handle;
