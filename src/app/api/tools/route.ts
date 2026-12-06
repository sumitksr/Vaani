import { z } from "zod";
import { TOOLS } from "@/lib/tools/registry";

/** Lists every tool with its description and argument schema, for configuring the voice platform. */
export function GET() {
  return Response.json({
    simulated: true,
    note: "POST /api/tools/<name> with JSON: interaction_id and caller_number (filled by the platform) plus the tool's arguments.",
    tools: Object.entries(TOOLS).map(([name, def]) => ({
      name,
      description: def.description,
      arguments: z.toJSONSchema(def.args),
    })),
  });
}
