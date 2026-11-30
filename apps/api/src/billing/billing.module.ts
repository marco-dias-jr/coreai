import { Module } from '@nestjs/common';
import { Database } from '../db/client';
import { DATABASE } from '../db/database.module';
import { BILLING_REPOSITORY } from './billing.repository';
import { DrizzleBillingRepository } from './drizzle-billing.repository';
import { createBillingToolRegistry, ToolRegistry } from './tools/tool-registry';

@Module({
  providers: [
    { provide: BILLING_REPOSITORY, inject: [DATABASE], useFactory: (db: Database) => new DrizzleBillingRepository(db) },
    {
      provide: ToolRegistry,
      inject: [BILLING_REPOSITORY],
      useFactory: (repo: DrizzleBillingRepository) =>
        createBillingToolRegistry(repo, { baseUrl: process.env.PAYMENT_LINK_BASE_URL ?? 'https://pay.coreai.local' }),
    },
  ],
  exports: [BILLING_REPOSITORY, ToolRegistry],
})
export class BillingModule {}
