export type DraftEnvelope<T> = {
  savedAt: number;
  value: T;
};

export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

type ReadOptions<T> = {
  ttlMs?: number;
  revive?: (value: T) => T;
};

const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;

export function sessionStorageSafe(): DraftStorage | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Lê um rascunho salvo. Dados corrompidos, expirados ou de versão incompatível
 * são descartados sem quebrar o formulário.
 */
export function readDraft<T>(
  storage: DraftStorage | undefined,
  key: string,
  fallback: T,
  options: ReadOptions<T> = {},
): T {
  if (!storage) return fallback;

  try {
    const raw = storage.getItem(key);
    if (!raw) return fallback;

    const parsed = JSON.parse(raw) as DraftEnvelope<T>;
    if (!isRecord(parsed) || !("value" in parsed)) {
      storage.removeItem(key);
      return fallback;
    }

    const savedAt = typeof parsed.savedAt === "number" ? parsed.savedAt : 0;
    const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
    if (savedAt > 0 && Date.now() - savedAt > ttlMs) {
      storage.removeItem(key);
      return fallback;
    }

    const savedValue = parsed.value as T;
    const merged =
      isRecord(fallback) && isRecord(savedValue)
        ? ({ ...fallback, ...savedValue } as T)
        : savedValue;

    return options.revive ? options.revive(merged) : merged;
  } catch {
    return fallback;
  }
}

export function writeDraft<T>(
  storage: DraftStorage | undefined,
  key: string,
  value: T,
): void {
  if (!storage) return;

  try {
    const envelope: DraftEnvelope<T> = { savedAt: Date.now(), value };
    storage.setItem(key, JSON.stringify(envelope));
  } catch {
    // Storage cheio ou indisponível: o formulário continua funcionando em memória.
  }
}

export function clearDraft(storage: DraftStorage | undefined, key: string): void {
  if (!storage) return;

  try {
    storage.removeItem(key);
  } catch {
    // Nada a fazer se o storage estiver indisponível.
  }
}
