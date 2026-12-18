import { Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';

export type CategorySuggestionSource = 'rule' | 'history';

export interface CategorySuggestion {
  categoryId: string;
  source: CategorySuggestionSource;
}

export interface CategoryDescriptor {
  description?: string | null;
  merchantName?: string | null;
}

const HISTORY_LIMIT = 1000;

export function normalizeDescriptor(value?: string | null): string {
  if (!value) return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function matchesPattern(descriptor: string, pattern: string): boolean {
  if (!descriptor || !pattern) return false;
  if (descriptor === pattern) return true;
  return (
    descriptor.startsWith(`${pattern} `) ||
    descriptor.endsWith(` ${pattern}`) ||
    descriptor.includes(` ${pattern} `)
  );
}

@Injectable()
export class CategorySuggestionService {
  constructor(private readonly prisma: PrismaService) {}

  async suggestCategory(
    circleId: string,
    descriptor: CategoryDescriptor,
  ): Promise<CategorySuggestion | null> {
    const [suggestion] = await this.suggestCategories(circleId, [descriptor]);
    return suggestion ?? null;
  }

  async suggestCategories(
    circleId: string,
    descriptors: CategoryDescriptor[],
  ): Promise<Array<CategorySuggestion | null>> {
    if (descriptors.length === 0) return [];

    const normalizedInputs = descriptors.map((descriptor) =>
      Array.from(
        new Set(
          [
            normalizeDescriptor(descriptor.merchantName),
            normalizeDescriptor(descriptor.description),
          ].filter((value) => value.length > 0),
        ),
      ),
    );

    if (!normalizedInputs.some((candidates) => candidates.length > 0)) {
      return descriptors.map(() => null);
    }

    const [rules, categories, history] = await Promise.all([
      this.prisma.categoryRule.findMany({
        where: { groupId: circleId },
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.category.findMany({
        where: { groupId: circleId },
        select: { id: true },
      }),
      this.prisma.transaction.findMany({
        where: {
          groupId: circleId,
          type: 'expense',
          source: 'manual',
          confirmationStatus: 'confirmed',
          isPrivate: false,
        },
        select: {
          description: true,
          merchantName: true,
          categoryId: true,
          updatedAt: true,
        },
        orderBy: { updatedAt: 'desc' },
        take: HISTORY_LIMIT,
      }),
    ]);

    const validCategoryIds = new Set(categories.map((category) => category.id));
    const usableRules = rules
      .filter((rule) => validCategoryIds.has(rule.categoryId) && rule.pattern.length > 0)
      .sort((a, b) => b.pattern.length - a.pattern.length);

    const historyByDescriptor = new Map<
      string,
      Map<string, { count: number; lastAt: number }>
    >();

    for (const tx of history) {
      if (!validCategoryIds.has(tx.categoryId)) continue;
      const keys = Array.from(
        new Set(
          [
            normalizeDescriptor(tx.merchantName),
            normalizeDescriptor(tx.description),
          ].filter((key) => key.length > 0),
        ),
      );
      const lastAt = new Date(tx.updatedAt).getTime();

      for (const key of keys) {
        let perCategory = historyByDescriptor.get(key);
        if (!perCategory) {
          perCategory = new Map();
          historyByDescriptor.set(key, perCategory);
        }
        const current = perCategory.get(tx.categoryId);
        if (current) {
          current.count += 1;
          current.lastAt = Math.max(current.lastAt, lastAt);
        } else {
          perCategory.set(tx.categoryId, { count: 1, lastAt });
        }
      }
    }

    return normalizedInputs.map((candidates) => {
      if (candidates.length === 0) return null;

      const rule = usableRules.find((candidateRule) =>
        candidates.some((candidate) =>
          matchesPattern(candidate, candidateRule.pattern),
        ),
      );
      if (rule) {
        return { categoryId: rule.categoryId, source: 'rule' as const };
      }

      const totals = new Map<string, { count: number; lastAt: number }>();
      for (const candidate of candidates) {
        const perCategory = historyByDescriptor.get(candidate);
        if (!perCategory) continue;
        for (const [categoryId, stat] of perCategory.entries()) {
          const current = totals.get(categoryId);
          if (current) {
            current.count += stat.count;
            current.lastAt = Math.max(current.lastAt, stat.lastAt);
          } else {
            totals.set(categoryId, { ...stat });
          }
        }
      }

      let best: { categoryId: string; count: number; lastAt: number } | null = null;
      for (const [categoryId, stat] of totals.entries()) {
        if (
          !best ||
          stat.count > best.count ||
          (stat.count === best.count && stat.lastAt > best.lastAt) ||
          (stat.count === best.count &&
            stat.lastAt === best.lastAt &&
            categoryId < best.categoryId)
        ) {
          best = { categoryId, ...stat };
        }
      }

      return best
        ? { categoryId: best.categoryId, source: 'history' as const }
        : null;
    });
  }

  async learnRule(
    circleId: string,
    categoryId: string,
    descriptor: CategoryDescriptor,
  ): Promise<boolean> {
    const raw =
      descriptor.merchantName?.trim() ||
      descriptor.description?.trim() ||
      '';
    const pattern = normalizeDescriptor(raw);
    if (!pattern) return false;

    const category = await this.prisma.category.findFirst({
      where: { id: categoryId, groupId: circleId },
      select: { id: true },
    });
    if (!category) return false;

    await this.prisma.categoryRule.upsert({
      where: { groupId_pattern: { groupId: circleId, pattern } },
      update: { categoryId },
      create: { groupId: circleId, pattern, categoryId },
    });
    return true;
  }
}
