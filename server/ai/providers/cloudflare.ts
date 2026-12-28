import { ENV } from "../../_core/env";
import { AIProviderError, isRetryableStatus } from "../errors";
import { normalizeMessageForProvider } from "../normalize";
import { withSchemaInstruction } from "../structured-output";
import type { AIProvider, AIRequest } from "../types";
import type { InvokeResult, Message } from "../../_core/llm";

const REQUEST_TIMEOUT_MS = 25_000;
const MAX_OUTPUT_TOKENS = 6144;
const DEFAULT_OUTPUT_TOKENS = 2048;

function endpoint(model: string): string {
  const account = ENV.cloudflareAccountId.trim().replace(/\/+$/, "");
  return `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${encodeURI(model)}`;
}

function configuredModel(): string {
  return ENV.cloudflareModel.trim() || "@cf/openai/gpt-oss-20b";
}

function withJsonInstruction(messages: Message[]): Message[] {
  const clone = messages.map(message => ({ ...message }));
  const firstSystem = clone.find(message => message.role === "system");
  const instruction =
    "Responda estritamente com um objeto JSON válido, sem markdown, sem comentários e sem texto ao redor.";
  if (firstSystem) {
    firstSystem.content = `${typeof firstSystem.content === "string" ? firstSystem.content : ""}\n${instruction}`;
  } else {
    clone.unshift({ role: "system", content: instruction });
  }
  return clone;
}

function wantsJson(params: AIRequest): boolean {
  return Boolean(
    params.responseFormat ||
      params.response_format ||
      params.outputSchema ||
      params.output_schema,
  );
}

function extractText(result: unknown): string {
  if (typeof result === "string") return result;
  if (result && typeof result === "object") {
    const candidate = result as { response?: unknown; text?: unknown; content?: unknown };
    if (typeof candidate.response === "string") return candidate.response;
    if (typeof candidate.text === "string") return candidate.text;
    if (typeof candidate.content === "string") return candidate.content;
  }
  return JSON.stringify(result ?? "");
}

export const cloudflareProvider: AIProvider = {
  id: "cloudflare",
  name: "Cloudflare Workers AI (free)",
  capabilities: {
    chat: true,
    tools: false,
    jsonObject: false,
    jsonSchema: false,
    vision: false,
  },

  isConfigured: () =>
    // O Account ID é hexadecimal. Com "_" é um token colado no campo errado:
    // usá-lo colocaria a key na URL.
    Boolean(
      ENV.cloudflareAccountId.trim() &&
      !ENV.cloudflareAccountId.includes("_") &&
      ENV.cloudflareApiToken.trim(),
    ),

  invoke: async (params: AIRequest): Promise<InvokeResult> => {
    const account = ENV.cloudflareAccountId.trim();
    const token = ENV.cloudflareApiToken.trim();
    if (!account || !token) {
      throw new AIProviderError({
        provider: "cloudflare",
        message: "CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN não configurados",
      });
    }

    const model = configuredModel();
    const messages = wantsJson(params) ? withJsonInstruction(withSchemaInstruction(params).messages) : params.messages;
    const payload = {
      messages: messages.map(normalizeMessageForProvider),
      max_tokens: Math.min(params.maxTokens ?? params.max_tokens ?? DEFAULT_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS),
    };

    try {
      const response = await fetch(endpoint(model), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      const bodyText = await response.text();
      let body: any;
      try {
        body = JSON.parse(bodyText);
      } catch {
        body = { errors: [{ message: bodyText.slice(0, 400) }] };
      }

      if (!response.ok || body?.success === false) {
        const message = body?.errors?.map((error: any) => error?.message || String(error)).join("; ") || bodyText;
        const retryAfter = response.headers?.get?.("retry-after");
        const retrySeconds = retryAfter ? Number(retryAfter) : NaN;
        const retryDate = retryAfter && !Number.isFinite(retrySeconds) ? Date.parse(retryAfter) : NaN;
        const retryAfterMs = Number.isFinite(retrySeconds)
          ? Math.max(0, retrySeconds) * 1000
          : Number.isFinite(retryDate)
            ? Math.max(0, retryDate - Date.now())
            : undefined;
        throw new AIProviderError({
          provider: "cloudflare",
          status: response.status,
          retryable: isRetryableStatus(response.status),
          retryAfterMs,
          message: `Cloudflare Workers AI (${model}) falhou: ${response.status} ${String(message).slice(0, 400)}`,
        });
      }

      const content = extractText(body?.result);
      console.log(`[AI/Cloudflare] resposta recebida de ${model}`);
      return {
        id: `cloudflare-${Date.now()}`,
        created: Math.floor(Date.now() / 1000),
        model,
        choices: [
          {
            index: 0,
            message: { role: "assistant", content },
            finish_reason: "stop",
          },
        ],
      };
    } catch (error) {
      if (error instanceof AIProviderError) throw error;
      throw new AIProviderError({
        provider: "cloudflare",
        retryable: true,
        message: `Cloudflare Workers AI falhou: ${error instanceof Error ? error.message : String(error)}`,
        cause: error,
      });
    }
  },
};
