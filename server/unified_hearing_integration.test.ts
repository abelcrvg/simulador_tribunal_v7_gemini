/**
 * Integração da geração unificada em `message.continuar`.
 * Comprova que um JSON íntegro (decisão + fala) gera UMA chamada de IA e que
 * um JSON sem fala cai para o fluxo clássico de DUAS chamadas.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { appRouter } from "./routers";
import { invokeLLM } from "./_core/llm";
import * as db from "./db";
import type { TrpcContext } from "./_core/context";
import type { AuthenticatedUser } from "./_core/auth";

vi.mock("./_core/llm", () => ({
  invokeLLM: vi.fn(async (req: any) => {
    const userContent: string = req.messages?.find((m: any) => m.role === "user")?.content ?? "";
    if (userContent.includes("MODO UNIFICADO")) {
      return {
        choices: [{
          message: {
            content: JSON.stringify({
              action: "fala",
              speakerRole: "promotor",
              speakerName: "Dra. Ana Ribeiro",
              targetRole: null,
              content: "O promotor se manifesta sobre a prova.",
              speech: "Excelência, a prova documental confirma a autoria delitiva e requeiro a condenação.",
            }),
          },
        }],
      };
    }
    if (userContent.includes("DIRETOR DE AUDIÊNCIA de um simulador")) {
      return {
        choices: [{
          message: {
            content: JSON.stringify({
              action: "fala",
              speakerRole: "promotor",
              targetRole: null,
              content: "O promotor se manifesta sobre a prova.",
            }),
          },
        }],
      };
    }
    return { choices: [{ message: { content: "Fala clássica da promotoria gerada separadamente." } }] };
  }),
}));

function createContext(): { ctx: TrpcContext } {
  const user: AuthenticatedUser = {
    id: 1,
    openId: "unified-test-user",
    email: "juiz@unified.test",
    name: "Dr. Juiz Teste",
    loginMethod: "manus",
    role: "user",
    createdAt: new Date(),
    updatedAt: new Date(),
    lastSignedIn: new Date(),
  };
  return {
    ctx: {
      user,
      req: { protocol: "https", headers: {} } as TrpcContext["req"],
      res: { clearCookie: () => {} } as TrpcContext["res"],
    },
  };
}

const UNIFIED_SPEECH = "Excelência, a prova documental confirma a autoria delitiva e requeiro a condenação.";
const CLASSIC_SPEECH = "Fala clássica da promotoria gerada separadamente.";
let sessionId: number;
let defaultImpl: any;

describe("Unificação Diretor + fala via message.continuar", () => {
  beforeAll(async () => {
    const trialId = await db.createTrial({
      title: "Ação penal de exemplo",
      description: "Caso penal para validar a chamada unificada.",
      area: "penal",
      difficulty: "facil",
      facts: { publicNarrative: "O réu teria discutido com a vítima." },
    } as any);
    sessionId = await db.createSession({
      trialId,
      userId: 1,
      userRole: "juiz",
      userName: "Dr. Juiz Teste",
      status: "em_andamento",
    } as any);
    await db.createParticipant({
      sessionId,
      role: "juiz",
      name: "Dr. Juiz Teste",
      isUser: true,
    } as any);
    await db.createParticipant({
      sessionId,
      role: "promotor",
      name: "Dra. Ana Ribeiro",
      description: "Promotora de Justiça",
      personality: "Firme e objetiva",
    } as any);
  });

  beforeEach(() => {
    defaultImpl = vi.mocked(invokeLLM).getMockImplementation();
    vi.mocked(invokeLLM).mockClear();
  });

  afterEach(() => {
    if (defaultImpl) vi.mocked(invokeLLM).mockImplementation(defaultImpl);
  });

  it("usa a fala da chamada unificada com uma única chamada de IA", async () => {
    const caller = appRouter.createCaller(createContext().ctx);
    await db.createMessage({
      sessionId,
      role: "juiz",
      content: "Vamos ouvir a promotoria.",
      isAI: false,
      senderName: "Dr. Juiz Teste",
    } as any);

    const result: any = await caller.message.continuar({ sessionId });

    expect(vi.mocked(invokeLLM).mock.calls).toHaveLength(1);
    expect(result.content).toContain("a prova documental confirma");
    const messages = await db.getSessionMessages(sessionId);
    expect(messages.some(m => m.content?.includes(UNIFIED_SPEECH))).toBe(true);
  });

  it("cai para o fluxo clássico quando o modelo não devolve uma fala válida", async () => {
    vi.mocked(invokeLLM).mockImplementation(async (req: any) => {
      const userContent: string = req.messages?.find((m: any) => m.role === "user")?.content ?? "";
      if (userContent.includes("MODO UNIFICADO")) {
        return {
          choices: [{
            message: {
              content: JSON.stringify({
                action: "fala",
                speakerRole: "promotor",
                speakerName: "Dra. Ana Ribeiro",
                targetRole: null,
                content: "O promotor se manifesta.",
                // Sem "speech": o contrato da chamada única foi quebrado.
              }),
            },
          }],
        };
      }
      if (userContent.includes("DIRETOR DE AUDIÊNCIA de um simulador")) {
        return {
          choices: [{
            message: {
              content: JSON.stringify({
                action: "fala",
                speakerRole: "promotor",
                targetRole: null,
                content: "O promotor se manifesta.",
              }),
            },
          }],
        };
      }
      return { choices: [{ message: { content: CLASSIC_SPEECH } }] };
    });

    const caller = appRouter.createCaller(createContext().ctx);
    await db.createMessage({
      sessionId,
      role: "juiz",
      content: "Continue a audiência.",
      isAI: false,
      senderName: "Dr. Juiz Teste",
    } as any);

    const result: any = await caller.message.continuar({ sessionId });

    // 1 tentativa unificada (rejeitada) + Diretor + fala = 3 chamadas.
    expect(vi.mocked(invokeLLM).mock.calls).toHaveLength(3);
    expect(result.content).toContain("Fala clássica da promotoria");
  });
});
