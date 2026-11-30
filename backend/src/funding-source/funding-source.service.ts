import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import {
  CreateFundingSourceDto,
  UpdateFundingSourceDto,
} from './dto/funding-source.dto';

@Injectable()
export class FundingSourceService {
  constructor(private prisma: PrismaService) {}

  private async assertSource(circleId: string, sourceId: string) {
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

  async listSources(circleId: string, year: number) {
    const start = new Date(Date.UTC(year, 0, 1));
    const end = new Date(Date.UTC(year + 1, 0, 1));

    const sources = await this.prisma.fundingSource.findMany({
      where: { groupId: circleId },
      orderBy: [{ isArchived: 'asc' }, { kind: 'asc' }, { name: 'asc' }],
    });

    const [budgetRows, paymentRows] = await Promise.all([
      this.prisma.budget.groupBy({
        by: ['fundingSourceId'],
        where: { groupId: circleId, year, fundingSourceId: { not: null } },
        _sum: { plannedAmount: true },
        _count: { _all: true },
      }),
      this.prisma.domesticPayment.groupBy({
        by: ['fundingSourceId'],
        where: {
          groupId: circleId,
          fundingSourceId: { not: null },
          date: { gte: start, lt: end },
        },
        _sum: { amount: true },
        _count: { _all: true },
      }),
    ]);

    const budgetMap = new Map(budgetRows.map((r) => [r.fundingSourceId!, r]));
    const paymentMap = new Map(paymentRows.map((r) => [r.fundingSourceId!, r]));

    return {
      year,
      sources: sources.map((s) => {
        const b = budgetMap.get(s.id);
        const p = paymentMap.get(s.id);
        return {
          id: s.id,
          name: s.name,
          kind: s.kind,
          isArchived: s.isArchived,
          plannedIncome: Number(b?._sum.plannedAmount ?? 0),
          budgetCount: b?._count._all ?? 0,
          payrollPaid: Number(p?._sum.amount ?? 0),
          paymentCount: p?._count._all ?? 0,
          createdAt: s.createdAt,
        };
      }),
    };
  }

  async createSource(circleId: string, dto: CreateFundingSourceDto) {
    return this.prisma.fundingSource.create({
      data: {
        groupId: circleId,
        name: dto.name,
        kind: (dto.kind as any) ?? 'person',
      },
    });
  }

  async updateSource(circleId: string, sourceId: string, dto: UpdateFundingSourceDto) {
    await this.assertSource(circleId, sourceId);

    const data: { name?: string; kind?: any; isArchived?: boolean } = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.kind !== undefined) data.kind = dto.kind;
    if (dto.isArchived !== undefined) data.isArchived = dto.isArchived;

    return this.prisma.fundingSource.update({ where: { id: sourceId }, data });
  }

  async deleteSource(circleId: string, sourceId: string) {
    await this.assertSource(circleId, sourceId);
    await this.prisma.fundingSource.delete({ where: { id: sourceId } });
    return { success: true };
  }
}
