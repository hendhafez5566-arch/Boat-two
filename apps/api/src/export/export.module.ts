import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { ExportController } from './export.controller';

@Module({
  imports: [DatabaseModule],
  controllers: [ExportController],
})
export class ExportModule {}
