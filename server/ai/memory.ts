import * as db from "../db";
import { invokeLLM } from "../_core/llm";
import { CASE_RECORD, formatHistoryForAI, isCaseRecord } from "./history-format";

/**
 * Memória dos julgamentos longos. As falas antigas viram um resumo guardado na
 * sessão; a IA recebe o resumo e só as falas recentes completas.
 */
const SUMMARIZE_AFTER = 24;
const KEEP_RECENT = 10;
const MAX_FULL_CHARS = 24_000;

const running = new Set<number>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();

const isSpeech = (m: any) => m.role !== "sistema" && String(m.content ?? "").trim();

/** Troca as falas já resumidas pelo resumo. Os registros dos autos ficam inteiros. */
export function withMemory(session: any, messages: any[]): any[] {
  const memory = session?.memoria;
  const index = memory?.texto ? messages.findIndex(m => Number(m.id) === Number(memory.ateId)) : -1;
  if (index < 0) return messages;
  return [
    { role: "sistema", senderName: CASE_RECORD, isAI: true, content: `Resumo do que já aconteceu na audiência:\n${memory.texto}` },
    ...messages.slice(0, index + 1).filter(isCaseRecord),
    ...messages.slice(index + 1),
  ];
}

/** Sentença e avaliação leem tudo, a menos que não caiba na cota gratuita. */
export function fullHistory(session: any, messages: any[]): string {
  const full = formatHistoryForAI(messages);
  return full.length <= MAX_FULL_CHARS ? full : formatHistoryForAI(withMemory(session, messages));
}

export async function refreshMemory(sessionId: number): Promise<void> {
  if (running.has(sessionId)) return;
  const session = await db.getSessionById(sessionId);
  if (!session || session.decisionDetails || session.verdict) return;
  const messages = await db.getSessionMessages(sessionId);
  const start = messages.findIndex((m: any) => Number(m.id) === Number(session.memoria?.ateId)) + 1;
  const fresh = messages.slice(start).filter(isSpeech);
  if (fresh.length <= SUMMARIZE_AFTER) return;

  running.add(sessionId);
  try {
    const old = fresh.slice(0, -KEEP_RECENT);
    const response = await invokeLLM({
      messages: [
        { role: "system", content: "Você é o escrivão de um tribunal brasileiro. Resuma fielmente, em português, sem opinar e sem inventar." },
        {
          role: "user",
          content: `Atualize o resumo da audiência em até 350 palavras, em tópicos curtos.

Guarde: quem afirmou o quê (com nomes), o que o réu, a vítima, as testemunhas e os peritos responderam, contradições, provas discutidas, pedidos ainda sem resposta e decisões do juiz. Não transforme alegação em fato.

=== RESUMO ANTERIOR ===
${session.memoria?.texto || "Nenhum."}

=== FALAS NOVAS ===
${formatHistoryForAI(old)}`,
        },
      ],
      maxTokens: 1200,
    });
    const texto = String(response.choices[0]?.message?.content ?? "").trim();
    if (texto.length < 80) return;
    await db.updateSession(sessionId, { memoria: { ateId: Number(old.at(-1)!.id), texto } });
    console.log(`[memória] Sessão ${sessionId}: ${old.length} falas resumidas.`);
  } catch (error) {
    // Sem resumo, a audiência segue com o histórico completo.
    console.warn("[memória] Resumo adiado:", error instanceof Error ? error.message : error);
  } finally {
    running.delete(sessionId);
  }
}

/** Resume em segundo plano, quando a vez da IA já terminou. */
export function scheduleMemory(sessionId: number): void {
  clearTimeout(timers.get(sessionId));
  const timer = setTimeout(() => {
    timers.delete(sessionId);
    void refreshMemory(sessionId).catch(() => {});
  }, 1500);
  timer.unref?.();
  timers.set(sessionId, timer);
}
