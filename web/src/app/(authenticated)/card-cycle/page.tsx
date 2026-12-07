'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useToast } from '@/contexts/ToastContext';
import { useTranslation } from '@/i18n';
import { apiClient } from '@/lib/api';
import { formatCurrency, cn } from '@/lib/utils';
import type { CardCycleCardEntry, CardCycleMonth, CardCycleResponse } from '@/types';
import { Loader2, Repeat, CreditCard } from 'lucide-react';

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

export default function CardCyclePage() {
  const { addToast } = useToast();
  const { t, i18n } = useTranslation();
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [cycle, setCycle] = useState<CardCycleResponse | null>(null);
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

  useEffect(() => {
    let cancelled = false;
    const loadCurrency = async () => {
      try {
        const circles = await apiClient.getUserCircles();
        if (cancelled) return;
        const activeId = apiClient.getActiveCircleId();
        const active = circles.find((c) => c.id === activeId) ?? circles[0];
        if (active?.base_currency) setCurrency(active.base_currency);
      } catch {
        // currency fallback stays ARS
      }
    };
    loadCurrency();
    return () => {
      cancelled = true;
    };
  }, []);

  const fetchCycle = useCallback(
    async (y: number, showLoading = true) => {
      if (showLoading) setIsLoading(true);
      try {
        const data = await apiClient.getCardCycle(y);
        setCycle(data);
      } catch {
        addToast('error', t('cardCycle.loadFailed'));
      } finally {
        if (showLoading) setIsLoading(false);
      }
    },
    [addToast, t]
  );

  useEffect(() => {
    fetchCycle(year);
  }, [year, fetchCycle]);

  const findMonth = (cardId: string, month: number) => {
    const entry = cycle?.cards.find((c) => c.card.id === cardId);
    return entry?.months.find((m) => m.month === month);
  };

  const commitCell = async (
    cardId: string,
    month: number,
    field: 'interest' | 'planned_payment',
  ) => {
    const key = `${cardId}-${month}-${field}`;
    const raw = (drafts[key] ?? '').trim();
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    const parsed = raw === '' ? null : parseFloat(raw);
    if (parsed !== null && (isNaN(parsed) || parsed < 0)) return;
    const mm = findMonth(cardId, month);
    // Compare against the MANUAL value: an auto-computed interest is not stored,
    // so leaving the cell untouched must not persist anything.
    const current = mm ? (field === 'interest' ? mm.manual_interest : mm.planned_payment) : null;
    if (
      (parsed === null && (current === null || current === undefined)) ||
      (parsed !== null && current != null && parsed === current)
    ) {
      return;
    }
    setIsSaving(true);
    try {
      await apiClient.upsertCardCyclePlan({ card_id: cardId, year, month, [field]: parsed });
      await fetchCycle(year, false);
    } catch {
      addToast('error', t('cardCycle.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const cellInput = (
    cardId: string,
    month: number,
    field: 'planned_payment',
    value: number | null,
  ) => {
    const key = `${cardId}-${month}-${field}`;
    const display = drafts[key] ?? (value != null ? String(value) : '');
    return (
      <input
        type="text"
        inputMode="decimal"
        value={display}
        disabled={isSaving}
        onChange={(e) =>
          setDrafts((prev) => ({ ...prev, [key]: e.target.value.replace(/[^0-9.]/g, '') }))
        }
        onBlur={() => commitCell(cardId, month, field)}
        placeholder="—"
        className={cn(
          'w-[86px] text-right text-sm rounded-md border border-transparent px-1.5 py-1 transition-colors',
          'hover:border-gray-200 focus:border-pulse-blue-500 focus:outline-none'
        )}
      />
    );
  };

  const interestInput = (cardId: string, month: number, mm: CardCycleMonth) => {
    const key = `${cardId}-${month}-interest`;
    const manual = mm.manual_interest;
    const auto = mm.auto_interest;
    const display = drafts[key] ?? (manual != null ? String(manual) : '');
    const showAutoHint = manual == null && auto != null;
    return (
      <input
        type="text"
        inputMode="decimal"
        value={display}
        disabled={isSaving}
        onChange={(e) =>
          setDrafts((prev) => ({ ...prev, [key]: e.target.value.replace(/[^0-9.]/g, '') }))
        }
        onBlur={() => commitCell(cardId, month, 'interest')}
        placeholder={showAutoHint ? formatCurrency(auto, currency) : '—'}
        title={mm.interest_source === 'auto' ? t('cardCycle.interestAutoHint') : undefined}
        className={cn(
          'w-[96px] text-right text-sm rounded-md border border-transparent px-1.5 py-1 transition-colors',
          'hover:border-gray-200 focus:border-pulse-blue-500 focus:outline-none',
          showAutoHint && 'italic placeholder:text-amber-500'
        )}
      />
    );
  };

  const renderCardBlock = (entry: CardCycleCardEntry) => {
    const { card, opening_balance: openingBalance, months, totals } = entry;
    return (
      <div key={card.id} className="card p-5">
        <div className="flex items-start justify-between gap-4 flex-wrap mb-4">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-pulse-blue-100 flex items-center justify-center">
              <CreditCard className="h-5 w-5 text-pulse-blue-600" />
            </div>
            <div>
              <p className="font-semibold text-gray-900">
                {card.bank_name} •••• {card.last_four_digits}
                {card.tag ? <span className="ml-2 text-xs text-gray-400">{card.tag}</span> : null}
              </p>
              <p className="text-xs text-gray-500">
                {t('cardCycle.openingBalance')}:{' '}
                <span className={cn('font-medium', openingBalance > 0 ? 'text-red-600' : 'text-emerald-600')}>
                  {formatCurrency(openingBalance, currency)}
                </span>
                {card.closing_day != null && <> · {t('cardCycle.closing')} {card.closing_day}</>}
                {card.due_day != null && <> · {t('cardCycle.due')} {card.due_day}</>}
                {card.credit_limit != null && Number(card.credit_limit) > 0 && (
                  <> · {formatCurrency(Number(card.credit_limit), currency)}</>
                )}
              </p>
            </div>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200">
                <th className="px-3 py-2 text-left font-semibold text-gray-700">{t('cardCycle.month')}</th>
                <th className="px-2 py-2 text-right font-semibold text-gray-700">{t('cardCycle.consumption')}</th>
                <th className="px-2 py-2 text-right font-semibold text-gray-700">{t('cardCycle.interest')}</th>
                <th className="px-2 py-2 text-right font-semibold text-gray-700">{t('cardCycle.minPayment')}</th>
                <th className="px-2 py-2 text-right font-semibold text-gray-700">{t('cardCycle.plannedPayment')}</th>
                <th className="px-2 py-2 text-right font-semibold text-gray-700">{t('cardCycle.realPayment')}</th>
                <th className="px-3 py-2 text-right font-semibold text-gray-700">{t('cardCycle.balance')}</th>
                <th className="px-3 py-2 text-right font-semibold text-gray-700">
                  {t('cardCycle.projectedBalance')}
                </th>
              </tr>
            </thead>
            <tbody>
              {months.map((mm) => {
                const label = monthLabels[mm.month - 1];
                const hasActivity =
                  mm.consumption > 0 ||
                  mm.interest != null ||
                  mm.min_payment != null ||
                  mm.planned_payment != null ||
                  mm.real_payment > 0;
                return (
                  <tr key={mm.month} className={cn('border-b border-gray-100', !hasActivity && 'text-gray-300')}>
                    <td className="px-3 py-1.5 font-medium text-gray-900 whitespace-nowrap">
                      <span>{label}</span>
                      <span
                        className={cn(
                          'ml-1.5 rounded px-1 py-0.5 align-middle text-[10px] font-semibold',
                          mm.is_actual ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600'
                        )}
                      >
                        {mm.is_actual ? t('cardCycle.actual') : t('cardCycle.projected')}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 text-right whitespace-nowrap">
                      {mm.consumption > 0 ? formatCurrency(mm.consumption, currency) : '—'}
                    </td>
                    <td className="px-2 py-1 text-right">{interestInput(card.id, mm.month, mm)}</td>
                    <td
                      className="px-2 py-1.5 text-right whitespace-nowrap"
                      title={
                        mm.statement_close_date
                          ? `${t('cardCycle.closing')}: ${mm.statement_close_date.slice(0, 10)} · ` +
                            `${t('cardCycle.due')}: ${mm.statement_due_date?.slice(0, 10)}`
                          : undefined
                      }
                    >
                      {mm.min_payment != null ? formatCurrency(mm.min_payment, currency) : '—'}
                    </td>
                    <td className="px-2 py-1 text-right">
                      {cellInput(card.id, mm.month, 'planned_payment', mm.planned_payment)}
                    </td>
                    <td className="px-2 py-1.5 text-right whitespace-nowrap">
                      {mm.real_payment > 0 ? formatCurrency(mm.real_payment, currency) : '—'}
                    </td>
                    <td
                      className={cn(
                        'px-3 py-1.5 text-right font-semibold whitespace-nowrap',
                        hasActivity || mm.balance !== 0
                          ? mm.balance > 0
                            ? 'text-red-600'
                            : 'text-emerald-600'
                          : 'text-gray-300'
                      )}
                    >
                      {hasActivity || mm.balance !== 0 ? formatCurrency(mm.balance, currency) : '—'}
                    </td>
                    <td
                      className={cn(
                        'px-3 py-1.5 text-right whitespace-nowrap',
                        mm.is_actual ? 'text-gray-400' : 'font-semibold',
                        (hasActivity || mm.projected_balance !== 0) &&
                          (mm.projected_balance > 0 ? 'text-amber-600' : 'text-emerald-600')
                      )}
                    >
                      {hasActivity || mm.projected_balance !== 0
                        ? formatCurrency(mm.projected_balance, currency)
                        : '—'}
                    </td>
                  </tr>
                );
              })}
              <tr className="bg-gray-50 font-semibold">
                <td className="px-3 py-2 text-gray-700">{t('cardCycle.total')}</td>
                <td className="px-2 py-2 text-right text-gray-900 whitespace-nowrap">
                  {totals.consumption > 0 ? formatCurrency(totals.consumption, currency) : '—'}
                </td>
                <td className="px-2 py-2 text-right text-gray-900 whitespace-nowrap">
                  {totals.interest > 0 ? formatCurrency(totals.interest, currency) : '—'}
                </td>
                <td className="px-2 py-2 text-right" />
                <td className="px-2 py-2 text-right text-gray-900 whitespace-nowrap">
                  {totals.planned_payment > 0 ? formatCurrency(totals.planned_payment, currency) : '—'}
                </td>
                <td className="px-2 py-2 text-right text-gray-900 whitespace-nowrap">
                  {totals.real_payment > 0 ? formatCurrency(totals.real_payment, currency) : '—'}
                </td>
                <td
                  className={cn(
                    'px-3 py-2 text-right whitespace-nowrap',
                    totals.end_balance > 0 ? 'text-red-600' : 'text-emerald-600'
                  )}
                >
                  {formatCurrency(totals.end_balance, currency)}
                </td>
                <td
                  className={cn(
                    'px-3 py-2 text-right whitespace-nowrap',
                    totals.end_projected_balance > 0 ? 'text-amber-600' : 'text-emerald-600'
                  )}
                >
                  {formatCurrency(totals.end_projected_balance, currency)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t('cardCycle.title')}</h1>
          <p className="text-sm text-gray-500 mt-1">{t('cardCycle.subtitle')}</p>
        </div>
        <select
          value={year}
          onChange={(e) => setYear(Number(e.target.value))}
          className="select-field w-auto"
          aria-label={t('cardCycle.year')}
        >
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-pulse-blue-500" />
        </div>
      ) : !cycle || cycle.cards.length === 0 ? (
        <div className="card p-8 text-center">
          <Repeat className="h-10 w-10 text-gray-300 mx-auto mb-3" />
          <p className="text-gray-500">{t('cardCycle.noCards')}</p>
        </div>
      ) : (
        <div className="space-y-4">
          {cycle.cards.map((entry) => renderCardBlock(entry))}
        </div>
      )}
    </div>
  );
}
