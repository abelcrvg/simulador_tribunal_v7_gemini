import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearProviderCooldowns,
  isProviderCoolingDown,
  markProviderCooldown,
} from "./cooldown";

describe("Cooldown de provedores", () => {
  beforeEach(() => clearProviderCooldowns());

  it("não marca provedor antes de qualquer falha", () => {
    expect(isProviderCoolingDown("groq")).toBe(false);
  });

  it("pula o provedor durante a janela de cooldown", () => {
    markProviderCooldown("groq", 60_000);
    expect(isProviderCoolingDown("groq")).toBe(true);
    expect(isProviderCoolingDown("gemini")).toBe(false);
  });

  it("respeita retry-after e libera o provedor depois do prazo", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-11-22T12:00:00Z"));
      markProviderCooldown("openrouter", 5_000);
      expect(isProviderCoolingDown("openrouter")).toBe(true);

      vi.setSystemTime(new Date("2026-11-22T12:00:06Z"));
      expect(isProviderCoolingDown("openrouter")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("limpa todos os cooldowns", () => {
    markProviderCooldown("groq", 60_000);
    markProviderCooldown("cloudflare", 60_000);
    clearProviderCooldowns();
    expect(isProviderCoolingDown("groq")).toBe(false);
    expect(isProviderCoolingDown("cloudflare")).toBe(false);
  });
});
