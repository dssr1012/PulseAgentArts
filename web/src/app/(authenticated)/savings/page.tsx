'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useToast } from '@/contexts/ToastContext';
import { useTranslation } from '@/i18n';
import { apiClient } from '@/lib/api';
import { formatCurrency, formatDate, cn } from '@/lib/utils';
import type { SavingsGoal, SavingsGoalMovement } from '@/types';
import { Loader2, PiggyBank, Plus, Trash2, ChevronDown, Archive, ArchiveRestore } from 'lucide-react';

export default function SavingsPage() {
  const { addToast } = useToast();
  const { t } = useTranslation();
  const [goals, setGoals] = useState<SavingsGoal[] | null>(null);
  const [currency, setCurrency] = useState('ARS');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [newName, setNewName] = useState('');
  const [newTarget, setNewTarget] = useState('');
  const [newDate, setNewDate] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [movements, setMovements] = useState<Record<string, SavingsGoalMovement[]>>({});
  const [targetDrafts, setTargetDrafts] = useState<Record<string, string>>({});
  const [movDate, setMovDate] = useState<Record<string, string>>({});
  const [movAmount, setMovAmount] = useState<Record<string, string>>({});
  const [movDesc, setMovDesc] = useState<Record<string, string>>({});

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

  const fetchGoals = useCallback(
    async (showLoading = true) => {
      if (showLoading) setIsLoading(true);
      try {
        const data = await apiClient.getSavingsGoals();
        setGoals(data.goals);
      } catch {
        addToast('error', t('savings.loadFailed'));
      } finally {
        if (showLoading) setIsLoading(false);
      }
    },
    [addToast, t]
  );

  useEffect(() => {
    fetchGoals();
  }, [fetchGoals]);

  const toggleExpand = async (goal: SavingsGoal) => {
    const next = !expanded[goal.id];
    setExpanded((prev) => ({ ...prev, [goal.id]: next }));
    if (next && !movements[goal.id]) {
      try {
        const data = await apiClient.getSavingsGoalMovements(goal.id);
        setMovements((prev) => ({ ...prev, [goal.id]: data.movements }));
      } catch {
        addToast('error', t('savings.loadFailed'));
      }
    }
  };

  const createGoal = async () => {
    const name = newName.trim();
    if (!name) return;
    setIsSaving(true);
    try {
      const target = newTarget.trim() === '' ? NaN : parseFloat(newTarget);
      await apiClient.createSavingsGoal({
        name,
        target_amount: !isNaN(target) && target > 0 ? target : undefined,
        target_date: newDate || undefined,
      });
      setNewName('');
      setNewTarget('');
      setNewDate('');
      setShowAdd(false);
      await fetchGoals(false);
    } catch {
      addToast('error', t('savings.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const commitTarget = async (goal: SavingsGoal) => {
    const raw = (targetDrafts[goal.id] ?? '').trim();
    setTargetDrafts((prev) => {
      const next = { ...prev };
      delete next[goal.id];
      return next;
    });
    const parsed = raw === '' ? null : parseFloat(raw);
    if (parsed !== null && (isNaN(parsed) || parsed <= 0)) return;
    if (
      (parsed === null && goal.target_amount === null) ||
      (parsed !== null && goal.target_amount != null && parsed === goal.target_amount)
    ) {
      return;
    }
    setIsSaving(true);
    try {
      await apiClient.updateSavingsGoal(goal.id, { target_amount: parsed });
      await fetchGoals(false);
    } catch {
      addToast('error', t('savings.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const toggleArchive = async (goal: SavingsGoal) => {
    setIsSaving(true);
    try {
      await apiClient.updateSavingsGoal(goal.id, { is_archived: !goal.is_archived });
      await fetchGoals(false);
    } catch {
      addToast('error', t('savings.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const deleteGoal = async (goal: SavingsGoal) => {
    setIsSaving(true);
    try {
      await apiClient.deleteSavingsGoal(goal.id);
      setMovements((prev) => {
        const next = { ...prev };
        delete next[goal.id];
        return next;
      });
      await fetchGoals(false);
    } catch {
      addToast('error', t('savings.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const reloadMovements = async (goalId: string) => {
    const data = await apiClient.getSavingsGoalMovements(goalId);
    setMovements((prev) => ({ ...prev, [goalId]: data.movements }));
  };

  const addMovement = async (goal: SavingsGoal) => {
    const date = movDate[goal.id];
    const raw = (movAmount[goal.id] ?? '').trim();
    if (!date || raw === '') return;
    const amount = parseFloat(raw);
    if (isNaN(amount) || amount === 0) return;
    setIsSaving(true);
    try {
      await apiClient.addSavingsGoalMovement(goal.id, {
        date,
        amount,
        description: movDesc[goal.id]?.trim() || undefined,
      });
      setMovAmount((prev) => ({ ...prev, [goal.id]: '' }));
      setMovDesc((prev) => ({ ...prev, [goal.id]: '' }));
      await reloadMovements(goal.id);
      await fetchGoals(false);
    } catch {
      addToast('error', t('savings.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const deleteMovement = async (goal: SavingsGoal, movement: SavingsGoalMovement) => {
    setIsSaving(true);
    try {
      await apiClient.deleteSavingsGoalMovement(goal.id, movement.id);
      await reloadMovements(goal.id);
      await fetchGoals(false);
    } catch {
      addToast('error', t('savings.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t('savings.title')}</h1>
          <p className="text-sm text-gray-500 mt-1">{t('savings.subtitle')}</p>
        </div>
        <button
          type="button"
          onClick={() => setShowAdd((v) => !v)}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-pulse-blue-600 text-white text-sm font-medium hover:bg-pulse-blue-700 transition-colors"
        >
          <Plus className="h-4 w-4" />
          {t('savings.addGoal')}
        </button>
      </div>

      {showAdd && (
        <div className="card p-4 flex items-end gap-3 flex-wrap">
          <div className="flex-1 min-w-[180px]">
            <label className="block text-xs text-gray-500 mb-1">{t('savings.goalName')}</label>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="input w-full"
              placeholder={t('savings.goalName')}
            />
          </div>
          <div className="w-40">
            <label className="block text-xs text-gray-500 mb-1">{t('savings.targetAmount')}</label>
            <input
              type="text"
              inputMode="decimal"
              value={newTarget}
              onChange={(e) => setNewTarget(e.target.value.replace(/[^0-9.]/g, ''))}
              className="input w-full"
              placeholder="—"
            />
          </div>
          <div className="w-40">
            <label className="block text-xs text-gray-500 mb-1">{t('savings.targetDate')}</label>
            <input
              type="date"
              value={newDate}
              onChange={(e) => setNewDate(e.target.value)}
              className="input w-full"
            />
          </div>
          <button
            type="button"
            disabled={isSaving || !newName.trim()}
            onClick={createGoal}
            className="px-4 py-2 rounded-lg bg-pulse-blue-600 text-white text-sm font-medium hover:bg-pulse-blue-700 disabled:opacity-50 transition-colors"
          >
            {t('savings.addGoal')}
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-pulse-blue-500" />
        </div>
      ) : !goals || goals.length === 0 ? (
        <div className="card p-8 text-center">
          <PiggyBank className="h-10 w-10 text-gray-300 mx-auto mb-3" />
          <p className="text-gray-500">{t('savings.noGoals')}</p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {goals.map((goal) => {
            const progress =
              goal.target_amount != null && goal.target_amount > 0
                ? Math.min(Math.max((goal.balance / goal.target_amount) * 100, 0), 100)
                : null;
            return (
              <div key={goal.id} className={cn('card p-5', goal.is_archived && 'opacity-60')}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-gray-900">
                      {goal.name}
                      {goal.is_archived && (
                        <span className="ml-2 text-xs text-gray-400">{t('savings.archived')}</span>
                      )}
                    </p>
                    {progress != null && (
                      <p className="text-xs text-gray-500 mt-0.5">
                        {t('savings.progress')}: {progress.toFixed(0)}%
                        {progress >= 100 && <span className="ml-1 text-emerald-600">{t('savings.reached')}</span>}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => toggleArchive(goal)}
                      className="p-1.5 rounded-md text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors"
                      title={goal.is_archived ? t('savings.unarchive') : t('savings.archive')}
                    >
                      {goal.is_archived ? (
                        <ArchiveRestore className="h-4 w-4" />
                      ) : (
                        <Archive className="h-4 w-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => deleteGoal(goal)}
                      className="p-1.5 rounded-md text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                      title={t('savings.delete')}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <p
                  className={cn(
                    'text-2xl font-bold mt-2',
                    goal.balance > 0 ? 'text-emerald-600' : goal.balance < 0 ? 'text-red-600' : 'text-gray-900'
                  )}
                >
                  {formatCurrency(goal.balance, currency)}
                </p>

                {progress != null && (
                  <div className="h-2 rounded-full bg-gray-100 mt-2 overflow-hidden">
                    <div className="h-full rounded-full bg-pulse-blue-500" style={{ width: `${progress}%` }} />
                  </div>
                )}

                <div className="flex items-center gap-4 mt-3 text-xs text-gray-500 flex-wrap">
                  <span>
                    {t('savings.targetAmount')}:{' '}
                    <input
                      type="text"
                      inputMode="decimal"
                      value={
                        targetDrafts[goal.id] ??
                        (goal.target_amount != null ? String(goal.target_amount) : '')
                      }
                      disabled={isSaving}
                      onChange={(e) =>
                        setTargetDrafts((prev) => ({
                          ...prev,
                          [goal.id]: e.target.value.replace(/[^0-9.]/g, ''),
                        }))
                      }
                      onBlur={() => commitTarget(goal)}
                      placeholder={t('savings.noTarget')}
                      className="w-24 text-right rounded-md border border-transparent hover:border-gray-200 focus:border-pulse-blue-500 focus:outline-none px-1.5 py-0.5 transition-colors"
                    />
                  </span>
                  {goal.target_date && (
                    <span>
                      {t('savings.targetDate')}: {formatDate(goal.target_date)}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => toggleExpand(goal)}
                  className="mt-3 w-full flex items-center justify-between px-2 py-1.5 rounded-md text-xs text-gray-500 hover:bg-gray-50 transition-colors"
                >
                  <span>
                    {t('savings.movements')} ({goal.movement_count})
                    {goal.last_movement_date && (
                      <span className="ml-2">
                        · {t('savings.lastMovement')}: {formatDate(goal.last_movement_date)}
                      </span>
                    )}
                  </span>
                  <ChevronDown
                    className={cn('h-4 w-4 transition-transform', expanded[goal.id] && 'rotate-180')}
                  />
                </button>

                {expanded[goal.id] && (
                  <div className="mt-2 border-t border-gray-100 pt-3 space-y-2">
                    {(movements[goal.id] ?? []).map((mov) => (
                      <div key={mov.id} className="flex items-center justify-between gap-2 text-sm">
                        <div className="min-w-0">
                          <p className="text-gray-900 truncate">
                            {formatDate(mov.date)}
                            {mov.description && <span className="text-gray-400"> · {mov.description}</span>}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 whitespace-nowrap">
                          <span className={mov.amount >= 0 ? 'text-emerald-600' : 'text-red-600'}>
                            {mov.amount >= 0 ? '+' : ''}
                            {formatCurrency(mov.amount, currency)}
                          </span>
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => deleteMovement(goal, mov)}
                            className="p-1 rounded-md text-gray-300 hover:text-red-600 hover:bg-red-50 transition-colors"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                    {(!movements[goal.id] || movements[goal.id].length === 0) && (
                      <p className="text-xs text-gray-400">{t('savings.noMovements')}</p>
                    )}

                    <div className="flex items-center gap-2 flex-wrap pt-1">
                      <input
                        type="date"
                        value={movDate[goal.id] ?? ''}
                        disabled={isSaving}
                        onChange={(e) => setMovDate((prev) => ({ ...prev, [goal.id]: e.target.value }))}
                        className="input w-auto text-sm"
                      />
                      <input
                        type="text"
                        inputMode="decimal"
                        value={movAmount[goal.id] ?? ''}
                        disabled={isSaving}
                        onChange={(e) =>
                          setMovAmount((prev) => ({
                            ...prev,
                            [goal.id]: e.target.value.replace(/[^0-9.-]/g, ''),
                          }))
                        }
                        placeholder={t('savings.amount')}
                        className="input w-28 text-sm"
                      />
                      <input
                        type="text"
                        value={movDesc[goal.id] ?? ''}
                        disabled={isSaving}
                        onChange={(e) => setMovDesc((prev) => ({ ...prev, [goal.id]: e.target.value }))}
                        placeholder={t('savings.description')}
                        className="input flex-1 min-w-[120px] text-sm"
                      />
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => addMovement(goal)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-pulse-blue-600 text-white text-xs font-medium hover:bg-pulse-blue-700 disabled:opacity-50 transition-colors"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        {t('savings.addMovement')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
