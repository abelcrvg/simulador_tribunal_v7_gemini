import * as db from "./db";
import { scheduleMemory } from "./ai/memory";
import { broadcastSessionMessage } from "./_core/message-events";

/** Salva a mensagem e avisa as telas abertas nesta sessão. */
export async function createBroadcastMessage(message: any) {
  const id = await db.createMessage(message);
  const created = await db.getMessageById(id);
  if (created) broadcastSessionMessage(message.sessionId, created);
  if (message.isAI && message.role !== "sistema") scheduleMemory(Number(message.sessionId));
  return id;
}
