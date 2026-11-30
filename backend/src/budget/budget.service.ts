import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { CreateBudgetDto, SetBudgetFundingSourceDto } from './dto/budget.dto';

@Injectable()
export class BudgetService {
  constructor(private prisma: PrismaService) {}

  async listBudgets(circleId: string, year: number) {
    return this.prisma.budget.findMany({
      where: { groupId: circleId, year },
      orderBy: [{ categoryId: 'asc' }, { month: 'asc' }],
    });
  }

  async upsertBudget(circleId: string, dto: CreateBudgetDto) {
    const category = await this.prisma.category.findUnique({
      where: { id: dto.categoryId },
    });

    if (!category || category.groupId !== circleId) {
      throw new NotFoundException({
        errorCode: 'CATEGORY_NOT_FOUND',
        message: 'Category not found',
      });
    }

    return this.prisma.budget.upsert({
      where: {
        categoryId_year_month: {
          categoryId: dto.categoryId,
          year: dto.year,
          month: dto.month,
        },
      },
      create: {
        groupId: circleId,
        categoryId: dto.categoryId,
        year: dto.year,
        month: dto.month,
        plannedAmount: dto.plannedAmount,
        estimatedAmount: dto.estimatedAmount ?? null,
        dueDay: dto.dueDay ?? null,
      },
      update: {
        plannedAmount: dto.plannedAmount,
        ...(dto.estimatedAmount !== undefined && {
          estimatedAmount: dto.estimatedAmount,
        }),
        ...(dto.dueDay !== undefined && { dueDay: dto.dueDay }),
      },
    });
  }

  async deleteBudget(budgetId: string, circleId: string) {
    const budget = await this.prisma.budget.findUnique({
      where: { id: budgetId },
    });

    if (!budget || budget.groupId !== circleId) {
      throw new NotFoundException({
        errorCode: 'BUDGET_NOT_FOUND',
        message: 'Budget not found',
      });
    }

    await this.prisma.budget.delete({ where: { id: budgetId } });
    return { success: true };
  }

  async setFundingSource(circleId: string, dto: SetBudgetFundingSourceDto) {
    const category = await this.prisma.category.findUnique({
      where: { id: dto.categoryId },
    });
    if (!category || category.groupId !== circleId) {
      throw new NotFoundException({
        errorCode: 'CATEGORY_NOT_FOUND',
        message: 'Category not found',
      });
    }

    if (dto.fundingSourceId != null) {
      const source = await this.prisma.fundingSource.findUnique({
        where: { id: dto.fundingSourceId },
      });
      if (!source || source.groupId !== circleId) {
        throw new NotFoundException({
          errorCode: 'FUNDING_SOURCE_NOT_FOUND',
          message: 'Funding source not found',
        });
      }
    }

    const result = await this.prisma.budget.updateMany({
      where: { groupId: circleId, categoryId: dto.categoryId, year: dto.year },
      data: { fundingSourceId: dto.fundingSourceId ?? null },
    });

    return { success: true, updated: result.count };
  }

  async getReport(circleId: string, year: number) {
    const start = new Date(Date.UTC(year, 0, 1));
    const end = new Date(Date.UTC(year + 1, 0, 1));

    const [categories, budgets, expenseRows, incomeRows, fundingSources] = await Promise.all([
      this.prisma.category.findMany({
        where: { groupId: circleId },
        orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
      }),
      this.prisma.budget.findMany({ where: { groupId: circleId, year } }),
      this.prisma.$queryRaw<
        Array<{ category_id: string; month: number; total: string | number }>
      >`
        SELECT category_id, EXTRACT(MONTH FROM transaction_date)::int AS month, SUM(amount) AS total
        FROM transactions
        WHERE group_id = ${circleId} AND type = 'expense'
          AND transaction_date >= ${start} AND transaction_date < ${end}
        GROUP BY category_id, 2
      `,
      this.prisma.$queryRaw<Array<{ month: number; total: string | number }>>`
        SELECT EXTRACT(MONTH FROM transaction_date)::int AS month, SUM(amount) AS total
        FROM transactions
        WHERE group_id = ${circleId} AND type = 'income'
          AND transaction_date >= ${start} AND transaction_date < ${end}
        GROUP BY 1
      `,
      this.prisma.fundingSource.findMany({ where: { groupId: circleId } }),
    ]);

    const budgetMap = new Map(
      budgets.map((b) => [`${b.categoryId}-${b.month}`, b]),
    );
    const sourceNameMap = new Map(
      fundingSources.map((s) => [s.id, s.name]),
    );
    const realMap = new Map(
      expenseRows.map((r) => [`${r.category_id}-${r.month}`, Number(r.total)]),
    );
    const incomeByMonth = new Map(
      incomeRows.map((r) => [Number(r.month), Number(r.total)]),
    );

    const categoryReports = categories
      .map((cat) => {
        const months = Array.from({ length: 12 }, (_, i) => {
          const month = i + 1;
          const budget = budgetMap.get(`${cat.id}-${month}`);
          const planned = budget ? Number(budget.plannedAmount) : 0;
          const estimated =
            budget && budget.estimatedAmount != null
              ? Number(budget.estimatedAmount)
              : null;
          const dueDay = budget?.dueDay ?? null;
          const real = realMap.get(`${cat.id}-${month}`) ?? 0;
          return {
            month,
            planned,
            estimated,
            dueDay,
            real,
            variance: planned - real,
          };
        });
        const annualPlanned = months.reduce((s, m) => s + m.planned, 0);
        const annualReal = months.reduce((s, m) => s + m.real, 0);
        let fundingSourceId: string | null = null;
        for (let m = 12; m >= 1; m--) {
          const b = budgetMap.get(`${cat.id}-${m}`);
          if (b?.fundingSourceId) {
            fundingSourceId = b.fundingSourceId;
            break;
          }
        }
        return {
          categoryId: cat.id,
          name: cat.name,
          icon: cat.icon,
          fundingSourceId,
          fundingSourceName: fundingSourceId
            ? sourceNameMap.get(fundingSourceId) ?? null
            : null,
          months,
          annualPlanned,
          annualReal,
          annualVariance: annualPlanned - annualReal,
        };
      })
      .filter(
        (c) =>
          c.annualPlanned > 0 ||
          c.annualReal > 0 ||
          c.months.some((m) => m.planned > 0 || m.real > 0),
      );

    let cumulative = 0;
    const totalMonths = Array.from({ length: 12 }, (_, i) => {
      const month = i + 1;
      const planned = categoryReports.reduce(
        (s, c) => s + (c.months[i]?.planned ?? 0),
        0,
      );
      const real = categoryReports.reduce(
        (s, c) => s + (c.months[i]?.real ?? 0),
        0,
      );
      const income = incomeByMonth.get(month) ?? 0;
      cumulative += planned - real;
      return { month, planned, real, income, cumulativeVariance: cumulative };
    });

    return {
      year,
      categories: categoryReports,
      totals: {
        months: totalMonths,
        annualPlanned: totalMonths.reduce((s, m) => s + m.planned, 0),
        annualReal: totalMonths.reduce((s, m) => s + m.real, 0),
        annualIncome: totalMonths.reduce((s, m) => s + m.income, 0),
      },
    };
  }
}
