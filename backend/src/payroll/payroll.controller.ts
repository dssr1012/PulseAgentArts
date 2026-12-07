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
import { PayrollService } from './payroll.service';
import {
  CreateEmployeeDto,
  UpdateEmployeeDto,
  CreateWorkLogDto,
  UpdateWorkLogDto,
  CreatePaymentDto,
  UpdatePaymentDto,
} from './dto/payroll.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CircleMembershipGuard } from '../auth/guards/circle-membership.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('Payroll')
@Controller('payroll')
@UseGuards(JwtAuthGuard, CircleMembershipGuard)
@ApiBearerAuth()
export class PayrollController {
  constructor(private readonly payrollService: PayrollService) {}

  @Get('employees')
  @ApiOperation({ summary: 'List domestic employees' })
  async listEmployees(@CurrentUser('circleId') circleId: string) {
    return this.payrollService.listEmployees(circleId);
  }

  @Post('employees')
  @ApiOperation({ summary: 'Create a domestic employee' })
  async createEmployee(
    @CurrentUser('circleId') circleId: string,
    @Body() dto: CreateEmployeeDto,
  ) {
    return this.payrollService.createEmployee(circleId, dto);
  }

  @Patch('employees/:id')
  @ApiOperation({ summary: 'Update an employee (undefined keeps, null clears notes)' })
  async updateEmployee(
    @Param('id') employeeId: string,
    @CurrentUser('circleId') circleId: string,
    @Body() dto: UpdateEmployeeDto,
  ) {
    return this.payrollService.updateEmployee(circleId, employeeId, dto);
  }

  @Delete('employees/:id')
  @ApiOperation({ summary: 'Delete an employee (cascades work logs and payments)' })
  async deleteEmployee(
    @Param('id') employeeId: string,
    @CurrentUser('circleId') circleId: string,
  ) {
    return this.payrollService.deleteEmployee(circleId, employeeId);
  }

  @Get('work-logs')
  @ApiOperation({ summary: 'List work logs for a year (optionally filtered by employee)' })
  async listWorkLogs(
    @Query('employeeId') employeeId: string | undefined,
    @Query('year') year: string,
    @CurrentUser('circleId') circleId: string,
  ) {
    const parsedYear = parseInt(year, 10);
    return this.payrollService.listWorkLogs(
      circleId,
      employeeId || undefined,
      Number.isFinite(parsedYear) ? parsedYear : new Date().getFullYear(),
    );
  }

  @Post('work-logs')
  @ApiOperation({ summary: 'Log hours for a day (upserts by employee + date)' })
  async upsertWorkLog(
    @CurrentUser('circleId') circleId: string,
    @Body() dto: CreateWorkLogDto,
  ) {
    return this.payrollService.upsertWorkLog(circleId, dto);
  }

  @Patch('work-logs/:id')
  @ApiOperation({ summary: 'Update a work log (undefined keeps, null clears note)' })
  async updateWorkLog(
    @Param('id') logId: string,
    @CurrentUser('circleId') circleId: string,
    @Body() dto: UpdateWorkLogDto,
  ) {
    return this.payrollService.updateWorkLog(circleId, logId, dto);
  }

  @Delete('work-logs/:id')
  @ApiOperation({ summary: 'Delete a work log' })
  async deleteWorkLog(
    @Param('id') logId: string,
    @CurrentUser('circleId') circleId: string,
  ) {
    return this.payrollService.deleteWorkLog(circleId, logId);
  }

  @Get('payments')
  @ApiOperation({ summary: 'List payments for a year (optionally filtered by employee)' })
  async listPayments(
    @Query('employeeId') employeeId: string | undefined,
    @Query('year') year: string,
    @CurrentUser('circleId') circleId: string,
  ) {
    const parsedYear = parseInt(year, 10);
    return this.payrollService.listPayments(
      circleId,
      employeeId || undefined,
      Number.isFinite(parsedYear) ? parsedYear : new Date().getFullYear(),
    );
  }

  @Post('payments')
  @ApiOperation({ summary: 'Record a payment to an employee' })
  async createPayment(
    @CurrentUser('circleId') circleId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CreatePaymentDto,
  ) {
    return this.payrollService.createPayment(circleId, userId, dto);
  }

  @Patch('payments/:id')
  @ApiOperation({ summary: 'Update a payment (undefined keeps, null clears source/note)' })
  async updatePayment(
    @Param('id') paymentId: string,
    @CurrentUser('circleId') circleId: string,
    @Body() dto: UpdatePaymentDto,
  ) {
    return this.payrollService.updatePayment(circleId, paymentId, dto);
  }

  @Delete('payments/:id')
  @ApiOperation({ summary: 'Delete a payment' })
  async deletePayment(
    @Param('id') paymentId: string,
    @CurrentUser('circleId') circleId: string,
  ) {
    return this.payrollService.deletePayment(circleId, paymentId);
  }

  @Get('report')
  @ApiOperation({
    summary: 'Yearly payroll report per employee: hours, gross, seniority (1%), paid, balance',
  })
  async getReport(
    @Query('year') year: string,
    @CurrentUser('circleId') circleId: string,
  ) {
    const parsedYear = parseInt(year, 10);
    return this.payrollService.getReport(
      circleId,
      Number.isFinite(parsedYear) ? parsedYear : new Date().getFullYear(),
    );
  }
}
