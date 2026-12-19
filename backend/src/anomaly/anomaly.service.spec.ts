import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { NotFoundException } from '@nestjs/common';
import { AnomalyService } from './anomaly.service';
import { PrismaService } from '../common/prisma.service';

describe('AnomalyService', () => {
  let service: AnomalyService;
  let prisma: jest.Mocked<PrismaService>;
  let config: jest.Mocked<ConfigService>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AnomalyService,
        {
          provide: PrismaService,
          useValue: {
            familyGroup: {
              findMany: jest.fn(),
            },
            statementItem: {
              findMany: jest.fn(),
              update: jest.fn(),
            },
            transaction: {
              findMany: jest.fn(),
              findFirst: jest.fn(),
              delete: jest.fn(),
            },
            anomalyAlert: {
              findFirst: jest.fn(),
              findMany: jest.fn(),
              create: jest.fn(),
              update: jest.fn(),
              updateMany: jest.fn(),
              count: jest.fn(),
            },
            $transaction: jest.fn((cb) => cb(prisma)),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string, defaultValue?: any) => {
              const config: Record<string, any> = {
                ANOMALY_ORPHAN_THRESHOLD_DAYS: 30,
              };
              return config[key] ?? defaultValue;
            }),
          },
        },
      ],
    }).compile();

    service = module.get<AnomalyService>(AnomalyService);
    prisma = module.get(PrismaService);
    config = module.get(ConfigService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  // ─── Amount Discrepancy Detection ────────────────────────────────

  describe('detectAnomaliesForCircle - amount discrepancy', () => {
    it('should flag expense with same merchant/date but different amount as alert', async () => {
      const manualExpense = {
        id: 'tx-1',
        groupId: 'circle-1',
        merchantName: 'Supermarket X',
        transactionDate: new Date('2026-01-15'),
        amount: 4500,
        source: 'manual',
        confirmationStatus: 'confirmed',
      };

      const statementItem = {
        id: 'stmt-item-1',
        description: 'Supermarket X',
        date: new Date('2026-01-15'),
        amount: 5000,
      };

      (prisma.statementItem.findMany as jest.Mock).mockResolvedValue([statementItem]);
      (prisma.transaction.findMany as jest.Mock).mockResolvedValue([manualExpense]);
      (prisma.anomalyAlert.findFirst as jest.Mock).mockResolvedValue(null);
      (prisma.anomalyAlert.create as jest.Mock).mockResolvedValue({ id: 'alert-1' });

      await service.detectAnomaliesForCircle('circle-1');

      expect(prisma.anomalyAlert.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            alertType: 'amount_discrepancy',
            severity: 'alert',
            status: 'open',
          }),
        }),
      );
    });

    it('should NOT flag expense when amounts match', async () => {
      const manualExpense = {
        id: 'tx-1',
        groupId: 'circle-1',
        merchantName: 'Supermarket X',
        transactionDate: new Date('2026-01-15'),
        amount: 5000,
        source: 'manual',
        confirmationStatus: 'confirmed',
      };

      const statementItem = {
        id: 'stmt-item-1',
        description: 'Supermarket X',
        date: new Date('2026-01-15'),
        amount: 5000,
      };

      (prisma.statementItem.findMany as jest.Mock).mockResolvedValue([statementItem]);
      (prisma.transaction.findMany as jest.Mock).mockResolvedValue([manualExpense]);

      await service.detectAnomaliesForCircle('circle-1');

      expect(prisma.anomalyAlert.create).not.toHaveBeenCalled();
    });

    it('should NOT create duplicate alert if one already exists', async () => {
      const manualExpense = {
        id: 'tx-1',
        groupId: 'circle-1',
        merchantName: 'Supermarket X',
        transactionDate: new Date('2026-01-15'),
        amount: 4500,
        source: 'manual',
        confirmationStatus: 'confirmed',
      };

      const statementItem = {
        id: 'stmt-item-1',
        description: 'Supermarket X',
        date: new Date('2026-01-15'),
        amount: 5000,
      };

      (prisma.statementItem.findMany as jest.Mock).mockResolvedValue([statementItem]);
      (prisma.transaction.findMany as jest.Mock).mockResolvedValue([manualExpense]);
      (prisma.anomalyAlert.findFirst as jest.Mock).mockResolvedValue({ id: 'existing-alert' });

      await service.detectAnomaliesForCircle('circle-1');

      expect(prisma.anomalyAlert.create).not.toHaveBeenCalled();
    });
  });

  // ─── Orphaned Duplicate Detection ────────────────────────────────

  describe('detectAnomaliesForCircle - orphaned duplicate', () => {
    it('should flag orphaned expense older than 30 days as critical', async () => {
      const orphanedExpense = {
        id: 'tx-2',
        groupId: 'circle-1',
        merchantName: 'Unknown Store',
        transactionDate: new Date(Date.now() - 35 * 24 * 60 * 60 * 1000), // 35 days ago
        amount: 2000,
        source: 'manual',
        confirmationStatus: 'confirmed',
      };

      (prisma.statementItem.findMany as jest.Mock).mockResolvedValue([]);
      (prisma.transaction.findMany as jest.Mock).mockResolvedValue([orphanedExpense]);
      (prisma.anomalyAlert.findFirst as jest.Mock).mockResolvedValue(null);
      (prisma.anomalyAlert.create as jest.Mock).mockResolvedValue({ id: 'alert-2' });

      await service.detectAnomaliesForCircle('circle-1');

      expect(prisma.anomalyAlert.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            alertType: 'orphaned_duplicate',
            severity: 'critical',
            status: 'open',
          }),
        }),
      );
    });

    it('should NOT flag orphaned expense younger than 30 days', async () => {
      const recentExpense = {
        id: 'tx-3',
        groupId: 'circle-1',
        merchantName: 'New Store',
        transactionDate: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000), // 10 days ago
        amount: 1000,
        source: 'manual',
        confirmationStatus: 'confirmed',
      };

      (prisma.statementItem.findMany as jest.Mock).mockResolvedValue([]);
      (prisma.transaction.findMany as jest.Mock).mockResolvedValue([recentExpense]);

      await service.detectAnomaliesForCircle('circle-1');

      expect(prisma.anomalyAlert.create).not.toHaveBeenCalled();
    });

    it('should NOT flag expense if matching statement item exists within 7 days', async () => {
      const expense = {
        id: 'tx-4',
        groupId: 'circle-1',
        merchantName: 'Store A',
        transactionDate: new Date(Date.now() - 35 * 24 * 60 * 60 * 1000),
        amount: 3000,
        source: 'manual',
        confirmationStatus: 'confirmed',
      };

      const nearbyStatementItem = {
        id: 'stmt-item-2',
        description: 'Store A',
        date: new Date(Date.now() - 33 * 24 * 60 * 60 * 1000), // within 7 days
        amount: 3000,
      };

      (prisma.statementItem.findMany as jest.Mock).mockResolvedValue([nearbyStatementItem]);
      (prisma.transaction.findMany as jest.Mock).mockResolvedValue([expense]);
      (prisma.anomalyAlert.findFirst as jest.Mock).mockResolvedValue(null);

      await service.detectAnomaliesForCircle('circle-1');

      // Should NOT create orphaned_duplicate alert since there's a nearby match
      expect(prisma.anomalyAlert.create).not.toHaveBeenCalled();
    });
  });

  // ─── Possible Duplicate Detection ───────────────────────────────

  describe('detectAnomaliesForCircle - possible duplicates', () => {
    const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const makeExpense = (overrides: Record<string, unknown> = {}) => ({
      id: 'tx-dup-1',
      groupId: 'circle-1',
      type: 'expense',
      source: 'manual',
      confirmationStatus: 'confirmed',
      currency: 'ARS',
      amount: 155334.24,
      merchantName: 'Fernanda Ocampo',
      description: 'Fernanda Ocampo: 155334,24 mosquiteros',
      transactionDate: daysAgo(2),
      matchedStatementItems: [],
      ...overrides,
    });

    beforeEach(() => {
      (prisma.statementItem.findMany as jest.Mock).mockResolvedValue([]);
      (prisma.anomalyAlert.findFirst as jest.Mock).mockResolvedValue(null);
      (prisma.anomalyAlert.create as jest.Mock).mockResolvedValue({ id: 'alert-dup' });
    });

    it('flags two similar manual expenses within 7 days as possible_duplicate', async () => {
      const first = makeExpense({ transactionDate: daysAgo(5) });
      const second = makeExpense({ id: 'tx-dup-2', transactionDate: daysAgo(2) });
      (prisma.transaction.findMany as jest.Mock).mockResolvedValue([first, second]);

      await service.detectAnomaliesForCircle('circle-1');

      expect(prisma.anomalyAlert.create).toHaveBeenCalledTimes(1);
      expect(prisma.anomalyAlert.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            alertType: 'possible_duplicate',
            transactionId: 'tx-dup-1',
            duplicateTransactionId: 'tx-dup-2',
            severity: 'critical',
            status: 'open',
          }),
        }),
      );
    });

    it('does not flag expenses whose amounts differ by more than 0.01', async () => {
      const first = makeExpense();
      const second = makeExpense({ id: 'tx-dup-2', amount: 155334.26 });
      (prisma.transaction.findMany as jest.Mock).mockResolvedValue([first, second]);

      await service.detectAnomaliesForCircle('circle-1');

      expect(prisma.anomalyAlert.create).not.toHaveBeenCalled();
    });

    it('does not flag expenses with different descriptions', async () => {
      const first = makeExpense();
      const second = makeExpense({
        id: 'tx-dup-2',
        merchantName: 'Estacion de servicio Shell',
        description: 'Carga de nafta',
      });
      (prisma.transaction.findMany as jest.Mock).mockResolvedValue([first, second]);

      await service.detectAnomaliesForCircle('circle-1');

      expect(prisma.anomalyAlert.create).not.toHaveBeenCalled();
    });

    it('does not flag similar expenses more than 7 days apart', async () => {
      const first = makeExpense({ transactionDate: daysAgo(2) });
      const second = makeExpense({ id: 'tx-dup-2', transactionDate: daysAgo(10) });
      (prisma.transaction.findMany as jest.Mock).mockResolvedValue([first, second]);

      await service.detectAnomaliesForCircle('circle-1');

      expect(prisma.anomalyAlert.create).not.toHaveBeenCalled();
    });

    it('does not flag recurring transactions', async () => {
      const first = makeExpense({ recurringTransactionId: 'recurring-1' });
      const second = makeExpense({ id: 'tx-dup-2' });
      (prisma.transaction.findMany as jest.Mock).mockResolvedValue([first, second]);

      await service.detectAnomaliesForCircle('circle-1');

      expect(prisma.anomalyAlert.create).not.toHaveBeenCalled();
    });

    it('does not flag expenses already linked to the same statement item', async () => {
      const first = makeExpense({ matchedStatementItems: [{ id: 'stmt-1' }] });
      const second = makeExpense({
        id: 'tx-dup-2',
        matchedStatementItems: [{ id: 'stmt-1' }],
      });
      (prisma.transaction.findMany as jest.Mock).mockResolvedValue([first, second]);

      await service.detectAnomaliesForCircle('circle-1');

      expect(prisma.anomalyAlert.create).not.toHaveBeenCalled();
    });

    it('is idempotent when an alert for the pair already exists', async () => {
      const first = makeExpense();
      const second = makeExpense({ id: 'tx-dup-2' });
      (prisma.transaction.findMany as jest.Mock).mockResolvedValue([first, second]);
      (prisma.anomalyAlert.findFirst as jest.Mock).mockResolvedValue({ id: 'existing-alert' });

      await service.detectAnomaliesForCircle('circle-1');

      expect(prisma.anomalyAlert.create).not.toHaveBeenCalled();
    });

    it('detects a duplicate when a single new expense is created', async () => {
      const first = makeExpense({ transactionDate: daysAgo(4) });
      const second = makeExpense({ id: 'tx-dup-2', transactionDate: daysAgo(2) });
      (prisma.transaction.findFirst as jest.Mock).mockResolvedValue(first);
      (prisma.transaction.findMany as jest.Mock).mockResolvedValue([second]);

      await service.detectPossibleDuplicatesForTransaction('circle-1', 'tx-dup-1');

      expect(prisma.anomalyAlert.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            alertType: 'possible_duplicate',
            transactionId: 'tx-dup-1',
            duplicateTransactionId: 'tx-dup-2',
          }),
        }),
      );
    });

    it('detects duplicates for circles without confirmed statements', async () => {
      const first = makeExpense({ transactionDate: daysAgo(40) });
      const second = makeExpense({ id: 'tx-dup-2', transactionDate: daysAgo(38) });
      (prisma.transaction.findMany as jest.Mock).mockResolvedValue([first, second]);

      await service.detectPossibleDuplicatesForCircle('circle-1');

      expect(prisma.anomalyAlert.create).toHaveBeenCalledTimes(1);
      expect(prisma.anomalyAlert.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            alertType: 'possible_duplicate',
            transactionId: 'tx-dup-1',
            duplicateTransactionId: 'tx-dup-2',
          }),
        }),
      );
    });
  });

  describe('runAnomalyDetection', () => {
    it('only checks duplicates in circles without confirmed statements', async () => {
      const oldDate = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
      const first = {
        id: 'tx-old-1',
        groupId: 'circle-1',
        type: 'expense',
        source: 'manual',
        confirmationStatus: 'confirmed',
        currency: 'ARS',
        amount: 1000,
        merchantName: 'Store',
        description: 'Store purchase',
        transactionDate: oldDate,
        matchedStatementItems: [],
      };
      const second = {
        ...first,
        id: 'tx-old-2',
        transactionDate: new Date(oldDate.getTime() - 24 * 60 * 60 * 1000),
      };
      (prisma.familyGroup.findMany as jest.Mock)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'circle-1' }]);
      (prisma.transaction.findMany as jest.Mock).mockResolvedValue([first, second]);
      (prisma.anomalyAlert.findFirst as jest.Mock).mockResolvedValue(null);
      (prisma.anomalyAlert.create as jest.Mock).mockResolvedValue({ id: 'alert-dup' });

      await service.runAnomalyDetection();

      expect(prisma.anomalyAlert.create).toHaveBeenCalledTimes(1);
      expect(prisma.anomalyAlert.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ alertType: 'possible_duplicate' }),
        }),
      );
    });
  });

  describe('resolvePossibleDuplicate', () => {
    const mockDuplicateAlert = {
      id: 'alert-dup',
      transactionId: 'tx-1',
      duplicateTransactionId: 'tx-2',
      status: 'open',
      alertType: 'possible_duplicate',
    };

    beforeEach(() => {
      (prisma.anomalyAlert.findFirst as jest.Mock).mockResolvedValue(mockDuplicateAlert);
      (prisma.anomalyAlert.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
      (prisma.transaction.delete as jest.Mock).mockResolvedValue(undefined);
    });

    it('keeps the primary expense and removes the duplicate', async () => {
      const result = await service.resolvePossibleDuplicate('alert-dup', 'circle-1', {
        action: 'keep_primary',
      });

      expect(result).toMatchObject({
        status: 'resolved',
        keptExpenseId: 'tx-1',
        removedExpenseId: 'tx-2',
      });
      expect(prisma.anomalyAlert.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            OR: expect.arrayContaining([
              { transactionId: 'tx-2' },
              { duplicateTransactionId: 'tx-2' },
            ]),
          }),
          data: expect.objectContaining({
            status: 'resolved',
            resolutionAction: 'duplicate_kept',
          }),
        }),
      );
      expect(prisma.transaction.delete).toHaveBeenCalledWith({ where: { id: 'tx-2' } });
    });

    it('keeps the duplicate expense and removes the primary', async () => {
      const result = await service.resolvePossibleDuplicate('alert-dup', 'circle-1', {
        action: 'keep_duplicate',
      });

      expect(result).toMatchObject({
        keptExpenseId: 'tx-2',
        removedExpenseId: 'tx-1',
      });
      expect(prisma.transaction.delete).toHaveBeenCalledWith({ where: { id: 'tx-1' } });
    });

    it('marks the pair as not duplicates without deleting data', async () => {
      const result = await service.resolvePossibleDuplicate('alert-dup', 'circle-1', {
        action: 'not_duplicate',
      });

      expect(result.status).toBe('resolved');
      expect(prisma.anomalyAlert.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'resolved',
            resolutionAction: 'not_duplicate',
          }),
        }),
      );
      expect(prisma.transaction.delete).not.toHaveBeenCalled();
    });
  });

  // ─── List Irregular ──────────────────────────────────────────────

  describe('listIrregular', () => {
    it('should return paginated irregular expenses', async () => {
      const mockAlert = {
        id: 'alert-1',
        transactionId: 'tx-1',
        alertType: 'amount_discrepancy',
        severity: 'alert',
        status: 'open',
        statementItemId: 'stmt-1',
        createdAt: new Date(),
        transaction: {
          id: 'tx-1',
          amount: 4500,
          currency: 'ARS',
          description: 'Test',
          merchantName: 'Store',
          transactionDate: new Date(),
          category: { id: 'cat-1', name: 'Alimentación' },
          user: { id: 'user-1', givenName: 'Test' },
        },
      };

      (prisma.anomalyAlert.findMany as jest.Mock).mockResolvedValue([mockAlert]);
      (prisma.anomalyAlert.count as jest.Mock).mockResolvedValue(1);

      const result = await service.listIrregular('circle-1', {});

      expect(result.data).toHaveLength(1);
      expect(result.data[0].severity).toBe('alert');
      expect(result.data[0].expense.card).toBeNull();
      expect(result.data[0].availableActions).toEqual(['associate', 'edit', 'discard']);
    });

    it('should include safe card details for card expenses', async () => {
      (prisma.anomalyAlert.findMany as jest.Mock).mockResolvedValue([
        {
          id: 'alert-card',
          transactionId: 'tx-card',
          duplicateTransactionId: null,
          alertType: 'amount_discrepancy',
          severity: 'alert',
          status: 'open',
          statementItemId: 'stmt-1',
          createdAt: new Date(),
          transaction: {
            id: 'tx-card',
            amount: 4500,
            currency: 'ARS',
            description: 'Card purchase',
            merchantName: 'Store',
            transactionDate: new Date(),
            category: { id: 'cat-1', name: 'Alimentación' },
            user: { id: 'user-1', givenName: 'Test' },
            paymentMethod: 'card',
            cardId: 'card-1',
            card: {
              id: 'card-1',
              bankName: 'Galicia',
              lastFourDigits: '1234',
              tag: 'Visa',
              cardMode: 'credit',
            },
          },
          duplicateTransaction: null,
        },
      ]);
      (prisma.anomalyAlert.count as jest.Mock).mockResolvedValue(1);

      const result = await service.listIrregular('circle-1', {});

      expect(result.data[0].expense.card).toEqual({
        id: 'card-1',
        bankName: 'Galicia',
        lastFourDigits: '1234',
        tag: 'Visa',
        cardMode: 'credit',
      });
      const callArgs = (prisma.anomalyAlert.findMany as jest.Mock).mock.calls[0][0];
      expect(callArgs.include.transaction.include.card.select).toEqual({
        id: true,
        bankName: true,
        lastFourDigits: true,
        tag: true,
        cardMode: true,
      });
      expect(callArgs.include.duplicateTransaction.include.card.select).toEqual({
        id: true,
        bankName: true,
        lastFourDigits: true,
        tag: true,
        cardMode: true,
      });
    });

    it('should prioritize critical over alert severity', async () => {
      (prisma.anomalyAlert.findMany as jest.Mock).mockResolvedValue([]);
      (prisma.anomalyAlert.count as jest.Mock).mockResolvedValue(0);

      await service.listIrregular('circle-1', {});

      const callArgs = (prisma.anomalyAlert.findMany as jest.Mock).mock.calls[0][0];
      expect(callArgs.orderBy).toEqual([{ severity: 'desc' }, { createdAt: 'desc' }]);
    });

    it('should filter by severity', async () => {
      (prisma.anomalyAlert.findMany as jest.Mock).mockResolvedValue([]);
      (prisma.anomalyAlert.count as jest.Mock).mockResolvedValue(0);

      await service.listIrregular('circle-1', { severity: 'critical' });

      const callArgs = (prisma.anomalyAlert.findMany as jest.Mock).mock.calls[0][0];
      expect(callArgs.where.severity).toBe('critical');
    });

    it('should return both expenses and duplicate actions for possible duplicates', async () => {
      const baseExpense = {
        id: 'tx-1',
        amount: 155334.24,
        currency: 'ARS',
        description: 'Fernanda Ocampo: 155334,24 mosquiteros',
        merchantName: 'Fernanda Ocampo',
        transactionDate: new Date(),
        category: { id: 'cat-1', name: 'Hogar' },
        user: { id: 'user-1', givenName: 'Test' },
        paymentMethod: 'card',
        cardId: 'card-1',
        card: {
          id: 'card-1',
          bankName: 'Galicia',
          lastFourDigits: '1234',
          tag: 'Visa',
          cardMode: 'credit',
        },
      };
      (prisma.anomalyAlert.findMany as jest.Mock).mockResolvedValue([
        {
          id: 'alert-dup',
          transactionId: 'tx-1',
          duplicateTransactionId: 'tx-2',
          alertType: 'possible_duplicate',
          severity: 'critical',
          status: 'open',
          statementItemId: null,
          createdAt: new Date(),
          transaction: baseExpense,
          duplicateTransaction: {
            ...baseExpense,
            id: 'tx-2',
            user: { id: 'user-2', givenName: 'Ana' },
            card: { ...baseExpense.card, lastFourDigits: '5678', tag: null },
          },
        },
      ]);
      (prisma.anomalyAlert.count as jest.Mock).mockResolvedValue(1);

      const result = await service.listIrregular('circle-1', {});

      expect(result.data[0].reason).toBe('possible_duplicate');
      expect(result.data[0].expense.id).toBe('tx-1');
      expect(result.data[0].duplicateExpenseId).toBe('tx-2');
      expect(result.data[0].duplicateExpense.id).toBe('tx-2');
      expect(result.data[0].duplicateExpense.userName).toBe('Ana');
      expect(result.data[0].expense.card).toMatchObject({
        lastFourDigits: '1234',
        bankName: 'Galicia',
        tag: 'Visa',
      });
      expect(result.data[0].duplicateExpense.card).toMatchObject({
        lastFourDigits: '5678',
        bankName: 'Galicia',
        tag: null,
      });
      expect(result.data[0].availableActions).toEqual([
        'keep_primary',
        'keep_duplicate',
        'not_duplicate',
      ]);
    });

    it('should not offer associate on orphaned alerts without a statement item', async () => {
      (prisma.anomalyAlert.findMany as jest.Mock).mockResolvedValue([
        {
          id: 'alert-orphan',
          transactionId: 'tx-orphan',
          duplicateTransactionId: null,
          alertType: 'orphaned_duplicate',
          severity: 'critical',
          status: 'open',
          statementItemId: null,
          createdAt: new Date(),
          transaction: {
            id: 'tx-orphan',
            amount: 1000,
            currency: 'ARS',
            description: 'Old expense',
            transactionDate: new Date(),
            category: { id: 'cat-1', name: 'Hogar' },
            user: { id: 'user-1', givenName: 'Test' },
          },
          duplicateTransaction: null,
        },
      ]);
      (prisma.anomalyAlert.count as jest.Mock).mockResolvedValue(1);

      const result = await service.listIrregular('circle-1', {});

      expect(result.data[0].availableActions).toEqual(['edit', 'discard']);
      expect(result.data[0].duplicateExpense).toBeNull();
    });
  });

  // ─── Associate Expense ───────────────────────────────────────────

  describe('associateExpense', () => {
    it('should link expense to statement item and resolve alert', async () => {
      const mockAlert = {
        id: 'alert-1',
        transactionId: 'tx-1',
        status: 'open',
      };
      (prisma.anomalyAlert.findFirst as jest.Mock).mockResolvedValue(mockAlert);
      (prisma.statementItem.update as jest.Mock).mockResolvedValue({});
      (prisma.anomalyAlert.update as jest.Mock).mockResolvedValue({});

      const result = await service.associateExpense('tx-1', 'circle-1', {
        statementItemId: 'stmt-1',
      });

      expect(result.status).toBe('resolved');
      expect(prisma.anomalyAlert.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'resolved',
            resolutionAction: 'associated',
          }),
        }),
      );
    });

    it('should throw NotFoundException if no open alert exists', async () => {
      (prisma.anomalyAlert.findFirst as jest.Mock).mockResolvedValue(null);

      await expect(
        service.associateExpense('tx-1', 'circle-1', { statementItemId: 'stmt-1' }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // ─── Discard Expense ─────────────────────────────────────────────

  describe('discardExpense', () => {
    it('should resolve alert and delete the expense', async () => {
      const mockAlert = {
        id: 'alert-1',
        transactionId: 'tx-1',
        status: 'open',
      };
      (prisma.anomalyAlert.findFirst as jest.Mock).mockResolvedValue(mockAlert);
      (prisma.anomalyAlert.update as jest.Mock).mockResolvedValue({});
      (prisma.transaction.delete as jest.Mock).mockResolvedValue(undefined);

      const result = await service.discardExpense('tx-1', 'circle-1');

      expect(result.status).toBe('resolved');
      expect(prisma.transaction.delete).toHaveBeenCalledWith({
        where: { id: 'tx-1' },
      });
    });

    it('should throw NotFoundException if no open alert exists', async () => {
      (prisma.anomalyAlert.findFirst as jest.Mock).mockResolvedValue(null);

      await expect(
        service.discardExpense('tx-1', 'circle-1'),
      ).rejects.toThrow(NotFoundException);
    });
  });
});