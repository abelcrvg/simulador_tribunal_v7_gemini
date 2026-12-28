/**
 * Cooldown em memória para provedores que sinalizaram esgotamento de cota.
 *
 * Objetivo: evitar que cada chamada de IA volte a insistir num provedor que
 * acabou de responder 429. O estado é volátil (reinicia com o processo), o que
 * é suficiente para a janela de alguns minutos dos free tiers.
 */
const cooldowns = new Map<string, number>();

export const DEFAULT_COOLDOWN_MS = 60_000;
const MAX_COOLDOWN_MS = 6 * 60 * 60 * 1000;
const MIN_COOLDOWN_MS = 1_000;

export function markProviderCooldown(provider: string, retryAfterMs?: number): void {
  const duration = Math.min(
    MAX_COOLDOWN_MS,
    Math.max(MIN_COOLDOWN_MS, retryAfterMs ?? DEFAULT_COOLDOWN_MS),
  );
  cooldowns.set(provider, Date.now() + duration);
}

export function isProviderCoolingDown(provider: string): boolean {
  const until = cooldowns.get(provider);
  if (!until) return false;
  if (until <= Date.now()) {
    cooldowns.delete(provider);
    return false;
  }
  return true;
}

export function providerCooldownRemainingMs(provider: string): number {
  const until = cooldowns.get(provider);
  if (!until) return 0;
  const remaining = until - Date.now();
  if (remaining <= 0) {
    cooldowns.delete(provider);
    return 0;
  }
  return remaining;
}

/**
 * Provedores lentos ou instáveis (timeout, 5xx, configuração errada). Eles não
 * são pulados, só vão para o fim da fila: continuam valendo como reserva.
 */
const unstable = new Map<string, { until: number; failures: number }>();
const UNSTABLE_MS = 3 * 60_000;
const MAX_UNSTABLE_MS = 60 * 60_000;

/** Falhas seguidas dobram o tempo no fim da fila; resposta lenta não acumula. */
export function markProviderUnstable(provider: string, failed = true): void {
  const failures = failed ? (unstable.get(provider)?.failures ?? 0) + 1 : 0;
  const duration = Math.min(MAX_UNSTABLE_MS, UNSTABLE_MS * 2 ** Math.max(0, failures - 1));
  unstable.set(provider, { until: Date.now() + duration, failures });
}

export function markProviderHealthy(provider: string): void {
  unstable.delete(provider);
}

export function isProviderUnstable(provider: string): boolean {
  return providerUnstableUntil(provider) > Date.now();
}

export function providerUnstableUntil(provider: string): number {
  return unstable.get(provider)?.until ?? 0;
}

export function clearProviderCooldowns(): void {
  unstable.clear();
  cooldowns.clear();
}
