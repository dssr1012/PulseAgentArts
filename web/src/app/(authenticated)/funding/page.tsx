'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useToast } from '@/contexts/ToastContext';
import { useTranslation } from '@/i18n';
import { apiClient } from '@/lib/api';
import { formatCurrency, cn } from '@/lib/utils';
import type { FundingSource, FundingSourceKind } from '@/types';
import { Loader2, Coins, Plus, Trash2, Archive, ArchiveRestore } from 'lucide-react';

const KINDS: FundingSourceKind[] = ['person', 'account', 'other'];

export default function FundingPage() {
  const { addToast } = useToast();
  const { t } = useTranslation();
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [sources, setSources] = useState<FundingSource[] | null>(null);
  const [currency, setCurrency] = useState('ARS');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState<FundingSourceKind>('person');
  const [nameDrafts, setNameDrafts] = useState<Record<string, string>>({});

  const years = useMemo(() => {
    const set = new Set([currentYear - 1, currentYear, currentYear + 1, year]);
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

  const fetchSources = useCallback(
    async (y: number, showLoading = true) => {
      if (showLoading) setIsLoading(true);
      try {
        const data = await apiClient.getFundingSources(y);
        setSources(data.sources);
      } catch {
        addToast('error', t('funding.loadFailed'));
      } finally {
        if (showLoading) setIsLoading(false);
      }
    },
    [addToast, t]
  );

  useEffect(() => {
    fetchSources(year);
  }, [year, fetchSources]);

  const createSource = async () => {
    const name = newName.trim();
    if (!name) return;
    setIsSaving(true);
    try {
      await apiClient.createFundingSource({ name, kind: newKind });
      setNewName('');
      setNewKind('person');
      setShowAdd(false);
      await fetchSources(year, false);
    } catch {
      addToast('error', t('funding.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const commitName = async (source: FundingSource) => {
    const raw = (nameDrafts[source.id] ?? '').trim();
    setNameDrafts((prev) => {
      const next = { ...prev };
      delete next[source.id];
      return next;
    });
    if (!raw || raw === source.name) return;
    setIsSaving(true);
    try {
      await apiClient.updateFundingSource(source.id, { name: raw });
      await fetchSources(year, false);
    } catch {
      addToast('error', t('funding.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const changeKind = async (source: FundingSource, kind: string) => {
    if (kind === source.kind) return;
    setIsSaving(true);
    try {
      await apiClient.updateFundingSource(source.id, { kind });
      await fetchSources(year, false);
    } catch {
      addToast('error', t('funding.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const toggleArchive = async (source: FundingSource) => {
    setIsSaving(true);
    try {
      await apiClient.updateFundingSource(source.id, { is_archived: !source.is_archived });
      await fetchSources(year, false);
    } catch {
      addToast('error', t('funding.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const deleteSource = async (source: FundingSource) => {
    setIsSaving(true);
    try {
      await apiClient.deleteFundingSource(source.id);
      await fetchSources(year, false);
    } catch {
      addToast('error', t('funding.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t('funding.title')}</h1>
          <p className="text-sm text-gray-500 mt-1">{t('funding.subtitle')}</p>
        </div>
        <div className="flex items-center gap-3">
          <select
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            className="select-field w-auto"
            aria-label={t('funding.year')}
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-pulse-blue-600 text-white text-sm font-medium hover:bg-pulse-blue-700 transition-colors"
          >
            <Plus className="h-4 w-4" />
            {t('funding.addSource')}
          </button>
        </div>
      </div>

      {showAdd && (
        <div className="card p-4 flex items-end gap-3 flex-wrap">
          <div className="flex-1 min-w-[180px]">
            <label className="block text-xs text-gray-500 mb-1">{t('funding.sourceName')}</label>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="input w-full"
              placeholder={t('funding.namePlaceholder')}
            />
          </div>
          <div className="w-40">
            <label className="block text-xs text-gray-500 mb-1">{t('funding.kind')}</label>
            <select
              value={newKind}
              onChange={(e) => setNewKind(e.target.value as FundingSourceKind)}
              className="select-field w-full"
            >
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`funding.${k}`)}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            disabled={isSaving || !newName.trim()}
            onClick={createSource}
            className="px-4 py-2 rounded-lg bg-pulse-blue-600 text-white text-sm font-medium hover:bg-pulse-blue-700 disabled:opacity-50 transition-colors"
          >
            {t('funding.addSource')}
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-pulse-blue-500" />
        </div>
      ) : !sources || sources.length === 0 ? (
        <div className="card p-8 text-center">
          <Coins className="h-10 w-10 text-gray-300 mx-auto mb-3" />
          <p className="text-gray-500">{t('funding.noSources')}</p>
        </div>
      ) : (
        <div className="card overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200">
                <th className="px-3 py-2 text-left font-semibold text-gray-700">{t('funding.source')}</th>
                <th className="px-3 py-2 text-left font-semibold text-gray-700">{t('funding.kind')}</th>
                <th className="px-3 py-2 text-right font-semibold text-gray-700">
                  {t('funding.plannedIncome')}
                </th>
                <th className="px-3 py-2 text-right font-semibold text-gray-700">
                  {t('funding.payrollPaid')}
                </th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {sources.map((source) => (
                <tr
                  key={source.id}
                  className={cn('border-b border-gray-100', source.is_archived && 'opacity-50')}
                >
                  <td className="px-3 py-2">
                    <input
                      type="text"
                      value={nameDrafts[source.id] ?? source.name}
                      disabled={isSaving}
                      onChange={(e) =>
                        setNameDrafts((prev) => ({ ...prev, [source.id]: e.target.value }))
                      }
                      onBlur={() => commitName(source)}
                      className="w-44 font-medium text-gray-900 rounded-md border border-transparent hover:border-gray-200 focus:border-pulse-blue-500 focus:outline-none px-1.5 py-1 transition-colors"
                    />
                    {(source.budget_count > 0 || source.payment_count > 0) && (
                      <p className="text-[11px] text-gray-400 mt-0.5 px-1.5">
                        {source.budget_count > 0 &&
                          `${source.budget_count} ${t('funding.budgetsTagged')}`}
                        {source.budget_count > 0 && source.payment_count > 0 && ' · '}
                        {source.payment_count > 0 &&
                          `${source.payment_count} ${t('funding.paymentsTagged')}`}
                      </p>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <select
                      value={source.kind}
                      disabled={isSaving}
                      onChange={(e) => changeKind(source, e.target.value)}
                      className="select-field w-auto text-xs"
                      aria-label={t('funding.kind')}
                    >
                      {KINDS.map((k) => (
                        <option key={k} value={k}>
                          {t(`funding.${k}`)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-2 text-right text-gray-600 whitespace-nowrap">
                    {source.planned_income > 0 ? formatCurrency(source.planned_income, currency) : '—'}
                  </td>
                  <td className="px-3 py-2 text-right text-gray-600 whitespace-nowrap">
                    {source.payroll_paid > 0 ? formatCurrency(source.payroll_paid, currency) : '—'}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => toggleArchive(source)}
                      className={cn(
                        'p-1.5 rounded-md transition-colors',
                        source.is_archived
                          ? 'text-emerald-500 hover:text-emerald-700 hover:bg-emerald-50'
                          : 'text-gray-300 hover:text-gray-600 hover:bg-gray-100'
                      )}
                      title={source.is_archived ? t('funding.archived') : t('funding.archived')}
                    >
                      {source.is_archived ? (
                        <ArchiveRestore className="h-4 w-4" />
                      ) : (
                        <Archive className="h-4 w-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => deleteSource(source)}
                      className="p-1.5 rounded-md text-gray-300 hover:text-red-600 hover:bg-red-50 transition-colors"
                      title={t('funding.delete')}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
