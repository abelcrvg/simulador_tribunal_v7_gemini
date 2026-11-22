import { describe, expect, it } from "vitest";
import { clearDraft, readDraft, writeDraft } from "../client/src/lib/draft";

class MemoryStorage {
  private data = new Map<string, string>();

  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }

  removeItem(key: string): void {
    this.data.delete(key);
  }
}

const KEY = "tribunal:draft:test";

const fallback = {
  step: "area",
  userName: "",
  selectedArea: "aleatorio",
};

describe("rascunho de formulário", () => {
  it("retorna o fallback quando não há rascunho", () => {
    expect(readDraft(new MemoryStorage(), KEY, fallback)).toEqual(fallback);
  });

  it("restaura o rascunho e mescla campos ausentes", () => {
    const storage = new MemoryStorage();
    writeDraft(storage, KEY, { step: "role", userName: "Dr. João" });

    expect(readDraft(storage, KEY, fallback)).toEqual({
      step: "role",
      userName: "Dr. João",
      selectedArea: "aleatorio",
    });
  });

  it("descarta rascunho expirado", () => {
    const storage = new MemoryStorage();
    storage.setItem(
      KEY,
      JSON.stringify({ savedAt: Date.now() - 1000, value: { step: "role" } }),
    );

    expect(readDraft(storage, KEY, fallback, { ttlMs: 500 })).toEqual(fallback);
    expect(storage.getItem(KEY)).toBeNull();
  });

  it("normaliza estado inválido antes de devolver o rascunho", () => {
    const storage = new MemoryStorage();
    writeDraft(storage, KEY, { step: "generating" });

    expect(
      readDraft(storage, KEY, fallback, {
        revive: value => ({
          ...value,
          step: value.step === "generating" ? "area" : value.step,
        }),
      }).step,
    ).toBe("area");
  });

  it("limpa o rascunho com segurança", () => {
    const storage = new MemoryStorage();
    writeDraft(storage, KEY, fallback);
    clearDraft(storage, KEY);
    expect(storage.getItem(KEY)).toBeNull();
  });
});
