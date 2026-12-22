// The language model that answers questions: any OpenAI-compatible chat API with tools, like the notes' one (LLM_BASE_URL,
// LLM_API_KEY). Its own model, ASK_MODEL: it reads a lot and has to be quick, so a small one does. Without a key, no
// questions can be asked.
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

const BASE_URL = process.env.LLM_BASE_URL ?? "https://openrouter.ai/api/v1";
const API_KEY = process.env.LLM_API_KEY ?? "";
const openrouter = new URL(BASE_URL).hostname === "openrouter.ai";
/** The version is part of the name: the prompt was checked against this one (apps/api/evals). */
const CHECKED = "deepseek/deepseek-v4.1-flash-1214";
export const MODEL = process.env.ASK_MODEL ?? (openrouter ? CHECKED : process.env.LLM_MODEL ?? "");
/** Who may run it on OpenRouter, in order. The same model is compressed more by some than by others: these, at 8 bits,
 * are the ones it was checked on. Another model runs wherever OpenRouter finds it, unless ASK_PROVIDERS says. */
const PROVIDERS = (process.env.ASK_PROVIDERS ?? (MODEL === CHECKED ? "coreweave/fp8,parasail/fp8,morph/fp8,deepinfra/fp8" : "")).split(",").filter(Boolean);
export const enabled = API_KEY !== "" && MODEL !== "";

export const model = createOpenAICompatible({
  name: "llm", baseURL: BASE_URL, apiKey: API_KEY, includeUsage: true,
  // Transcripts are people's words: on OpenRouter, only providers that keep nothing and don't train on them.
  transformRequestBody: (body) => (openrouter ? {
    ...body,
    provider: { zdr: true, data_collection: "deny", require_parameters: true, ...(PROVIDERS.length && { order: PROVIDERS, allow_fallbacks: false }) },
    reasoning: { enabled: process.env.ASK_REASONING === "1" },
  } : body),
})(MODEL);
