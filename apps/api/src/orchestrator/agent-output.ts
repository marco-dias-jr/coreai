import { z } from 'zod';

/** Structured output the model must produce on every step. */
export const agentOutputSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('final_answer'), answer: z.string().min(1) }),
  z.object({ type: z.literal('tool_call'), tool: z.string().min(1), args: z.record(z.unknown()).default({}) }),
]);

export type AgentOutput = z.infer<typeof agentOutputSchema>;

export function buildSystemPrompt(toolCatalog: string): string {
  return [
    'Você é o CoreAi, assistente de operações de billing e receita de um tenant B2B.',
    'Dados pessoais aparecem como tokens (ex.: [CPF_1], [CNPJ_1], [EMAIL_1]). Trate-os como valores opacos e repasse-os exatamente como recebidos nos argumentos das ferramentas.',
    'Responda SEMPRE com um único objeto JSON, sem texto fora dele, em um destes formatos:',
    '{"type":"tool_call","tool":"<nome>","args":{...}}',
    '{"type":"final_answer","answer":"<texto para o usuário>"}',
    'Ferramentas disponíveis:',
    toolCatalog || '(nenhuma)',
    'Regras: no máximo uma ferramenta por resposta; execute ações financeiras somente quando o usuário pedir explicitamente; se uma ferramenta retornar status "blocked", explique que é necessária aprovação humana; nunca invente dados.',
  ].join('\n');
}
