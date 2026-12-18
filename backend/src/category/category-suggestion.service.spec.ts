import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../common/prisma.service';
import {
  CategorySuggestionService,
  normalizeDescriptor,
} from './category-suggestion.service';

describe('CategorySuggestionService', () => {
  let service: CategorySuggestionService;
  let prisma: jest.Mocked<PrismaService>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CategorySuggestionService,
        {
          provide: PrismaService,
          useValue: {
            categoryRule: {
              findMany: jest.fn().mockResolvedValue([]),
              upsert: jest.fn().mockResolvedValue({}),
            },
            category: {
              findMany: jest.fn().mockResolvedValue([
                { id: 'cat-food' },
                { id: 'cat-transport' },
              ]),
              findFirst: jest.fn(),
            },
            transaction: {
              findMany: jest.fn().mockResolvedValue([]),
            },
          },
        },
      ],
    }).compile();

    service = module.get<CategorySuggestionService>(CategorySuggestionService);
    prisma = module.get(PrismaService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('normalizeDescriptor', () => {
    it('normalizes case, accents, punctuation, and whitespace', () => {
      expect(normalizeDescriptor('  MERPAGO*EBANXSA  ')).toBe('merpago ebanxsa');
      expect(normalizeDescriptor('Café & Panadería  N°1')).toBe(
        'cafe panaderia n 1',
      );
      expect(normalizeDescriptor(null)).toBe('');
    });
  });

  describe('suggestCategories', () => {
    it('prefers a learned rule and normalizes statement descriptors', async () => {
      (prisma.categoryRule.findMany as jest.Mock).mockResolvedValue([
        {
          id: 'rule-1',
          groupId: 'circle-1',
          pattern: 'merpago ebanxsa',
          categoryId: 'cat-transport',
          updatedAt: new Date('2026-01-01'),
        },
      ]);

      const result = await service.suggestCategory('circle-1', {
        description: 'MERPAGO*EBANXSA',
      });

      expect(result).toEqual({
        categoryId: 'cat-transport',
        source: 'rule',
      });
      expect(prisma.categoryRule.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { groupId: 'circle-1' } }),
      );
      expect(prisma.transaction.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            groupId: 'circle-1',
            type: 'expense',
            source: 'manual',
            confirmationStatus: 'confirmed',
            isPrivate: false,
          },
        }),
      );
    });

    it('uses the longest matching pattern first', async () => {
      (prisma.categoryRule.findMany as jest.Mock).mockResolvedValue([
        {
          id: 'rule-short',
          pattern: 'uber',
          categoryId: 'cat-transport',
          updatedAt: new Date('2026-01-01'),
        },
        {
          id: 'rule-long',
          pattern: 'uber eats',
          categoryId: 'cat-food',
          updatedAt: new Date('2025-01-01'),
        },
      ]);

      const result = await service.suggestCategory('circle-1', {
        description: 'UBER EATS *ORDER 123',
      });

      expect(result).toEqual({ categoryId: 'cat-food', source: 'rule' });
    });

    it('requires word boundaries instead of matching inside another word', async () => {
      (prisma.categoryRule.findMany as jest.Mock).mockResolvedValue([
        {
          id: 'rule-uber',
          pattern: 'uber',
          categoryId: 'cat-transport',
          updatedAt: new Date('2026-01-01'),
        },
      ]);

      const result = await service.suggestCategory('circle-1', {
        description: 'TUBERIA DEL OESTE',
      });

      expect(result).toBeNull();
    });

    it('tolerates a one-character OCR variant in a multi-token merchant rule', async () => {
      (prisma.categoryRule.findMany as jest.Mock).mockResolvedValue([
        {
          id: 'rule-merpago',
          pattern: 'merpago ebanxsa',
          categoryId: 'cat-transport',
          updatedAt: new Date('2026-01-01'),
        },
      ]);

      const result = await service.suggestCategory('circle-1', {
        merchantName: 'MERPAGO*EBANXA',
        description: 'Pago a MERPAGO*EBANXA',
      });

      expect(result).toEqual({ categoryId: 'cat-transport', source: 'rule' });
    });

    it('does not tolerate two fuzzy tokens in the same rule', async () => {
      (prisma.categoryRule.findMany as jest.Mock).mockResolvedValue([
        {
          id: 'rule-merpago',
          pattern: 'merpago ebanxsa',
          categoryId: 'cat-transport',
          updatedAt: new Date('2026-01-01'),
        },
      ]);

      const result = await service.suggestCategory('circle-1', {
        merchantName: 'MERPAG*EBANXA',
        description: 'Pago a MERPAG*EBANXA',
      });

      expect(result).toBeNull();
    });

    it('allows one OCR edit in long single-token rules but not short ones', async () => {
      (prisma.categoryRule.findMany as jest.Mock).mockResolvedValue([
        {
          id: 'rule-netflix',
          pattern: 'netflix',
          categoryId: 'cat-food',
          updatedAt: new Date('2026-01-01'),
        },
        {
          id: 'rule-coto',
          pattern: 'coto',
          categoryId: 'cat-food',
          updatedAt: new Date('2026-01-01'),
        },
      ]);

      await expect(
        service.suggestCategory('circle-1', { description: 'NETFLX' }),
      ).resolves.toEqual({ categoryId: 'cat-food', source: 'rule' });
      await expect(
        service.suggestCategory('circle-1', { description: 'CATO' }),
      ).resolves.toBeNull();
    });

    it('falls back to the most frequent past label, then the most recent', async () => {
      (prisma.transaction.findMany as jest.Mock).mockResolvedValue([
        {
          description: 'Supermarket X',
          merchantName: 'Supermarket X',
          categoryId: 'cat-food',
          updatedAt: new Date('2026-01-10'),
        },
        {
          description: 'Supermarket X',
          merchantName: 'Supermarket X',
          categoryId: 'cat-food',
          updatedAt: new Date('2026-01-09'),
        },
        {
          description: 'Supermarket X',
          merchantName: 'Supermarket X',
          categoryId: 'cat-transport',
          updatedAt: new Date('2026-01-12'),
        },
      ]);

      const result = await service.suggestCategory('circle-1', {
        description: 'Supermarket X',
      });

      expect(result).toEqual({ categoryId: 'cat-food', source: 'history' });
    });

    it('ignores rules and history from categories outside the circle', async () => {
      (prisma.category.findMany as jest.Mock).mockResolvedValue([
        { id: 'cat-food' },
      ]);
      (prisma.categoryRule.findMany as jest.Mock).mockResolvedValue([
        {
          id: 'rule-foreign',
          pattern: 'merpago ebanxsa',
          categoryId: 'cat-other-circle',
          updatedAt: new Date('2026-01-01'),
        },
      ]);
      (prisma.transaction.findMany as jest.Mock).mockResolvedValue([
        {
          description: 'MERPAGO*EBANXSA',
          merchantName: 'MERPAGO*EBANXSA',
          categoryId: 'cat-other-circle',
          updatedAt: new Date('2026-01-01'),
        },
      ]);

      const result = await service.suggestCategory('circle-1', {
        description: 'MERPAGO*EBANXSA',
      });

      expect(result).toBeNull();
    });

    it('keeps batch results aligned with input order', async () => {
      (prisma.categoryRule.findMany as jest.Mock).mockResolvedValue([
        {
          id: 'rule-uber',
          pattern: 'uber',
          categoryId: 'cat-transport',
          updatedAt: new Date('2026-01-01'),
        },
      ]);

      const result = await service.suggestCategories('circle-1', [
        { description: 'Netflix' },
        { description: 'Uber Trip' },
      ]);

      expect(result).toEqual([
        null,
        { categoryId: 'cat-transport', source: 'rule' },
      ]);
    });

    it('returns nulls without querying when descriptors are empty', async () => {
      const result = await service.suggestCategories('circle-1', [
        {},
        { description: '   ' },
      ]);

      expect(result).toEqual([null, null]);
      expect(prisma.categoryRule.findMany).not.toHaveBeenCalled();
      expect(prisma.transaction.findMany).not.toHaveBeenCalled();
    });
  });

  describe('learnRule', () => {
    it('upserts a normalized rule scoped to the circle', async () => {
      (prisma.category.findFirst as jest.Mock).mockResolvedValue({
        id: 'cat-transport',
      });

      const learned = await service.learnRule('circle-1', 'cat-transport', {
        description: 'MERPAGO*EBANXSA',
      });

      expect(learned).toBe(true);
      expect(prisma.category.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'cat-transport', groupId: 'circle-1' },
        }),
      );
      expect(prisma.categoryRule.upsert).toHaveBeenCalledWith({
        where: {
          groupId_pattern: {
            groupId: 'circle-1',
            pattern: 'merpago ebanxsa',
          },
        },
        update: { categoryId: 'cat-transport' },
        create: {
          groupId: 'circle-1',
          pattern: 'merpago ebanxsa',
          categoryId: 'cat-transport',
        },
      });
    });

    it('prefers merchant name over description for the rule pattern', async () => {
      (prisma.category.findFirst as jest.Mock).mockResolvedValue({
        id: 'cat-food',
      });

      await service.learnRule('circle-1', 'cat-food', {
        description: 'Compra semanal',
        merchantName: 'Coto',
      });

      expect(prisma.categoryRule.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({ pattern: 'coto' }),
        }),
      );
    });

    it('does not save a rule for a category from another circle', async () => {
      (prisma.category.findFirst as jest.Mock).mockResolvedValue(null);

      const learned = await service.learnRule('circle-1', 'cat-other', {
        description: 'MERPAGO*EBANXSA',
      });

      expect(learned).toBe(false);
      expect(prisma.categoryRule.upsert).not.toHaveBeenCalled();
    });

    it('does not save a rule for an empty descriptor', async () => {
      const learned = await service.learnRule('circle-1', 'cat-food', {
        description: '   ',
      });

      expect(learned).toBe(false);
      expect(prisma.categoryRule.upsert).not.toHaveBeenCalled();
      expect(prisma.category.findFirst).not.toHaveBeenCalled();
    });
  });
});
