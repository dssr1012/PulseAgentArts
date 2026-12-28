import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../common/prisma.service';
import { PdfStatementParser } from './parsers/pdf-statement.parser';
import { ParsedStatement, ParsedStatementCard, ParsedStatementItem } from './parsers/statement-parser.interface';
import { StatementPasswordCrypto } from '../common/statement-password.crypto';
import { AnomalyService } from '../anomaly/anomaly.service';
import { CategorySuggestionService } from '../category/category-suggestion.service';
import { AcceptItemsDto, ReportFraudDto } from './dto/statement.dto';
import {
  areDescriptorsSimilar,
  stripInstallmentSuffix,
} from '../common/duplicate-text.util';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';

const MATCH_DATE_TOLERANCE_DAYS = 3;
const MATCH_AMOUNT_TOLERANCE = 0.01;
const INSTALLMENT_MATCH_DATE_TOLERANCE_DAYS = 45;
const INSTALLMENT_MATCH_RELATIVE_TOLERANCE = 0.005;
const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class StatementService {
  private readonly logger = new Logger(StatementService.name);

  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
    private pdfParser: PdfStatementParser,
    private passwordCrypto: StatementPasswordCrypto,
    private anomalyService: AnomalyService,
    private categorySuggestionService: CategorySuggestionService,
  ) {}

  async uploadAndParse(
    cardId: string,
    circleId: string,
    file: Express.Multer.File,
    password?: string,
  ) {
    const card = await this.prisma.creditCard.findFirst({
      where: { id: cardId, groupId: circleId },
    });

    if (!card) {
      throw new NotFoundException({
        errorCode: 'CARD_NOT_FOUND',
        message: 'Credit card not found',
      });
    }

    if (!file) {
      throw new BadRequestException({
        errorCode: 'STMT_NO_FILE',
        message: 'No file uploaded',
      });
    }

    const allowedMimes = ['application/pdf', 'text/plain'];
    if (!allowedMimes.includes(file.mimetype)) {
      throw new BadRequestException({
        errorCode: 'STMT_UNSUPPORTED_FORMAT',
        message: 'Only PDF and plain text files are supported',
      });
    }

    const maxSize = this.config.get<number>('STATEMENT_MAX_SIZE_MB', 10) * 1024 * 1024;
    if (file.size > maxSize) {
      throw new BadRequestException({
        errorCode: 'STMT_FILE_TOO_LARGE',
        message: `File size exceeds maximum of ${this.config.get<number>('STATEMENT_MAX_SIZE_MB', 10)}MB`,
      });
    }

    const createdFiles: string[] = [];

    try {
      let parsed;
      if (file.mimetype === 'text/plain') {
        const text = file.buffer.toString('utf-8');
        parsed = this.pdfParser.parseText(text);
      } else {
        const passwordsToTry: string[] = [];
        if (password) passwordsToTry.push(password);
        if (card.statementPassword) {
          const decrypted = this.passwordCrypto.decrypt(card.statementPassword);
          if (decrypted && !passwordsToTry.includes(decrypted)) {
            passwordsToTry.push(decrypted);
          }
        }
        parsed = await this.pdfParser.parse(file.buffer, passwordsToTry);
      }

      if (password && file.mimetype === 'application/pdf') {
        const encrypted = this.passwordCrypto.encrypt(password);
        await this.prisma.creditCard.update({
          where: { id: cardId },
          data: { statementPassword: encrypted },
        });
      }

      const tempDir = this.config.get<string>('STATEMENT_TEMP_DIR', './uploads/statements');
      if (!fs.existsSync(tempDir)) {
        fs.mkdirSync(tempDir, { recursive: true });
      }

      // Multi-card resumen (e.g. Santander principal + additional card): file
      // one statement per card, auto-creating any missing additional card.
      if (parsed.cards && parsed.cards.length > 1) {
        const prepared: Array<{
          card: any;
          isPrimary: boolean;
          section: ParsedStatementCard;
          payload: { totalAmount: number; minPayment: number; items: ParsedStatementItem[] };
        }> = [];

        for (const section of parsed.cards) {
          const targetCard = await this.prisma.creditCard.findFirst({
            where: { groupId: circleId, lastFourDigits: section.lastFourDigits },
          });
          // Reject only if this card already has a CONFIRMED statement for this close date.
          if (targetCard) {
            const dayStart = new Date(parsed.closingDate); dayStart.setHours(0, 0, 0, 0);
            const dayEnd = new Date(parsed.closingDate); dayEnd.setHours(23, 59, 59, 999);
            const existing = await this.prisma.cardStatement.findFirst({
              where: { cardId: targetCard.id, closeDate: { gte: dayStart, lte: dayEnd } },
            });
            if (existing && existing.isConfirmed) {
              throw new ConflictException({
                errorCode: 'STMT_ALREADY_UPLOADED',
                message:
                  `A statement with closing date ${parsed.closingDate.toLocaleDateString()} ` +
                  `has already been confirmed for card ••••${section.lastFourDigits}.`,
              });
            }
          }
          prepared.push({
            card: targetCard,
            isPrimary: !!targetCard && targetCard.id === cardId,
            section,
            payload: { totalAmount: section.totalAmount, minPayment: 0, items: section.items },
          });
        }

        const results: Array<{
          card: any;
          isPrimary: boolean;
          statement: any;
          payload: { totalAmount: number; minPayment: number; items: ParsedStatementItem[] };
        }> = [];

        for (const entry of prepared) {
          let target = entry.card;
          if (!target) {
            target = await this.prisma.creditCard.create({
              data: {
                groupId: circleId,
                bankName: card.bankName,
                cardType: card.cardType,
                cardMode: 'credit',
                lastFourDigits: entry.section.lastFourDigits,
                tag: entry.section.holderName ? entry.section.holderName.slice(0, 50) : undefined,
              },
            });
            const holderSuffix = entry.section.holderName ? ` (${entry.section.holderName})` : '';
            this.logger.log(
              `Auto-created additional card ••••${entry.section.lastFourDigits}${holderSuffix} from resumen`,
            );
          }
          // The combined minimum payment belongs on the principal card only.
          if (target.id === cardId) {
            entry.payload.minPayment = parsed.minPayment;
          }
          const statement = await this.saveParsedStatement(
            target, parsed, entry.payload, file.buffer, tempDir, createdFiles,
          );
          results.push({
            card: target,
            isPrimary: target.id === cardId,
            statement,
            payload: entry.payload,
          });
        }

        const primary = results.find((r) => r.isPrimary) || results[0];
        const additional = results.filter((r) => r !== primary);

        return {
          previewId: primary.statement.id,
          closingDate: parsed.closingDate.toISOString(),
          dueDate: parsed.dueDate.toISOString(),
          totalAmount: primary.payload.totalAmount,
          minPayment: primary.payload.minPayment,
          currency: parsed.currency,
          items: primary.payload.items.map((item) => this.serializeItem(item)),
          additionalStatements: additional.map((r) => ({
            previewId: r.statement.id,
            cardId: r.card.id,
            cardLastFour: r.card.lastFourDigits,
            holderName: r.card.tag ?? undefined,
            itemCount: r.payload.items.length,
            totalAmount: r.payload.totalAmount,
          })),
        };
      }

      // Single-card statement
      const statement = await this.saveParsedStatement(
        card,
        parsed,
        { totalAmount: parsed.totalAmount, minPayment: parsed.minPayment, items: parsed.items },
        file.buffer,
        tempDir,
        createdFiles,
      );

      return {
        previewId: statement.id,
        closingDate: parsed.closingDate.toISOString(),
        dueDate: parsed.dueDate.toISOString(),
        totalAmount: parsed.totalAmount,
        minPayment: parsed.minPayment,
        currency: parsed.currency,
        items: parsed.items.map((item) => this.serializeItem(item)),
        additionalStatements: [],
      };
    } catch (error) {
      for (const f of createdFiles) {
        try { fs.unlinkSync(f); } catch { }
      }
      if (error instanceof ConflictException) {
        throw error;
      }
      this.logger.error(`Statement parsing failed: ${error.message}`);
      if (error.message && error.message.includes('password-protected')) {
        throw new BadRequestException({
          errorCode: 'STMT_PASSWORD_REQUIRED',
          message: 'This PDF is password-protected. Please enter the statement password.',
        });
      }
      throw new BadRequestException({
        errorCode: 'STMT_PARSE_FAILED',
        message: 'Failed to parse the statement file',
      });
    }
  }

  /**
   * Persists a CardStatement (+items) for a single card, replacing any
   * unconfirmed statement for the same close date, and auto-populates card
   * metadata (limit, TNA, closing/due day) from the parsed resumen.
   */
  private async saveParsedStatement(
    card: any,
    parsed: ParsedStatement,
    payload: { totalAmount: number; minPayment: number; items: ParsedStatementItem[] },
    fileBuffer: Buffer,
    tempDir: string,
    createdFiles: string[],
  ) {
    const closeDate = parsed.closingDate;
    const dayStart = new Date(closeDate); dayStart.setHours(0, 0, 0, 0);
    const dayEnd = new Date(closeDate); dayEnd.setHours(23, 59, 59, 999);

    const existing = await this.prisma.cardStatement.findFirst({
      where: { cardId: card.id, closeDate: { gte: dayStart, lte: dayEnd } },
    });

    if (existing) {
      if (existing.isConfirmed) {
        throw new ConflictException({
          errorCode: 'STMT_ALREADY_UPLOADED',
          message:
            `A statement with closing date ${closeDate.toLocaleDateString()} ` +
            `has already been confirmed for this card.`,
        });
      }
      await this.prisma.statementItem.deleteMany({ where: { statementId: existing.id } });
      await this.prisma.cardStatement.delete({ where: { id: existing.id } });
      if (existing.filePath) {
        try { fs.unlinkSync(existing.filePath); } catch { }
      }
    }

    const statementId = crypto.randomUUID();
    const filePath = path.join(tempDir, `${statementId}.pdf`);
    fs.writeFileSync(filePath, fileBuffer);
    createdFiles.push(filePath);

    const statement = await this.prisma.cardStatement.create({
      data: {
        id: statementId,
        cardId: card.id,
        closeDate: parsed.closingDate,
        dueDate: parsed.dueDate,
        totalAmount: payload.totalAmount,
        minPayment: payload.minPayment,
        currency: parsed.currency as any,
        filePath,
      },
    });

    if (payload.items.length > 0) {
      await this.prisma.statementItem.createMany({
        data: payload.items.map((item) => ({
          statementId: statement.id,
          date: item.date,
          description: item.description,
          amount: item.amount,
          currency: item.currency as any,
          installmentNumber: item.installmentNumber ?? null,
          totalInstallments: item.totalInstallments ?? null,
        })),
      });
    }

    // Auto-populate card metadata from statement
    const cardUpdate: any = {};
    if (parsed.creditLimit !== undefined && parsed.creditLimit > 0) {
      cardUpdate.creditLimit = parsed.creditLimit;
    }
    if (parsed.financingRate !== undefined && parsed.financingRate > 0) {
      cardUpdate.financingRate = parsed.financingRate;
    }
    const closingDay = parsed.closingDate.getDate();
    const dueDay = parsed.dueDate.getDate();
    if (closingDay >= 1 && closingDay <= 31) {
      cardUpdate.closingDay = closingDay;
    }
    if (dueDay >= 1 && dueDay <= 31) {
      cardUpdate.dueDay = dueDay;
    }
    if (Object.keys(cardUpdate).length > 0) {
      await this.prisma.creditCard.update({ where: { id: card.id }, data: cardUpdate });
      this.logger.log(`Auto-populated card ${card.id} metadata: ${JSON.stringify(cardUpdate)}`);
    }

    return statement;
  }

  private serializeItem(item: ParsedStatementItem) {
    return {
      date: item.date.toISOString(),
      description: item.description,
      amount: item.amount,
      currency: item.currency,
      installmentNumber: item.installmentNumber ?? null,
      totalInstallments: item.totalInstallments ?? null,
    };
  }

  private isInstallmentItem(item: any): boolean {
    return (
      Number.isInteger(item?.installmentNumber) &&
      Number.isInteger(item?.totalInstallments) &&
      item.installmentNumber >= 1 &&
      item.totalInstallments >= item.installmentNumber
    );
  }

  private isInstallmentAmountCompatible(first: number, second: number): boolean {
    if (!Number.isFinite(first) || !Number.isFinite(second)) return false;
    const diff = Math.abs(first - second);
    if (diff <= MATCH_AMOUNT_TOLERANCE) return true;
    const max = Math.max(Math.abs(first), Math.abs(second));
    return max > 0 && diff / max <= INSTALLMENT_MATCH_RELATIVE_TOLERANCE;
  }

  private descriptorCandidates(source: any): string[] {
    const values = [source?.merchantName, source?.description]
      .filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
    return Array.from(new Set(values));
  }

  private isDescriptorCompatible(itemDescription: string, candidates: any[]): boolean {
    return candidates.some((candidate) =>
      this.descriptorCandidates(candidate).some((descriptor) =>
        areDescriptorsSimilar(itemDescription, descriptor),
      ),
    );
  }

  private isInstallmentDateCompatible(
    transactionDate: Date,
    itemDate: Date,
    closeDate?: Date | null,
  ): boolean {
    const itemDiffDays = Math.abs(transactionDate.getTime() - itemDate.getTime()) / DAY_MS;
    if (itemDiffDays <= INSTALLMENT_MATCH_DATE_TOLERANCE_DAYS) return true;
    if (closeDate) {
      const closeDiffDays = Math.abs(transactionDate.getTime() - new Date(closeDate).getTime()) / DAY_MS;
      if (closeDiffDays <= INSTALLMENT_MATCH_DATE_TOLERANCE_DAYS) return true;
    }
    return false;
  }

  private matchesInstallmentCandidate(
    item: any,
    cardId: string,
    expense: any,
    closeDate?: Date | null,
  ): boolean {
    if (!expense?.cardId || expense.cardId !== cardId) return false;
    if (expense.installmentNumber !== item.installmentNumber) return false;
    const totalInstallments = expense.recurringTransaction?.totalInstallments;
    if (totalInstallments == null || totalInstallments !== item.totalInstallments) return false;

    const eligibleStatus =
      expense.confirmationStatus === 'confirmed' ||
      (expense.confirmationStatus === 'pending_confirmation' && expense.source === 'recurring');
    if (!eligibleStatus) return false;

    if (expense.currency !== item.currency) return false;
    if (!this.isInstallmentAmountCompatible(Number(expense.amount), Number(item.amount))) return false;
    if (
      !this.isDescriptorCompatible(item.description, [
        expense,
        expense.recurringTransaction,
      ])
    ) {
      return false;
    }
    if (
      !this.isInstallmentDateCompatible(
        new Date(expense.transactionDate),
        new Date(item.date),
        closeDate,
      )
    ) {
      return false;
    }
    return true;
  }

  private findBestExpenseMatch(
    item: any,
    statement: any,
    existingExpenses: any[],
    alreadyLinkedExpenseIds: Set<string>,
    existingExpensesById: Map<string, any>,
  ): any | null {
    if (item.matchedTransactionId) {
      const alreadyLinked = existingExpensesById.get(item.matchedTransactionId);
      if (alreadyLinked) return alreadyLinked;
    }

    if (this.isInstallmentItem(item)) {
      let bestMatch: any | null = null;
      let bestDateDist = Infinity;
      for (const expense of existingExpenses) {
        if (alreadyLinkedExpenseIds.has(expense.id)) continue;
        if (!this.matchesInstallmentCandidate(item, statement.cardId, expense, statement.closeDate)) {
          continue;
        }
        const dateDiffDays =
          Math.abs(new Date(expense.transactionDate).getTime() - new Date(item.date).getTime()) / DAY_MS;
        if (dateDiffDays < bestDateDist) {
          bestDateDist = dateDiffDays;
          bestMatch = expense;
        }
      }
      return bestMatch;
    }

    const itemDate = new Date(item.date);
    const itemAmount = Number(item.amount);
    let bestMatch: any | null = null;
    let bestDateDist = Infinity;

    for (const expense of existingExpenses) {
      if (expense.confirmationStatus !== 'confirmed') continue;
      if (alreadyLinkedExpenseIds.has(expense.id)) continue;
      if (expense.currency !== item.currency) continue;

      const amountDiff = Math.abs(Number(expense.amount) - itemAmount);
      if (amountDiff > MATCH_AMOUNT_TOLERANCE) continue;

      const dateDiffMs = Math.abs(new Date(expense.transactionDate).getTime() - itemDate.getTime());
      const dateDiffDays = dateDiffMs / DAY_MS;
      if (dateDiffDays > MATCH_DATE_TOLERANCE_DAYS) continue;

      if (dateDiffDays < bestDateDist) {
        bestDateDist = dateDiffDays;
        bestMatch = expense;
      }
    }
    return bestMatch;
  }

  async reconcileStatement(previewId: string, circleId: string) {
    const statement = await this.prisma.cardStatement.findUnique({
      where: { id: previewId },
      include: {
        card: true,
        items: true,
      },
    });

    if (!statement) {
      throw new NotFoundException({
        errorCode: 'STMT_PREVIEW_NOT_FOUND',
        message: 'Statement not found',
      });
    }

    if (statement.card.groupId !== circleId) {
      throw new ForbiddenException({
        errorCode: 'STMT_PERMISSION_DENIED',
        message: 'Statement not found',
      });
    }

    const alreadyLinkedExpenseIds = new Set(
      (await this.prisma.statementItem.findMany({
        where: { matchedTransactionId: { not: null } },
        select: { matchedTransactionId: true },
      })).map((si) => si.matchedTransactionId!),
    );
    const linkedIdsInCurrentStatement = statement.items
      .map((item: any) => item.matchedTransactionId)
      .filter((id: any): id is string => Boolean(id));

    const existingExpenses = await this.prisma.transaction.findMany({
      where: {
        groupId: circleId,
        type: 'expense',
        OR: [
          { confirmationStatus: 'confirmed' },
          {
            confirmationStatus: 'pending_confirmation',
            source: 'recurring',
            installmentNumber: { not: null },
          },
          ...(linkedIdsInCurrentStatement.length > 0
            ? [{ id: { in: linkedIdsInCurrentStatement } }]
            : []),
        ],
      },
      select: {
        id: true,
        amount: true,
        currency: true,
        transactionDate: true,
        description: true,
        merchantName: true,
        categoryId: true,
        paymentMethod: true,
        cardId: true,
        source: true,
        confirmationStatus: true,
        installmentNumber: true,
        recurringTransactionId: true,
        recurringTransaction: {
          select: {
            id: true,
            totalInstallments: true,
            merchantName: true,
            description: true,
          },
        },
      },
    });
    const existingExpensesById = new Map(
      existingExpenses.map((expense: any) => [expense.id, expense]),
    );

    let suggestions: Array<{ categoryId: string } | null> = statement.items.map(() => null);
    try {
      suggestions = await this.categorySuggestionService.suggestCategories(
        circleId,
        statement.items.map((item) => ({
          description: item.description,
          merchantName: item.description,
        })),
      );
    } catch (err) {
      this.logger.warn(`Category suggestion failed for statement reconciliation: ${err.message}`);
    }

    const reconciledItems = statement.items.map((item, index) => {
      const itemAmount = Number(item.amount);
      const bestMatch = this.findBestExpenseMatch(
        item,
        statement,
        existingExpenses,
        alreadyLinkedExpenseIds,
        existingExpensesById,
      );

      return {
        id: item.id,
        date: item.date.toISOString(),
        description: item.description,
        amount: itemAmount,
        currency: item.currency,
        matched: bestMatch !== null,
        suggestedCategoryId: suggestions[index]?.categoryId ?? null,
        installmentNumber: item.installmentNumber,
        totalInstallments: item.totalInstallments,
        matchedExpense: bestMatch
          ? {
              id: bestMatch.id,
              description: bestMatch.description,
              amount: Number(bestMatch.amount),
              transactionDate: bestMatch.transactionDate.toISOString(),
              paymentMethod: bestMatch.paymentMethod,
              source: bestMatch.source,
            }
          : null,
      };
    });

    const matchedCount = reconciledItems.filter((i) => i.matched).length;
    const unmatchedCount = reconciledItems.length - matchedCount;

    return {
      previewId: statement.id,
      cardId: statement.cardId,
      cardLastFour: statement.card.lastFourDigits,
      cardBank: statement.card.bankName,
      financingRate: statement.card.financingRate ? Number(statement.card.financingRate) : null,
      closingDate: statement.closeDate.toISOString(),
      dueDate: statement.dueDate.toISOString(),
      totalAmount: Number(statement.totalAmount),
      minPayment: Number(statement.minPayment),
      currency: statement.currency,
      isConfirmed: statement.isConfirmed,
      items: reconciledItems,
      summary: {
        total: reconciledItems.length,
        matched: matchedCount,
        unmatched: unmatchedCount,
      },
    };
  }

  async acceptItems(
    previewId: string,
    userId: string,
    circleId: string,
    dto: AcceptItemsDto,
  ) {
    const statement = await this.prisma.cardStatement.findUnique({
      where: { id: previewId },
      include: { card: true, items: true },
    });

    if (!statement) {
      throw new NotFoundException({
        errorCode: 'STMT_PREVIEW_NOT_FOUND',
        message: 'Statement not found',
      });
    }

    if (statement.card.groupId !== circleId) {
      throw new ForbiddenException({
        errorCode: 'STMT_PERMISSION_DENIED',
        message: 'Statement not found',
      });
    }

    if (statement.isConfirmed) {
      throw new ConflictException({
        errorCode: 'STMT_ALREADY_CONFIRMED',
        message: 'This statement has already been confirmed',
      });
    }

    if (!dto.items || dto.items.length === 0) {
      throw new BadRequestException({
        errorCode: 'STMT_NO_ITEMS_SELECTED',
        message: 'No items selected to add as expenses',
      });
    }

    const statementItemIds = dto.items.map((i) => i.statementItemId);
    const selectedItems = statement.items.filter((si) =>
      statementItemIds.includes(si.id),
    );

    if (selectedItems.length === 0) {
      throw new BadRequestException({
        errorCode: 'STMT_ITEMS_NOT_FOUND',
        message: 'Selected items not found in this statement',
      });
    }

    const explicitCategoryIds = Array.from(
      new Set(
        dto.items
          .map((item) => item.categoryId)
          .filter((categoryId): categoryId is string => Boolean(categoryId)),
      ),
    );
    if (explicitCategoryIds.length > 0) {
      const categories = await this.prisma.category.findMany({
        where: { id: { in: explicitCategoryIds }, groupId: circleId },
        select: { id: true },
      });
      const validIds = new Set(categories.map((category) => category.id));
      if (explicitCategoryIds.some((categoryId) => !validIds.has(categoryId))) {
        throw new BadRequestException({
          errorCode: 'STMT_INVALID_CATEGORY',
          message: 'Category not found in your circle',
        });
      }
    }

    const defaultCategory = await this.prisma.category.findFirst({
      where: { groupId: circleId, isDefault: true },
    });

    const createdExpenseIds: string[] = [];
    const reconciledExpenseIds: string[] = [];
    const learnedRules: Array<{ categoryId: string; description: string }> = [];

    await this.prisma.$transaction(async (tx) => {
      for (const acceptItem of dto.items) {
        const stmtItem = selectedItems.find((si) => si.id === acceptItem.statementItemId);
        if (!stmtItem) continue;

        // Already reconciled with a transaction on a previous run: do not duplicate.
        if ((stmtItem as any).matchedTransactionId) continue;

        const categoryId = acceptItem.categoryId || defaultCategory?.id || '';

        let recurringTransactionId: string | undefined = undefined;
        let installmentNumber: number | undefined = undefined;
        let reconciledExistingExpense: any | null = null;

        if (this.isInstallmentItem(stmtItem)) {
          const installment = stmtItem.installmentNumber as number;
          const totalInstallments = stmtItem.totalInstallments as number;
          installmentNumber = installment;
          const baseMerchant = stripInstallmentSuffix(stmtItem.description);
          const itemAmount = Number(stmtItem.amount);
          const itemDate = new Date(stmtItem.date);
          const dayOfMonth = itemDate.getDate();

          const candidatePlans = await tx.recurringTransaction.findMany({
            where: {
              groupId: circleId,
              cardId: statement.cardId,
              totalInstallments,
              type: 'expense',
            },
          });
          const matchingPlans = candidatePlans.filter(
            (plan: any) =>
              (!plan.currency || plan.currency === stmtItem.currency) &&
              this.isInstallmentAmountCompatible(Number(plan.amount), itemAmount) &&
              this.isDescriptorCompatible(stmtItem.description, [plan]),
          );

          let matchedPlan: any = null;
          let existingInstallmentTx: any = null;

          for (const plan of matchingPlans) {
            const planTransactions = await tx.transaction.findMany({
              where: {
                groupId: circleId,
                type: 'expense',
                recurringTransactionId: plan.id,
                installmentNumber: installment,
              },
              include: {
                matchedStatementItems: { select: { id: true } },
              },
            });

            const candidateTx = (planTransactions ?? []).find((candidate: any) => {
              if (candidate.installmentNumber !== installment) return false;
              if (candidate.cardId && candidate.cardId !== statement.cardId) return false;
              const linkedItems = candidate.matchedStatementItems ?? [];
              if (linkedItems.some((linked: any) => linked.id && linked.id !== stmtItem.id)) {
                return false;
              }
              if (!this.isInstallmentAmountCompatible(Number(candidate.amount), itemAmount)) {
                return false;
              }
              if (!this.isDescriptorCompatible(stmtItem.description, [plan, candidate])) {
                return false;
              }
              if (
                !this.isInstallmentDateCompatible(
                  new Date(candidate.transactionDate),
                  itemDate,
                  statement.closeDate,
                )
              ) {
                return false;
              }
              return true;
            });

            if (candidateTx) {
              matchedPlan = plan;
              existingInstallmentTx = candidateTx;
              break;
            }
            if (!matchedPlan) matchedPlan = plan;
          }

          if (!matchedPlan) {
            const candidateTransactions = await tx.transaction.findMany({
              where: {
                groupId: circleId,
                type: 'expense',
                cardId: statement.cardId,
                installmentNumber: installment,
                recurringTransactionId: { not: null },
              },
              include: {
                recurringTransaction: true,
                matchedStatementItems: { select: { id: true } },
              },
            });
            const candidate = (candidateTransactions ?? []).find((txCandidate: any) => {
              const linkedItems = txCandidate.matchedStatementItems ?? [];
              if (linkedItems.some((linked: any) => linked.id && linked.id !== stmtItem.id)) {
                return false;
              }
              const plan = txCandidate.recurringTransaction;
              if (!plan) return false;
              if (plan.cardId && plan.cardId !== statement.cardId) return false;
              if (plan.totalInstallments !== totalInstallments) return false;
              return this.matchesInstallmentCandidate(
                stmtItem,
                statement.cardId,
                { ...txCandidate, recurringTransaction: plan },
                statement.closeDate,
              );
            });
            if (candidate?.recurringTransaction) {
              matchedPlan = candidate.recurringTransaction;
              existingInstallmentTx = candidate;
            }
          }

          if (matchedPlan) {
            const existingCurrent = matchedPlan.currentInstallment ?? 0;
            const newCurrent = Math.max(existingCurrent, installment);
            const isComplete = newCurrent >= totalInstallments;
            const existingNextDate = matchedPlan.nextExecutionDate
              ? new Date(matchedPlan.nextExecutionDate)
              : null;
            let nextDate: Date | null = existingNextDate;
            if (isComplete) {
              nextDate = null;
            } else if (existingCurrent < installment || !nextDate) {
              const baseDate = existingInstallmentTx
                ? new Date(existingInstallmentTx.transactionDate)
                : itemDate;
              nextDate = new Date(baseDate);
              nextDate.setMonth(nextDate.getMonth() + 1);
            }

            const existingLastDate = matchedPlan.lastExecutionDate
              ? new Date(matchedPlan.lastExecutionDate)
              : null;
            const candidateLastDate = existingInstallmentTx
              ? new Date(existingInstallmentTx.transactionDate)
              : itemDate;
            const lastExecutionDate =
              existingLastDate && existingLastDate.getTime() > candidateLastDate.getTime()
                ? existingLastDate
                : candidateLastDate;

            const updatedPlan = await tx.recurringTransaction.update({
              where: { id: matchedPlan.id },
              data: {
                currentInstallment: newCurrent,
                lastExecutionDate,
                nextExecutionDate: nextDate,
                isActive: !isComplete,
              },
            });
            recurringTransactionId = updatedPlan?.id ?? matchedPlan.id;
          } else {
            const isComplete = installment >= totalInstallments;
            let nextDate: Date | null = null;
            if (!isComplete) {
              nextDate = new Date(itemDate);
              nextDate.setMonth(nextDate.getMonth() + 1);
            }

            const createdPlan = await tx.recurringTransaction.create({
              data: {
                groupId: circleId,
                userId,
                type: 'expense',
                description: baseMerchant,
                merchantName: baseMerchant,
                amount: stmtItem.amount,
                currency: stmtItem.currency as any,
                categoryId,
                paymentMethod: 'card',
                cardId: statement.cardId,
                frequency: 'monthly',
                interval: 1,
                dayOfMonth,
                startDate: itemDate,
                lastExecutionDate: itemDate,
                nextExecutionDate: nextDate,
                isActive: !isComplete,
                totalInstallments,
                currentInstallment: installment,
                originalAmount: itemAmount * totalInstallments,
              },
            });
            recurringTransactionId = createdPlan.id;
          }

          if (existingInstallmentTx) {
            reconciledExistingExpense = existingInstallmentTx;
          }
        }

        if (reconciledExistingExpense) {
          await tx.transaction.update({
            where: { id: reconciledExistingExpense.id },
            data: {
              confirmationStatus: 'confirmed',
              ...(acceptItem.categoryId ? { categoryId: acceptItem.categoryId } : {}),
            },
          });

          await tx.statementItem.update({
            where: { id: stmtItem.id },
            data: { matchedTransactionId: reconciledExistingExpense.id },
          });

          reconciledExpenseIds.push(reconciledExistingExpense.id);
          if (acceptItem.categoryId) {
            learnedRules.push({
              categoryId: acceptItem.categoryId,
              description: stmtItem.description,
            });
          }
          continue;
        }

        const expense = await tx.transaction.create({
          data: {
            groupId: circleId,
            userId,
            type: 'expense',
            amount: stmtItem.amount,
            currency: stmtItem.currency as any,
            categoryId,
            description: stmtItem.description,
            merchantName: stmtItem.description,
            source: 'statement',
            confirmationStatus: 'confirmed',
            transactionDate: stmtItem.date,
            paymentMethod: 'card',
            cardId: statement.cardId,
            recurringTransactionId,
            installmentNumber,
          },
        });

        await tx.statementItem.update({
          where: { id: stmtItem.id },
          data: { matchedTransactionId: expense.id },
        });

        createdExpenseIds.push(expense.id);
        if (acceptItem.categoryId) {
          learnedRules.push({
            categoryId: acceptItem.categoryId,
            description: stmtItem.description,
          });
        }
      }

      await tx.cardStatement.update({
        where: { id: previewId },
        data: { isConfirmed: true },
      });
    });

    for (const rule of learnedRules) {
      try {
        await this.categorySuggestionService.learnRule(circleId, rule.categoryId, {
          description: rule.description,
        });
      } catch (err) {
        this.logger.warn(`Failed to learn category rule from statement: ${err.message}`);
      }
    }

    if (statement.filePath) {
      try {
        fs.unlinkSync(statement.filePath);
      } catch {
        this.logger.warn(`Failed to purge temp file: ${statement.filePath}`);
      }
    }

    try {
      await this.anomalyService.detectAnomaliesForCircle(circleId);
    } catch (err) {
      this.logger.warn(`Anomaly detection failed after statement accept: ${err.message}`);
    }

    return {
      createdExpenseIds,
      reconciledExpenseIds,
      count: createdExpenseIds.length + reconciledExpenseIds.length,
    };
  }

  async reportFraud(
    previewId: string,
    userId: string,
    circleId: string,
    dto: ReportFraudDto,
  ) {
    const statement = await this.prisma.cardStatement.findUnique({
      where: { id: previewId },
      include: { card: true, items: true },
    });

    if (!statement) {
      throw new NotFoundException({
        errorCode: 'STMT_PREVIEW_NOT_FOUND',
        message: 'Statement not found',
      });
    }

    if (statement.card.groupId !== circleId) {
      throw new ForbiddenException({
        errorCode: 'STMT_PERMISSION_DENIED',
        message: 'Statement not found',
      });
    }

    if (!dto.statementItemIds || dto.statementItemIds.length === 0) {
      throw new BadRequestException({
        errorCode: 'STMT_NO_ITEMS_SELECTED',
        message: 'No items selected to report as fraud',
      });
    }

    const fraudItems = statement.items.filter((si) =>
      dto.statementItemIds.includes(si.id),
    );

    if (fraudItems.length === 0) {
      throw new BadRequestException({
        errorCode: 'STMT_ITEMS_NOT_FOUND',
        message: 'Selected items not found in this statement',
      });
    }

    const defaultCategory = await this.prisma.category.findFirst({
      where: { groupId: circleId, isDefault: true },
    });

    const reportedIds: string[] = [];

    await this.prisma.$transaction(async (tx) => {
      for (const item of fraudItems) {
        const fraudExpense = await tx.transaction.create({
          data: {
            groupId: circleId,
            userId,
            type: 'expense',
            amount: item.amount,
            currency: item.currency as any,
            categoryId: defaultCategory?.id || '',
            description: `[FRAUD REPORT] ${item.description}`,
            merchantName: item.description,
            source: 'statement',
            confirmationStatus: 'pending_confirmation',
            transactionDate: item.date,
            paymentMethod: 'card',
            cardId: statement.cardId,
          },
        });

        await tx.statementItem.update({
          where: { id: item.id },
          data: { matchedTransactionId: fraudExpense.id },
        });

        await tx.anomalyAlert.create({
          data: {
            groupId: circleId,
            transactionId: fraudExpense.id,
            statementItemId: item.id,
            alertType: 'orphaned_duplicate',
            severity: 'critical',
          },
        });

        reportedIds.push(fraudExpense.id);
      }
    });

    this.logger.warn(
      `Fraud reported for ${fraudItems.length} items on statement ${previewId} (card ${statement.cardId})`,
    );

    return { reportedIds, count: reportedIds.length };
  }

  async listStatements(cardId: string, circleId: string) {
    const card = await this.prisma.creditCard.findFirst({
      where: { id: cardId, groupId: circleId },
    });
    if (!card) {
      throw new NotFoundException({
        errorCode: 'CARD_NOT_FOUND',
        message: 'Credit card not found',
      });
    }

    const statements = await this.prisma.cardStatement.findMany({
      where: { cardId },
      include: {
        items: true,
      },
      orderBy: { closeDate: 'desc' },
    });

    return statements.map((s) => ({
      id: s.id,
      cardId: s.cardId,
      closeDate: s.closeDate.toISOString(),
      dueDate: s.dueDate.toISOString(),
      totalAmount: Number(s.totalAmount),
      minPayment: Number(s.minPayment),
      currency: s.currency,
      isConfirmed: s.isConfirmed,
      createdAt: s.createdAt.toISOString(),
      items: s.items.map((item) => ({
        id: item.id,
        date: item.date.toISOString(),
        description: item.description,
        amount: Number(item.amount),
        currency: item.currency,
        matchedTransactionId: item.matchedTransactionId,
        installmentNumber: item.installmentNumber,
        totalInstallments: item.totalInstallments,
      })),
    }));
  }
  async deleteStatement(cardId: string, statementId: string): Promise<{ deleted: boolean }> {
    const statement = await this.prisma.cardStatement.findFirst({
      where: { id: statementId, cardId },
    });

    if (!statement) {
      throw new NotFoundException('Statement not found');
    }

    // Delete statement items first (cascade)
    await this.prisma.statementItem.deleteMany({
      where: { statementId },
    });

    // Delete the statement
    await this.prisma.cardStatement.delete({
      where: { id: statementId },
    });

    this.logger.log(`Deleted statement ${statementId} for card ${cardId}`);
    return { deleted: true };
  }

}
