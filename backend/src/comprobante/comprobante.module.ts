import { Module } from '@nestjs/common';
import { ComprobanteController } from './comprobante.controller';
import { ComprobanteService } from './comprobante.service';
import { LlmModule } from '../llm/llm.module';

@Module({
  imports: [LlmModule],
  controllers: [ComprobanteController],
  providers: [ComprobanteService],
  exports: [ComprobanteService],
})
export class ComprobanteModule {}
