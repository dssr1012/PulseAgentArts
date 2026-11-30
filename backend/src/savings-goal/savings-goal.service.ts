import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import {
  CreateSavingsGoalDto,
  UpdateSavingsGoalDto,
  CreateSavingsGoalMovementDto,
} from './dto/savings-goal.dto';

@Injectable()
export class SavingsGoalService {
  constructor(private prisma: PrismaService) {}

  private async assertGoal(circleId: string, goalId: string) {
    const goal = await this.prisma.savingsGoal.findUnique({ where: { id: goalId } });
    if (!goal || goal.groupId !== circleId) {
      throw new NotFoundException({
        errorCode: 'SAVINGS_GOAL_NOT_FOUND',
        message: 'Savings goal not found',
      });
    }
    return goal;
  }

  async listGoals(circleId: string) {
    const goals = await this.prisma.savingsGoal.findMany({
      where: { groupId: circleId },
      orderBy: { createdAt: 'asc' },
      include: {
        _count: { select: { movements: true } },
        movements: { orderBy: { date: 'desc' }, take: 1, select: { date: true } },
      },
    });

    const balances = await this.prisma.savingsGoalMovement.groupBy({
      by: ['goalId'],
      where: { groupId: circleId },
      _sum: { amount: true },
    });
    const balanceMap = new Map(balances.map((b) => [b.goalId, Number(b._sum.amount ?? 0)]));

    return {
      goals: goals.map((g) => ({
        id: g.id,
        name: g.name,
        targetAmount: g.targetAmount != null ? Number(g.targetAmount) : null,
        targetDate: g.targetDate,
        isArchived: g.isArchived,
        balance: balanceMap.get(g.id) ?? 0,
        movementCount: g._count.movements,
        lastMovementDate: g.movements[0]?.date ?? null,
        createdAt: g.createdAt,
      })),
    };
  }

  async createGoal(circleId: string, dto: CreateSavingsGoalDto) {
    return this.prisma.savingsGoal.create({
      data: {
        groupId: circleId,
        name: dto.name,
        targetAmount: dto.targetAmount ?? null,
        targetDate: dto.targetDate ? new Date(dto.targetDate) : null,
      },
    });
  }

  async updateGoal(circleId: string, goalId: string, dto: UpdateSavingsGoalDto) {
    await this.assertGoal(circleId, goalId);

    const data: {
      name?: string;
      targetAmount?: number | null;
      targetDate?: Date | null;
      isArchived?: boolean;
    } = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.targetAmount !== undefined) data.targetAmount = dto.targetAmount;
    if (dto.targetDate !== undefined) data.targetDate = dto.targetDate ? new Date(dto.targetDate) : null;
    if (dto.isArchived !== undefined) data.isArchived = dto.isArchived;

    return this.prisma.savingsGoal.update({ where: { id: goalId }, data });
  }

  async deleteGoal(circleId: string, goalId: string) {
    await this.assertGoal(circleId, goalId);
    await this.prisma.savingsGoal.delete({ where: { id: goalId } });
    return { success: true };
  }

  async listMovements(circleId: string, goalId: string) {
    await this.assertGoal(circleId, goalId);
    const movements = await this.prisma.savingsGoalMovement.findMany({
      where: { goalId },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    });
    return {
      movements: movements.map((m) => ({
        id: m.id,
        goalId: m.goalId,
        date: m.date,
        amount: Number(m.amount),
        description: m.description,
        createdAt: m.createdAt,
      })),
    };
  }

  async addMovement(circleId: string, goalId: string, dto: CreateSavingsGoalMovementDto) {
    await this.assertGoal(circleId, goalId);
    return this.prisma.savingsGoalMovement.create({
      data: {
        goalId,
        groupId: circleId,
        date: new Date(dto.date),
        amount: dto.amount,
        description: dto.description ?? null,
      },
    });
  }

  async deleteMovement(circleId: string, goalId: string, movementId: string) {
    await this.assertGoal(circleId, goalId);
    const movement = await this.prisma.savingsGoalMovement.findUnique({ where: { id: movementId } });
    if (!movement || movement.goalId !== goalId) {
      throw new NotFoundException({
        errorCode: 'SAVINGS_MOVEMENT_NOT_FOUND',
        message: 'Savings movement not found',
      });
    }
    await this.prisma.savingsGoalMovement.delete({ where: { id: movementId } });
    return { success: true };
  }
}
