import { Module } from '@nestjs/common';
import { WhatsappController } from './whatsapp.controller';
import { WhatsappService } from './whatsapp.service';
import { WhatsappMessageParser } from './whatsapp-message.parser';
import { TransactionModule } from '../transaction/transaction.module';
import { CategoryModule } from '../category/category.module';
import { LlmModule } from '../llm/llm.module';
import { ProjectionModule } from '../projection/projection.module';
import { SttModule } from '../stt/stt.module';
import { CardPaymentModule } from '../card-payment/card-payment.module';
import { ComprobanteModule } from '../comprobante/comprobante.module';
import { CommonModule } from '../common/common.module';
import { PayrollModule } from '../payroll/payroll.module';

@Module({
  imports: [TransactionModule, CategoryModule, LlmModule, CommonModule, ProjectionModule, SttModule, CardPaymentModule, ComprobanteModule, PayrollModule],
  controllers: [WhatsappController],
  providers: [WhatsappService, WhatsappMessageParser],
  exports: [WhatsappService],
})
export class WhatsappModule {}
