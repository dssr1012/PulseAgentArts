'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useToast } from '@/contexts/ToastContext';
import { useTranslation } from '@/i18n';
import { apiClient } from '@/lib/api';
import { formatCurrency, cn } from '@/lib/utils';
import type { Trip, TripStatus } from '@/types';
import { Loader2, Plane, Plus, Trash2 } from 'lucide-react';

const STATUS_CYCLE: Record<TripStatus, TripStatus> = {
  wishlist: 'planned',
  planned: 'done',
  done: 'wishlist',
};

export default function TripsPage() {
  const { addToast } = useToast();
  const { t } = useTranslation();
  const [trips, setTrips] = useState<Trip[] | null>(null);
  const [currency, setCurrency] = useState('ARS');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [newDestination, setNewDestination] = useState('');
  const [newYear, setNewYear] = useState('');
  const [newCost, setNewCost] = useState('');
  const [yearDrafts, setYearDrafts] = useState<Record<string, string>>({});
  const [costDrafts, setCostDrafts] = useState<Record<string, string>>({});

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

  const fetchTrips = useCallback(
    async (showLoading = true) => {
      if (showLoading) setIsLoading(true);
      try {
        const data = await apiClient.getTrips();
        setTrips(data.trips);
      } catch {
        addToast('error', t('trips.loadFailed'));
      } finally {
        if (showLoading) setIsLoading(false);
      }
    },
    [addToast, t]
  );

  useEffect(() => {
    fetchTrips();
  }, [fetchTrips]);

  const createTrip = async () => {
    const destination = newDestination.trim();
    if (!destination) return;
    const year = newYear.trim() === '' ? NaN : parseInt(newYear, 10);
    const cost = newCost.trim() === '' ? NaN : parseFloat(newCost);
    setIsSaving(true);
    try {
      await apiClient.createTrip({
        destination,
        target_year: !isNaN(year) && year >= 2020 && year <= 2100 ? year : undefined,
        estimated_cost: !isNaN(cost) && cost > 0 ? cost : undefined,
      });
      setNewDestination('');
      setNewYear('');
      setNewCost('');
      setShowAdd(false);
      await fetchTrips(false);
    } catch {
      addToast('error', t('trips.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const cycleStatus = async (trip: Trip) => {
    const next = STATUS_CYCLE[trip.status];
    setIsSaving(true);
    try {
      await apiClient.updateTrip(trip.id, { status: next });
      setTrips((prev) =>
        prev ? prev.map((tp) => (tp.id === trip.id ? { ...tp, status: next } : tp)) : prev
      );
    } catch {
      addToast('error', t('trips.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const commitYear = async (trip: Trip) => {
    const raw = (yearDrafts[trip.id] ?? '').trim();
    setYearDrafts((prev) => {
      const next = { ...prev };
      delete next[trip.id];
      return next;
    });
    const parsed = raw === '' ? null : parseInt(raw, 10);
    if (parsed !== null && (isNaN(parsed) || parsed < 2020 || parsed > 2100)) return;
    if (parsed === trip.target_year) return;
    setIsSaving(true);
    try {
      await apiClient.updateTrip(trip.id, { target_year: parsed });
      await fetchTrips(false);
    } catch {
      addToast('error', t('trips.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const commitCost = async (trip: Trip) => {
    const raw = (costDrafts[trip.id] ?? '').trim();
    setCostDrafts((prev) => {
      const next = { ...prev };
      delete next[trip.id];
      return next;
    });
    const parsed = raw === '' ? null : parseFloat(raw);
    if (parsed !== null && (isNaN(parsed) || parsed <= 0)) return;
    if (
      (parsed === null && trip.estimated_cost === null) ||
      (parsed !== null && trip.estimated_cost != null && parsed === trip.estimated_cost)
    ) {
      return;
    }
    setIsSaving(true);
    try {
      await apiClient.updateTrip(trip.id, { estimated_cost: parsed });
      await fetchTrips(false);
    } catch {
      addToast('error', t('trips.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const deleteTrip = async (trip: Trip) => {
    setIsSaving(true);
    try {
      await apiClient.deleteTrip(trip.id);
      await fetchTrips(false);
    } catch {
      addToast('error', t('trips.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  const renderTrip = (trip: Trip) => (
    <div
      key={trip.id}
      className={cn(
        'flex items-center justify-between gap-3 px-3 py-2 rounded-lg hover:bg-gray-50 transition-colors',
        trip.status === 'done' && 'opacity-60'
      )}
    >
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          disabled={isSaving}
          onClick={() => cycleStatus(trip)}
          className={cn(
            'px-2 py-1 rounded-full text-xs font-medium whitespace-nowrap transition-colors',
            trip.status === 'wishlist' && 'bg-gray-100 text-gray-600 hover:bg-gray-200',
            trip.status === 'planned' && 'bg-pulse-blue-100 text-pulse-blue-700 hover:bg-pulse-blue-200',
            trip.status === 'done' && 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200'
          )}
        >
          {t(`trips.${trip.status}`)}
        </button>
        <p
          className={cn(
            'font-medium text-gray-900 truncate',
            trip.status === 'done' && 'line-through text-gray-400'
          )}
        >
          {trip.destination}
        </p>
      </div>
      <div className="flex items-center gap-2 whitespace-nowrap">
        <input
          type="text"
          inputMode="numeric"
          value={yearDrafts[trip.id] ?? (trip.target_year != null ? String(trip.target_year) : '')}
          disabled={isSaving}
          onChange={(e) =>
            setYearDrafts((prev) => ({ ...prev, [trip.id]: e.target.value.replace(/[^0-9]/g, '') }))
          }
          onBlur={() => commitYear(trip)}
          placeholder="—"
          className="w-16 text-right text-sm rounded-md border border-transparent hover:border-gray-200 focus:border-pulse-blue-500 focus:outline-none px-1.5 py-1 transition-colors"
        />
        <input
          type="text"
          inputMode="decimal"
          value={costDrafts[trip.id] ?? (trip.estimated_cost != null ? String(trip.estimated_cost) : '')}
          disabled={isSaving}
          onChange={(e) =>
            setCostDrafts((prev) => ({ ...prev, [trip.id]: e.target.value.replace(/[^0-9.]/g, '') }))
          }
          onBlur={() => commitCost(trip)}
          placeholder="—"
          className="w-28 text-right text-sm rounded-md border border-transparent hover:border-gray-200 focus:border-pulse-blue-500 focus:outline-none px-1.5 py-1 transition-colors"
        />
        <button
          type="button"
          disabled={isSaving}
          onClick={() => deleteTrip(trip)}
          className="p-1.5 rounded-md text-gray-300 hover:text-red-600 hover:bg-red-50 transition-colors"
          title={t('trips.delete')}
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    </div>
  );

  const years = trips
    ? [...new Set(trips.filter((tp) => tp.target_year != null).map((tp) => tp.target_year as number))].sort(
        (a, b) => a - b
      )
    : [];
  const backlog = trips?.filter((tp) => tp.target_year == null) ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t('trips.title')}</h1>
          <p className="text-sm text-gray-500 mt-1">{t('trips.subtitle')}</p>
        </div>
        <button
          type="button"
          onClick={() => setShowAdd((v) => !v)}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-pulse-blue-600 text-white text-sm font-medium hover:bg-pulse-blue-700 transition-colors"
        >
          <Plus className="h-4 w-4" />
          {t('trips.addTrip')}
        </button>
      </div>

      {showAdd && (
        <div className="card p-4 flex items-end gap-3 flex-wrap">
          <div className="flex-1 min-w-[180px]">
            <label className="block text-xs text-gray-500 mb-1">{t('trips.destination')}</label>
            <input
              type="text"
              value={newDestination}
              onChange={(e) => setNewDestination(e.target.value)}
              className="input w-full"
              placeholder={t('trips.destinationPlaceholder')}
            />
          </div>
          <div className="w-28">
            <label className="block text-xs text-gray-500 mb-1">{t('trips.year')}</label>
            <input
              type="text"
              inputMode="numeric"
              value={newYear}
              onChange={(e) => setNewYear(e.target.value.replace(/[^0-9]/g, ''))}
              className="input w-full"
              placeholder="—"
            />
          </div>
          <div className="w-40">
            <label className="block text-xs text-gray-500 mb-1">{t('trips.estimatedCost')}</label>
            <input
              type="text"
              inputMode="decimal"
              value={newCost}
              onChange={(e) => setNewCost(e.target.value.replace(/[^0-9.]/g, ''))}
              className="input w-full"
              placeholder="—"
            />
          </div>
          <button
            type="button"
            disabled={isSaving || !newDestination.trim()}
            onClick={createTrip}
            className="px-4 py-2 rounded-lg bg-pulse-blue-600 text-white text-sm font-medium hover:bg-pulse-blue-700 disabled:opacity-50 transition-colors"
          >
            {t('trips.addTrip')}
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-pulse-blue-500" />
        </div>
      ) : !trips || trips.length === 0 ? (
        <div className="card p-8 text-center">
          <Plane className="h-10 w-10 text-gray-300 mx-auto mb-3" />
          <p className="text-gray-500">{t('trips.noTrips')}</p>
        </div>
      ) : (
        <div className="space-y-4">
          {years.map((year) => (
            <div key={year} className="card p-4">
              <p className="text-sm font-semibold text-gray-700 mb-2">{year}</p>
              <div className="space-y-0.5">
                {trips!
                  .filter((tp) => tp.target_year === year)
                  .map(renderTrip)}
              </div>
            </div>
          ))}
          {backlog.length > 0 && (
            <div className="card p-4">
              <p className="text-sm font-semibold text-gray-400 mb-2">{t('trips.someday')}</p>
              <div className="space-y-0.5">{backlog.map(renderTrip)}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
