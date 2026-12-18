import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV } from "../../_core/env";
import { GEMINI_FREE_MODELS, geminiProvider } from "./gemini";

describe("Gemini Provider (free tier)", () => {
  const originalKey = ENV.geminiApiKey;
  const originalModel = ENV.geminiModel;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    ENV.geminiApiKey = "test-gemini-key";
    ENV.geminiModel = "";
  });

  afterEach(() => {
    ENV.geminiApiKey = originalKey;
    ENV.geminiModel = originalModel;
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  function ok(text: string) {
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({
        candidates: [{ index: 0, content: { parts: [{ text }] }, finishReason: "STOP" }],
      }),
      text: async () => "",
    } as unknown as Response;
  }

  it("rotaciona modelos gratuitos e inclui Gemma 4", () => {
    expect(GEMINI_FREE_MODELS).toContain("gemini-3.5-flash-lite");
    expect(GEMINI_FREE_MODELS).toContain("gemma-4-31b-it");
    expect(geminiProvider.isConfigured({ messages: [] })).toBe(true);
  });

  it("não repete o mesmo modelo em 429; tenta outro modelo com cota própria", async () => {
    const urls: string[] = [];
    let calls = 0;
    globalThis.fetch = vi.fn().mockImplementation(async (url: string, options: any) => {
      urls.push(String(url));
      expect(options.signal).toBeDefined();
      calls += 1;
      if (calls === 1) {
        return {
          ok: false,
          status: 429,
          headers: { get: () => null },
          text: async () => JSON.stringify({ error: { details: [{ retryDelay: "30s" }] } }),
        } as unknown as Response;
      }
      return ok("Resposta do próximo modelo");
    });

    const result = await geminiProvider.invoke({
      messages: [{ role: "user", content: "Olá" }],
    });

    expect(calls).toBe(2);
    expect(urls[0]).not.toBe(urls[1]);
    expect(result.choices[0].message.content).toBe("Resposta do próximo modelo");
  });

  it("trata conteúdo vazio como falha e gira de modelo", async () => {
    let calls = 0;
    globalThis.fetch = vi.fn().mockImplementation(async () => {
      calls += 1;
      return calls === 1 ? ok("") : ok("Texto válido");
    });

    const result = await geminiProvider.invoke({
      messages: [{ role: "user", content: "Olá" }],
    });

    expect(calls).toBe(2);
    expect(result.choices[0].message.content).toBe("Texto válido");
  });
});
