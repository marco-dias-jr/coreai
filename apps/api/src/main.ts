import 'reflect-metadata';
import './db/env';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DatabaseModule } from './db/database.module';
import { LlmModule } from './llm/llm.module';
import { OrchestratorModule } from './orchestrator/orchestrator.module';
import { PresentationModule } from './presentation/presentation.module';
import { PiiRedactorService } from './pii/pii-redactor.service';

@Module({
  imports: [DatabaseModule, LlmModule, OrchestratorModule, PresentationModule],
  providers: [PiiRedactorService],
  exports: [PiiRedactorService],
})
class AppModule {}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableCors({
    origin: '*',
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-tenant-id'],
  });
  await app.listen(process.env.PORT ?? 3001);
}
bootstrap();
