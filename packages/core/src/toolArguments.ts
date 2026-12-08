// The arguments of a tool call, read from the JSON text a model wrote for them. The wire protocols read it from
// the calls an app's AI SDK sends back, and the web accounts from the calls a provider streams. Both refuse a
// text that is not a JSON object, so no tool runs with arguments its model did not write.

// The characters of a refused text quoted in its error.
const QUOTED_LENGTH = 100;

// An empty text names no argument. A tool takes its arguments by name, so JSON that parses as null, an array or
// a scalar names none either, and is refused like a text that is not JSON.
export function parseToolArguments(raw: string | undefined): Record<string, unknown> {
  if (!raw?.trim()) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new SyntaxError(`Tool call arguments are not JSON: ${raw.slice(0, QUOTED_LENGTH)}`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new TypeError(`Tool call arguments are not a JSON object: ${raw.slice(0, QUOTED_LENGTH)}`);
  }
  return parsed as Record<string, unknown>;
}
