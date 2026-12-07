'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useToast } from '@/contexts/ToastContext';
import { useTranslation } from '@/i18n';
import { apiClient } from '@/lib/api';
import { formatCurrency, cn } from '@/lib/utils';
import type {
  DomesticEmployee,
  DomesticWorkLog,
  DomesticPayment,
  PayrollReport,
  PayrollEmployeeReport,
  FundingSource,
} from '@/types';
import { Loader2, Briefcase, Plus, Trash2 } from 'lucide-react';

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

export default function PayrollPage() {
  const { addToast } = useToast();
  const { t, i18n } = useTranslation();
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [employees, setEmployees] = useState<DomesticEmployee[]>([]);
  const [report, setReport] = useState<PayrollReport | null>(null);
  const [workLogs, setWorkLogs] = useState<DomesticWorkLog[]>([]);
  const [payments, setPayments] = useState<DomesticPayment[]>([]);
  const [sources, setSources] = useState<FundingSource[]>([]);
  const [currency, setCurrency] = useState('ARS');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [newName, setNewName] = useState('');
  const [newRate, setNewRate] = useState('');
  const [newCbu, setNewCbu] = useState('');
  const [newAlias, setNewAlias] = useState('');
  const [nameDrafts, setNameDrafts] = useState<Record<string, string>>({});
  const [rateDrafts, setRateDrafts] = useState<Record<string, string>>({});
  const [cbuDrafts, setCbuDrafts] = useState<Record<string, string>>({});
  const [aliasDrafts, setAliasDrafts] = useState<Record<string, string>>({});
  const [logForms, setLogForms] = useState<
    Record<string, { date: string; hours: string; note: string }>
  >({});
  const [payForms, setPayForms] = useState<
    Record<string, { date: string; amount: string; source: string; note: string }>
  >({});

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

  const fetchAll = useCallback(
    async (y: number, showLoading = true) => {
      if (showLoading) setIsLoading(true);
      try {
        const [empData, reportData, logData, payData, sourceData] = await Promise.all([
          apiClient.getPayrollEmployees(),
          apiClient.getPayrollReport(y),
          apiClient.getPayrollWorkLogs(y),
          apiClient.getPayrollPayments(y),
          apiClient.getFundingSources(y),
        ]);
        setEmployees(empData.employees ?? []);
        setReport(reportData);
        setWorkLogs(logData.work_logs ?? []);
        setPayments(payData.payments ?? []);
        setSources((sourceData.sources ?? []).filter((s) => !s.is_archived));
      } catch {
        addToast('error', t('payroll.loadFailed'));
      } finally {
        if (showLoading) setIsLoading(false);
      }
    },
    [addToast, t]
  );

  useEffect(() => {
    fetchAll(year);
  }, [year, fetchAll]);

  const createEmployee = async () => {
    const name = newName.trim();
    const rate = parseFloat(newRate);
    if (!name || isNaN(rate) || rate <= 0) return;
    setIsSaving(true);
    try {
      await apiClient.createPayrollEmployee({
        name,
        hourly_rate: rate,
        cbu: newCbu.trim() || null,
        alias: newAlias.trim() || null,
      });
      setNewName('');
      setNewRate('');
      setNewCbu('');
      setNewAlias('');
      setShowAdd(false);
      await fetchAll(year, false);
    } catch {
      addToast('error', t('payroll.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const commitEmployeeField = async (
    employee: DomesticEmployee,
    field: 'name' | 'hourly_rate' | 'cbu' | 'alias',
    raw: string
  ) => {
    if (field === 'cbu' || field === 'alias') {
      const value = raw.trim();
      const current = (field === 'cbu' ? employee.cbu : employee.alias) ?? '';
      if (value === current) return;
      setIsSaving(true);
      try {
        await apiClient.updatePayrollEmployee(
          employee.id,
          field === 'cbu' ? { cbu: value || null } : { alias: value || null }
        );
        await fetchAll(year, false);
      } catch {
        addToast('error', t('payroll.saveFailed'));
      } finally {
        setIsSaving(false);
      }
      return;
    }
    if (field === 'name') {
      const name = raw.trim();
      if (!name || name === employee.name) return;
      setIsSaving(true);
      try {
        await apiClient.updatePayrollEmployee(employee.id, { name });
        await fetchAll(year, false);
      } catch {
        addToast('error', t('payroll.saveFailed'));
      } finally {
        setIsSaving(false);
      }
      return;
    }
    const rate = raw.trim() === '' ? NaN : parseFloat(raw);
    if (isNaN(rate) || rate <= 0 || rate === employee.hourly_rate) return;
    setIsSaving(true);
    try {
      await apiClient.updatePayrollEmployee(employee.id, { hourly_rate: rate });
      await fetchAll(year, false);
    } catch {
      addToast('error', t('payroll.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const toggleActive = async (employee: DomesticEmployee) => {
    setIsSaving(true);
    try {
      await apiClient.updatePayrollEmployee(employee.id, { is_active: !employee.is_active });
      await fetchAll(year, false);
    } catch {
      addToast('error', t('payroll.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const deleteEmployee = async (employee: DomesticEmployee) => {
    setIsSaving(true);
    try {
      await apiClient.deletePayrollEmployee(employee.id);
      addToast('success', t('payroll.employeeDeleted'));
      await fetchAll(year, false);
    } catch {
      addToast('error', t('payroll.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const addLog = async (employee: DomesticEmployee) => {
    const form = logForms[employee.id];
    if (!form) return;
    const hours = parseFloat(form.hours);
    if (!form.date || isNaN(hours) || hours < 0 || hours > 24) {
      addToast('error', t('payroll.invalidHours'));
      return;
    }
    setIsSaving(true);
    try {
      await apiClient.upsertPayrollWorkLog({
        employee_id: employee.id,
        date: form.date,
        hours,
        note: form.note.trim() || undefined,
      });
      setLogForms((prev) => ({ ...prev, [employee.id]: { date: '', hours: '', note: '' } }));
      await fetchAll(year, false);
    } catch {
      addToast('error', t('payroll.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const deleteLog = async (log: DomesticWorkLog) => {
    setIsSaving(true);
    try {
      await apiClient.deletePayrollWorkLog(log.id);
      await fetchAll(year, false);
    } catch {
      addToast('error', t('payroll.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const addPayment = async (employee: DomesticEmployee) => {
    const form = payForms[employee.id];
    if (!form) return;
    const amount = parseFloat(form.amount);
    if (!form.date || isNaN(amount) || amount <= 0) {
      addToast('error', t('payroll.invalidAmount'));
      return;
    }
    setIsSaving(true);
    try {
      await apiClient.createPayrollPayment({
        employee_id: employee.id,
        date: form.date,
        amount,
        funding_source_id: form.source || undefined,
        note: form.note.trim() || undefined,
      });
      setPayForms((prev) => ({
        ...prev,
        [employee.id]: { date: '', amount: '', source: '', note: '' },
      }));
      await fetchAll(year, false);
    } catch {
      addToast('error', t('payroll.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const deletePayment = async (payment: DomesticPayment) => {
    setIsSaving(true);
    try {
      await apiClient.deletePayrollPayment(payment.id);
      await fetchAll(year, false);
    } catch {
      addToast('error', t('payroll.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const renderEmployee = (employee: DomesticEmployee, empReport?: PayrollEmployeeReport) => {
    const logForm = logForms[employee.id] ?? { date: '', hours: '', note: '' };
    const payForm = payForms[employee.id] ?? { date: '', amount: '', source: '', note: '' };
    const empLogs = workLogs.filter((l) => l.employee_id === employee.id);
    const empPayments = payments.filter((p) => p.employee_id === employee.id);

    return (
      <div key={employee.id} className={cn('card p-4', !employee.is_active && 'opacity-60')}>
        <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
          <div className="flex items-center gap-3 flex-wrap">
            <input
              type="text"
              value={nameDrafts[employee.id] ?? employee.name}
              disabled={isSaving}
              onChange={(e) =>
                setNameDrafts((prev) => ({ ...prev, [employee.id]: e.target.value }))
              }
              onBlur={() =>
                commitEmployeeField(employee, 'name', nameDrafts[employee.id] ?? employee.name)
              }
              className="font-semibold text-gray-900 rounded-md border border-transparent hover:border-gray-200 focus:border-pulse-blue-500 focus:outline-none px-1.5 py-1 transition-colors"
            />
            <div className="flex items-center gap-1">
              <span className="text-xs text-gray-500">{t('payroll.hourlyRate')}</span>
              <input
                type="text"
                inputMode="decimal"
                value={rateDrafts[employee.id] ?? String(employee.hourly_rate)}
                disabled={isSaving}
                onChange={(e) =>
                  setRateDrafts((prev) => ({
                    ...prev,
                    [employee.id]: e.target.value.replace(/[^0-9.]/g, ''),
                  }))
                }
                onBlur={() =>
                  commitEmployeeField(
                    employee,
                    'hourly_rate',
                    rateDrafts[employee.id] ?? String(employee.hourly_rate)
                  )
                }
                className="w-24 text-right text-sm rounded-md border border-transparent hover:border-gray-200 focus:border-pulse-blue-500 focus:outline-none px-1.5 py-1 transition-colors"
              />
            </div>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => toggleActive(employee)}
              className={cn(
                'px-2 py-1 rounded-full text-xs font-medium transition-colors',
                employee.is_active
                  ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200'
                  : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
              )}
            >
              {employee.is_active ? t('payroll.active') : t('payroll.inactive')}
            </button>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={() => deleteEmployee(employee)}
            className="p-1.5 rounded-md text-gray-300 hover:text-red-600 hover:bg-red-50 transition-colors"
            title={t('payroll.delete')}
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center gap-4 flex-wrap mb-4">
          <label className="flex items-center gap-1 text-xs text-gray-500">
            {t('payroll.cbu')}
            <input
              type="text"
              inputMode="numeric"
              value={cbuDrafts[employee.id] ?? employee.cbu ?? ''}
              disabled={isSaving}
              onChange={(e) =>
                setCbuDrafts((prev) => ({
                  ...prev,
                  [employee.id]: e.target.value.replace(/[^0-9]/g, ''),
                }))
              }
              onBlur={() =>
                commitEmployeeField(employee, 'cbu', cbuDrafts[employee.id] ?? employee.cbu ?? '')
              }
              placeholder={t('payroll.cbuPlaceholder')}
              className="w-56 rounded-md border border-transparent hover:border-gray-200 focus:border-pulse-blue-500 focus:outline-none px-1.5 py-1 text-sm"
            />
          </label>
          <label className="flex items-center gap-1 text-xs text-gray-500">
            {t('payroll.alias')}
            <input
              type="text"
              value={aliasDrafts[employee.id] ?? employee.alias ?? ''}
              disabled={isSaving}
              onChange={(e) =>
                setAliasDrafts((prev) => ({ ...prev, [employee.id]: e.target.value }))
              }
              onBlur={() =>
                commitEmployeeField(employee, 'alias', aliasDrafts[employee.id] ?? employee.alias ?? '')
              }
              placeholder={t('payroll.aliasPlaceholder')}
              className="w-40 rounded-md border border-transparent hover:border-gray-200 focus:border-pulse-blue-500 focus:outline-none px-1.5 py-1 text-sm"
            />
          </label>
        </div>

        {empReport && (
          <div className="overflow-x-auto mb-4">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200">
                  <th className="px-2 py-1.5 text-left font-semibold text-gray-700">
                    {t('payroll.year')}
                  </th>
                  {monthLabels.map((label) => (
                    <th key={label} className="px-2 py-1.5 text-right font-semibold text-gray-700">
                      {label}
                    </th>
                  ))}
                  <th className="px-2 py-1.5 text-right font-semibold text-gray-700">
                    {t('budgets.annualTotal')}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-gray-100">
                  <td className="px-2 py-1.5 font-medium text-gray-600 whitespace-nowrap">
                    {t('payroll.hours')}
                  </td>
                  {empReport.months.map((m) => (
                    <td key={m.month} className="px-2 py-1.5 text-right text-gray-600">
                      {m.hours > 0 ? m.hours : '—'}
                    </td>
                  ))}
                  <td className="px-2 py-1.5 text-right font-semibold text-gray-900">
                    {empReport.totals.hours > 0 ? empReport.totals.hours : '—'}
                  </td>
                </tr>
                <tr className="border-b border-gray-100">
                  <td className="px-2 py-1.5 font-medium text-gray-600 whitespace-nowrap">
                    {t('payroll.gross')}
                  </td>
                  {empReport.months.map((m) => (
                    <td key={m.month} className="px-2 py-1.5 text-right text-gray-600 whitespace-nowrap">
                      {m.gross > 0 ? formatCurrency(m.gross, currency) : '—'}
                    </td>
                  ))}
                  <td className="px-2 py-1.5 text-right font-semibold text-gray-900 whitespace-nowrap">
                    {empReport.totals.gross > 0
                      ? formatCurrency(empReport.totals.gross, currency)
                      : '—'}
                  </td>
                </tr>
                <tr className="border-b border-gray-100">
                  <td className="px-2 py-1.5 font-medium text-gray-600 whitespace-nowrap">
                    {t('payroll.seniority')}
                  </td>
                  {empReport.months.map((m) => (
                    <td key={m.month} className="px-2 py-1.5 text-right text-gray-500 whitespace-nowrap">
                      {m.seniority > 0 ? formatCurrency(m.seniority, currency) : '—'}
                    </td>
                  ))}
                  <td className="px-2 py-1.5 text-right text-gray-600 whitespace-nowrap">
                    {empReport.totals.seniority > 0
                      ? formatCurrency(empReport.totals.seniority, currency)
                      : '—'}
                  </td>
                </tr>
                <tr className="border-b border-gray-100">
                  <td className="px-2 py-1.5 font-medium text-gray-600 whitespace-nowrap">
                    {t('payroll.paid')}
                  </td>
                  {empReport.months.map((m) => (
                    <td key={m.month} className="px-2 py-1.5 text-right text-emerald-600 whitespace-nowrap">
                      {m.paid > 0 ? formatCurrency(m.paid, currency) : '—'}
                    </td>
                  ))}
                  <td className="px-2 py-1.5 text-right font-semibold text-emerald-600 whitespace-nowrap">
                    {empReport.totals.paid > 0
                      ? formatCurrency(empReport.totals.paid, currency)
                      : '—'}
                  </td>
                </tr>
                <tr className="bg-gray-50 font-semibold">
                  <td className="px-2 py-2 text-gray-700 whitespace-nowrap">
                    {t('payroll.balance')}
                  </td>
                  <td colSpan={12} className="px-2 py-2" />
                  <td
                    className={cn(
                      'px-2 py-2 text-right whitespace-nowrap',
                      empReport.totals.balance > 0
                        ? 'text-amber-600'
                        : empReport.totals.balance < 0
                          ? 'text-pulse-blue-600'
                          : 'text-emerald-600'
                    )}
                  >
                    {empReport.totals.balance !== 0
                      ? formatCurrency(empReport.totals.balance, currency)
                      : formatCurrency(0, currency)}
                    <span className="block text-[10px] font-normal text-gray-400">
                      {empReport.totals.balance > 0
                        ? t('payroll.balanceOwed')
                        : empReport.totals.balance < 0
                          ? t('payroll.balanceOverpaid')
                          : ''}
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        <div className="grid md:grid-cols-2 gap-4">
          <div>
            <p className="text-sm font-semibold text-gray-700 mb-2">{t('payroll.workLogs')}</p>
            <div className="flex items-end gap-2 flex-wrap mb-2">
              <div className="w-32">
                <input
                  type="date"
                  value={logForm.date}
                  disabled={isSaving}
                  onChange={(e) =>
                    setLogForms((prev) => ({
                      ...prev,
                      [employee.id]: { ...logForm, date: e.target.value },
                    }))
                  }
                  className="input w-full text-sm"
                  aria-label={t('payroll.date')}
                />
              </div>
              <div className="w-20">
                <input
                  type="text"
                  inputMode="decimal"
                  value={logForm.hours}
                  disabled={isSaving}
                  onChange={(e) =>
                    setLogForms((prev) => ({
                      ...prev,
                      [employee.id]: { ...logForm, hours: e.target.value.replace(/[^0-9.]/g, '') },
                    }))
                  }
                  placeholder={t('payroll.hours')}
                  className="input w-full text-sm text-right"
                  aria-label={t('payroll.hours')}
                />
              </div>
              <div className="flex-1 min-w-[100px]">
                <input
                  type="text"
                  value={logForm.note}
                  disabled={isSaving}
                  onChange={(e) =>
                    setLogForms((prev) => ({
                      ...prev,
                    [employee.id]: { ...logForm, note: e.target.value },
                    }))
                  }
                  placeholder={t('payroll.note')}
                  className="input w-full text-sm"
                  aria-label={t('payroll.note')}
                />
              </div>
              <button
                type="button"
                disabled={isSaving || !logForm.date || !logForm.hours}
                onClick={() => addLog(employee)}
                className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg bg-pulse-blue-600 text-white text-xs font-medium hover:bg-pulse-blue-700 disabled:opacity-50 transition-colors"
              >
                <Plus className="h-3.5 w-3.5" />
                {t('payroll.logHours')}
              </button>
            </div>
            {empLogs.length === 0 ? (
              <p className="text-xs text-gray-400 px-1">{t('payroll.noLogs')}</p>
            ) : (
              <div className="max-h-48 overflow-y-auto space-y-0.5">
                {empLogs.map((log) => (
                  <div
                    key={log.id}
                    className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg hover:bg-gray-50 transition-colors text-sm"
                  >
                    <span className="text-gray-500 text-xs">{log.date.slice(0, 10)}</span>
                    <span className="font-medium text-gray-900">{log.hours} h</span>
                    <span className="flex-1 text-xs text-gray-400 truncate">
                      {log.note ?? ''}
                    </span>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => deleteLog(log)}
                      className="p-1 rounded-md text-gray-300 hover:text-red-600 hover:bg-red-50 transition-colors"
                      title={t('payroll.delete')}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <p className="text-sm font-semibold text-gray-700 mb-2">{t('payroll.payments')}</p>
            <div className="flex items-end gap-2 flex-wrap mb-2">
              <div className="w-32">
                <input
                  type="date"
                  value={payForm.date}
                  disabled={isSaving}
                  onChange={(e) =>
                    setPayForms((prev) => ({
                      ...prev,
                      [employee.id]: { ...payForm, date: e.target.value },
                    }))
                  }
                  className="input w-full text-sm"
                  aria-label={t('payroll.date')}
                />
              </div>
              <div className="w-28">
                <input
                  type="text"
                  inputMode="decimal"
                  value={payForm.amount}
                  disabled={isSaving}
                  onChange={(e) =>
                    setPayForms((prev) => ({
                      ...prev,
                      [employee.id]: {
                        ...payForm,
                        amount: e.target.value.replace(/[^0-9.]/g, ''),
                      },
                    }))
                  }
                  placeholder={t('payroll.amount')}
                  className="input w-full text-sm text-right"
                  aria-label={t('payroll.amount')}
                />
              </div>
              <div className="w-36">
                <select
                  value={payForm.source}
                  disabled={isSaving}
                  onChange={(e) =>
                    setPayForms((prev) => ({
                      ...prev,
                      [employee.id]: { ...payForm, source: e.target.value },
                    }))
                  }
                  className="select-field w-full text-sm"
                  aria-label={t('payroll.source')}
                >
                  <option value="">{t('payroll.noSource')}</option>
                  {sources.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex-1 min-w-[80px]">
                <input
                  type="text"
                  value={payForm.note}
                  disabled={isSaving}
                  onChange={(e) =>
                    setPayForms((prev) => ({
                      ...prev,
                      [employee.id]: { ...payForm, note: e.target.value },
                    }))
                  }
                  placeholder={t('payroll.note')}
                  className="input w-full text-sm"
                  aria-label={t('payroll.note')}
                />
              </div>
              <button
                type="button"
                disabled={isSaving || !payForm.date || !payForm.amount}
                onClick={() => addPayment(employee)}
                className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-50 transition-colors"
              >
                <Plus className="h-3.5 w-3.5" />
                {t('payroll.addPayment')}
              </button>
            </div>
            {empPayments.length === 0 ? (
              <p className="text-xs text-gray-400 px-1">{t('payroll.noPayments')}</p>
            ) : (
              <div className="max-h-48 overflow-y-auto space-y-0.5">
                {empPayments.map((payment) => (
                  <div
                    key={payment.id}
                    className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg hover:bg-gray-50 transition-colors text-sm"
                  >
                    <span className="text-gray-500 text-xs">{payment.date.slice(0, 10)}</span>
                    <span className="font-medium text-gray-900 whitespace-nowrap">
                      {formatCurrency(payment.amount, currency)}
                    </span>
                    <span className="text-xs text-pulse-blue-600 truncate">
                      {payment.funding_source_name ?? ''}
                    </span>
                    <span className="flex-1 text-xs text-gray-400 truncate">
                      {payment.note ?? ''}
                    </span>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => deletePayment(payment)}
                      className="p-1 rounded-md text-gray-300 hover:text-red-600 hover:bg-red-50 transition-colors"
                      title={t('payroll.delete')}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t('payroll.title')}</h1>
          <p className="text-sm text-gray-500 mt-1">{t('payroll.subtitle')}</p>
        </div>
        <div className="flex items-center gap-3">
          <select
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            className="select-field w-auto"
            aria-label={t('payroll.year')}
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
            {t('payroll.addEmployee')}
          </button>
        </div>
      </div>

      {showAdd && (
        <div className="card p-4 flex items-end gap-3 flex-wrap">
          <div className="flex-1 min-w-[180px]">
            <label className="block text-xs text-gray-500 mb-1">{t('payroll.employeeName')}</label>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="input w-full"
            />
          </div>
          <div className="w-36">
            <label className="block text-xs text-gray-500 mb-1">{t('payroll.hourlyRate')}</label>
            <input
              type="text"
              inputMode="decimal"
              value={newRate}
              onChange={(e) => setNewRate(e.target.value.replace(/[^0-9.]/g, ''))}
              className="input w-full text-right"
            />
          </div>
          <div className="flex-1 min-w-[180px]">
            <label className="block text-xs text-gray-500 mb-1">{t('payroll.cbu')}</label>
            <input
              type="text"
              inputMode="numeric"
              value={newCbu}
              onChange={(e) => setNewCbu(e.target.value.replace(/[^0-9]/g, ''))}
              className="input w-full"
            />
          </div>
          <div className="w-40">
            <label className="block text-xs text-gray-500 mb-1">{t('payroll.alias')}</label>
            <input
              type="text"
              value={newAlias}
              onChange={(e) => setNewAlias(e.target.value)}
              className="input w-full"
            />
          </div>
          <button
            type="button"
            disabled={isSaving || !newName.trim() || !newRate}
            onClick={createEmployee}
            className="px-4 py-2 rounded-lg bg-pulse-blue-600 text-white text-sm font-medium hover:bg-pulse-blue-700 disabled:opacity-50 transition-colors"
          >
            {t('payroll.addEmployee')}
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-pulse-blue-500" />
        </div>
      ) : employees.length === 0 ? (
        <div className="card p-8 text-center">
          <Briefcase className="h-10 w-10 text-gray-300 mx-auto mb-3" />
          <p className="text-gray-500">{t('payroll.noEmployees')}</p>
        </div>
      ) : (
        <div className="space-y-4">
          {employees.map((employee) =>
            renderEmployee(
              employee,
              report?.employees.find((r) => r.id === employee.id)
            )
          )}
        </div>
      )}
    </div>
  );
}
