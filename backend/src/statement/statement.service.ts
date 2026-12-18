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
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';

const MATCH_DATE_TOLERANCE_DAYS = 3;
const MATCH_AMOUNT_TOLERANCE = 0.01;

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

    const existingExpenses = await this.prisma.transaction.findMany({
      where: {
        groupId: circleId,
        type: 'expense',
        confirmationStatus: 'confirmed',
      },
      select: {
        id: true,
        amount: true,
        currency: true,
        transactionDate: true,
        description: true,
        categoryId: true,
        paymentMethod: true,
        cardId: true,
        source: true,
      },
    });

    const alreadyLinkedExpenseIds = new Set(
      (await this.prisma.statementItem.findMany({
        where: { matchedTransactionId: { not: null } },
        select: { matchedTransactionId: true },
      })).map((si) => si.matchedTransactionId!),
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
      const itemDate = new Date(item.date);
      const itemAmount = Number(item.amount);

      let bestMatch: typeof existingExpenses[0] | null = null;
      let bestDateDist = Infinity;

      for (const expense of existingExpenses) {
        if (alreadyLinkedExpenseIds.has(expense.id)) continue;
        if (expense.currency !== item.currency) continue;

        const amountDiff = Math.abs(Number(expense.amount) - itemAmount);
        if (amountDiff > MATCH_AMOUNT_TOLERANCE) continue;

        const dateDiffMs = Math.abs(
          new Date(expense.transactionDate).getTime() - itemDate.getTime(),
        );
        const dateDiffDays = dateDiffMs / (1000 * 60 * 60 * 24);
        if (dateDiffDays > MATCH_DATE_TOLERANCE_DAYS) continue;

        if (dateDiffDays < bestDateDist) {
          bestDateDist = dateDiffDays;
          bestMatch = expense;
        }
      }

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
    const learnedRules: Array<{ categoryId: string; description: string }> = [];

    await this.prisma.$transaction(async (tx) => {
      for (const acceptItem of dto.items) {
        const stmtItem = selectedItems.find((si) => si.id === acceptItem.statementItemId);
        if (!stmtItem) continue;

        const categoryId = acceptItem.categoryId || defaultCategory?.id || '';

        let recurringTransactionId: string | undefined = undefined;
        let installmentNumber: number | undefined = undefined;

        if (stmtItem.installmentNumber && stmtItem.totalInstallments) {
          installmentNumber = stmtItem.installmentNumber;
          const totalInstallments = stmtItem.totalInstallments;
          const baseMerchant = stmtItem.description.replace(/\s+Cuota\s+\d+\s*\/\s*\d+/i, '').trim();
          const itemAmount = Number(stmtItem.amount);
          const itemDate = new Date(stmtItem.date);
          const dayOfMonth = itemDate.getDate();

          let recurringTx = await tx.recurringTransaction.findFirst({
            where: {
              groupId: circleId,
              merchantName: baseMerchant,
              amount: stmtItem.amount,
              cardId: statement.cardId,
              totalInstallments,
            },
          });

          if (recurringTx) {
            const newCurrent = Math.max(recurringTx.currentInstallment ?? 0, installmentNumber);
            const isComplete = newCurrent >= totalInstallments;

            let nextDate: Date | null = null;
            if (!isComplete) {
              nextDate = new Date(itemDate);
              nextDate.setMonth(nextDate.getMonth() + 1);
            }

            recurringTx = await tx.recurringTransaction.update({
              where: { id: recurringTx.id },
              data: {
                currentInstallment: newCurrent,
                lastExecutionDate: itemDate,
                nextExecutionDate: nextDate,
                isActive: !isComplete,
              },
            });
          } else {
            const isComplete = installmentNumber >= totalInstallments;
            let nextDate: Date | null = null;
            if (!isComplete) {
              nextDate = new Date(itemDate);
              nextDate.setMonth(nextDate.getMonth() + 1);
            }

            recurringTx = await tx.recurringTransaction.create({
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
                currentInstallment: installmentNumber,
                originalAmount: itemAmount * totalInstallments,
              },
            });
          }

          recurringTransactionId = recurringTx.id;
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

    return { createdExpenseIds, count: createdExpenseIds.length };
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
