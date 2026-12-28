import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import {
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { StatementService } from './statement.service';
import { PrismaService } from '../common/prisma.service';
import { PdfStatementParser } from './parsers/pdf-statement.parser';
import { StatementPasswordCrypto } from '../common/statement-password.crypto';
import { AnomalyService } from '../anomaly/anomaly.service';
import { CategorySuggestionService } from '../category/category-suggestion.service';

// Mock fs
jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  existsSync: jest.fn().mockReturnValue(true),
  mkdirSync: jest.fn(),
  writeFileSync: jest.fn(),
  unlinkSync: jest.fn(),
}));

jest.mock('path', () => ({
  ...jest.requireActual('path'),
  join: jest.fn().mockReturnValue('/tmp/test-preview.pdf'),
}));

jest.mock('crypto', () => ({
  ...jest.requireActual('crypto'),
  randomUUID: jest.fn().mockReturnValue('preview-uuid-1'),
}));

describe('StatementService', () => {
  let service: StatementService;
  let prisma: jest.Mocked<PrismaService>;
  let pdfParser: jest.Mocked<PdfStatementParser>;
  let config: jest.Mocked<ConfigService>;
  let categorySuggestion: jest.Mocked<CategorySuggestionService>;

  const mockCard = {
    id: 'card-1',
    groupId: 'circle-1',
    bankName: 'Santander',
    cardType: 'Visa',
    lastFourDigits: '1234',
  };

  const mockParsedStatement = {
    closingDate: new Date('2026-01-31'),
    dueDate: new Date('2026-02-15'),
    totalAmount: 50000,
    minPayment: 5000,
    currency: 'ARS',
    items: [
      {
        date: new Date('2026-01-15'),
        description: 'Supermarket X',
        amount: 5000,
        currency: 'ARS',
      },
      {
        date: new Date('2026-01-20'),
        description: 'Gas Station',
        amount: 3000,
        currency: 'ARS',
      },
    ],
  };

  const mockFile = {
    buffer: Buffer.from('fake-pdf-content'),
    mimetype: 'application/pdf',
    size: 1024 * 1024, // 1MB
    originalname: 'statement.pdf',
  } as Express.Multer.File;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StatementService,
        {
          provide: PrismaService,
          useValue: {
            creditCard: {
              findFirst: jest.fn(),
              update: jest.fn(),
            },
            cardStatement: {
              create: jest.fn(),
              findFirst: jest.fn(),
              findUnique: jest.fn(),
              update: jest.fn(),
            },
            statementItem: {
              createMany: jest.fn(),
              update: jest.fn(),
              findMany: jest.fn().mockResolvedValue([]),
            },
            category: {
              findFirst: jest.fn(),
              findMany: jest.fn().mockResolvedValue([]),
            },
            transaction: {
              create: jest.fn(),
              update: jest.fn(),
              findMany: jest.fn().mockResolvedValue([]),
            },
            recurringTransaction: {
              findFirst: jest.fn(),
              findMany: jest.fn().mockResolvedValue([]),
              create: jest.fn(),
              update: jest.fn(),
            },
            $transaction: jest.fn((cb) => cb(prisma)),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string, defaultValue?: any) => {
              const config: Record<string, any> = {
                STATEMENT_MAX_SIZE_MB: 10,
                STATEMENT_TEMP_DIR: './uploads/statements',
              };
              return config[key] ?? defaultValue;
            }),
          },
        },
        {
          provide: PdfStatementParser,
          useValue: {
            parse: jest.fn(),
            parseText: jest.fn(),
          },
        },
        {
          provide: StatementPasswordCrypto,
          useValue: {
            encrypt: jest.fn().mockReturnValue('enc:iv:tag'),
            decrypt: jest.fn().mockReturnValue('password'),
          },
        },
        {
          provide: AnomalyService,
          useValue: {
            detectAnomaliesForCircle: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: CategorySuggestionService,
          useValue: {
            suggestCategories: jest.fn().mockResolvedValue([]),
            suggestCategory: jest.fn().mockResolvedValue(null),
            learnRule: jest.fn().mockResolvedValue(true),
          },
        },
      ],
    }).compile();

    service = module.get<StatementService>(StatementService);
    prisma = module.get(PrismaService);
    pdfParser = module.get(PdfStatementParser);
    config = module.get(ConfigService);
    categorySuggestion = module.get(CategorySuggestionService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  // ─── Upload and Parse ────────────────────────────────────────────

  describe('uploadAndParse', () => {
    it('should parse a valid PDF statement', async () => {
      (prisma.creditCard.findFirst as jest.Mock).mockResolvedValue(mockCard);
      (pdfParser.parse as jest.Mock).mockResolvedValue(mockParsedStatement);
      (prisma.cardStatement.create as jest.Mock).mockResolvedValue({
        id: 'preview-uuid-1',
        cardId: 'card-1',
      });
      (prisma.statementItem.createMany as jest.Mock).mockResolvedValue({ count: 2 });

      const result = await service.uploadAndParse('card-1', 'circle-1', mockFile);

      expect(result.previewId).toBe('preview-uuid-1');
      expect(result.totalAmount).toBe(50000);
      expect(result.items).toHaveLength(2);
    });

    it('should throw NotFoundException for non-existent card', async () => {
      (prisma.creditCard.findFirst as jest.Mock).mockResolvedValue(null);

      await expect(
        service.uploadAndParse('card-99', 'circle-1', mockFile),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException for unsupported file format', async () => {
      (prisma.creditCard.findFirst as jest.Mock).mockResolvedValue(mockCard);

      const unsupportedFile = {
        ...mockFile,
        mimetype: 'image/png',
      } as Express.Multer.File;

      await expect(
        service.uploadAndParse('card-1', 'circle-1', unsupportedFile),
      ).rejects.toThrow(BadRequestException);
    });

    it('should accept PDF files', async () => {
      (prisma.creditCard.findFirst as jest.Mock).mockResolvedValue(mockCard);
      (pdfParser.parse as jest.Mock).mockResolvedValue(mockParsedStatement);
      (prisma.cardStatement.create as jest.Mock).mockResolvedValue({ id: 'preview-1' });
      (prisma.statementItem.createMany as jest.Mock).mockResolvedValue({ count: 0 });

      await service.uploadAndParse('card-1', 'circle-1', mockFile);

      expect(pdfParser.parse).toHaveBeenCalled();
    });

    it('should accept plain text files', async () => {
      (prisma.creditCard.findFirst as jest.Mock).mockResolvedValue(mockCard);
      (pdfParser.parseText as jest.Mock).mockReturnValue(mockParsedStatement);
      (prisma.cardStatement.create as jest.Mock).mockResolvedValue({ id: 'preview-1' });
      (prisma.statementItem.createMany as jest.Mock).mockResolvedValue({ count: 0 });

      const textFile = {
        ...mockFile,
        mimetype: 'text/plain',
      } as Express.Multer.File;

      await service.uploadAndParse('card-1', 'circle-1', textFile);

      expect(pdfParser.parseText).toHaveBeenCalled();
    });

    it('should throw BadRequestException for file exceeding 10MB', async () => {
      (prisma.creditCard.findFirst as jest.Mock).mockResolvedValue(mockCard);

      const largeFile = {
        ...mockFile,
        size: 11 * 1024 * 1024, // 11MB
      } as Express.Multer.File;

      await expect(
        service.uploadAndParse('card-1', 'circle-1', largeFile),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException when parsing fails', async () => {
      (prisma.creditCard.findFirst as jest.Mock).mockResolvedValue(mockCard);
      (pdfParser.parse as jest.Mock).mockRejectedValue(new Error('Parse error'));

      await expect(
        service.uploadAndParse('card-1', 'circle-1', mockFile),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // ─── Accept Statement Items ──────────────────────────────────────

  describe('acceptItems', () => {
    const mockStatement = {
      id: 'preview-1',
      cardId: 'card-1',
      isConfirmed: false,
      filePath: '/tmp/test-preview.pdf',
      card: { groupId: 'circle-1' },
      items: [
        {
          id: 'item-1',
          date: new Date('2026-01-15'),
          description: 'Supermarket X',
          amount: 5000,
          currency: 'ARS',
        },
      ],
    };

    it('should create expense records from statement items', async () => {
      (prisma.cardStatement.findUnique as jest.Mock).mockResolvedValue(mockStatement);
      (prisma.category.findFirst as jest.Mock).mockResolvedValue({ id: 'cat-1', isDefault: true });
      (prisma.transaction.create as jest.Mock).mockResolvedValue({ id: 'tx-1' });
      (prisma.statementItem.update as jest.Mock).mockResolvedValue({});
      (prisma.cardStatement.update as jest.Mock).mockResolvedValue({ ...mockStatement, isConfirmed: true });

      const result = await service.acceptItems('preview-1', 'user-1', 'circle-1', {
        items: [{ statementItemId: 'item-1' }],
      });

      expect(result.createdExpenseIds).toContain('tx-1');
      expect(prisma.cardStatement.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ isConfirmed: true }) }),
      );
    });

    it('should throw NotFoundException for non-existent preview', async () => {
      (prisma.cardStatement.findUnique as jest.Mock).mockResolvedValue(null);

      await expect(
        service.acceptItems('preview-99', 'user-1', 'circle-1', { items: [{ statementItemId: 'item-1' }] }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw ConflictException for already confirmed statement', async () => {
      (prisma.cardStatement.findUnique as jest.Mock).mockResolvedValue({ ...mockStatement, isConfirmed: true });

      await expect(
        service.acceptItems('preview-1', 'user-1', 'circle-1', { items: [{ statementItemId: 'item-1' }] }),
      ).rejects.toThrow(ConflictException);
    });

    it('should purge temp file after accepting items', async () => {
      (prisma.cardStatement.findUnique as jest.Mock).mockResolvedValue(mockStatement);
      (prisma.category.findFirst as jest.Mock).mockResolvedValue({ id: 'cat-1', isDefault: true });
      (prisma.transaction.create as jest.Mock).mockResolvedValue({ id: 'tx-1' });
      (prisma.statementItem.update as jest.Mock).mockResolvedValue({});
      (prisma.cardStatement.update as jest.Mock).mockResolvedValue({ ...mockStatement, isConfirmed: true });

      const fs = require('fs');
      await service.acceptItems('preview-1', 'user-1', 'circle-1', { items: [{ statementItemId: 'item-1' }] });

      expect(fs.unlinkSync).toHaveBeenCalledWith('/tmp/test-preview.pdf');
    });

    it('should link accepted items to created transactions', async () => {
      (prisma.cardStatement.findUnique as jest.Mock).mockResolvedValue(mockStatement);
      (prisma.category.findFirst as jest.Mock).mockResolvedValue({ id: 'cat-1', isDefault: true });
      (prisma.transaction.create as jest.Mock).mockResolvedValue({ id: 'tx-2' });
      (prisma.statementItem.update as jest.Mock).mockResolvedValue({});
      (prisma.cardStatement.update as jest.Mock).mockResolvedValue({ ...mockStatement, isConfirmed: true });

      await service.acceptItems('preview-1', 'user-1', 'circle-1', { items: [{ statementItemId: 'item-1' }] });

      expect(prisma.statementItem.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'item-1' }, data: { matchedTransactionId: 'tx-2' } }),
      );
    });

    it('should learn a rule when an explicit category is accepted', async () => {
      (prisma.cardStatement.findUnique as jest.Mock).mockResolvedValue(mockStatement);
      (prisma.category.findMany as jest.Mock).mockResolvedValue([{ id: 'cat-2' }]);
      (prisma.category.findFirst as jest.Mock).mockResolvedValue({ id: 'cat-1', isDefault: true });
      (prisma.transaction.create as jest.Mock).mockResolvedValue({ id: 'tx-1' });
      (prisma.statementItem.update as jest.Mock).mockResolvedValue({});
      (prisma.cardStatement.update as jest.Mock).mockResolvedValue({ ...mockStatement, isConfirmed: true });

      await service.acceptItems('preview-1', 'user-1', 'circle-1', {
        items: [{ statementItemId: 'item-1', categoryId: 'cat-2' }],
      });

      expect(categorySuggestion.learnRule).toHaveBeenCalledWith(
        'circle-1',
        'cat-2',
        { description: 'Supermarket X' },
      );
      expect(prisma.transaction.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ categoryId: 'cat-2' }),
        }),
      );
    });

    it('should not learn a rule when the item uses the default category', async () => {
      (prisma.cardStatement.findUnique as jest.Mock).mockResolvedValue(mockStatement);
      (prisma.category.findFirst as jest.Mock).mockResolvedValue({ id: 'cat-1', isDefault: true });
      (prisma.transaction.create as jest.Mock).mockResolvedValue({ id: 'tx-1' });
      (prisma.statementItem.update as jest.Mock).mockResolvedValue({});
      (prisma.cardStatement.update as jest.Mock).mockResolvedValue({ ...mockStatement, isConfirmed: true });

      await service.acceptItems('preview-1', 'user-1', 'circle-1', {
        items: [{ statementItemId: 'item-1' }],
      });

      expect(categorySuggestion.learnRule).not.toHaveBeenCalled();
    });

    it('should reject an explicit category from another circle', async () => {
      (prisma.cardStatement.findUnique as jest.Mock).mockResolvedValue(mockStatement);
      (prisma.category.findMany as jest.Mock).mockResolvedValue([]);

      await expect(
        service.acceptItems('preview-1', 'user-1', 'circle-1', {
          items: [{ statementItemId: 'item-1', categoryId: 'cat-other' }],
        }),
      ).rejects.toThrow(BadRequestException);
      expect(categorySuggestion.learnRule).not.toHaveBeenCalled();
    });
  });

  describe('reconcileStatement', () => {
    it('includes suggested categories from the suggestion service', async () => {
      const mockStatement = {
        id: 'preview-1',
        cardId: 'card-1',
        closeDate: new Date('2026-01-31'),
        dueDate: new Date('2026-02-15'),
        totalAmount: 5000,
        minPayment: 1000,
        currency: 'ARS',
        isConfirmed: false,
        filePath: null,
        card: {
          groupId: 'circle-1',
          lastFourDigits: '1234',
          bankName: 'Santander',
          financingRate: null,
        },
        items: [
          {
            id: 'item-1',
            date: new Date('2026-01-15'),
            description: 'MERPAGO*EBANXSA',
            amount: 5000,
            currency: 'ARS',
            installmentNumber: null,
            totalInstallments: null,
          },
        ],
      };
      (prisma.cardStatement.findUnique as jest.Mock).mockResolvedValue(mockStatement);
      (categorySuggestion.suggestCategories as jest.Mock).mockResolvedValue([
        { categoryId: 'cat-transport', source: 'rule' },
      ]);

      const result = await service.reconcileStatement('preview-1', 'circle-1');

      expect(result.items[0].suggestedCategoryId).toBe('cat-transport');
      expect(categorySuggestion.suggestCategories).toHaveBeenCalledWith(
        'circle-1',
        [{ description: 'MERPAGO*EBANXSA', merchantName: 'MERPAGO*EBANXSA' }],
      );
    });
  });

  // ─── Installment Reconciliation Regression (UAT 2673) ─────────────

  describe('installment reconciliation regression', () => {
    const CARD_ID = '7e0d3f39-7bde-4fff-a0b5-16532009e2c5';
    const PLAN_ID = '61222f13';
    const CUOTA_1_ID = 'd11227a5';
    const CUOTA_2_ID = 'c54ad646';
    const CUOTA_3_ID = '5656ccf4';
    const STATEMENT_ITEM_ID = 'stmt-item-cuota-2';

    const plan = {
      id: PLAN_ID,
      groupId: 'circle-1',
      userId: 'user-1',
      type: 'expense',
      description: 'Compra en cuotas',
      merchantName: 'MERPAGO*FERRETERIAFRE',
      amount: 121333.34,
      currency: 'ARS',
      categoryId: 'cat-1',
      paymentMethod: 'card',
      cardId: CARD_ID,
      frequency: 'monthly',
      interval: 1,
      dayOfMonth: 26,
      startDate: new Date('2026-10-26'),
      lastExecutionDate: new Date('2026-11-26'),
      nextExecutionDate: new Date('2026-12-26'),
      isActive: true,
      totalInstallments: 3,
      currentInstallment: 2,
      originalAmount: 364000.02,
    };

    const cuota1 = {
      id: CUOTA_1_ID,
      groupId: 'circle-1',
      type: 'expense',
      amount: 121333.34,
      currency: 'ARS',
      description: 'Compra en cuotas',
      merchantName: 'MERPAGO*FERRETERIAFRE',
      source: 'statement',
      confirmationStatus: 'confirmed',
      transactionDate: new Date('2026-10-26'),
      paymentMethod: 'card',
      cardId: CARD_ID,
      installmentNumber: 1,
      recurringTransactionId: PLAN_ID,
      recurringTransaction: { id: PLAN_ID, totalInstallments: 3 },
    };

    const cuota2 = {
      id: CUOTA_2_ID,
      groupId: 'circle-1',
      type: 'expense',
      amount: 121333.34,
      currency: 'ARS',
      description: 'Compra en cuotas',
      merchantName: 'MERPAGO*FERRETERIAFRE',
      source: 'recurring',
      confirmationStatus: 'pending_confirmation',
      transactionDate: new Date('2026-11-26'),
      paymentMethod: 'card',
      cardId: CARD_ID,
      installmentNumber: 2,
      recurringTransactionId: PLAN_ID,
      recurringTransaction: { id: PLAN_ID, totalInstallments: 3 },
      matchedStatementItems: [],
    };

    const cuota3 = {
      id: CUOTA_3_ID,
      groupId: 'circle-1',
      type: 'expense',
      amount: 121333.34,
      currency: 'ARS',
      description: 'Compra en cuotas',
      merchantName: 'MERPAGO*FERRETERIAFRE',
      source: 'recurring',
      confirmationStatus: 'pending_confirmation',
      transactionDate: new Date('2026-12-26'),
      paymentMethod: 'card',
      cardId: CARD_ID,
      installmentNumber: 3,
      recurringTransactionId: PLAN_ID,
      recurringTransaction: { id: PLAN_ID, totalInstallments: 3 },
      matchedStatementItems: [],
    };

    const statementItem = {
      id: STATEMENT_ITEM_ID,
      statementId: 'preview-uat-2',
      date: new Date('2026-10-26'),
      description: '572025* MERPAGO*FERRETERIAFR Cuota 02/03',
      amount: 121333.33,
      currency: 'ARS',
      installmentNumber: 2,
      totalInstallments: 3,
      matchedTransactionId: null,
    };

    const statement = {
      id: 'preview-uat-2',
      cardId: CARD_ID,
      closeDate: new Date('2026-12-23'),
      dueDate: new Date('2027-01-05'),
      totalAmount: 121333.33,
      minPayment: 12133.33,
      currency: 'ARS',
      isConfirmed: false,
      filePath: null,
      card: {
        id: CARD_ID,
        groupId: 'circle-1',
        lastFourDigits: '2673',
        bankName: 'Supervielle',
        financingRate: null,
      },
      items: [statementItem],
    };

    it('marks the pending installment 02/03 as matched to the existing cuota on preview', async () => {
      const otherCardCuota = {
        ...cuota2,
        id: 'other-card-cuota',
        cardId: 'another-card-id',
      };
      (prisma.cardStatement.findUnique as jest.Mock).mockResolvedValue(statement);
      (prisma.statementItem.findMany as jest.Mock).mockResolvedValue([]);
      (prisma.transaction.findMany as jest.Mock).mockResolvedValue([
        cuota1,
        otherCardCuota,
        cuota2,
        cuota3,
      ]);

      const result = await service.reconcileStatement('preview-uat-2', 'circle-1');

      expect(result.items).toHaveLength(1);
      expect(result.items[0].matched).toBe(true);
      expect(result.items[0].matchedExpense).toEqual(
        expect.objectContaining({
          id: CUOTA_2_ID,
          source: 'recurring',
          paymentMethod: 'card',
        }),
      );
      expect(result.summary).toEqual({ total: 1, matched: 1, unmatched: 0 });
    });

    it('does not match an installment from a different card', async () => {
      const otherCardCuota = {
        ...cuota2,
        id: 'other-card-cuota',
        cardId: 'another-card-id',
      };
      (prisma.cardStatement.findUnique as jest.Mock).mockResolvedValue(statement);
      (prisma.statementItem.findMany as jest.Mock).mockResolvedValue([]);
      (prisma.transaction.findMany as jest.Mock).mockResolvedValue([
        cuota1,
        otherCardCuota,
        cuota3,
      ]);

      const result = await service.reconcileStatement('preview-uat-2', 'circle-1');

      expect(result.items[0].matched).toBe(false);
      expect(result.items[0].matchedExpense).toBeNull();
    });

    it('reuses the existing plan and reconciles cuota 2 instead of creating duplicate expenses or plans', async () => {
      (prisma.cardStatement.findUnique as jest.Mock).mockResolvedValue(statement);
      (prisma.category.findFirst as jest.Mock).mockResolvedValue({ id: 'cat-1', isDefault: true });
      (prisma.recurringTransaction.findMany as jest.Mock).mockResolvedValue([plan]);
      (prisma.transaction.findMany as jest.Mock).mockImplementation(async (args: any) => {
        if (args?.include?.recurringTransaction) {
          return [{ ...cuota2, recurringTransaction: plan }];
        }
        return [cuota2];
      });
      (prisma.recurringTransaction.update as jest.Mock).mockResolvedValue({
        ...plan,
        currentInstallment: 2,
        nextExecutionDate: new Date('2026-12-26'),
      });
      (prisma.transaction.update as jest.Mock).mockResolvedValue({ ...cuota2, confirmationStatus: 'confirmed' });
      (prisma.statementItem.update as jest.Mock).mockResolvedValue({});
      (prisma.cardStatement.update as jest.Mock).mockResolvedValue({ ...statement, isConfirmed: true });

      const result = await service.acceptItems('preview-uat-2', 'user-1', 'circle-1', {
        items: [{ statementItemId: STATEMENT_ITEM_ID }],
      });

      expect(prisma.recurringTransaction.create).not.toHaveBeenCalled();
      expect(prisma.transaction.create).not.toHaveBeenCalled();
      expect(prisma.recurringTransaction.update).toHaveBeenCalledWith({
        where: { id: PLAN_ID },
        data: expect.objectContaining({
          currentInstallment: 2,
          nextExecutionDate: new Date('2026-12-26'),
          isActive: true,
        }),
      });
      expect(prisma.transaction.update).toHaveBeenCalledWith({
        where: { id: CUOTA_2_ID },
        data: expect.objectContaining({ confirmationStatus: 'confirmed' }),
      });
      expect(prisma.statementItem.update).toHaveBeenCalledWith({
        where: { id: STATEMENT_ITEM_ID },
        data: { matchedTransactionId: CUOTA_2_ID },
      });
      expect(result.createdExpenseIds).toEqual([]);
      expect(result.reconciledExpenseIds).toEqual([CUOTA_2_ID]);
      expect(result.count).toBe(1);
    });

    it('does not reactivate or schedule an extra installment when the plan already generated cuota 3', async () => {
      const completedPlan = {
        ...plan,
        currentInstallment: 3,
        nextExecutionDate: null,
        isActive: false,
        lastExecutionDate: new Date('2026-12-26'),
      };
      (prisma.cardStatement.findUnique as jest.Mock).mockResolvedValue(statement);
      (prisma.category.findFirst as jest.Mock).mockResolvedValue({ id: 'cat-1', isDefault: true });
      (prisma.recurringTransaction.findMany as jest.Mock).mockResolvedValue([completedPlan]);
      (prisma.transaction.findMany as jest.Mock).mockResolvedValue([cuota2]);
      (prisma.recurringTransaction.update as jest.Mock).mockResolvedValue(completedPlan);
      (prisma.transaction.update as jest.Mock).mockResolvedValue({ ...cuota2, confirmationStatus: 'confirmed' });
      (prisma.statementItem.update as jest.Mock).mockResolvedValue({});
      (prisma.cardStatement.update as jest.Mock).mockResolvedValue({ ...statement, isConfirmed: true });

      await service.acceptItems('preview-uat-2', 'user-1', 'circle-1', {
        items: [{ statementItemId: STATEMENT_ITEM_ID }],
      });

      expect(prisma.recurringTransaction.create).not.toHaveBeenCalled();
      expect(prisma.transaction.create).not.toHaveBeenCalled();
      expect(prisma.recurringTransaction.update).toHaveBeenCalledWith({
        where: { id: PLAN_ID },
        data: expect.objectContaining({
          currentInstallment: 3,
          nextExecutionDate: null,
          isActive: false,
        }),
      });
    });

    it('is idempotent when the statement item is already reconciled with the existing cuota', async () => {
      const alreadyReconciledStatement = {
        ...statement,
        items: [
          {
            ...statementItem,
            matchedTransactionId: CUOTA_2_ID,
          },
        ],
      };
      (prisma.cardStatement.findUnique as jest.Mock).mockResolvedValue(alreadyReconciledStatement);
      (prisma.category.findFirst as jest.Mock).mockResolvedValue({ id: 'cat-1', isDefault: true });
      (prisma.cardStatement.update as jest.Mock).mockResolvedValue({
        ...alreadyReconciledStatement,
        isConfirmed: true,
      });

      const result = await service.acceptItems('preview-uat-2', 'user-1', 'circle-1', {
        items: [{ statementItemId: STATEMENT_ITEM_ID }],
      });

      expect(prisma.transaction.create).not.toHaveBeenCalled();
      expect(prisma.transaction.update).not.toHaveBeenCalled();
      expect(prisma.recurringTransaction.create).not.toHaveBeenCalled();
      expect(prisma.recurringTransaction.update).not.toHaveBeenCalled();
      expect(prisma.statementItem.update).not.toHaveBeenCalled();
      expect(result.createdExpenseIds).toEqual([]);
      expect(result.reconciledExpenseIds).toEqual([]);
      expect(prisma.cardStatement.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { isConfirmed: true } }),
      );
    });
  });
});