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

export function clearProviderCooldowns(): void {
  cooldowns.clear();
}
