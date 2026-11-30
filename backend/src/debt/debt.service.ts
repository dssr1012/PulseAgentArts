import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { UpdateDebtDto } from './dto/debt.dto';

@Injectable()
export class DebtService {
  constructor(private prisma: PrismaService) {}

  async listDebts(circleId: string) {
    const recurrings = await this.prisma.recurringTransaction.findMany({
      where: { groupId: circleId, totalInstallments: { not: null } },
      orderBy: [{ isActive: 'desc' }, { nextExecutionDate: 'asc' }],
      include: {
        card: { select: { id: true, bankName: true, lastFourDigits: true } },
      },
    });

    const debts = recurrings.map((r) => {
      const total = r.totalInstallments ?? 0;
      const current = r.currentInstallment ?? 0;
      const remaining = Math.max(total - current, 0);
      const installmentAmount = Number(r.amount);
      const installmentInterest =
        r.installmentInterest != null ? Number(r.installmentInterest) : null;
      return {
        id: r.id,
        title: r.description,
        installmentAmount,
        installmentInterest,
        totalInstallments: total,
        currentInstallment: current,
        remaining,
        remainingDebt: remaining * installmentAmount,
        remainingInterest: installmentInterest != null ? remaining * installmentInterest : null,
        canPrepay: r.canPrepay,
        isActive: r.isActive,
        nextExecutionDate: r.nextExecutionDate,
        card: r.card,
      };
    });

    const active = debts.filter((d) => d.isActive && d.remaining > 0);

    return {
      debts,
      totals: {
        activeCount: active.length,
        monthlyCommitment: active.reduce(
          (s, d) => s + d.installmentAmount + (d.installmentInterest ?? 0),
          0,
        ),
        remainingDebt: active.reduce((s, d) => s + d.remainingDebt, 0),
        remainingInterest: active.reduce((s, d) => s + (d.remainingInterest ?? 0), 0),
      },
    };
  }

  async updateDebt(circleId: string, debtId: string, dto: UpdateDebtDto) {
    const recurring = await this.prisma.recurringTransaction.findUnique({
      where: { id: debtId },
    });

    if (!recurring || recurring.groupId !== circleId || recurring.totalInstallments == null) {
      throw new NotFoundException({
        errorCode: 'DEBT_NOT_FOUND',
        message: 'Installment plan not found',
      });
    }

    const data: {
      installmentInterest?: number | null;
      canPrepay?: boolean | null;
    } = {};
    if (dto.installmentInterest !== undefined) {
      data.installmentInterest = dto.installmentInterest;
    }
    if (dto.canPrepay !== undefined) {
      data.canPrepay = dto.canPrepay;
    }

    return this.prisma.recurringTransaction.update({
      where: { id: debtId },
      data,
    });
  }
}
