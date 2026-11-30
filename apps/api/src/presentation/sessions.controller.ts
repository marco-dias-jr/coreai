import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  UsePipes,
} from '@nestjs/common';
import { z } from 'zod';
import {
  SESSION_REPOSITORY,
  SessionRepository,
  TOOL_EXECUTION_REPOSITORY,
  ToolExecutionRepository,
} from '../orchestrator/orchestrator.repositories';
import { ReplayMode, SessionReplayService } from '../orchestrator/session-replay.service';
import { TenantId } from './tenant.decorator';
import { ZodValidationPipe } from './zod-validation.pipe';
import { Inject } from '@nestjs/common';

const replaySchema = z.object({
  mode: z.enum(['audit', 'dry_run']).default('audit'),
});

type ReplayDto = z.infer<typeof replaySchema>;

@Controller('api/sessions')
export class SessionsController {
  constructor(
    @Inject(SESSION_REPOSITORY) private readonly sessions: SessionRepository,
    @Inject(TOOL_EXECUTION_REPOSITORY) private readonly toolExecutions: ToolExecutionRepository,
    private readonly replayService: SessionReplayService,
  ) {}

  @Get()
  async listSessions(
    @TenantId() tenantId: string,
    @Query('limit') limitStr?: string,
  ) {
    const limit = limitStr ? Math.min(Math.max(Number(limitStr), 1), 100) : 50;
    const list = await this.sessions.listSessions(tenantId, limit);
    return { count: list.length, sessions: list };
  }

  @Get(':id')
  async getSession(
    @TenantId() tenantId: string,
    @Param('id') id: string,
  ) {
    const session = await this.sessions.findSession(tenantId, id);
    if (!session) {
      throw new NotFoundException(`Sessão "${id}" não encontrada.`);
    }

    const spans = await this.sessions.listSpans(tenantId, id);
    const tools = await this.toolExecutions.listBySession(tenantId, id);

    return {
      session,
      spans,
      toolExecutions: tools,
    };
  }

  @Post(':id/replay')
  @UsePipes(new ZodValidationPipe(replaySchema))
  async replaySession(
    @TenantId() tenantId: string,
    @Param('id') id: string,
    @Body() body: ReplayDto,
  ) {
    const result = await this.replayService.replaySession({
      tenantId,
      sessionId: id,
      mode: body.mode as ReplayMode,
    });
    return result;
  }
}
