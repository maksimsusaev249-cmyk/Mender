import React, { useEffect, useState } from 'react';
import { Minus, Square, Copy, X, Wifi, WifiOff, RefreshCw, ArrowDownToLine } from 'lucide-react';
import { getMenderDesktop, isElectronApp } from '../../utils/electron';
import { useChat } from '../../context/ChatContext';
import { useAuth } from '../../context/AuthContext';
import { APP_VERSION_FULL } from '../../version';

export const DesktopTitleBar: React.FC = () => {
  const [isMaximized, setIsMaximized] = useState(false);
  const { firebaseUser, isCloudSession, needsOnboarding, isPinVerified } = useAuth();
  const {
    isOnline,
    isCheckingNetwork,
    serverReachable,
    remoteOrigin,
    pendingOutboxCount,
    isSyncingOutbox,
    checkNetworkNow,
    syncOfflineOutboxNow,
  } = useChat();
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
      className="desktop-drag-region h-8 w-full bg-white/95 backdrop-blur-md border-b border-[#ECEFF4] text-[#18191C] flex items-center justify-between pl-3 pr-0 select-none shrink-0 z-50"
    >
      <div className="flex items-center gap-2 min-w-0">
        <div className="w-4.5 h-4.5 rounded-md bg-[#0077FF] text-white font-extrabold text-[10px] flex items-center justify-center shrink-0">
          M
        </div>
        <span className="text-[11.5px] font-semibold tracking-tight truncate">
          Mender Desktop
        </span>
        <span className="text-[10px] font-medium text-[#717B8C] hidden sm:inline shrink-0 tabular-nums">
          · {APP_VERSION_FULL}
        </span>

        {/* Quiet inline connection & sync status (unboxed, clean typography) */}
        <div className="desktop-no-drag ml-1 flex items-center gap-1.5 min-w-0">
          {isCheckingNetwork ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0077FF] px-1.5 py-0.5">
              <RefreshCw className="w-3 h-3 shrink-0 animate-spin" />
              <span>Поиск сети…</span>
            </span>
          ) : !isOnline ? (
            <button
              type="button"
              onClick={() => void checkNetworkNow()}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-amber-600 hover:bg-amber-500/10 text-[11px] font-medium cursor-pointer transition-colors"
              title={`Нет связи с ${remoteHost}. Нажмите, чтобы найти сеть и переподключиться.`}
            >
              <WifiOff className="w-3 h-3 shrink-0" />
              <span>
                Офлайн{pendingOutboxCount > 0 ? ` · ${pendingOutboxCount}` : ''} · Найти сеть
              </span>
            </button>
          ) : isSignedIn && !isCloudSession ? (
            <button
              type="button"
              onClick={() => void checkNetworkNow()}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-[#717B8C] hover:text-[#0077FF] hover:bg-[#F3F5F8] text-[11px] font-medium cursor-pointer transition-colors"
              title={
                serverReachable
                  ? `Сеть найдена (${remoteHost}). Сейчас открыт локальный профиль ПК.`
                  : 'Открыт локальный профиль ПК. Нажмите для проверки связи с сервером.'
              }
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[#0077FF] shrink-0" />
              <span className="hidden md:inline">
                {serverReachable ? `${remoteHost} · ПК` : 'Локальный профиль'}
              </span>
              <span className="md:hidden">ПК</span>
            </button>
          ) : isSyncingOutbox || pendingOutboxCount > 0 ? (
            <button
              type="button"
              onClick={() => void syncOfflineOutboxNow()}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-[#0077FF] hover:bg-[#0077FF]/10 text-[11px] font-medium cursor-pointer transition-colors tabular-nums"
              title="Нажмите для немедленной синхронизации с Firebase"
            >
              <RefreshCw className={`w-3 h-3 shrink-0 ${isSyncingOutbox ? 'animate-spin' : ''}`} />
              <span>Синхронизация · {pendingOutboxCount}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void checkNetworkNow()}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-[#717B8C] hover:text-[#18191C] hover:bg-[#F3F5F8] text-[11px] font-medium cursor-pointer transition-colors"
              title={
                isSignedIn
                  ? `Подключено к Firebase и ${remoteHost}: синхронизация с Android и Web активна`
                  : `Подключено к ${remoteHost} — Mender Desktop готов к работе`
              }
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
              <Wifi className="w-3 h-3 text-emerald-600 shrink-0 hidden sm:inline" />
              <span className="hidden md:inline">
                {isSignedIn
                  ? serverReachable
                    ? `Firebase · ${remoteHost}`
                    : 'Синхронизировано'
                  : serverReachable
                  ? remoteHost
                  : 'Онлайн'}
              </span>
              <span className="md:hidden">Онлайн</span>
            </button>
          )}
        </div>
      </div>

      {/* Native Windows 10/11 caption controls (Свернуть / Весь экран / Закрыть + В трей) */}
      <div className="desktop-no-drag flex items-center h-full shrink-0">
        {isSignedIn && (
          <button
            type="button"
            onClick={() => void bridge?.minimizeToTray?.()}
            className="hidden sm:flex h-full px-2.5 items-center gap-1 text-[11px] font-medium text-[#717B8C] hover:bg-[#F3F5F8] hover:text-[#18191C] transition-colors cursor-pointer"
            title="Скрыть в трей (музыка и уведомления продолжат работать в фоне)"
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
          title={isMaximized ? 'Восстановить окно' : 'Открыть на весь экран'}
          aria-label={isMaximized ? 'Восстановить окно' : 'Открыть на весь экран'}
        >
          {isMaximized ? (
            <Copy className="w-3 h-3" />
          ) : (
            <Square className="w-3 h-3" />
          )}
        </button>
        <button
          type="button"
          onClick={() => void (bridge?.quitApp ? bridge.quitApp() : bridge?.closeWindow?.())}
          className="h-full w-10 flex items-center justify-center text-[#717B8C] hover:bg-[#E81123] hover:text-white transition-colors cursor-pointer"
          title="Закрыть Mender Desktop"
          aria-label="Закрыть"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};

