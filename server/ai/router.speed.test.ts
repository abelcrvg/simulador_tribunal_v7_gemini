import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV } from "../_core/env";
import { clearProviderCooldowns } from "./cooldown";
import { sanitizeGeminiSchema } from "./providers/gemini";
import { invokeWithAIRouter } from "./router";

const originalFetch = globalThis.fetch;
const originalEnv = { ...ENV };
const ask = () => invokeWithAIRouter({ messages: [{ role: "user", content: "oi" }] });
const ok = (text: string) =>
  new Response(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content: text } }] }));

beforeEach(() => {
  clearProviderCooldowns();
  vi.stubEnv("AI_PROVIDER", "auto");
  vi.stubEnv("ALLOW_PAID_AI", "");
  Object.assign(ENV, {
    groqApiKey: "groq-secreta-123", nvidiaApiKey: "nvidia-secreta-123", geminiApiKey: "", cloudflareAccountId: "",
    cloudflareApiToken: "", openRouterApiKey: "", sambanovaApiKey: "", cohereApiKey: "", ollamaApiKey: "",
    ollamaBaseUrl: "", opencodeEnabled: "false",
  });
});
afterEach(() => {
  vi.useRealTimers();
  globalThis.fetch = originalFetch;
  Object.assign(ENV, originalEnv);
  vi.unstubAllEnvs();
});

describe("velocidade do roteador", () => {
  it("chama a próxima IA em paralelo quando a primeira demora", async () => {
    vi.useFakeTimers();
    globalThis.fetch = vi.fn((url: any) =>
      String(url).includes("groq") ? new Promise(() => {}) : Promise.resolve(ok("nvidia")),
    ) as any;
    const pending = ask();
    await vi.advanceTimersByTimeAsync(12_100);
    expect((await pending).choices[0].message.content).toBe("nvidia");
  });

  it("manda para o fim da fila a IA que falhou, e ainda a usa como reserva", async () => {
    const calls: string[] = [];
    let nvidiaUp = true;
    globalThis.fetch = vi.fn(async (url: any) => {
      const groq = String(url).includes("groq");
      calls.push(groq ? "groq" : "nvidia");
      return !groq && nvidiaUp ? ok("nvidia") : new Response("{}", { status: 503 });
    }) as any;
    await ask();
    calls.length = 0;
    await ask();
    expect(calls).toEqual(["nvidia"]);
    nvidiaUp = false;
    calls.length = 0;
    await expect(ask()).rejects.toThrow("503");
    expect(calls).toContain("groq");
  });

  it("não mostra keys nos erros", async () => {
    ENV.nvidiaApiKey = "";
    globalThis.fetch = vi.fn(async () => new Response("rota groq-secreta-123 inválida", { status: 404 })) as any;
    const error: Error = await ask().then(() => { throw new Error("deveria falhar"); }, e => e);
    expect(error.message).toContain("[oculto]");
    expect(error.message).not.toContain("groq-secreta-123");
  });

  it("ignora o Cloudflare com token no lugar do Account ID", async () => {
    Object.assign(ENV, { groqApiKey: "", nvidiaApiKey: "", cloudflareAccountId: "cfut_abc", cloudflareApiToken: "x" });
    globalThis.fetch = vi.fn() as any;
    await expect(ask()).rejects.toThrow("Nenhum provedor de IA está configurado");
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("converte tipos opcionais para o formato aceito pelo Gemini", () => {
    expect(sanitizeGeminiSchema({ type: "object", properties: { a: { type: ["string", "null"] } } })).toEqual({
      type: "object",
      properties: { a: { type: "string", nullable: true } },
    });
  });

  it("passa para a próxima IA quando o JSON vem em outro formato", async () => {
    globalThis.fetch = vi.fn(async (url: any) =>
      ok(String(url).includes("groq") ? '{"audiencias":[]}' : '{"hearings":[1]}'),
    ) as any;
    const result = await invokeWithAIRouter({
      messages: [{ role: "user", content: "oi" }],
      response_format: {
        type: "json_schema",
        json_schema: { name: "h", schema: { type: "object", properties: { hearings: { type: "array" } }, required: ["hearings"] } },
      },
    });
    expect(result.choices[0].message.content).toBe('{"hearings":[1]}');
  });
});
