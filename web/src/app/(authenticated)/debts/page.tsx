'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useToast } from '@/contexts/ToastContext';
import { useTranslation } from '@/i18n';
import { apiClient } from '@/lib/api';
import { formatCurrency, formatDate, cn } from '@/lib/utils';
import type { Debt, DebtsResponse } from '@/types';
import { Loader2, Landmark, BadgeCheck, BadgeX } from 'lucide-react';

export default function DebtsPage() {
  const { addToast } = useToast();
  const { t } = useTranslation();
  const [debts, setDebts] = useState<DebtsResponse | null>(null);
  const [currency, setCurrency] = useState('ARS');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [interestDrafts, setInterestDrafts] = useState<Record<string, string>>({});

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

  const fetchDebts = useCallback(
    async (showLoading = true) => {
      if (showLoading) setIsLoading(true);
      try {
        const data = await apiClient.getDebts();
        setDebts(data);
      } catch {
        addToast('error', t('debts.loadFailed'));
      } finally {
        if (showLoading) setIsLoading(false);
      }
    },
    [addToast, t]
  );

  useEffect(() => {
    fetchDebts();
  }, [fetchDebts]);

  const togglePrepay = async (debt: Debt) => {
    setIsSaving(true);
    try {
      await apiClient.updateDebt(debt.id, { can_prepay: !debt.can_prepay });
      setDebts((prev) =>
        prev
          ? {
              ...prev,
              debts: prev.debts.map((d) =>
                d.id === debt.id ? { ...d, can_prepay: !d.can_prepay } : d
              ),
            }
          : prev
      );
    } catch {
      addToast('error', t('debts.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const commitInterest = async (debt: Debt) => {
    const key = debt.id;
    const raw = (interestDrafts[key] ?? '').trim();
    setInterestDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    const parsed = raw === '' ? null : parseFloat(raw);
    if (parsed !== null && (isNaN(parsed) || parsed < 0)) return;
    if (
      (parsed === null && debt.installment_interest === null) ||
      (parsed !== null && debt.installment_interest != null && parsed === debt.installment_interest)
    ) {
      return;
    }
    setIsSaving(true);
    try {
      await apiClient.updateDebt(debt.id, { installment_interest: parsed });
      await fetchDebts(false);
    } catch {
      addToast('error', t('debts.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const totals = debts?.totals;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">{t('debts.title')}</h1>
        <p className="text-sm text-gray-500 mt-1">{t('debts.subtitle')}</p>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-pulse-blue-500" />
        </div>
      ) : !debts || debts.debts.length === 0 ? (
        <div className="card p-8 text-center">
          <Landmark className="h-10 w-10 text-gray-300 mx-auto mb-3" />
          <p className="text-gray-500">{t('debts.noDebts')}</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="card p-4">
              <p className="text-xs text-gray-500">{t('debts.activePlans')}</p>
              <p className="text-xl font-bold text-gray-900 mt-1">{totals?.active_count ?? 0}</p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-gray-500">{t('debts.monthlyCommitment')}</p>
              <p className="text-xl font-bold text-gray-900 mt-1">
                {formatCurrency(totals?.monthly_commitment ?? 0, currency)}
              </p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-gray-500">{t('debts.remainingDebt')}</p>
              <p className="text-xl font-bold text-red-600 mt-1">
                {formatCurrency(totals?.remaining_debt ?? 0, currency)}
              </p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-gray-500">{t('debts.remainingInterest')}</p>
              <p className="text-xl font-bold text-amber-600 mt-1">
                {formatCurrency(totals?.remaining_interest ?? 0, currency)}
              </p>
            </div>
          </div>

          <div className="card overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200">
                  <th className="px-3 py-2 text-left font-semibold text-gray-700">{t('debts.plan')}</th>
                  <th className="px-2 py-2 text-right font-semibold text-gray-700">{t('debts.installmentAmount')}</th>
                  <th className="px-2 py-2 text-right font-semibold text-gray-700">{t('debts.installmentInterest')}</th>
                  <th className="px-2 py-2 text-right font-semibold text-gray-700">{t('debts.remaining')}</th>
                  <th className="px-2 py-2 text-right font-semibold text-gray-700">{t('debts.remainingDebt')}</th>
                  <th className="px-2 py-2 text-right font-semibold text-gray-700">{t('debts.remainingInterest')}</th>
                  <th className="px-2 py-2 text-center font-semibold text-gray-700">{t('debts.canPrepay')}</th>
                  <th className="px-3 py-2 text-right font-semibold text-gray-700">{t('debts.nextInstallment')}</th>
                </tr>
              </thead>
              <tbody>
                {debts.debts.map((debt) => {
                  const finished = debt.remaining === 0 || !debt.is_active;
                  return (
                    <tr key={debt.id} className={cn('border-b border-gray-100', finished && 'opacity-50')}>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <p className="font-medium text-gray-900">
                          {debt.title || t('debts.plan')}
                          {finished && (
                            <span className="ml-2 text-xs text-gray-400">{t('debts.finished')}</span>
                          )}
                        </p>
                        {debt.card && (
                          <p className="text-xs text-gray-500">
                            {t('debts.card')}: {debt.card.bank_name} •••• {debt.card.last_four_digits}
                          </p>
                        )}
                      </td>
                      <td className="px-2 py-2 text-right text-gray-900 whitespace-nowrap">
                        {formatCurrency(debt.installment_amount, currency)}
                      </td>
                      <td className="px-2 py-2 text-right">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={
                            interestDrafts[debt.id] ??
                            (debt.installment_interest != null ? String(debt.installment_interest) : '')
                          }
                          disabled={isSaving}
                          onChange={(e) =>
                            setInterestDrafts((prev) => ({
                              ...prev,
                              [debt.id]: e.target.value.replace(/[^0-9.]/g, ''),
                            }))
                          }
                          onBlur={() => commitInterest(debt)}
                          placeholder="—"
                          className="w-[86px] text-right text-sm rounded-md border border-transparent hover:border-gray-200 focus:border-pulse-blue-500 focus:outline-none px-1.5 py-1 transition-colors"
                        />
                      </td>
                      <td className="px-2 py-2 text-right text-gray-900 whitespace-nowrap">
                        {debt.remaining}/{debt.total_installments}
                      </td>
                      <td className="px-2 py-2 text-right font-semibold text-red-600 whitespace-nowrap">
                        {formatCurrency(debt.remaining_debt, currency)}
                      </td>
                      <td className="px-2 py-2 text-right text-amber-600 whitespace-nowrap">
                        {debt.remaining_interest != null
                          ? formatCurrency(debt.remaining_interest, currency)
                          : '—'}
                      </td>
                      <td className="px-2 py-2 text-center">
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => togglePrepay(debt)}
                          className={cn(
                            'inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium transition-colors',
                            debt.can_prepay
                              ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200'
                              : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
                          )}
                        >
                          {debt.can_prepay ? (
                            <>
                              <BadgeCheck className="h-3.5 w-3.5" />
                              {t('debts.yes')}
                            </>
                          ) : (
                            <>
                              <BadgeX className="h-3.5 w-3.5" />
                              {t('debts.no')}
                            </>
                          )}
                        </button>
                      </td>
                      <td className="px-3 py-2 text-right text-gray-900 whitespace-nowrap">
                        {debt.is_active && debt.next_execution_date
                          ? formatDate(debt.next_execution_date)
                          : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
