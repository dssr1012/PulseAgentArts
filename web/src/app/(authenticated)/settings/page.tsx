'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { apiClient } from '@/lib/api';
import { useTranslation } from '@/i18n';
import {
  User,
  Mail,
  Shield,
  LogOut,
  Loader2,
  MessageCircle,
  QrCode,
  CheckCircle,
  XCircle,
  RefreshCw,
  Users,
  Moon,
  Sun,
  Globe,
  Search,
  X,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTheme } from 'next-themes';

export default function SettingsPage() {
  const { user, logout } = useAuth();
  const { addToast } = useToast();
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const isDark = mounted && resolvedTheme === 'dark';

  const [waStatus, setWaStatus] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected');
  const [waQrCode, setWaQrCode] = useState<string | null>(null);
  const [waPhone, setWaPhone] = useState<string | null>(null);
  const [waLoading, setWaLoading] = useState(false);
  const [waGroups, setWaGroups] = useState<{ id: string; name: string; isExpenseGroup: boolean }[]>([]);
  const [waGroupsLoading, setWaGroupsLoading] = useState(false);
  const [waGroupSearch, setWaGroupSearch] = useState('');
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const filteredWaGroups = useMemo(() => {
    const normalize = (value: string) =>
      value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
    const query = normalize(waGroupSearch.trim());
    if (!query) return waGroups;
    return waGroups.filter((group) => normalize(group.name).includes(query));
  }, [waGroups, waGroupSearch]);

  const fetchWaStatus = useCallback(async () => {
    try {
      const data = await apiClient.getWhatsappStatus();
      setWaStatus(data.status);
      setWaQrCode(data.qr_code);
      setWaPhone(data.phone);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    fetchWaStatus();
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [fetchWaStatus]);

  const handleConnect = async () => {
    setWaLoading(true);
    try {
      const data = await apiClient.connectWhatsapp();
      setWaStatus(data.status);
      setWaQrCode(data.qr_code);
      if (data.status === 'connecting') {
        pollRef.current = setInterval(fetchWaStatus, 2000);
      }
    } catch {
      addToast('error', t('settings.connectFailed'));
    } finally {
      setWaLoading(false);
    }
  };

  const handleDisconnect = async () => {
    setWaLoading(true);
    try {
      await apiClient.disconnectWhatsapp();
      setWaStatus('disconnected');
      setWaQrCode(null);
      setWaPhone(null);
      if (pollRef.current) clearInterval(pollRef.current);
      addToast('success', t('settings.disconnectSuccess'));
    } catch {
      addToast('error', t('settings.disconnectFailed'));
    } finally {
      setWaLoading(false);
    }
  };

  useEffect(() => {
    if (waStatus === 'connected' && pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
    if (waStatus === 'connecting' && !pollRef.current) {
      pollRef.current = setInterval(fetchWaStatus, 2000);
    }
  }, [waStatus, fetchWaStatus]);

  const fetchWaGroups = useCallback(async () => {
    setWaGroupsLoading(true);
    try {
      const groups = await apiClient.listWhatsappGroups();
      setWaGroups(groups);
    } catch {
      /* ignore */
    } finally {
      setWaGroupsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (waStatus === 'connected') {
      fetchWaGroups();
    } else {
      setWaGroups([]);
    }
  }, [waStatus, fetchWaGroups]);

  const toggleExpenseGroup = async (groupId: string, groupName: string, currentlyEnabled: boolean) => {
    const prev = waGroups;
    setWaGroups((gs) => gs.map((g) => (g.id === groupId ? { ...g, isExpenseGroup: !currentlyEnabled } : g)));
    try {
      if (currentlyEnabled) {
        await apiClient.removeWhatsappExpenseGroup(groupId);
      } else {
        await apiClient.addWhatsappExpenseGroup(groupId, groupName);
      }
    } catch {
      setWaGroups(prev);
      addToast('error', t('settings.groupUpdateFailed'));
    }
  };

  const handleLogout = async () => {
    setIsLoggingOut(true);
    try {
      await logout();
      addToast('success', t('settings.loggedOut'));
      router.push('/login');
    } catch {
      addToast('error', t('settings.logoutFailed'));
    } finally {
      setIsLoggingOut(false);
    }
  };

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-6">
      <h1 className="text-2xl font-bold text-gray-900">{t('settings.title')}</h1>

      {/* Profile Section */}
      <div className="card">
        <h2 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
          <User className="h-5 w-5 text-pulse-blue-500" />
          {t('settings.profile')}
        </h2>
        <div className="space-y-4">
          <div className="flex items-center gap-4">
            <div className="h-16 w-16 rounded-full bg-pulse-blue-100 flex items-center justify-center">
              {user?.picture_url ? (
                <img src={user.picture_url} alt={user.given_name} className="h-16 w-16 rounded-full" />
              ) : (
                <span className="text-pulse-blue-600 font-bold text-xl">
                  {user?.given_name?.charAt(0)?.toUpperCase() || 'U'}
                </span>
              )}
            </div>
            <div>
              <p className="text-lg font-medium text-gray-900">{user?.given_name || 'User'}</p>
              <p className="text-sm text-gray-500">{user?.email}</p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-gray-100">
            <div>
              <p className="text-xs text-gray-500">{t('settings.authProvider')}</p>
              <p className="text-sm font-medium text-gray-900 mt-1">{user?.auth_provider || 'traditional'}</p>
            </div>
            <div>
              <p className="text-xs text-gray-500">{t('settings.circleRole')}</p>
              <p className="text-sm font-medium text-gray-900 mt-1 capitalize">{user?.circle_role || 'None'}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Appearance Section */}
      <div className="card">
        <h2 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
          {isDark ? <Moon className="h-5 w-5 text-pulse-blue-500" /> : <Sun className="h-5 w-5 text-pulse-blue-500" />}
          {t('settings.appearance')}
        </h2>
        <div className="space-y-4">
          <div className="flex items-center justify-between p-3 rounded-lg bg-gray-50">
            <div>
              <p className="text-sm font-medium text-gray-900">{t('settings.darkMode')}</p>
              <p className="text-xs text-gray-500">{t('settings.darkModeDesc')}</p>
            </div>
            <button
              onClick={() => setTheme(isDark ? 'light' : 'dark')}
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors shrink-0 ${
                isDark ? 'bg-pulse-blue-500' : 'bg-gray-300'
              }`}
              aria-label="Toggle dark mode"
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                  isDark ? 'translate-x-5' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
          {/* Language selector */}
          <div className="flex items-center justify-between p-3 rounded-lg bg-gray-50">
            <div>
              <p className="text-sm font-medium text-gray-900">{t('settings.language')}</p>
              <p className="text-xs text-gray-500">{t('settings.languageDesc')}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => i18n.changeLanguage('es')}
                className={`px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                  i18n.language === 'es'
                    ? 'bg-pulse-blue-500 text-white'
                    : 'bg-gray-200 text-gray-600 hover:bg-gray-300'
                }`}
              >
                Español
              </button>
              <button
                onClick={() => i18n.changeLanguage('en')}
                className={`px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                  i18n.language === 'en'
                    ? 'bg-pulse-blue-500 text-white'
                    : 'bg-gray-200 text-gray-600 hover:bg-gray-300'
                }`}
              >
                English
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* WhatsApp Section */}
      <div className="card">
        <h2 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
          <MessageCircle className="h-5 w-5 text-green-500" />
          {t('settings.whatsapp')}
        </h2>
        <div className="space-y-4">
          <div className="flex items-center justify-between p-3 rounded-lg bg-gray-50">
            <div>
              <p className="text-sm font-medium text-gray-900">{t('settings.status')}</p>
              <p className="text-xs text-gray-500">
                {waStatus === 'connected' && waPhone
                  ? `${t('settings.connected')}: ${waPhone}`
                  : waStatus === 'connecting'
                    ? t('settings.waitingQr')
                    : t('settings.notConnected')}
              </p>
            </div>
            {waStatus === 'connected' ? (
              <span className="flex items-center gap-1 text-xs font-medium text-green-600 bg-green-100 px-2 py-1 rounded-md">
                <CheckCircle className="h-3 w-3" /> {t('settings.connected')}
              </span>
            ) : waStatus === 'connecting' ? (
              <span className="flex items-center gap-1 text-xs font-medium text-amber-600 bg-amber-100 px-2 py-1 rounded-md">
                <Loader2 className="h-3 w-3 animate-spin" /> {t('settings.connecting')}
              </span>
            ) : (
              <span className="flex items-center gap-1 text-xs font-medium text-gray-500 bg-gray-200 px-2 py-1 rounded-md">
                <XCircle className="h-3 w-3" /> {t('settings.disconnected')}
              </span>
            )}
          </div>

          {waStatus === 'connecting' && waQrCode && (
            <div className="flex flex-col items-center gap-3 p-4 rounded-lg border border-gray-200">
              <p className="text-sm text-gray-600">{t('settings.scanQr')}</p>
              <img src={waQrCode} alt="WhatsApp QR Code" className="w-64 h-64" />
              <p className="text-xs text-gray-400">{t('settings.linkedDevices')}</p>
            </div>
          )}

          {waStatus === 'connected' && (
            <div className="space-y-3">
              <div className="p-4 rounded-lg bg-green-50 border border-green-200">
                <p className="text-sm text-green-800 mb-1 font-medium">
                  {t('settings.selectGroup')}
                </p>
                <p className="text-xs text-green-700">
                  {t('settings.selectGroupDesc')}
                </p>
              </div>

              <div className="rounded-lg border border-gray-200 overflow-hidden">
                <div className="flex items-center justify-between px-4 py-2.5 bg-gray-50 border-b border-gray-200">
                  <span className="flex items-center gap-2 text-sm font-medium text-gray-700">
                    <Users className="h-4 w-4" /> {t('settings.yourGroups')}
                  </span>
                  <button
                    onClick={fetchWaGroups}
                    disabled={waGroupsLoading}
                    className="text-xs text-pulse-blue-600 hover:text-pulse-blue-700 flex items-center gap-1 disabled:opacity-50"
                  >
                    {waGroupsLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                    {t('common.refresh')}
                  </button>
                </div>

                {waGroups.length > 0 && (
                  <div className="px-3 py-2 border-b border-gray-200 bg-white">
                    <div className="relative">
                      <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                      <input
                        type="text"
                        value={waGroupSearch}
                        onChange={(e) => setWaGroupSearch(e.target.value)}
                        placeholder={t('settings.searchGroups')}
                        aria-label={t('settings.searchGroups')}
                        className="w-full rounded-md border border-gray-300 bg-white pl-8 pr-8 py-1.5 text-sm text-gray-900 placeholder-gray-400 focus:border-pulse-blue-500 focus:outline-none focus:ring-1 focus:ring-pulse-blue-500"
                      />
                      {waGroupSearch && (
                        <button
                          type="button"
                          onClick={() => setWaGroupSearch('')}
                          aria-label={t('settings.clearSearch')}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {waGroups.length === 0 ? (
                  <div className="px-4 py-6 text-center text-sm text-gray-500">
                    {waGroupsLoading ? t('settings.loadingGroups') : t('settings.noGroups')}
                  </div>
                ) : filteredWaGroups.length === 0 ? (
                  <div className="px-4 py-6 text-center text-sm text-gray-500">
                    {t('settings.noGroupsMatch')}
                  </div>
                ) : (
                  <ul className="divide-y divide-gray-100 max-h-64 overflow-y-auto">
                    {filteredWaGroups.map((g) => (
                      <li key={g.id} className="flex items-center justify-between px-4 py-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="h-8 w-8 rounded-lg bg-green-100 flex items-center justify-center shrink-0">
                            <Users className="h-4 w-4 text-green-600" />
                          </div>
                          <span className="text-sm text-gray-900 truncate">{g.name}</span>
                        </div>
                        <button
                          onClick={() => toggleExpenseGroup(g.id, g.name, g.isExpenseGroup)}
                          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors shrink-0 ${
                            g.isExpenseGroup ? 'bg-green-500' : 'bg-gray-300'
                          }`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                              g.isExpenseGroup ? 'translate-x-4' : 'translate-x-1'
                            }`}
                          />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <p className="text-xs text-gray-500 px-1">
                {t('settings.messageFormat')} <code>gaste 1500 en super</code>, <code>2500 nafta</code>, <code>pagué 800 farmacia</code>
              </p>
            </div>
          )}

          <div className="flex gap-2">
            {waStatus !== 'connected' ? (
              <button
                onClick={handleConnect}
                disabled={waLoading || waStatus === 'connecting'}
                className="btn-primary flex items-center gap-2"
              >
                {waLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <QrCode className="h-4 w-4" />}
                {waStatus === 'connecting' ? t('settings.waitingScan') : t('settings.connectWhatsapp')}
              </button>
            ) : (
              <button
                onClick={handleDisconnect}
                disabled={waLoading}
                className="flex items-center gap-2 rounded-lg bg-red-50 text-red-600 px-4 py-2 text-sm font-medium hover:bg-red-100"
              >
                {waLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <XCircle className="h-4 w-4" />}
                {t('settings.disconnect')}
              </button>
            )}
            {waStatus === 'connecting' && (
              <button
                onClick={fetchWaStatus}
                className="btn-secondary flex items-center gap-2"
              >
                <RefreshCw className="h-4 w-4" /> {t('common.refresh')}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Security Section */}
      <div className="card">
        <h2 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
          <Shield className="h-5 w-5 text-pulse-blue-500" />
          {t('settings.security')}
        </h2>
        <div className="space-y-3">
          <div className="flex items-center justify-between p-3 rounded-lg bg-gray-50">
            <div>
              <p className="text-sm font-medium text-gray-900">{t('settings.twoFactor')}</p>
              <p className="text-xs text-gray-500">{t('settings.twoFactorDesc')}</p>
            </div>
            <span className="text-xs font-medium text-gray-500 bg-gray-200 px-2 py-1 rounded-md">
              {t('common.comingSoon')}
            </span>
          </div>
          <div className="flex items-center justify-between p-3 rounded-lg bg-gray-50">
            <div>
              <p className="text-sm font-medium text-gray-900">{t('settings.changePassword')}</p>
              <p className="text-xs text-gray-500">{t('settings.changePasswordDesc')}</p>
            </div>
            <span className="text-xs font-medium text-gray-500 bg-gray-200 px-2 py-1 rounded-md">
              {t('common.comingSoon')}
            </span>
          </div>
        </div>
      </div>

      {/* Logout */}
      <div className="card">
        <button
          onClick={handleLogout}
          disabled={isLoggingOut}
          className="w-full flex items-center justify-center gap-2 rounded-lg bg-pulse-red-50 text-pulse-red-600 px-4 py-3 text-sm font-semibold hover:bg-pulse-red-100 transition-colors disabled:opacity-50"
        >
          {isLoggingOut ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <LogOut className="h-4 w-4" />
          )}
          {t('settings.signOut')}
        </button>
      </div>
    </div>
  );
}
