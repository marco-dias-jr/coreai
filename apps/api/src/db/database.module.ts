import { Global, Module } from '@nestjs/common';
import { createDb } from './client';

export const DATABASE = Symbol('DATABASE');

@Global()
@Module({ providers: [{ provide: DATABASE, useFactory: () => createDb().db }], exports: [DATABASE] })
export class DatabaseModule {}
