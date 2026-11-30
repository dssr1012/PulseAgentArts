import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import {
  CreateEmployeeDto,
  UpdateEmployeeDto,
  CreateWorkLogDto,
  UpdateWorkLogDto,
  CreatePaymentDto,
  UpdatePaymentDto,
} from './dto/payroll.dto';

const SENIORITY_RATE = 0.01; // antigüedad accrual: 1% of monthly gross (Sueldo_EmpDomestic)

@Injectable()
export class PayrollService {
  constructor(private prisma: PrismaService) {}

  private async assertEmployee(circleId: string, employeeId: string) {
    const employee = await this.prisma.domesticEmployee.findUnique({
      where: { id: employeeId },
    });
    if (!employee || employee.groupId !== circleId) {
      throw new NotFoundException({
        errorCode: 'EMPLOYEE_NOT_FOUND',
        message: 'Employee not found',
      });
    }
    return employee;
  }

  private async assertFundingSource(circleId: string, sourceId: string) {
    const source = await this.prisma.fundingSource.findUnique({
      where: { id: sourceId },
    });
    if (!source || source.groupId !== circleId) {
      throw new NotFoundException({
        errorCode: 'FUNDING_SOURCE_NOT_FOUND',
        message: 'Funding source not found',
      });
    }
    return source;
  }

  // ---------- Employees ----------

  async listEmployees(circleId: string) {
    const employees = await this.prisma.domesticEmployee.findMany({
      where: { groupId: circleId },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
    return {
      employees: employees.map((e) => ({
        id: e.id,
        name: e.name,
        hourlyRate: Number(e.hourlyRate),
        isActive: e.isActive,
        notes: e.notes,
        createdAt: e.createdAt,
      })),
    };
  }

  async createEmployee(circleId: string, dto: CreateEmployeeDto) {
    return this.prisma.domesticEmployee.create({
      data: {
        groupId: circleId,
        name: dto.name,
        hourlyRate: dto.hourlyRate,
        notes: dto.notes ?? null,
      },
    });
  }

  async updateEmployee(circleId: string, employeeId: string, dto: UpdateEmployeeDto) {
    await this.assertEmployee(circleId, employeeId);

    const data: {
      name?: string;
      hourlyRate?: number;
      isActive?: boolean;
      notes?: string | null;
    } = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.hourlyRate !== undefined) data.hourlyRate = dto.hourlyRate;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (dto.notes !== undefined) data.notes = dto.notes;

    return this.prisma.domesticEmployee.update({ where: { id: employeeId }, data });
  }

  async deleteEmployee(circleId: string, employeeId: string) {
    await this.assertEmployee(circleId, employeeId);
    await this.prisma.domesticEmployee.delete({ where: { id: employeeId } });
    return { success: true };
  }

  // ---------- Work logs ----------

  async listWorkLogs(circleId: string, employeeId: string | undefined, year: number) {
    const start = new Date(Date.UTC(year, 0, 1));
    const end = new Date(Date.UTC(year + 1, 0, 1));

    const workLogs = await this.prisma.domesticWorkLog.findMany({
      where: {
        groupId: circleId,
        ...(employeeId ? { employeeId } : {}),
        date: { gte: start, lt: end },
      },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    });

    return {
      workLogs: workLogs.map((l) => ({
        id: l.id,
        employeeId: l.employeeId,
        date: l.date,
        hours: Number(l.hours),
        note: l.note,
        createdAt: l.createdAt,
      })),
    };
  }

  async upsertWorkLog(circleId: string, dto: CreateWorkLogDto) {
    await this.assertEmployee(circleId, dto.employeeId);
    const date = new Date(dto.date);

    const existing = await this.prisma.domesticWorkLog.findUnique({
      where: { employeeId_date: { employeeId: dto.employeeId, date } },
    });

    if (existing) {
      return this.prisma.domesticWorkLog.update({
        where: { id: existing.id },
        data: {
          hours: dto.hours,
          ...(dto.note !== undefined && { note: dto.note ?? null }),
        },
      });
    }

    return this.prisma.domesticWorkLog.create({
      data: {
        groupId: circleId,
        employeeId: dto.employeeId,
        date,
        hours: dto.hours,
        note: dto.note ?? null,
      },
    });
  }

  async updateWorkLog(circleId: string, logId: string, dto: UpdateWorkLogDto) {
    const log = await this.prisma.domesticWorkLog.findUnique({ where: { id: logId } });
    if (!log || log.groupId !== circleId) {
      throw new NotFoundException({
        errorCode: 'WORK_LOG_NOT_FOUND',
        message: 'Work log not found',
      });
    }

    const data: { date?: Date; hours?: number; note?: string | null } = {};
    if (dto.date !== undefined) data.date = new Date(dto.date);
    if (dto.hours !== undefined) data.hours = dto.hours;
    if (dto.note !== undefined) data.note = dto.note;

    return this.prisma.domesticWorkLog.update({ where: { id: logId }, data });
  }

  async deleteWorkLog(circleId: string, logId: string) {
    const log = await this.prisma.domesticWorkLog.findUnique({ where: { id: logId } });
    if (!log || log.groupId !== circleId) {
      throw new NotFoundException({
        errorCode: 'WORK_LOG_NOT_FOUND',
        message: 'Work log not found',
      });
    }
    await this.prisma.domesticWorkLog.delete({ where: { id: logId } });
    return { success: true };
  }

  // ---------- Payments ----------

  async listPayments(circleId: string, employeeId: string | undefined, year: number) {
    const start = new Date(Date.UTC(year, 0, 1));
    const end = new Date(Date.UTC(year + 1, 0, 1));

    const payments = await this.prisma.domesticPayment.findMany({
      where: {
        groupId: circleId,
        ...(employeeId ? { employeeId } : {}),
        date: { gte: start, lt: end },
      },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      include: { fundingSource: { select: { name: true } } },
    });

    return {
      payments: payments.map((p) => ({
        id: p.id,
        employeeId: p.employeeId,
        date: p.date,
        amount: Number(p.amount),
        fundingSourceId: p.fundingSourceId,
        fundingSourceName: p.fundingSource?.name ?? null,
        note: p.note,
        createdAt: p.createdAt,
      })),
    };
  }

  async createPayment(circleId: string, dto: CreatePaymentDto) {
    await this.assertEmployee(circleId, dto.employeeId);
    if (dto.fundingSourceId != null) {
      await this.assertFundingSource(circleId, dto.fundingSourceId);
    }

    return this.prisma.domesticPayment.create({
      data: {
        groupId: circleId,
        employeeId: dto.employeeId,
        date: new Date(dto.date),
        amount: dto.amount,
        fundingSourceId: dto.fundingSourceId ?? null,
        note: dto.note ?? null,
      },
    });
  }

  async updatePayment(circleId: string, paymentId: string, dto: UpdatePaymentDto) {
    const payment = await this.prisma.domesticPayment.findUnique({
      where: { id: paymentId },
    });
    if (!payment || payment.groupId !== circleId) {
      throw new NotFoundException({
        errorCode: 'PAYMENT_NOT_FOUND',
        message: 'Payment not found',
      });
    }

    const data: {
      date?: Date;
      amount?: number;
      fundingSourceId?: string | null;
      note?: string | null;
    } = {};
    if (dto.date !== undefined) data.date = new Date(dto.date);
    if (dto.amount !== undefined) data.amount = dto.amount;
    if (dto.fundingSourceId !== undefined) {
      if (dto.fundingSourceId != null) {
        await this.assertFundingSource(circleId, dto.fundingSourceId);
      }
      data.fundingSourceId = dto.fundingSourceId ?? null;
    }
    if (dto.note !== undefined) data.note = dto.note;

    return this.prisma.domesticPayment.update({ where: { id: paymentId }, data });
  }

  async deletePayment(circleId: string, paymentId: string) {
    const payment = await this.prisma.domesticPayment.findUnique({
      where: { id: paymentId },
    });
    if (!payment || payment.groupId !== circleId) {
      throw new NotFoundException({
        errorCode: 'PAYMENT_NOT_FOUND',
        message: 'Payment not found',
      });
    }
    await this.prisma.domesticPayment.delete({ where: { id: paymentId } });
    return { success: true };
  }

  // ---------- Report ----------

  async getReport(circleId: string, year: number) {
    const start = new Date(Date.UTC(year, 0, 1));
    const end = new Date(Date.UTC(year + 1, 0, 1));

    const [employees, workLogs, payments] = await Promise.all([
      this.prisma.domesticEmployee.findMany({
        where: { groupId: circleId },
        orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      }),
      this.prisma.domesticWorkLog.findMany({
        where: { groupId: circleId, date: { gte: start, lt: end } },
      }),
      this.prisma.domesticPayment.findMany({
        where: { groupId: circleId, date: { gte: start, lt: end } },
      }),
    ]);

    const hoursMap = new Map<string, number[]>(); // employeeId -> 12 slots
    const paidMap = new Map<string, number[]>();
    const slot = (map: Map<string, number[]>, id: string) => {
      let arr = map.get(id);
      if (!arr) {
        arr = Array.from({ length: 12 }, () => 0);
        map.set(id, arr);
      }
      return arr;
    };

    for (const log of workLogs) {
      const month = log.date.getUTCMonth();
      slot(hoursMap, log.employeeId)[month] += Number(log.hours);
    }
    for (const p of payments) {
      const month = p.date.getUTCMonth();
      slot(paidMap, p.employeeId)[month] += Number(p.amount);
    }

    const round2 = (n: number) => Math.round(n * 100) / 100;

    const employeeReports = employees.map((e) => {
      const rate = Number(e.hourlyRate);
      const hours = hoursMap.get(e.id) ?? Array.from({ length: 12 }, () => 0);
      const paid = paidMap.get(e.id) ?? Array.from({ length: 12 }, () => 0);

      const months = hours.map((h, i) => {
        const gross = h * rate;
        const seniority = gross * SENIORITY_RATE;
        return {
          month: i + 1,
          hours: round2(h),
          gross: round2(gross),
          seniority: round2(seniority),
          paid: round2(paid[i]),
        };
      });

      const totals = months.reduce(
        (acc, m) => ({
          hours: acc.hours + m.hours,
          gross: acc.gross + m.gross,
          seniority: acc.seniority + m.seniority,
          paid: acc.paid + m.paid,
        }),
        { hours: 0, gross: 0, seniority: 0, paid: 0 },
      );

      return {
        id: e.id,
        name: e.name,
        hourlyRate: rate,
        isActive: e.isActive,
        months,
        totals: {
          hours: round2(totals.hours),
          gross: round2(totals.gross),
          seniority: round2(totals.seniority),
          paid: round2(totals.paid),
          balance: round2(totals.gross + totals.seniority - totals.paid),
        },
      };
    });

    return { year, employees: employeeReports };
  }
}
