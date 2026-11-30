import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { BudgetService } from './budget.service';
import { CreateBudgetDto, SetBudgetFundingSourceDto } from './dto/budget.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CircleMembershipGuard } from '../auth/guards/circle-membership.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('Budgets')
@Controller('budgets')
@UseGuards(JwtAuthGuard, CircleMembershipGuard)
@ApiBearerAuth()
export class BudgetController {
  constructor(private readonly budgetService: BudgetService) {}

  @Get()
  @ApiOperation({ summary: 'List all budget rows for a year' })
  async listBudgets(
    @Query('year') year: string,
    @CurrentUser('circleId') circleId: string,
  ) {
    const parsedYear = parseInt(year, 10);
    return this.budgetService.listBudgets(
      circleId,
      Number.isFinite(parsedYear) ? parsedYear : new Date().getFullYear(),
    );
  }

  @Get('report')
  @ApiOperation({ summary: 'Plan vs real report per category per month' })
  async getReport(
    @Query('year') year: string,
    @CurrentUser('circleId') circleId: string,
  ) {
    const parsedYear = parseInt(year, 10);
    return this.budgetService.getReport(
      circleId,
      Number.isFinite(parsedYear) ? parsedYear : new Date().getFullYear(),
    );
  }

  @Post()
  @ApiOperation({ summary: 'Create or update a budget row (category + year + month)' })
  async upsertBudget(
    @Body() dto: CreateBudgetDto,
    @CurrentUser('circleId') circleId: string,
  ) {
    return this.budgetService.upsertBudget(circleId, dto);
  }

  @Patch('funding-source')
  @ApiOperation({ summary: 'Tag all budget rows of a category+year with a funding source (null clears)' })
  async setFundingSource(
    @Body() dto: SetBudgetFundingSourceDto,
    @CurrentUser('circleId') circleId: string,
  ) {
    return this.budgetService.setFundingSource(circleId, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a budget row' })
  async deleteBudget(
    @Param('id') budgetId: string,
    @CurrentUser('circleId') circleId: string,
  ) {
    return this.budgetService.deleteBudget(budgetId, circleId);
  }
}
