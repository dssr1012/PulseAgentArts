import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { AuthModule } from './auth/auth.module';
import { CircleModule } from './circle/circle.module';
import { TransactionModule } from './transaction/transaction.module';
import { CategoryModule } from './category/category.module';
import { BudgetModule } from './budget/budget.module';
import { CardModule } from './card/card.module';
import { CardPaymentModule } from './card-payment/card-payment.module';
import { CardCycleModule } from './card-cycle/card-cycle.module';
import { DebtModule } from './debt/debt.module';
import { SavingsGoalModule } from './savings-goal/savings-goal.module';
import { TripModule } from './trip/trip.module';
import { FundingSourceModule } from './funding-source/funding-source.module';
import { PayrollModule } from './payroll/payroll.module';
import { ComprobanteModule } from './comprobante/comprobante.module';
import { StatementModule } from './statement/statement.module';
import { AnomalyModule } from './anomaly/anomaly.module';
import { PrivacyModule } from './privacy/privacy.module';
import { ExchangeModule } from './exchange/exchange.module';
import { NotificationModule } from './notification/notification.module';
import { RegexDictModule } from './regex-dict/regex-dict.module';
import { AuditModule } from './audit/audit.module';
import { WhatsappModule } from './whatsapp/whatsapp.module';
import { RecurringModule } from './recurring/recurring.module';
import { LlmModule } from './llm/llm.module';
import { ProjectionModule } from './projection/projection.module';
import { PaymentPlanModule } from './payment-plan/payment-plan.module';
import { CommonModule } from './common/common.module';
import { LoggerModule } from './common/logger/logger.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../.env'],
    }),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 2000 }]),
    LoggerModule,
    CommonModule,
    AuthModule,
    CircleModule,
    TransactionModule,
    CategoryModule,
    BudgetModule,
    CardModule,
    CardPaymentModule,
    CardCycleModule,
    DebtModule,
    SavingsGoalModule,
    TripModule,
    FundingSourceModule,
    PayrollModule,
    ComprobanteModule,
    StatementModule,
    AnomalyModule,
    PrivacyModule,
    ExchangeModule,
    NotificationModule,
    RegexDictModule,
    AuditModule,
    WhatsappModule,
    RecurringModule,
    LlmModule,
    ProjectionModule,
    PaymentPlanModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule {}