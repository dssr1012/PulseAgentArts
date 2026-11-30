import { Controller, Get, Post, Patch, Delete, Param, Body, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { SavingsGoalService } from './savings-goal.service';
import {
  CreateSavingsGoalDto,
  UpdateSavingsGoalDto,
  CreateSavingsGoalMovementDto,
} from './dto/savings-goal.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CircleMembershipGuard } from '../auth/guards/circle-membership.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('Savings Goals')
@Controller('savings-goals')
@UseGuards(JwtAuthGuard, CircleMembershipGuard)
@ApiBearerAuth()
export class SavingsGoalController {
  constructor(private readonly savingsGoalService: SavingsGoalService) {}

  @Get()
  @ApiOperation({ summary: 'List savings goals with derived balance, movement count and last movement' })
  async listGoals(@CurrentUser('circleId') circleId: string) {
    return this.savingsGoalService.listGoals(circleId);
  }

  @Post()
  @ApiOperation({ summary: 'Create a savings goal (named pot with optional target)' })
  async createGoal(@CurrentUser('circleId') circleId: string, @Body() dto: CreateSavingsGoalDto) {
    return this.savingsGoalService.createGoal(circleId, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a savings goal (undefined keeps, null clears target fields)' })
  async updateGoal(
    @Param('id') goalId: string,
    @CurrentUser('circleId') circleId: string,
    @Body() dto: UpdateSavingsGoalDto,
  ) {
    return this.savingsGoalService.updateGoal(circleId, goalId, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a savings goal and all its movements' })
  async deleteGoal(@Param('id') goalId: string, @CurrentUser('circleId') circleId: string) {
    return this.savingsGoalService.deleteGoal(circleId, goalId);
  }

  @Get(':id/movements')
  @ApiOperation({ summary: 'List movements of a savings goal (newest first)' })
  async listMovements(@Param('id') goalId: string, @CurrentUser('circleId') circleId: string) {
    return this.savingsGoalService.listMovements(circleId, goalId);
  }

  @Post(':id/movements')
  @ApiOperation({ summary: 'Add a movement: positive = deposit, negative = withdrawal' })
  async addMovement(
    @Param('id') goalId: string,
    @CurrentUser('circleId') circleId: string,
    @Body() dto: CreateSavingsGoalMovementDto,
  ) {
    return this.savingsGoalService.addMovement(circleId, goalId, dto);
  }

  @Delete(':id/movements/:movementId')
  @ApiOperation({ summary: 'Delete a movement' })
  async deleteMovement(
    @Param('id') goalId: string,
    @Param('movementId') movementId: string,
    @CurrentUser('circleId') circleId: string,
  ) {
    return this.savingsGoalService.deleteMovement(circleId, goalId, movementId);
  }
}
