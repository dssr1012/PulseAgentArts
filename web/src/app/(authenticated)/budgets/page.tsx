'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useToast } from '@/contexts/ToastContext';
import { useTranslation } from '@/i18n';
import { apiClient } from '@/lib/api';
import { formatCurrency, cn } from '@/lib/utils';
import type { Budget, BudgetReport, Category, FundingSource } from '@/types';
import { Loader2, Target } from 'lucide-react';

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

export default function BudgetsPage() {
  const { addToast } = useToast();
  const { t, i18n } = useTranslation();
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [mode, setMode] = useState<'plan' | 'report'>('plan');
  const [categories, setCategories] = useState<Category[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [sources, setSources] = useState<FundingSource[]>([]);
  const [report, setReport] = useState<BudgetReport | null>(null);
  const [currency, setCurrency] = useState('ARS');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const monthLabels = useMemo(
    () =>
      MONTHS.map((m) =>
        new Intl.DateTimeFormat(i18n.language === 'es' ? 'es-AR' : 'en-US', { month: 'short' })
          .format(new Date(2024, m - 1, 1))
          .replace('.', '')
      ),
    [i18n.language]
  );

  const years = useMemo(() => {
    const set = new Set([currentYear - 1, currentYear, currentYear + 1, currentYear + 2, year]);
    return Array.from(set).sort((a, b) => a - b);
  }, [currentYear, year]);

  const budgetMap = useMemo(() => {
    const map = new Map<string, Budget>();
    for (const b of budgets) map.set(`${b.category_id}-${b.month}`, b);
    return map;
  }, [budgets]);

  useEffect(() => {
    let cancelled = false;
    const loadBase = async () => {
      try {
        const [catData, circles, sourceData] = await Promise.all([
          apiClient.getCategories(),
          apiClient.getUserCircles(),
          apiClient.getFundingSources(new Date().getFullYear()),
        ]);
        if (cancelled) return;
        setCategories(catData);
        setSources(sourceData.sources.filter((s) => !s.is_archived));
        const activeId = apiClient.getActiveCircleId();
        const active = circles.find((c) => c.id === activeId) ?? circles[0];
        if (active?.base_currency) setCurrency(active.base_currency);
      } catch {
        if (!cancelled) addToast('error', t('budgets.loadFailed'));
      }
    };
    loadBase();
    return () => {
      cancelled = true;
    };
  }, [addToast, t]);

  const fetchYearData = useCallback(
    async (y: number, m: 'plan' | 'report') => {
      setIsLoading(true);
      try {
        if (m === 'plan') {
          const data = await apiClient.getBudgets(y);
          setBudgets(data);
          setDrafts({});
        } else {
          const data = await apiClient.getBudgetReport(y);
          setReport(data);
        }
      } catch {
        addToast('error', t('budgets.loadFailed'));
      } finally {
        setIsLoading(false);
      }
    },
    [addToast, t]
  );

  useEffect(() => {
    fetchYearData(year, mode);
  }, [year, mode, fetchYearData]);

  const commitCell = async (categoryId: string, month: number) => {
    const key = `${categoryId}-${month}`;
    const raw = (drafts[key] ?? '').trim();
    const existing = budgetMap.get(key);
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    const parsed = raw === '' ? NaN : parseFloat(raw);
    if (isNaN(parsed) || parsed <= 0) {
      if (existing) {
        setIsSaving(true);
        try {
          await apiClient.deleteBudget(existing.id);
          setBudgets((prev) => prev.filter((b) => b.id !== existing.id));
        } catch {
          addToast('error', t('budgets.saveFailed'));
        } finally {
          setIsSaving(false);
        }
      }
      return;
    }
    if (existing && existing.planned_amount === parsed) return;
    setIsSaving(true);
    try {
      const saved = await apiClient.upsertBudget({
        category_id: categoryId,
        year,
        month,
        planned_amount: parsed,
      });
      setBudgets((prev) => [
        ...prev.filter((b) => b.category_id !== categoryId || b.month !== month),
        saved,
      ]);
    } catch {
      addToast('error', t('budgets.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const planTotalForCategory = (categoryId: string) =>
    budgets.filter((b) => b.category_id === categoryId).reduce((s, b) => s + b.planned_amount, 0);

  const sourceForCategory = (categoryId: string) =>
    budgets.find((b) => b.category_id === categoryId && b.funding_source_id)?.funding_source_id ??
    '';

  const setSource = async (categoryId: string, sourceId: string) => {
    if (sourceId === sourceForCategory(categoryId)) return;
    setIsSaving(true);
    try {
      await apiClient.setBudgetFundingSource({
        category_id: categoryId,
        year,
        funding_source_id: sourceId || null,
      });
      setBudgets((prev) =>
        prev.map((b) =>
          b.category_id === categoryId ? { ...b, funding_source_id: sourceId || null } : b
        )
      );
    } catch {
      addToast('error', t('budgets.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const planTotalForMonth = (month: number) =>
    budgets.filter((b) => b.month === month).reduce((s, b) => s + b.planned_amount, 0);

  const annualPlanTotal = budgets.reduce((s, b) => s + b.planned_amount, 0);

  const realClass = (planned: number, real: number) => {
    if (real <= 0) return 'text-gray-300';
    if (planned <= 0) return 'text-amber-600';
    return real > planned ? 'text-red-600' : 'text-emerald-600';
  };

  const varianceClass = (planned: number, real: number) => {
    if (planned <= 0 && real <= 0) return 'text-gray-300';
    if (planned <= 0) return 'text-amber-600';
    return real > planned ? 'text-red-600' : 'text-emerald-600';
  };

  const totalsMonths = report?.totals.months ?? [];
  const annualCumulative = totalsMonths.length > 0 ? totalsMonths[totalsMonths.length - 1].cumulative_variance : 0;

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t('budgets.title')}</h1>
          <p className="text-sm text-gray-500 mt-1">{t('budgets.subtitle')}</p>
        </div>
        <div className="flex items-center gap-3">
          <select
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            className="select-field w-auto"
            aria-label={t('budgets.year')}
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          <div className="flex gap-2 p-1 bg-gray-100 rounded-lg">
            <button
              type="button"
              onClick={() => setMode('plan')}
              className={cn(
                'px-4 py-1.5 rounded-md text-sm font-medium transition-colors',
                mode === 'plan' ? 'bg-white text-pulse-blue-600 shadow-sm' : 'text-gray-500'
              )}
            >
              {t('budgets.plan')}
            </button>
            <button
              type="button"
              onClick={() => setMode('report')}
              className={cn(
                'px-4 py-1.5 rounded-md text-sm font-medium transition-colors',
                mode === 'report' ? 'bg-white text-emerald-600 shadow-sm' : 'text-gray-500'
              )}
            >
              {t('budgets.report')}
            </button>
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-pulse-blue-500" />
        </div>
      ) : categories.length === 0 ? (
        <div className="card p-8 text-center">
          <Target className="h-10 w-10 text-gray-300 mx-auto mb-3" />
          <p className="text-gray-500">{t('budgets.noCategories')}</p>
        </div>
      ) : mode === 'plan' ? (
        <div className="card overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200">
                <th className="px-3 py-2 text-left font-semibold text-gray-700 sticky left-0 bg-white">
                  {t('budgets.category')}
                </th>
                {monthLabels.map((label) => (
                  <th key={label} className="px-2 py-2 text-right font-semibold text-gray-700">
                    {label}
                  </th>
                ))}
                <th className="px-3 py-2 text-right font-semibold text-gray-700">
                  {t('budgets.annualTotal')}
                </th>
              </tr>
            </thead>
            <tbody>
              {categories.map((cat) => (
                <tr key={cat.id} className="border-b border-gray-100">
                  <td className="px-3 py-1.5 font-medium text-gray-900 sticky left-0 bg-white whitespace-nowrap">
                    <span className="block">{cat.name}</span>
                    <select
                      value={sourceForCategory(cat.id)}
                      disabled={isSaving || sources.length === 0}
                      onChange={(e) => setSource(cat.id, e.target.value)}
                      className="mt-0.5 text-[11px] text-gray-400 rounded-md border border-transparent hover:border-gray-200 focus:border-pulse-blue-500 focus:outline-none px-1 py-0.5 transition-colors"
                      aria-label={t('budgets.fundingSource')}
                    >
                      <option value="">{t('budgets.noSource')}</option>
                      {sources.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  {MONTHS.map((m) => {
                    const key = `${cat.id}-${m}`;
                    const existing = budgetMap.get(key);
                    const value = drafts[key] ?? (existing ? String(existing.planned_amount) : '');
                    return (
                      <td key={m} className="px-1 py-1">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={value}
                          disabled={isSaving}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [key]: e.target.value.replace(/[^0-9.]/g, ''),
                            }))
                          }
                          onBlur={() => commitCell(cat.id, m)}
                          placeholder="—"
                          className="w-[76px] text-right text-sm rounded-md border border-transparent hover:border-gray-200 focus:border-pulse-blue-500 focus:outline-none px-1.5 py-1 transition-colors"
                        />
                      </td>
                    );
                  })}
                  <td className="px-3 py-1.5 text-right font-semibold text-gray-900 whitespace-nowrap">
                    {planTotalForCategory(cat.id) > 0
                      ? formatCurrency(planTotalForCategory(cat.id), currency)
                      : '—'}
                  </td>
                </tr>
              ))}
              <tr className="bg-gray-50 font-semibold">
                <td className="px-3 py-2 text-gray-700 sticky left-0 bg-gray-50">
                  {t('budgets.monthTotal')}
                </td>
                {MONTHS.map((m) => (
                  <td key={m} className="px-2 py-2 text-right text-gray-900">
                    {planTotalForMonth(m) > 0 ? formatCurrency(planTotalForMonth(m), currency) : '—'}
                  </td>
                ))}
                <td className="px-3 py-2 text-right text-gray-900 whitespace-nowrap">
                  {formatCurrency(annualPlanTotal, currency)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      ) : !report || report.categories.length === 0 ? (
        <div className="card p-8 text-center">
          <Target className="h-10 w-10 text-gray-300 mx-auto mb-3" />
          <p className="text-gray-500">{t('budgets.noData')}</p>
        </div>
      ) : (
        <>
          <div className="card overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200">
                  <th className="px-3 py-2 text-left font-semibold text-gray-700 sticky left-0 bg-white">
                    {t('budgets.category')}
                  </th>
                  {monthLabels.map((label) => (
                    <th key={label} className="px-2 py-2 text-center font-semibold text-gray-700">
                      {label}
                    </th>
                  ))}
                  <th className="px-3 py-2 text-right font-semibold text-gray-700">
                    {t('budgets.planned')}
                  </th>
                  <th className="px-3 py-2 text-right font-semibold text-gray-700">
                    {t('budgets.real')}
                  </th>
                  <th className="px-3 py-2 text-right font-semibold text-gray-700">
                    {t('budgets.variance')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {report.categories.map((cat) => (
                  <tr key={cat.category_id} className="border-b border-gray-100">
                    <td className="px-3 py-2 font-medium text-gray-900 sticky left-0 bg-white whitespace-nowrap">
                      {cat.name}
                      {cat.funding_source_name && (
                        <span className="ml-2 px-1.5 py-0.5 rounded-full bg-pulse-blue-100 text-pulse-blue-700 text-[10px] font-medium align-middle">
                          {cat.funding_source_name}
                        </span>
                      )}
                    </td>
                    {cat.months.map((mm) => (
                      <td key={mm.month} className="px-2 py-2 text-center">
                        <div className={cn('font-semibold', realClass(mm.planned, mm.real))}>
                          {mm.real > 0 ? formatCurrency(mm.real, currency) : '—'}
                        </div>
                        <div className="text-[11px] text-gray-400">
                          {mm.planned > 0 ? formatCurrency(mm.planned, currency) : ''}
                        </div>
                      </td>
                    ))}
                    <td className="px-3 py-2 text-right text-gray-600 whitespace-nowrap">
                      {cat.annual_planned > 0 ? formatCurrency(cat.annual_planned, currency) : '—'}
                    </td>
                    <td className="px-3 py-2 text-right font-semibold text-gray-900 whitespace-nowrap">
                      {cat.annual_real > 0 ? formatCurrency(cat.annual_real, currency) : '—'}
                    </td>
                    <td
                      className={cn(
                        'px-3 py-2 text-right font-semibold whitespace-nowrap',
                        varianceClass(cat.annual_planned, cat.annual_real)
                      )}
                    >
                      {cat.annual_planned <= 0 && cat.annual_real <= 0
                        ? '—'
                        : formatCurrency(cat.annual_variance, currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="card overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200">
                  <th className="px-3 py-2 text-left font-semibold text-gray-700 sticky left-0 bg-white">
                    {t('budgets.monthTotal')}
                  </th>
                  {monthLabels.map((label) => (
                    <th key={label} className="px-2 py-2 text-right font-semibold text-gray-700">
                      {label}
                    </th>
                  ))}
                  <th className="px-3 py-2 text-right font-semibold text-gray-700">
                    {t('budgets.annualTotal')}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-gray-100">
                  <td className="px-3 py-2 font-medium text-gray-700 sticky left-0 bg-white whitespace-nowrap">
                    {t('budgets.planned')}
                  </td>
                  {MONTHS.map((m) => {
                    const tm = totalsMonths.find((x) => x.month === m);
                    return (
                      <td key={m} className="px-2 py-2 text-right text-gray-600 whitespace-nowrap">
                        {tm && tm.planned > 0 ? formatCurrency(tm.planned, currency) : '—'}
                      </td>
                    );
                  })}
                  <td className="px-3 py-2 text-right font-semibold text-gray-900 whitespace-nowrap">
                    {report.totals.annual_planned > 0
                      ? formatCurrency(report.totals.annual_planned, currency)
                      : '—'}
                  </td>
                </tr>
                <tr className="border-b border-gray-100">
                  <td className="px-3 py-2 font-medium text-gray-700 sticky left-0 bg-white whitespace-nowrap">
                    {t('budgets.real')}
                  </td>
                  {MONTHS.map((m) => {
                    const tm = totalsMonths.find((x) => x.month === m);
                    return (
                      <td
                        key={m}
                        className={cn(
                          'px-3 py-2 text-right font-semibold whitespace-nowrap',
                          tm ? realClass(tm.planned, tm.real) : 'text-gray-300'
                        )}
                      >
                        {tm && tm.real > 0 ? formatCurrency(tm.real, currency) : '—'}
                      </td>
                    );
                  })}
                  <td className="px-3 py-2 text-right font-semibold text-gray-900 whitespace-nowrap">
                    {report.totals.annual_real > 0
                      ? formatCurrency(report.totals.annual_real, currency)
                      : '—'}
                  </td>
                </tr>
                <tr className="border-b border-gray-100">
                  <td className="px-3 py-2 font-medium text-gray-700 sticky left-0 bg-white whitespace-nowrap">
                    {t('budgets.income')}
                  </td>
                  {MONTHS.map((m) => {
                    const tm = totalsMonths.find((x) => x.month === m);
                    return (
                      <td key={m} className="px-2 py-2 text-right text-emerald-600 whitespace-nowrap">
                        {tm && tm.income > 0 ? formatCurrency(tm.income, currency) : '—'}
                      </td>
                    );
                  })}
                  <td className="px-3 py-2 text-right text-emerald-600 whitespace-nowrap">
                    {report.totals.annual_income > 0
                      ? formatCurrency(report.totals.annual_income, currency)
                      : '—'}
                  </td>
                </tr>
                <tr>
                  <td className="px-3 py-2 font-medium text-gray-700 sticky left-0 bg-white whitespace-nowrap">
                    {t('budgets.cumulative')}
                  </td>
                  {MONTHS.map((m) => {
                    const tm = totalsMonths.find((x) => x.month === m);
                    return (
                      <td
                        key={m}
                        className={cn(
                          'px-3 py-2 text-right font-semibold whitespace-nowrap',
                          tm && tm.cumulative_variance < 0 ? 'text-red-600' : 'text-emerald-600'
                        )}
                      >
                        {tm ? formatCurrency(tm.cumulative_variance, currency) : '—'}
                      </td>
                    );
                  })}
                  <td
                    className={cn(
                      'px-3 py-2 text-right font-semibold whitespace-nowrap',
                      annualCumulative < 0 ? 'text-red-600' : 'text-emerald-600'
                    )}
                  >
                    {formatCurrency(annualCumulative, currency)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
