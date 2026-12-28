import type { AIRequest } from "./types";

/** Schema pedido pela chamada, em qualquer um dos formatos aceitos. */
export function requestedSchema(params: AIRequest): Record<string, unknown> | undefined {
  const format = params.responseFormat ?? params.response_format;
  if (format?.type === "json_schema") return format.json_schema?.schema;
  return (params.outputSchema ?? params.output_schema)?.schema;
}

export function wantsJson(params: AIRequest): boolean {
  const format = params.responseFormat ?? params.response_format;
  return Boolean(requestedSchema(params)) || format?.type === "json_object";
}

/** Tira <think>, cercas de código e texto em volta do JSON. */
export function cleanJsonText(value: string): string {
  let text = value.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fence = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence?.[1]) text = fence[1].trim();
  const start = text.search(/[{[]/);
  if (start < 0) return text;
  const end = text.lastIndexOf(text[start] === "{" ? "}" : "]");
  return end > start ? text.slice(start, end + 1) : text;
}

/**
 * Quando o modelo não aceita `response_format`, o formato precisa ir no
 * prompt; senão ele devolve um JSON com campos inventados.
 */
export function withSchemaInstruction(params: AIRequest): AIRequest {
  const schema = requestedSchema(params);
  if (!schema) return params;
  return {
    ...params,
    messages: [
      ...params.messages,
      {
        role: "user",
        content: `Responda somente com JSON válido, sem Markdown, seguindo este schema:\n${JSON.stringify(schema)}`,
      },
    ],
  };
}
