import { Injectable, NotFoundException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../common/prisma.service';
import { AssociateDto, IrregularQueryDto, ResolveDuplicateDto } from './dto/anomaly.dto';

const DUPLICATE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const DUPLICATE_AMOUNT_TOLERANCE = 0.01;
const DUPLICATE_TEXT_SIMILARITY = 0.8;

@Injectable()
export class AnomalyService {
  private readonly logger = new Logger(AnomalyService.name);

  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
  ) {}

  /**
   * Background job: Run anomaly detection for all circles with confirmed
   * statements or manual expenses. Circles without confirmed statements only
   * run possible-duplicate detection, so they don't get orphaned alerts.
   */
  @Cron('0 */6 * * *') // Every 6 hours
  async runAnomalyDetection() {
    this.logger.log('Running anomaly detection...');

    const [statementCircles, manualCircles] = await Promise.all([
      this.prisma.familyGroup.findMany({
        where: {
          creditCards: {
            some: {
              statements: {
                some: { isConfirmed: true },
              },
            },
          },
        },
        select: { id: true },
      }),
      this.prisma.familyGroup.findMany({
        where: {
          transactions: {
            some: {
              type: 'expense',
              source: 'manual',
              confirmationStatus: 'confirmed',
            },
          },
        },
        select: { id: true },
      }),
    ]);

    const statementCircleIds = new Set(statementCircles.map((circle) => circle.id));
    const circleIds = new Set([
      ...statementCircleIds,
      ...manualCircles.map((circle) => circle.id),
    ]);

    for (const circleId of circleIds) {
      if (statementCircleIds.has(circleId)) {
        await this.detectAnomaliesForCircle(circleId);
      } else {
        await this.detectPossibleDuplicatesForCircle(circleId);
      }
    }

    this.logger.log('Anomaly detection completed');
  }

  /**
   * Run only possible-duplicate detection for a circle (used for circles
   * without confirmed credit card statements).
   */
  async detectPossibleDuplicatesForCircle(circleId: string) {
    const manualExpenses = await this.prisma.transaction.findMany({
      where: {
        groupId: circleId,
        type: 'expense',
        source: 'manual',
        confirmationStatus: 'confirmed',
      },
      include: {
        matchedStatementItems: { select: { id: true } },
      },
    });

    await this.detectPossibleDuplicates(circleId, manualExpenses);
  }

  /**
   * Trigger anomaly detection for a specific circle (e.g., after statement confirmation)
   */
  async detectAnomaliesForCircle(circleId: string) {
    const orphanThresholdDays = this.config.get<number>('ANOMALY_ORPHAN_THRESHOLD_DAYS', 30);
    const orphanThresholdDate = new Date(
      Date.now() - orphanThresholdDays * 24 * 60 * 60 * 1000,
    );

    // Get confirmed statement items for this circle
    const statementItems = await this.prisma.statementItem.findMany({
      where: {
        statement: {
          card: { groupId: circleId },
          isConfirmed: true,
        },
      },
    });

    // Get manual expenses for this circle
    const manualExpenses = await this.prisma.transaction.findMany({
      where: {
        groupId: circleId,
        type: 'expense',
        source: 'manual',
        confirmationStatus: 'confirmed',
      },
      include: {
        matchedStatementItems: { select: { id: true } },
      },
    });

    // Rule 1: Amount discrepancy detection
    for (const expense of manualExpenses) {
      for (const stmtItem of statementItems) {
        // Same merchant and same date
        if (
          expense.merchantName &&
          expense.merchantName.toLowerCase() === stmtItem.description.toLowerCase() &&
          Math.abs(expense.transactionDate.getTime() - stmtItem.date.getTime()) <
            24 * 60 * 60 * 1000
        ) {
          // Different amounts
          if (Math.abs(Number(expense.amount) - Number(stmtItem.amount)) > 0.01) {
            // Check if alert already exists
            const existingAlert = await this.prisma.anomalyAlert.findFirst({
              where: {
                transactionId: expense.id,
                statementItemId: stmtItem.id,
                status: 'open',
              },
            });

            if (!existingAlert) {
              await this.prisma.anomalyAlert.create({
                data: {
                  groupId: circleId,
                  transactionId: expense.id,
                  statementItemId: stmtItem.id,
                  alertType: 'amount_discrepancy',
                  severity: 'alert',
                  status: 'open',
                },
              });
            }
          }
        }
      }
    }

    // Rule 2: Possible duplicates between manual expenses
    await this.detectPossibleDuplicates(circleId, manualExpenses);

    // Rule 3: Orphaned duplicate detection
    for (const expense of manualExpenses) {
      // Only check expenses older than threshold
      if (expense.transactionDate > orphanThresholdDate) continue;

      // Check if already has an alert
      const existingAlert = await this.prisma.anomalyAlert.findFirst({
        where: {
          transactionId: expense.id,
          status: 'open',
        },
      });

      if (existingAlert) continue;

      // Check if there's any matching statement item
      const hasMatch = statementItems.some(
        (item) =>
          expense.merchantName &&
          expense.merchantName.toLowerCase() === item.description.toLowerCase() &&
          Math.abs(expense.transactionDate.getTime() - item.date.getTime()) <
            7 * 24 * 60 * 60 * 1000, // Within 7 days
      );

      if (!hasMatch) {
        await this.prisma.anomalyAlert.create({
          data: {
            groupId: circleId,
            transactionId: expense.id,
            alertType: 'orphaned_duplicate',
            severity: 'critical',
            status: 'open',
          },
        });
      }
    }
  }

  /**
   * Check a newly created manual expense against nearby expenses in the same
   * circle and create possible_duplicate alerts for likely pairs.
   */
  async detectPossibleDuplicatesForTransaction(circleId: string, transactionId: string) {
    const transaction = await this.prisma.transaction.findFirst({
      where: {
        id: transactionId,
        groupId: circleId,
        type: 'expense',
        source: 'manual',
        confirmationStatus: 'confirmed',
      },
      include: {
        matchedStatementItems: { select: { id: true } },
      },
    });

    if (!transaction || transaction.recurringTransactionId) return;

    const date = new Date(transaction.transactionDate).getTime();
    if (!Number.isFinite(date)) return;
    const amount = Number(transaction.amount);
    if (!Number.isFinite(amount)) return;

    const candidates = await this.prisma.transaction.findMany({
      where: {
        groupId: circleId,
        id: { not: transaction.id },
        type: 'expense',
        source: 'manual',
        confirmationStatus: 'confirmed',
        currency: transaction.currency,
        amount: {
          gte: amount - DUPLICATE_AMOUNT_TOLERANCE,
          lte: amount + DUPLICATE_AMOUNT_TOLERANCE,
        },
        transactionDate: {
          gte: new Date(date - DUPLICATE_WINDOW_MS),
          lte: new Date(date + DUPLICATE_WINDOW_MS),
        },
      },
      include: {
        matchedStatementItems: { select: { id: true } },
      },
    });

    for (const candidate of candidates) {
      if (!this.arePossibleDuplicates(transaction, candidate)) continue;
      await this.createPossibleDuplicateAlert(circleId, transaction, candidate);
    }
  }

  private async detectPossibleDuplicates(circleId: string, manualExpenses: any[]) {
    for (let i = 0; i < manualExpenses.length; i += 1) {
      for (let j = i + 1; j < manualExpenses.length; j += 1) {
        const first = manualExpenses[i];
        const second = manualExpenses[j];
        if (!this.arePossibleDuplicates(first, second)) continue;
        await this.createPossibleDuplicateAlert(circleId, first, second);
      }
    }
  }

  private arePossibleDuplicates(first: any, second: any): boolean {
    if (!first?.id || !second?.id || first.id === second.id) return false;
    if (first.type !== 'expense' || second.type !== 'expense') return false;
    if (first.currency !== second.currency) return false;
    if (first.recurringTransactionId || second.recurringTransactionId) return false;

    const firstAmount = Number(first.amount);
    const secondAmount = Number(second.amount);
    if (!Number.isFinite(firstAmount) || !Number.isFinite(secondAmount)) return false;
    if (Math.abs(firstAmount - secondAmount) > DUPLICATE_AMOUNT_TOLERANCE) return false;

    const firstDate = new Date(first.transactionDate).getTime();
    const secondDate = new Date(second.transactionDate).getTime();
    if (!Number.isFinite(firstDate) || !Number.isFinite(secondDate)) return false;
    if (Math.abs(firstDate - secondDate) > DUPLICATE_WINDOW_MS) return false;

    if (this.shareStatementItem(first, second)) return false;

    return this.areTextsSimilar(this.duplicateText(first), this.duplicateText(second));
  }

  private shareStatementItem(first: any, second: any): boolean {
    const firstItems = Array.isArray(first.matchedStatementItems)
      ? first.matchedStatementItems
      : [];
    const secondItems = Array.isArray(second.matchedStatementItems)
      ? second.matchedStatementItems
      : [];
    if (firstItems.length === 0 || secondItems.length === 0) return false;

    const firstIds = new Set(firstItems.map((item: any) => item.id));
    return secondItems.some((item: any) => firstIds.has(item.id));
  }

  private duplicateText(expense: any): string {
    return this.normalizeDuplicateText(
      `${expense.merchantName ?? ''} ${expense.description ?? ''}`,
    );
  }

  private normalizeDuplicateText(value: string): string {
    return value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\d+(?:[.,]\d+)*/g, ' ')
      .replace(/[^a-z\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private areTextsSimilar(first: string, second: string): boolean {
    if (!first || !second) return false;
    if (first === second) return true;

    const firstTokens = new Set(first.split(' '));
    const secondTokens = new Set(second.split(' '));
    let intersection = 0;
    for (const token of firstTokens) {
      if (secondTokens.has(token)) intersection += 1;
    }
    const union = firstTokens.size + secondTokens.size - intersection;
    return union > 0 && intersection / union >= DUPLICATE_TEXT_SIMILARITY;
  }

  private async createPossibleDuplicateAlert(circleId: string, first: any, second: any) {
    const [primary, duplicate] = [first, second].sort((a, b) => {
      const dateDiff =
        new Date(a.transactionDate).getTime() - new Date(b.transactionDate).getTime();
      if (dateDiff !== 0) return dateDiff;
      return String(a.id).localeCompare(String(b.id));
    });

    // Any existing alert for this pair (open or resolved) prevents duplicates
    // on repeated runs, and remembers a user's "not duplicates" decision.
    const existing = await this.prisma.anomalyAlert.findFirst({
      where: {
        groupId: circleId,
        alertType: 'possible_duplicate',
        OR: [
          { transactionId: primary.id, duplicateTransactionId: duplicate.id },
          { transactionId: duplicate.id, duplicateTransactionId: primary.id },
        ],
      },
    });
    if (existing) return;

    await this.prisma.anomalyAlert.create({
      data: {
        groupId: circleId,
        transactionId: primary.id,
        duplicateTransactionId: duplicate.id,
        alertType: 'possible_duplicate',
        severity: 'critical',
        status: 'open',
      },
    });
  }

  async listIrregular(circleId: string, query: IrregularQueryDto) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;

    const where: any = {
      groupId: circleId,
      status: 'open',
    };

    if (query.severity) where.severity = query.severity;

    // Prioritize critical over alert
    const [alerts, total] = await Promise.all([
      this.prisma.anomalyAlert.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ severity: 'desc' }, { createdAt: 'desc' }],
        include: {
          transaction: {
            include: {
              category: true,
              card: {
                select: {
                  id: true,
                  bankName: true,
                  lastFourDigits: true,
                  tag: true,
                  cardMode: true,
                },
              },
              user: { select: { id: true, givenName: true } },
            },
          },
          duplicateTransaction: {
            include: {
              category: true,
              card: {
                select: {
                  id: true,
                  bankName: true,
                  lastFourDigits: true,
                  tag: true,
                  cardMode: true,
                },
              },
              user: { select: { id: true, givenName: true } },
            },
          },
        },
      }),
      this.prisma.anomalyAlert.count({ where }),
    ]);

    const data = alerts.map((alert) => ({
      id: alert.id,
      expenseId: alert.transactionId,
      expense: this.serializeExpense(alert.transaction),
      duplicateExpenseId: alert.duplicateTransactionId ?? null,
      duplicateExpense: this.serializeExpense(alert.duplicateTransaction),
      severity: alert.severity,
      reason: alert.alertType,
      matchedStatementItemId: alert.statementItemId ?? null,
      availableActions: this.getAvailableActions(alert.alertType, alert.statementItemId),
      createdAt: alert.createdAt,
    }));

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  private serializeExpense(transaction: any) {
    if (!transaction) return null;
    const card =
      transaction.card && (transaction.cardId || transaction.paymentMethod === 'card')
        ? {
            id: transaction.card.id,
            bankName: transaction.card.bankName,
            lastFourDigits: transaction.card.lastFourDigits,
            tag: transaction.card.tag ?? null,
            cardMode: transaction.card.cardMode ?? 'debit',
          }
        : null;
    return {
      id: transaction.id,
      amount: Number(transaction.amount),
      currency: transaction.currency,
      description: transaction.description,
      merchantName: transaction.merchantName,
      transactionDate: transaction.transactionDate,
      categoryId: transaction.categoryId,
      categoryName: transaction.category?.name ?? 'Uncategorized',
      userId: transaction.userId,
      userName: transaction.user?.givenName ?? 'Unknown',
      type: transaction.type,
      paymentMethod: transaction.paymentMethod,
      cardId: transaction.cardId,
      card,
      isPrivate: transaction.isPrivate,
      hiddenUntil: transaction.hiddenUntil,
      source: transaction.source,
      confirmationStatus: transaction.confirmationStatus,
    };
  }

  private getAvailableActions(alertType: string, statementItemId: string | null): string[] {
    if (alertType === 'possible_duplicate') {
      return ['keep_primary', 'keep_duplicate', 'not_duplicate'];
    }
    if (alertType === 'amount_discrepancy' && statementItemId) {
      return ['associate', 'edit', 'discard'];
    }
    return ['edit', 'discard'];
  }

  async resolvePossibleDuplicate(
    alertId: string,
    circleId: string,
    dto: ResolveDuplicateDto,
  ) {
    const alert = await this.prisma.anomalyAlert.findFirst({
      where: {
        id: alertId,
        groupId: circleId,
        status: 'open',
        alertType: 'possible_duplicate',
      },
    });

    if (!alert || !alert.transactionId || !alert.duplicateTransactionId) {
      throw new NotFoundException({
        errorCode: 'ANOMALY_NOT_FOUND',
        message: 'No open possible duplicate alert found',
      });
    }

    if (dto.action === 'not_duplicate') {
      await this.prisma.anomalyAlert.update({
        where: { id: alert.id },
        data: { status: 'resolved', resolutionAction: 'not_duplicate' },
      });
      return { status: 'resolved', action: 'not_duplicate' };
    }

    const keptId =
      dto.action === 'keep_primary' ? alert.transactionId : alert.duplicateTransactionId;
    const removedId =
      dto.action === 'keep_primary' ? alert.duplicateTransactionId : alert.transactionId;

    await this.prisma.$transaction(async (tx) => {
      // Resolve this alert and any other open alert that references the
      // expense being removed, so it is not left pointing at deleted data.
      await tx.anomalyAlert.updateMany({
        where: {
          groupId: circleId,
          status: 'open',
          OR: [{ transactionId: removedId }, { duplicateTransactionId: removedId }],
        },
        data: { status: 'resolved', resolutionAction: 'duplicate_kept' },
      });

      await tx.transaction.delete({ where: { id: removedId } });
    });

    return {
      status: 'resolved',
      action: dto.action,
      keptExpenseId: keptId,
      removedExpenseId: removedId,
    };
  }

  async associateExpense(
    expenseId: string,
    circleId: string,
    dto: AssociateDto,
  ) {
    const alert = await this.prisma.anomalyAlert.findFirst({
      where: { transactionId: expenseId, groupId: circleId, status: 'open' },
    });

    if (!alert) {
      throw new NotFoundException({
        errorCode: 'ANOMALY_NOT_FOUND',
        message: 'No open anomaly alert found for this expense',
      });
    }

    // Link transaction to statement item
    await this.prisma.$transaction(async (tx) => {
      await tx.statementItem.update({
        where: { id: dto.statementItemId },
        data: { matchedTransactionId: expenseId },
      });

      await tx.anomalyAlert.update({
        where: { id: alert.id },
        data: {
          status: 'resolved',
          resolutionAction: 'associated',
          statementItemId: dto.statementItemId,
        },
      });
    });

    return { status: 'resolved' };
  }

  async discardExpense(expenseId: string, circleId: string) {
    const alert = await this.prisma.anomalyAlert.findFirst({
      where: {
        groupId: circleId,
        status: 'open',
        OR: [{ transactionId: expenseId }, { duplicateTransactionId: expenseId }],
      },
    });

    if (!alert) {
      throw new NotFoundException({
        errorCode: 'ANOMALY_NOT_FOUND',
        message: 'No open anomaly alert found for this expense',
      });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.anomalyAlert.updateMany({
        where: {
          groupId: circleId,
          status: 'open',
          OR: [{ transactionId: expenseId }, { duplicateTransactionId: expenseId }],
        },
        data: { status: 'resolved', resolutionAction: 'discarded' },
      });

      await tx.transaction.delete({ where: { id: expenseId } });
    });

    return { status: 'resolved' };
  }
}
