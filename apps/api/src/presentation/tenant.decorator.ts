import {
  BadRequestException,
  createParamDecorator,
  ExecutionContext,
} from '@nestjs/common';
import { z } from 'zod';

const uuidSchema = z.string().uuid({ message: 'Header "x-tenant-id" deve ser um UUID válido' });

export const TenantId = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string => {
    const request = ctx.switchToHttp().getRequest();
    const raw = request.headers['x-tenant-id'];
    if (!raw || typeof raw !== 'string') {
      throw new BadRequestException('Header obrigatório "x-tenant-id" não informado.');
    }
    const parsed = uuidSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message);
    }
    return parsed.data;
  },
);
