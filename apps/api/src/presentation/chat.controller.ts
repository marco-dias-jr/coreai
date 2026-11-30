import { Body, Controller, Post, UsePipes } from '@nestjs/common';
import { z } from 'zod';
import { AgentOrchestratorService } from '../orchestrator/agent-orchestrator.service';
import { TenantId } from './tenant.decorator';
import { ZodValidationPipe } from './zod-validation.pipe';

const turnSchema = z.object({
  sessionId: z.string().uuid().optional(),
  message: z.string().min(1, 'A mensagem não pode estar vazia').max(4000),
});

type TurnDto = z.infer<typeof turnSchema>;

@Controller('api/chat')
export class ChatController {
  constructor(private readonly orchestrator: AgentOrchestratorService) {}

  @Post('turn')
  @UsePipes(new ZodValidationPipe(turnSchema))
  async handleTurn(
    @TenantId() tenantId: string,
    @Body() body: TurnDto,
  ) {
    const result = await this.orchestrator.handleTurn({
      tenantId,
      sessionId: body.sessionId,
      userMessage: body.message,
    });
    return result;
  }
}
