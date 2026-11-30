// Calls to the AI model: DeepSeek, through the OpenAI SDK's Responses API.
// Only kambaz-server talks to it, so the key never reaches a browser.
//
// Settings, from kambaz-server/.env or the host's environment:
// - DEEPSEEK_API_KEY: required. Without it the AI features are off.
// - DEEPSEEK_MODEL: default "deepseek-flash".
// - DEEPSEEK_REASONING_EFFORT: default "high".
// - DEEPSEEK_BASE_URL: default "https://api.deepseek.com".
// - DEEPSEEK_JSON_MODE=true: also asks the API for JSON output, for models
//   that support it. Replies are checked either way.
import OpenAI, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
} from "openai";
import type { ResponseCreateParamsNonStreaming } from "openai/resources/responses/responses";
import { firstJsonObject, type Problem, type Prompt } from "./prompts";

// Thinking counts toward this, so it leaves plenty of room beyond the reply.
const MAX_OUTPUT_TOKENS = 8000;

export const aiEnabled = () => !!process.env.DEEPSEEK_API_KEY;

let client: OpenAI | undefined;
const getClient = () =>
  (client ??= new OpenAI({
    apiKey: process.env.DEEPSEEK_API_KEY,
    baseURL: process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com",
    timeout: 60_000,
    maxRetries: 1,
  }));

// A reply's text, and the tokens it cost (input and output, thinking
// included) when the API says.
export type Reply = { text: string; tokens?: number };
export type Ask = (prompt: Prompt) => Promise<Reply>;

// One call to the model.
export const ask: Ask = async (prompt) => {
  const params = {
    model: process.env.DEEPSEEK_MODEL || "deepseek-flash",
    instructions: prompt.instructions,
    input: prompt.input,
    max_output_tokens: MAX_OUTPUT_TOKENS,
    reasoning: { effort: process.env.DEEPSEEK_REASONING_EFFORT || "high" },
    // Nothing to keep on the provider's side.
    store: false,
    // DeepSeek's switch for thinking, which isn't in the SDK's types.
    thinking: { type: "enabled" },
    ...(process.env.DEEPSEEK_JSON_MODE === "true" && {
      text: { format: { type: "json_object" } },
    }),
  };
  const response = await getClient().responses.create(
    params as ResponseCreateParamsNonStreaming,
  );
  // A reply cut short (e.g. out of tokens) still has its text, which then
  // fails the checks and gets the one retry.
  return { text: response.output_text ?? "", tokens: response.usage?.total_tokens };
};

// A failure to show the user: an HTTP status and a readable message, plus
// details for the server's log.
export class AiFailure extends Error {
  status: number;
  detail?: string;
  constructor(status: number, message: string, detail?: string) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

// Asks for a JSON reply and reads it with `read`, which returns the value or
// a problem. A reply that can't be used gets one more try, telling the model
// what was wrong with it; a second bad reply is an AiFailure (502).
export async function askForJson<T extends object>(
  prompt: Prompt,
  read: (json: Record<string, unknown>) => T | Problem,
  askModel: Ask = ask,
): Promise<{ value: T; tokens: number }> {
  let problem = "";
  let tokens = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    const input = problem
      ? `${prompt.input}\n\nYour previous reply couldn't be used: ${problem} Reply again with only the JSON object.`
      : prompt.input;
    const reply = await askModel({ ...prompt, input });
    tokens += reply.tokens ?? 0;
    const json = firstJsonObject(reply.text);
    const result = json ? read(json) : { error: "it wasn't a JSON object." };
    if (!("error" in result)) return { value: result, tokens };
    problem = result.error;
  }
  throw new AiFailure(
    502,
    `The AI's reply wasn't usable (${problem.replace(/\.$/, "")}). Try again, or rephrase the request.`,
    `unusable reply twice: ${problem}`,
  );
}

// The status and message for a failed call. Errors that aren't about the AI
// call are rethrown.
export function describeFailure(e: unknown): AiFailure {
  if (e instanceof AiFailure) return e;
  if (e instanceof APIConnectionTimeoutError) {
    return new AiFailure(504, "The AI took too long to answer. Try again.", e.message);
  }
  if (e instanceof APIConnectionError) {
    return new AiFailure(502, "Couldn't reach the AI service. Try again.", e.message);
  }
  if (e instanceof APIError) {
    if (e.status === 401 || e.status === 403) {
      return new AiFailure(
        502,
        "The AI service didn't accept this server's API key.",
        e.message,
      );
    }
    if (e.status === 429) {
      return new AiFailure(503, "The AI service is busy. Try again in a minute.", e.message);
    }
    return new AiFailure(
      502,
      `The AI service had a problem (${e.status ?? "no status"}). Try again.`,
      e.message,
    );
  }
  throw e;
}

// At most `limit` requests per key (an instructor) in any `windowMs`. Counted
// in memory, so a restart starts afresh.
export function rateLimiter(limit: number, windowMs: number) {
  const seen = new Map<string, number[]>();
  return (key: string, now = Date.now()) => {
    const recent = (seen.get(key) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= limit) {
      seen.set(key, recent);
      return { ok: false, retryInMs: windowMs - (now - recent[0]) };
    }
    seen.set(key, [...recent, now]);
    return { ok: true, retryInMs: 0 };
  };
}
