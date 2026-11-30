import { LlmProviderPort, LlmRequest, LlmResponse, ProviderName } from '../../llm/llm.types';

export type Scripted = string | Error;

/** Fake provider that replays a queue of outputs (text or thrown errors) and records every request it receives. */
export class ScriptedPort implements LlmProviderPort {
  readonly requests: LlmRequest[] = [];

  constructor(
    readonly provider: ProviderName,
    readonly model: string,
    private readonly queue: Scripted[],
    private readonly usage = { inputTokens: 100, outputTokens: 50 },
  ) {}

  get calls() { return this.requests.length; }

  async generate(request: LlmRequest): Promise<LlmResponse> {
    this.requests.push(request);
    const next = this.queue.shift();
    if (next === undefined) throw new Error(`ScriptedPort(${this.model}) has no scripted output left`);
    if (next instanceof Error) throw next;
    return { content: next, usage: this.usage, stopReason: 'end_turn', latencyMs: 12, provider: this.provider, model: this.model };
  }
}
