import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { OrchestratorModule } from '../orchestrator/orchestrator.module';
import { ApprovalsController } from './approvals.controller';
import { ChatController } from './chat.controller';
import { SessionsController } from './sessions.controller';
import { TenantsController } from './tenants.controller';

@Module({
  imports: [OrchestratorModule, BillingModule],
  controllers: [
    ChatController,
    SessionsController,
    ApprovalsController,
    TenantsController,
  ],
})
export class PresentationModule {}
