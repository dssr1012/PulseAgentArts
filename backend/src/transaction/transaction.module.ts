import { Module } from '@nestjs/common';
import { ExpenseController, IncomeController } from './transaction.controller';
import { TransactionService } from './transaction.service';
import { CategoryModule } from '../category/category.module';

@Module({
  imports: [CategoryModule],
  controllers: [ExpenseController, IncomeController],
  providers: [TransactionService],
  exports: [TransactionService],
})
export class TransactionModule {}