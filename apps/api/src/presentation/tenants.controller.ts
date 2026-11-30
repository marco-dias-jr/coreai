import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
} from '@nestjs/common';
import { BILLING_REPOSITORY, BillingRepository } from '../billing/billing.repository';
import { Inject } from '@nestjs/common';
import { InvoiceStatus } from '@coreai/shared';

@Controller('api/tenants')
export class TenantsController {
  constructor(
    @Inject(BILLING_REPOSITORY) private readonly billing: BillingRepository,
  ) {}

  @Get()
  async listTenants() {
    const tenants = await this.billing.listTenants();
    return { count: tenants.length, tenants };
  }

  @Get(':id/invoices')
  async listTenantInvoices(
    @Param('id') tenantId: string,
    @Query('status') status?: InvoiceStatus,
    @Query('customerTaxId') customerTaxId?: string,
    @Query('limit') limitStr?: string,
  ) {
    const tenant = await this.billing.getTenant(tenantId);
    if (!tenant) {
      throw new NotFoundException(`Tenant "${tenantId}" não encontrado.`);
    }

    const limit = limitStr ? Math.min(Math.max(Number(limitStr), 1), 100) : 50;
    const digits = customerTaxId ? customerTaxId.replace(/\D/g, '') : undefined;

    const invoices = await this.billing.listInvoices(tenantId, {
      status,
      customerTaxIdDigits: digits,
      limit,
    });

    return {
      tenant: { id: tenant.id, name: tenant.name },
      count: invoices.length,
      invoices,
    };
  }
}
