import { Module } from '@nestjs/common';
import { CardCycleController } from './card-cycle.controller';
import { CardCycleService } from './card-cycle.service';

@Module({
  controllers: [CardCycleController],
  providers: [CardCycleService],
  exports: [CardCycleService],
})
export class CardCycleModule {}
