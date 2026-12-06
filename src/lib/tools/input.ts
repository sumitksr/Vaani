/**
 * Reads a tool call from whatever shape the voice platform sends: a flat JSON
 * body, JSON wrapped in an "arguments"/"parameters"/... object, a form body,
 * or query parameters. Later sources win: query < body < wrapped arguments.
 */

const WRAPPERS = ["arguments", "args", "parameters", "params", "input", "inputs", "data", "body", "payload", "tool_input", "variables"];

export interface InputShape {
  contentType: string | null;
  bodyKeys: string[];
  queryKeys: string[];
  /** Type and size of each received field, never its value: "text(6)", "object{value}", "null". */
  fieldTypes: Record<string, string>;
}

function describe(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return `array(${v.length})`;
  if (typeof v === "string") return `text(${v.length})`;
  if (typeof v === "object") return `object{${Object.keys(v).join(",")}}`;
  return typeof v;
}

/** Some platforms send a field as {"value": ...}; use the inner value. */
function unwrapValue(v: unknown): unknown {
  if (isObject(v)) {
    for (const k of ["value", "text", "string", "data"]) if (k in v && Object.keys(v).length <= 3) return v[k];
  }
  return v;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function parseMaybeJson(v: unknown): unknown {
  if (typeof v !== "string") return v;
  const t = v.trim();
  if (!t.startsWith("{")) return v;
  try {
    return JSON.parse(t);
  } catch {
    return v;
  }
}

export function flattenInput(body: unknown, query: Record<string, string> = {}): Record<string, unknown> {
  const top = isObject(body) ? body : {};
  const out: Record<string, unknown> = { ...query, ...top };
  for (const key of WRAPPERS) {
    const inner = parseMaybeJson(top[key]);
    if (isObject(inner)) {
      delete out[key];
      Object.assign(out, inner);
    }
  }
  for (const k of Object.keys(out)) out[k] = unwrapValue(out[k]);
  return out;
}

export async function readToolInput(req: Request): Promise<{ input: Record<string, unknown>; shape: InputShape }> {
  const url = new URL(req.url);
  const query = Object.fromEntries(url.searchParams.entries());
  const contentType = req.headers.get("content-type");
  const text = req.method === "GET" ? "" : await req.text();

  let body: unknown = {};
  if (text.trim()) {
    try {
      body = JSON.parse(text);
    } catch {
      body = Object.fromEntries(new URLSearchParams(text).entries());
    }
  }
  return {
    input: flattenInput(body, query),
    shape: {
      contentType,
      bodyKeys: isObject(body) ? Object.keys(body) : [],
      queryKeys: Object.keys(query),
      fieldTypes: isObject(body) ? Object.fromEntries(Object.entries(body).map(([k, v]) => [k, describe(v)])) : {},
    },
  };
}
