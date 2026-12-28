import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV } from "../_core/env";
import { clearProviderCooldowns } from "./cooldown";
import { getAIStatus, invokeWithAIRouter } from "./router";
import { cleanJsonText } from "./structured-output";

const originalFetch = globalThis.fetch;
const originalEnv = { ...ENV };
const schema = { name: "x", schema: { type: "object", properties: { titulo: { type: "string" } } } };
const request = {
  messages: [{ role: "user" as const, content: "oi" }],
  response_format: { type: "json_schema" as const, json_schema: schema },
};
const reply = (content: string) =>
  new Response(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content } }] }));

beforeEach(() => {
  clearProviderCooldowns();
  Object.assign(ENV, {
    groqApiKey: "", geminiApiKey: "", nvidiaApiKey: "", cloudflareAccountId: "", cloudflareApiToken: "",
    openRouterApiKey: "", sambanovaApiKey: "", cohereApiKey: "", ollamaApiKey: "", forgeApiKey: "",
    opencodeEnabled: "false",
  });
  vi.stubEnv("AI_PROVIDER", "auto");
  vi.stubEnv("ALLOW_PAID_AI", "");
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  Object.assign(ENV, originalEnv);
  vi.unstubAllEnvs();
});

describe("saída estruturada", () => {
  it("extrai o JSON de cercas, raciocínio e texto em volta", () => {
    expect(cleanJsonText('<think>{hm}</think>\n```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(cleanJsonText('Aqui está: {"a":"```"} fim')).toBe('{"a":"```"}');
  });

  it("passa para a próxima IA quando o JSON vem cortado", async () => {
    ENV.groqApiKey = "k";
    ENV.nvidiaApiKey = "k";
    globalThis.fetch = vi.fn(async (url: any) =>
      String(url).includes("groq") ? reply('{"titulo":"cort') : reply('```json\n{"titulo":"ok"}\n```'),
    ) as any;
    const result = await invokeWithAIRouter(request);
    expect(result.choices[0].message.content).toBe('{"titulo":"ok"}');
  });

  it("manda o schema no prompt quando o modelo recusa response_format", async () => {
    ENV.groqApiKey = "k";
    const bodies: any[] = [];
    globalThis.fetch = vi.fn(async (_url: any, init: any) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      return body.response_format
        ? new Response('{"error":{"message":"response_format not supported"}}', { status: 400 })
        : reply('{"titulo":"ok"}');
    }) as any;
    await invokeWithAIRouter(request);
    expect(bodies).toHaveLength(2);
    expect(JSON.stringify(bodies[1].messages)).toContain("titulo");
  });
});

describe("somente IAs gratuitas", () => {
  it("ignora OpenAI e Manus mesmo com key, a menos que liberadas", async () => {
    vi.stubEnv("OPENAI_API_KEY", "sk-x");
    vi.stubEnv("AI_PROVIDER", "openai");
    ENV.forgeApiKey = "x";
    globalThis.fetch = vi.fn() as any;
    await expect(invokeWithAIRouter(request)).rejects.toThrow("Nenhum provedor");
    expect(globalThis.fetch).not.toHaveBeenCalled();
    vi.stubEnv("ALLOW_PAID_AI", "true");
    expect((await getAIStatus())[0]).toMatchObject({ id: "openai", configured: true });
  });

  it("usa Ollama local sem key, e exige key na nuvem", async () => {
    ENV.ollamaBaseUrl = "https://ollama.com";
    const ollama = async () => (await getAIStatus()).find(ai => ai.id === "ollama")?.configured;
    expect(await ollama()).toBe(false);
    ENV.ollamaBaseUrl = "http://127.0.0.1:11434";
    expect(await ollama()).toBe(true);
    globalThis.fetch = vi.fn(async (_url: any, init: any) => {
      expect(init.headers.Authorization).toBeUndefined();
      return new Response(JSON.stringify({ message: { content: '{"titulo":"local"}' } }));
    }) as any;
    expect((await invokeWithAIRouter(request)).choices[0].message.content).toContain("local");
  });
});
