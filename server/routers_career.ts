import { z } from "zod";
import * as db from "./db";
import { protectedProcedure, router } from "./_core/trpc";
import { requireOwnedSession } from "./access-control";
import { courtOf } from "./ai/appellate";
import { buildCareer } from "./ai/career";

const date = (value: unknown) => new Date(String(value)).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
const plain = (text: unknown) => String(text ?? "").replace(/\*\*/g, "").trim();

async function sessionText(session: any): Promise<string> {
  const people = await db.getSessionParticipants(session.id);
  const messages = await db.getSessionMessages(session.id);
  const instance = courtOf(session.instancia)?.nome
    ?? (session.instancia === "terceira" ? "Supremo Tribunal Federal (STF)" : session.parentSessionId ? "1ª instância (novo julgamento)" : "1ª instância");
  let decision = plain(session.verdict);
  try {
    const d = JSON.parse(session.decisionDetails || "null");
    if (d) decision = [`Resultado: ${d.veredicto}`, d.dispositivo, d.sentencaFundamentada].filter(Boolean).map(plain).join("\n\n");
  } catch {
    decision ||= plain(session.decisionDetails);
  }
  return `${"=".repeat(50)}
${instance.toUpperCase()} — ${date(session.createdAt)}
${"=".repeat(50)}

PARTICIPANTES
${people.map((p: any) => `- ${p.name} (${p.role.replace(/_/g, " ")})${p.isUser ? " — você" : ""}`).join("\n")}

AUDIÊNCIA
${messages.map((m: any) => `[${date(m.createdAt)}] ${m.senderName || (m.role === "sistema" ? "Sistema" : m.role)}:\n${plain(m.content)}`).join("\n\n")}

DECISÃO
${decision || "Ainda sem decisão."}`;
}

export const careerRouter = router({
  get: protectedProcedure.query(async ({ ctx }) => {
    const sessions = await db.getUserSessions(ctx.user.id);
    const appeals: any[] = [];
    const titles = new Map<number, string>();
    for (const s of sessions) {
      const appeal = await db.getAppealBySessionId(Number(s.id));
      if (appeal) appeals.push(appeal);
      const id = Number(s.trialId);
      if (!titles.has(id)) titles.set(id, String((await db.getTrialById(id))?.title || ""));
    }
    return buildCareer(sessions, appeals, titles);
  }),

  /** O caso inteiro em texto, da primeira sessão à última instância. */
  exportText: protectedProcedure
    .input(z.object({ sessionId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      let root = await requireOwnedSession(input.sessionId, ctx.user.id);
      while (root.parentSessionId) root = await requireOwnedSession(Number(root.parentSessionId), ctx.user.id);
      const trial = await db.getTrialById(root.trialId);
      const parts: string[] = [];
      for (let s: any = root; s; s = (await db.getChildSessions(Number(s.id)))[0]) parts.push(await sessionText(s));
      const title = String(trial?.title || "Julgamento");
      return {
        filename: `${title.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").slice(0, 60).replace(/^-|-$/g, "").toLowerCase() || "julgamento"}.txt`,
        text: `${title}\n\n${plain(trial?.description)}\n\n${parts.join("\n\n\n")}\n`,
      };
    }),
});
