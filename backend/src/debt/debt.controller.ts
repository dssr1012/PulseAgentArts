import { Controller, Get, Patch, Param, Body, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { DebtService } from './debt.service';
import { UpdateDebtDto } from './dto/debt.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CircleMembershipGuard } from '../auth/guards/circle-membership.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('Debts')
@Controller('debts')
@UseGuards(JwtAuthGuard, CircleMembershipGuard)
@ApiBearerAuth()
export class DebtController {
  constructor(private readonly debtService: DebtService) {}

  @Get()
  @ApiOperation({ summary: 'Installment debt registry with remaining debt/interest totals' })
  async listDebts(@CurrentUser('circleId') circleId: string) {
    return this.debtService.listDebts(circleId);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update debt registry fields (interest per installment, prepay flag)' })
  async updateDebt(
    @Param('id') debtId: string,
    @Body() dto: UpdateDebtDto,
    @CurrentUser('circleId') circleId: string,
  ) {
    return this.debtService.updateDebt(circleId, debtId, dto);
  }
}
