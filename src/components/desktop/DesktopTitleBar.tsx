import React, { useEffect, useState } from 'react';
import {
  Minus,
  Square,
  Copy,
  X,
  Wifi,
  WifiOff,
  RefreshCw,
  ArrowDownToLine,
  Search,
  ShieldCheck,
  Sun,
  Moon,
  Palette,
} from 'lucide-react';
import { getMenderDesktop, isElectronApp } from '../../utils/electron';
import { useChat } from '../../context/ChatContext';
import { useAuth } from '../../context/AuthContext';
import { APP_VERSION_FULL } from '../../version';
import { MenderLogo } from '../common/MenderLogo';

export const DesktopTitleBar: React.FC = () => {
  const [isMaximized, setIsMaximized] = useState(false);
  const {
    firebaseUser,
    isCloudSession,
    isRelayLocalSession,
    needsOnboarding,
    isPinVerified,
    themeMode,
    setThemeMode,
  } = useAuth();
  const {
    isOnline,
    isCheckingNetwork,
    serverReachable,
    remoteOrigin,
    pendingOutboxCount,
    isSyncingOutbox,
    isAutoSyncing,
    autoSyncEnabled,
    checkNetworkNow,
    syncOfflineOutboxNow,
    refreshPageDataNow,
    setActiveTab,
    setActiveChatId,
    activeCall,
    setIsCallMinimized,
  } = useChat();
  const hasOngoingCall = Boolean(activeCall && activeCall.status !== 'ended');
  const inElectron = isElectronApp();
  const isSignedIn = Boolean(firebaseUser && !needsOnboarding && isPinVerified);
  const remoteHost = (() => {
    try {
      return new URL(remoteOrigin).host;
    } catch {
      return 'mender-sigma.vercel.app';
    }
  })();

  useEffect(() => {
    if (!inElectron) return;
    const bridge = getMenderDesktop();
    bridge?.isWindowMaximized?.().then(setIsMaximized).catch(() => {});
    const unsub = bridge?.onWindowMaximizedChange?.(val => {
      setIsMaximized(Boolean(val));
    });
    return () => {
      if (typeof unsub === 'function') unsub();
    };
  }, [inElectron]);

  if (!inElectron) return null;

  const bridge = getMenderDesktop();

  const handleBarDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('.desktop-no-drag')) return;
    void bridge?.toggleMaximizeWindow?.();
  };

  return (
    <div
      onDoubleClick={handleBarDoubleClick}
      className="desktop-drag-region h-9.5 w-full bg-white/95 backdrop-blur-md border-b border-[#ECEFF4] text-[#18191C] flex items-center justify-between gap-2 pl-3 pr-0 select-none shrink-0 z-50"
    >
      {/* Left: Mender Desktop App Identity + Live Connection Status */}
      <div className="flex items-center gap-2 min-w-0">
        <MenderLogo className="w-5 h-5 shrink-0 shadow-xs rounded-md" />
        <span className="text-[12px] font-bold tracking-tight truncate">
          Mender
        </span>
        <span className="text-[10px] font-semibold text-[#717B8C] hidden sm:inline shrink-0 tabular-nums">
          {APP_VERSION_FULL}
        </span>

        <div className="desktop-no-drag ml-1 flex items-center gap-1 min-w-0">
          {isCheckingNetwork ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0077FF] px-1.5 py-0.5">
              <RefreshCw className="w-3 h-3 shrink-0 animate-spin" />
              <span>Поиск сети…</span>
            </span>
          ) : !isOnline ? (
            <button
              type="button"
              onClick={() => {
                void checkNetworkNow();
                window.dispatchEvent(new CustomEvent('mender:open-connector'));
              }}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-amber-600 hover:bg-amber-500/10 text-[11px] font-medium cursor-pointer transition-colors"
              title={`Нет связи с ${remoteHost}. Нажмите, чтобы открыть подключалку и переподключиться.`}
            >
              <WifiOff className="w-3 h-3 shrink-0" />
              <span>
                Офлайн{pendingOutboxCount > 0 ? ` · ${pendingOutboxCount}` : ''}
              </span>
            </button>
          ) : isSignedIn && !isCloudSession ? (
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent('mender:open-connector'))}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-amber-600 hover:text-[#0077FF] hover:bg-[#F3F5F8] text-[11px] font-medium cursor-pointer transition-colors"
              title={
                isRelayLocalSession
                  ? `QR-вход без серверного Custom Token (${remoteHost}). Нажмите, чтобы открыть подключалку.`
                  : serverReachable
                  ? `Сеть найдена (${remoteHost}), открыт локальный профиль ПК. Нажмите для настройки синхронизации.`
                  : 'Локальный профиль ПК. Нажмите для настройки подключения.'
              }
            >
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
              <span className="hidden lg:inline">
                {isRelayLocalSession ? 'Локальный (QR)' : 'Локальный ПК'}
              </span>
            </button>
          ) : isSyncingOutbox || isAutoSyncing || pendingOutboxCount > 0 ? (
            <button
              type="button"
              onClick={() => {
                void syncOfflineOutboxNow();
                void refreshPageDataNow({ force: true });
              }}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-[#0077FF] hover:bg-[#0077FF]/10 text-[11px] font-medium cursor-pointer transition-colors tabular-nums"
              title="Синхронизация с облаком"
            >
              <RefreshCw
                className={`w-3 h-3 shrink-0 ${
                  isSyncingOutbox || isAutoSyncing ? 'animate-spin' : ''
                }`}
              />
              <span>
                {pendingOutboxCount > 0
                  ? `Синхронизация · ${pendingOutboxCount}`
                  : 'Автосинхронизация…'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent('mender:open-connector'))}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-[#717B8C] hover:text-[#18191C] hover:bg-[#F3F5F8] text-[11px] font-medium cursor-pointer transition-colors"
              title="Подключалка и автосинхронизация"
            >
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  autoSyncEnabled ? 'bg-emerald-500' : 'bg-[#818C99]'
                }`}
              />
              <Wifi className="w-3 h-3 text-emerald-600 shrink-0 hidden sm:inline" />
              <span className="hidden lg:inline">
                {autoSyncEnabled ? 'Авто · Онлайн' : 'Онлайн'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Center: Compact Desktop Search Trigger when signed in */}
      {isSignedIn && (
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent('mender:open-search'))}
          className="desktop-no-drag hidden md:flex items-center justify-between gap-2 px-3 py-1 rounded-lg text-[11.5px] bg-[#F3F5F8] hover:bg-[#EAEFF6] text-[#717B8C] transition-colors cursor-pointer w-56 lg:w-72 shrink-0"
          title="Быстрый поиск (Ctrl+K)"
        >
          <span className="flex items-center gap-1.5 truncate">
            <Search className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Поиск в Mender…</span>
          </span>
          <span className="text-[10px] font-mono opacity-75 shrink-0">Ctrl+K</span>
        </button>
      )}

      {/* Right: Desktop Quick Tools + Native Windows Caption Controls */}
      <div className="desktop-no-drag flex items-center h-full shrink-0">
        {isSignedIn && firebaseUser?.uid && (
          <button
            type="button"
            onClick={() => {
              setActiveTab('chats');
              setActiveChatId(`chat_system_security_${firebaseUser.uid}`);
            }}
            className="hidden sm:flex h-full px-2 items-center gap-1 text-[11px] font-semibold text-[#0077FF] hover:bg-[#F3F5F8] transition-colors cursor-pointer"
            title="Открыть Mender Безопасность"
          >
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden xl:inline">Безопасность</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            const nextMode =
              themeMode === 'light' ? 'dark' : themeMode === 'dark' ? 'custom' : 'light';
            setThemeMode(nextMode);
          }}
          className="h-full w-8.5 hidden sm:flex items-center justify-center text-[#717B8C] hover:bg-[#F3F5F8] hover:text-[#18191C] transition-colors cursor-pointer"
          title="Переключить тему оформления"
        >
          {themeMode === 'light' && <Sun className="w-3.5 h-3.5" />}
          {themeMode === 'dark' && <Moon className="w-3.5 h-3.5" />}
          {themeMode === 'custom' && <Palette className="w-3.5 h-3.5 text-[#0077FF]" />}
        </button>

        {isSignedIn && (
          <button
            type="button"
            onClick={() => void bridge?.minimizeToTray?.()}
            className="hidden sm:flex h-full px-2.5 items-center gap-1 text-[11px] font-medium text-[#717B8C] hover:bg-[#F3F5F8] hover:text-[#18191C] transition-colors cursor-pointer"
            title="Скрыть в трей (уведомления и музыка продолжат работать в фоне)"
            aria-label="Скрыть в трей"
          >
            <ArrowDownToLine className="w-3 h-3 shrink-0" />
            <span className="hidden lg:inline">В трей</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => void bridge?.minimizeWindow?.()}
          className="h-full w-10 flex items-center justify-center text-[#717B8C] hover:bg-[#F3F5F8] hover:text-[#18191C] transition-colors cursor-pointer"
          title="Свернуть"
          aria-label="Свернуть"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => void bridge?.toggleMaximizeWindow?.()}
          className="h-full w-10 flex items-center justify-center text-[#717B8C] hover:bg-[#F3F5F8] hover:text-[#18191C] transition-colors cursor-pointer"
          title={isMaximized ? 'Восстановить окно' : 'Развернуть'}
          aria-label={isMaximized ? 'Восстановить окно' : 'Развернуть'}
        >
          {isMaximized ? <Copy className="w-3 h-3" /> : <Square className="w-3 h-3" />}
        </button>
        {hasOngoingCall && (
          <button
            type="button"
            onClick={() => setIsCallMinimized(false)}
            className="hidden sm:flex h-full px-2.5 items-center gap-1.5 text-[11px] font-semibold text-emerald-600 hover:bg-emerald-500/10 transition-colors cursor-pointer"
            title="Вернуться к активному звонку"
          >
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
            <span className="truncate max-w-[120px]">В звонке</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            if (hasOngoingCall) {
              void (bridge?.minimizeToTray ? bridge.minimizeToTray() : bridge?.closeWindow?.());
              return;
            }
            void (bridge?.quitApp ? bridge.quitApp() : bridge?.closeWindow?.());
          }}
          className="h-full w-10 flex items-center justify-center text-[#717B8C] hover:bg-[#E81123] hover:text-white transition-colors cursor-pointer"
          title={hasOngoingCall ? 'Скрыть в трей (звонок продолжится в фоне)' : 'Закрыть Mender'}
          aria-label={hasOngoingCall ? 'Скрыть в трей' : 'Закрыть'}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
