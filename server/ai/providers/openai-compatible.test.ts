import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV } from "../../_core/env";
import {
  cohereProvider,
  nvidiaProvider,
  sambanovaProvider,
} from "./openai-compatible";

describe("Providers OpenAI-compatible gratuitos", () => {
  const originalFetch = globalThis.fetch;
  const original = {
    nvidiaApiKey: ENV.nvidiaApiKey,
    nvidiaModels: ENV.nvidiaModels,
    sambanovaApiKey: ENV.sambanovaApiKey,
    sambanovaModels: ENV.sambanovaModels,
    cohereApiKey: ENV.cohereApiKey,
    cohereModels: ENV.cohereModels,
  };

  beforeEach(() => {
    ENV.nvidiaApiKey = "nvapi_test";
    ENV.nvidiaModels = "";
    ENV.sambanovaApiKey = "samba_test";
    ENV.sambanovaModels = "";
    ENV.cohereApiKey = "cohere_test";
    ENV.cohereModels = "";
  });

  afterEach(() => {
    Object.assign(ENV, original);
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  function okResponse() {
    const body = {
      id: "ok",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: "Manifestação fundamentada." },
          finish_reason: "stop",
        },
      ],
    };
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify(body),
      json: async () => body,
    } as unknown as Response;
  }

  it("configura NVIDIA, SambaNova e Cohere somente com chave local", () => {
    expect(nvidiaProvider.isConfigured({ messages: [] })).toBe(true);
    expect(sambanovaProvider.isConfigured({ messages: [] })).toBe(true);
    expect(cohereProvider.isConfigured({ messages: [] })).toBe(true);
    ENV.nvidiaApiKey = "";
    ENV.sambanovaApiKey = "";
    ENV.cohereApiKey = "";
    expect(nvidiaProvider.isConfigured({ messages: [] })).toBe(false);
    expect(sambanovaProvider.isConfigured({ messages: [] })).toBe(false);
    expect(cohereProvider.isConfigured({ messages: [] })).toBe(false);
  });

  it("chama os endpoints oficiais com modelo e teto de fala", async () => {
    const calls: Array<{ url: string; payload: any }> = [];
    globalThis.fetch = vi.fn().mockImplementation(async (url: string, options: any) => {
      calls.push({ url, payload: JSON.parse(options.body) });
      return okResponse();
    });

    await nvidiaProvider.invoke({ messages: [{ role: "user", content: "Fale" }] });
    await sambanovaProvider.invoke({ messages: [{ role: "user", content: "Fale" }] });
    await cohereProvider.invoke({ messages: [{ role: "user", content: "Fale" }] });

    expect(calls.map(call => call.url)).toEqual([
      "https://integrate.api.nvidia.com/v1/chat/completions",
      "https://api.sambanova.ai/v1/chat/completions",
      "https://api.cohere.ai/compatibility/v1/chat/completions",
    ]);
    expect(calls.every(call => call.payload.max_tokens === 2200)).toBe(true);
  });

  it("para no primeiro 429 sem gastar outro modelo", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      headers: { get: (name: string) => (name === "retry-after" ? "60" : null) },
      text: async () => JSON.stringify({ error: { message: "Rate limited" } }),
      json: async () => ({}),
    } as unknown as Response);

    await expect(
      nvidiaProvider.invoke({ messages: [{ role: "user", content: "Fale" }] }),
    ).rejects.toMatchObject({ status: 429, retryAfterMs: 60_000 });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });
});
