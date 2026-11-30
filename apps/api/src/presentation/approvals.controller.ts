import {
  BadRequestException,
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
import { ApprovalService } from '../orchestrator/approval.service';
import { TenantId } from './tenant.decorator';
import { ZodValidationPipe } from './zod-validation.pipe';

const resolveSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  resolvedBy: z.string().min(1, 'Nome do aprovador é obrigatório'),
  notes: z.string().max(500).optional(),
});

type ResolveDto = z.infer<typeof resolveSchema>;

@Controller('api/approvals')
export class ApprovalsController {
  constructor(private readonly approvalService: ApprovalService) {}

  @Get()
  async listApprovals(
    @TenantId() tenantId: string,
    @Query('status') status?: 'pending' | 'approved' | 'rejected',
  ) {
    if (status === 'pending') {
      const pending = await this.approvalService.listPending(tenantId);
      return { count: pending.length, approvals: pending };
    }
    const all = await this.approvalService.listAll(tenantId);
    return { count: all.length, approvals: all };
  }

  @Post(':id/resolve')
  @UsePipes(new ZodValidationPipe(resolveSchema))
  async resolveApproval(
    @TenantId() tenantId: string,
    @Param('id') id: string,
    @Body() body: ResolveDto,
  ) {
    try {
      const result = await this.approvalService.resolveApproval({
        tenantId,
        approvalId: id,
        decision: body.decision,
        resolvedBy: body.resolvedBy,
        notes: body.notes,
      });
      return result;
    } catch (e) {
      if ((e as { code?: string })?.code === 'NOT_FOUND') {
        throw new NotFoundException((e as Error).message);
      }
      throw new BadRequestException((e as Error).message);
    }
  }
}
