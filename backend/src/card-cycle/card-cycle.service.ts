import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { UpsertCardCyclePlanDto } from './dto/card-cycle.dto';

@Injectable()
export class CardCycleService {
  constructor(private prisma: PrismaService) {}

  async getCycle(circleId: string, year: number) {
    const start = new Date(Date.UTC(year, 0, 1));
    const end = new Date(Date.UTC(year + 1, 0, 1));

    const cards = await this.prisma.creditCard.findMany({
      where: { groupId: circleId, cardMode: 'credit' },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        bankName: true,
        cardType: true,
        lastFourDigits: true,
        tag: true,
        creditLimit: true,
        financingRate: true,
        closingDay: true,
        dueDay: true,
      },
    });
    const cardIdSet = new Set(cards.map((c) => c.id));

    const [plans, expenseRows, paymentRows, statements, prevExpenses, prevPayments, prevPlans] =
      await Promise.all([
        this.prisma.cardCyclePlan.findMany({ where: { groupId: circleId, year } }),
        this.prisma.$queryRaw<
          Array<{ card_id: string; month: number; total: string | number }>
        >`
          SELECT card_id, EXTRACT(MONTH FROM transaction_date)::int AS month, SUM(amount) AS total
          FROM transactions
          WHERE group_id = ${circleId} AND card_id IS NOT NULL AND type = 'expense'
            AND transaction_date >= ${start} AND transaction_date < ${end}
          GROUP BY card_id, 2
        `,
        this.prisma.$queryRaw<
          Array<{ card_id: string; month: number; total: string | number }>
        >`
          SELECT card_id, EXTRACT(MONTH FROM payment_date)::int AS month, SUM(amount) AS total
          FROM card_payments
          WHERE group_id = ${circleId}
            AND payment_date >= ${start} AND payment_date < ${end}
          GROUP BY card_id, 2
        `,
        this.prisma.cardStatement.findMany({
          where: { card: { groupId: circleId }, closeDate: { gte: start, lt: end } },
          orderBy: { closeDate: 'asc' },
        }),
        this.prisma.transaction.groupBy({
          by: ['cardId'],
          where: {
            groupId: circleId,
            cardId: { not: null },
            type: 'expense',
            transactionDate: { lt: start },
          },
          _sum: { amount: true },
        }),
        this.prisma.cardPayment.groupBy({
          by: ['cardId'],
          where: { groupId: circleId, paymentDate: { lt: start } },
          _sum: { amount: true },
        }),
        this.prisma.cardCyclePlan.findMany({
          where: { groupId: circleId, year: { lt: year } },
          select: { cardId: true, interest: true },
        }),
      ]);

    const planMap = new Map(
      plans.map((p) => [`${p.cardId}-${p.month}`, p]),
    );
    const consumeMap = new Map(
      expenseRows
        .filter((r) => cardIdSet.has(r.card_id))
        .map((r) => [`${r.card_id}-${r.month}`, Number(r.total)]),
    );
    const payMap = new Map(
      paymentRows
        .filter((r) => cardIdSet.has(r.card_id))
        .map((r) => [`${r.card_id}-${r.month}`, Number(r.total)]),
    );
    const statementMap = new Map<string, {
      minPayment: number;
      closeDate: Date;
      dueDate: Date;
    }>();
    for (const s of statements) {
      if (!cardIdSet.has(s.cardId)) continue;
      const month = s.closeDate.getUTCMonth() + 1;
      statementMap.set(`${s.cardId}-${month}`, {
        minPayment: Number(s.minPayment),
        closeDate: s.closeDate,
        dueDate: s.dueDate,
      });
    }

    const openingMap = new Map<string, number>();
    for (const card of cards) openingMap.set(card.id, 0);
    for (const row of prevExpenses) {
      if (row.cardId && cardIdSet.has(row.cardId)) {
        openingMap.set(row.cardId, (openingMap.get(row.cardId) ?? 0) + Number(row._sum.amount ?? 0));
      }
    }
    for (const row of prevPayments) {
      if (row.cardId && cardIdSet.has(row.cardId)) {
        openingMap.set(row.cardId, (openingMap.get(row.cardId) ?? 0) - Number(row._sum.amount ?? 0));
      }
    }
    for (const p of prevPlans) {
      if (cardIdSet.has(p.cardId) && p.interest != null) {
        openingMap.set(p.cardId, (openingMap.get(p.cardId) ?? 0) + Number(p.interest));
      }
    }

    const now = new Date();
    const currentYear = now.getUTCFullYear();
    const currentMonth = now.getUTCMonth() + 1;

    return {
      year,
      cards: cards.map((card) => {
        const rate = card.financingRate != null ? Number(card.financingRate) : null;
        const openingBalance = openingMap.get(card.id) ?? 0;
        let balance = openingBalance;
        let projectedBalance = openingBalance;
        const months = Array.from({ length: 12 }, (_, i) => {
          const month = i + 1;
          const key = `${card.id}-${month}`;
          const plan = planMap.get(key);
          const consumption = consumeMap.get(key) ?? 0;
          const realPayment = payMap.get(key) ?? 0;
          const manualInterest = plan?.interest != null ? Number(plan.interest) : null;
          const plannedPayment = plan?.plannedPayment != null ? Number(plan.plannedPayment) : null;
          const statement = statementMap.get(key);

          // Actual = months up to the current month of the current year.
          const isActual = year < currentYear || (year === currentYear && month <= currentMonth);

          // Auto interest = annual TNA / 12 on the balance carried into the month.
          // A manual (statement) interest always wins; auto only fills empty months.
          const carried = balance;
          const autoInterest =
            manualInterest === null && rate != null && rate > 0 && carried > 0
              ? Math.round(((carried * (rate / 100)) / 12) * 100) / 100
              : null;
          const effectiveInterest = manualInterest !== null ? manualInterest : autoInterest;
          const interestSource =
            manualInterest !== null ? 'manual' : autoInterest !== null ? 'auto' : null;

          balance = carried + consumption + (effectiveInterest ?? 0) - realPayment;

          // Projected balance uses the same math, but future months use the
          // PLANNED payment instead of the (zero) real payment.
          const projectedPayment = isActual ? realPayment : plannedPayment ?? 0;
          projectedBalance =
            projectedBalance + consumption + (effectiveInterest ?? 0) - projectedPayment;

          return {
            month,
            consumption,
            interest: effectiveInterest,
            manualInterest,
            autoInterest,
            interestSource,
            minPayment: statement?.minPayment ?? null,
            statementCloseDate: statement?.closeDate ?? null,
            statementDueDate: statement?.dueDate ?? null,
            plannedPayment,
            realPayment,
            balance,
            projectedBalance,
            isActual,
          };
        });
        return {
          card,
          openingBalance,
          months,
          totals: {
            consumption: months.reduce((s, m) => s + m.consumption, 0),
            interest: months.reduce((s, m) => s + (m.interest ?? 0), 0),
            plannedPayment: months.reduce((s, m) => s + (m.plannedPayment ?? 0), 0),
            realPayment: months.reduce((s, m) => s + m.realPayment, 0),
            endBalance: balance,
            endProjectedBalance: projectedBalance,
          },
        };
      }),
    };
  }

  async upsertPlan(circleId: string, dto: UpsertCardCyclePlanDto) {
    const card = await this.prisma.creditCard.findUnique({
      where: { id: dto.cardId },
    });

    if (!card || card.groupId !== circleId) {
      throw new NotFoundException({
        errorCode: 'CARD_NOT_FOUND',
        message: 'Credit card not found',
      });
    }

    const existing = await this.prisma.cardCyclePlan.findUnique({
      where: {
        cardId_year_month: {
          cardId: dto.cardId,
          year: dto.year,
          month: dto.month,
        },
      },
    });

    const plannedPayment =
      dto.plannedPayment !== undefined
        ? dto.plannedPayment
        : existing?.plannedPayment != null
          ? Number(existing.plannedPayment)
          : null;
    const interest =
      dto.interest !== undefined ? dto.interest : existing?.interest != null ? Number(existing.interest) : null;

    if (plannedPayment === null && interest === null) {
      if (existing) {
        await this.prisma.cardCyclePlan.delete({ where: { id: existing.id } });
      }
      return null;
    }

    return this.prisma.cardCyclePlan.upsert({
      where: {
        cardId_year_month: {
          cardId: dto.cardId,
          year: dto.year,
          month: dto.month,
        },
      },
      create: {
        groupId: circleId,
        cardId: dto.cardId,
        year: dto.year,
        month: dto.month,
        plannedPayment,
        interest,
      },
      update: { plannedPayment, interest },
    });
  }

  async deletePlan(planId: string, circleId: string) {
    const plan = await this.prisma.cardCyclePlan.findUnique({
      where: { id: planId },
    });

    if (!plan || plan.groupId !== circleId) {
      throw new NotFoundException({
        errorCode: 'CARD_CYCLE_PLAN_NOT_FOUND',
        message: 'Card cycle plan not found',
      });
    }

    await this.prisma.cardCyclePlan.delete({ where: { id: planId } });
    return { success: true };
  }
}
