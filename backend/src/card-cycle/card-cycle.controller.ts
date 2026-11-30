import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { CardCycleService } from './card-cycle.service';
import { UpsertCardCyclePlanDto } from './dto/card-cycle.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CircleMembershipGuard } from '../auth/guards/circle-membership.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('Card Cycle')
@Controller('card-cycle')
@UseGuards(JwtAuthGuard, CircleMembershipGuard)
@ApiBearerAuth()
export class CardCycleController {
  constructor(private readonly cardCycleService: CardCycleService) {}

  @Get()
  @ApiOperation({ summary: 'Card cycle matrix for a year (consumption, payments, interest, running balance)' })
  async getCycle(
    @Query('year') year: string,
    @CurrentUser('circleId') circleId: string,
  ) {
    const parsedYear = parseInt(year, 10);
    return this.cardCycleService.getCycle(
      circleId,
      Number.isFinite(parsedYear) ? parsedYear : new Date().getFullYear(),
    );
  }

  @Post()
  @ApiOperation({ summary: 'Upsert planned payment / interest for a card month (null clears)' })
  async upsertPlan(
    @Body() dto: UpsertCardCyclePlanDto,
    @CurrentUser('circleId') circleId: string,
  ) {
    return this.cardCycleService.upsertPlan(circleId, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a card cycle plan row' })
  async deletePlan(
    @Param('id') planId: string,
    @CurrentUser('circleId') circleId: string,
  ) {
    return this.cardCycleService.deletePlan(planId, circleId);
  }
}
