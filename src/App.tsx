import React, { useState, useEffect, useRef } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ChatProvider, useChat } from './context/ChatContext';
import { VideoProvider, useVideo } from './context/VideoContext';
import { MusicProvider, useMusic } from './context/MusicContext';
import {
  CommunityProvider,
  useCommunities,
  parseClientDialogId,
} from './context/CommunityContext';
import { AuthScreen } from './components/auth/AuthScreen';
import { Sidebar } from './components/navigation/Sidebar';
import { MobileNav } from './components/navigation/MobileNav';
import { MenuHubView } from './components/navigation/MenuHubView';
import { ChatList } from './components/chats/ChatList';
import { ChatWindow } from './components/chats/ChatWindow';
import { SocialFeed } from './components/feed/SocialFeed';
import { MenderVideoView } from './components/video/MenderVideoView';
import { LiveChatOverlayView } from './components/video/LiveChatOverlayView';
import { MenderMusicView } from './components/music/MenderMusicView';
import { GlobalMusicPlayer } from './components/music/GlobalMusicPlayer';
import { CallsView } from './components/calls/CallsView';
import { ChannelsView } from './components/channels/ChannelsView';
import { SettingsView } from './components/settings/SettingsView';
import { CallModal } from './components/calls/CallModal';
import { RecordingsFolderModal } from './components/calls/RecordingsFolderModal';
import { CreateGroupModal } from './components/chats/CreateGroupModal';
import { WallpaperStudioModal } from './components/wallpapers/WallpaperStudioModal';
import { SearchModal } from './components/search/SearchModal';
import { UserProfileModal } from './components/profile/UserProfileModal';
import { InviteJoinModal } from './components/chats/InviteJoinModal';
import { PeopleView } from './components/people/PeopleView';
import { Avatar } from './components/common/Avatar';
import { MenderLogo } from './components/common/MenderLogo';
import { DesktopTitleBar } from './components/desktop/DesktopTitleBar';
import { Toggle } from './components/common/Toggle';

import { QrLinkScannerModal } from './components/auth/QrLinkScannerModal';

import {
  Search,
  Sun,
  Moon,
  Palette,
  Wifi,
  WifiOff,
  RefreshCw,
  Monitor,
  X,
  Download,
  CheckCircle2,
  Loader2,
  Mail,
  Shield,
  KeyRound,
  Copy,
  AlertTriangle,
  Smartphone,
  Check,
  Bell,
  QrCode,
  Laptop,
  Cloud,
  CloudOff,
  MoreVertical,
  Settings,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { Network as CapNetwork } from '@capacitor/network';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style as StatusBarStyle } from '@capacitor/status-bar';
import {
  APP_VERSION_FULL,
  APP_BUILD_NUMBER,
  APP_RELEASE_DATE,
  APK_SIZE_LABEL,
  APP_VERSION_HISTORY,
} from './version';
import { usePWAInstall } from './utils/usePWAInstall';
import {
  downloadWindowsAppLauncherBat,
  downloadWindowsDesktopShortcut,
  GITHUB_RELEASES_URL,
  isElectronApp,
  startImmediateWindowsInstall,
  WindowsInstallProgress,
} from './utils/electron';
import {
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  showBrowserOrNativeNotification,
  BrowserNotificationPermissionState,
} from './utils/browserNotifications';
import {
  parseMenderDeepLinkFromSearch,
  setPendingDeepLink,
} from './utils/deepLinks';

const MainMessenger: React.FC = () => {
  const {
    firebaseUser,
    profile,
    privateData,
    updatePrivatePreferences,
    themeMode,
    customThemeBgColor,
    setThemeMode,
    setCustomThemeBgColor,
    isAuthReady,
    isPinVerified,
    needsOnboarding,
    needsPinSetup,
    isEmailVerificationPending,
    resendVerificationEmail,
    refreshEmailVerification,
    newlyIssuedRecoveryCodes,
    dismissNewlyIssuedRecoveryCodes,
    pendingRecoveryRequests,
    respondToRecoveryRequest,
    isCloudSession,
    localMode,
    isRelayLocalSession,
    backendHealth,
    refreshBackendHealth,
  } = useAuth();
  const {
    activeTab,
    setActiveTab,
    activeChatId,
    setActiveChatId,
    activeChat,
    viewedUserProfile,
    openUserProfile,
    closeUserProfile,
    usersDirectory,
    isOnline,
    isCheckingNetwork,
    serverReachable,
    remoteOrigin,
    pendingOutboxCount,
    isSyncingOutbox,
    isAutoSyncing,
    autoSyncEnabled,
    setAutoSyncEnabled,
    lastSyncedAt,
    checkNetworkNow,
    syncOfflineOutboxNow,
    refreshPageDataNow,
    activeCall,
    isCallMinimized,
    setIsCallMinimized,
  } = useChat();
  const { activeClientDialog, openClientDialogInChats, closeClientDialog } = useCommunities();
  const { openVideoPlayer, openReels } = useVideo();

  const { isInstallable, installApp } = usePWAInstall();
  const [createModalType, setCreateModalType] = useState<'direct' | 'group' | null>(null);
  const [showWallpaperModal, setShowWallpaperModal] = useState(false);
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [showVersionModal, setShowVersionModal] = useState(false);
  const [showConnectorModal, setShowConnectorModal] = useState(false);
  const [showQuickQrScanner, setShowQuickQrScanner] = useState(false);
  const [showRecordingsFolderModal, setShowRecordingsFolderModal] = useState(false);
  const [recordingsInitialTab, setRecordingsInitialTab] = useState<'list' | 'security'>('list');
  const [recordingsInitialQuery, setRecordingsInitialQuery] = useState('');
  const [connectorSyncBusy, setConnectorSyncBusy] = useState(false);
  const [connectorNotice, setConnectorNotice] = useState<string | null>(null);
  const [inviteParam, setInviteParam] = useState<string | null>(null);
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const headerMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showHeaderMenu) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (headerMenuRef.current && target && !headerMenuRef.current.contains(target)) {
        setShowHeaderMenu(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowHeaderMenu(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [showHeaderMenu]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('invite') || params.get('code');
    if (code) {
      setInviteParam(code);
    }
    const initialDeepLink = parseMenderDeepLinkFromSearch(window.location.search);
    if (initialDeepLink) {
      setPendingDeepLink(initialDeepLink);
      if (initialDeepLink.kind === 'post') {
        setActiveTab('feed');
        window.setTimeout(() => {
          window.dispatchEvent(
            new CustomEvent('mender:open-post-link', {
              detail: {
                postId: initialDeepLink.id,
                commentId: initialDeepLink.commentId,
              },
            })
          );
        }, 100);
      } else if (initialDeepLink.kind === 'reel') {
        setActiveTab('video');
        openReels(initialDeepLink.id);
      } else {
        setActiveTab('video');
        openVideoPlayer(initialDeepLink.id);
      }
    }
    const onOpenInvite = (e: Event) => {
      const detail = (e as CustomEvent<string | { code?: string }>).detail;
      const code =
        typeof detail === 'string'
          ? detail.trim()
          : typeof detail?.code === 'string'
          ? detail.code.trim()
          : '';
      if (code) {
        setInviteParam(code);
      }
    };
    window.addEventListener('mender:open-invite', onOpenInvite);
    return () => window.removeEventListener('mender:open-invite', onOpenInvite);
  }, [setActiveTab, openReels, openVideoPlayer]);
  const [installingWindowsExe, setInstallingWindowsExe] = useState(false);
  const [windowsInstallNotice, setWindowsInstallNotice] = useState<string | null>(null);
  const [windowsExeProgress, setWindowsExeProgress] = useState<WindowsInstallProgress | null>(null);

  const handleImmediateWindowsInstallFromModal = async () => {
    if (installingWindowsExe) return;
    setInstallingWindowsExe(true);
    setWindowsInstallNotice(null);
    setWindowsExeProgress({ loaded: 0, total: 0, percent: 0, phase: 'meta' });
    try {
      const result = await startImmediateWindowsInstall({
        isInstallable,
        installApp,
        onProgress: progress => setWindowsExeProgress(progress),
      });
      setWindowsInstallNotice(result.message);
    } finally {
      setInstallingWindowsExe(false);
      setWindowsExeProgress(null);
    }
  };

  const [verifyingEmailBannerBusy, setVerifyingEmailBannerBusy] = useState(false);
  const [emailBannerNotice, setEmailBannerNotice] = useState<string | null>(null);
  const [recoveryRespondBusyId, setRecoveryRespondBusyId] = useState<string | null>(null);
  const [recoveryRespondError, setRecoveryRespondError] = useState<string | null>(null);
  const [copiedRecoveryCodesDone, setCopiedRecoveryCodesDone] = useState(false);
  const [confirmedSavedRecoveryCodes, setConfirmedSavedRecoveryCodes] = useState(false);
  const [browserNotifPermission, setBrowserNotifPermission] =
    useState<BrowserNotificationPermissionState>(() => getBrowserNotificationPermission());
  const [notifPromptDismissed, setNotifPromptDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('mender_notif_prompt_dismissed') === '1';
    } catch {
      return false;
    }
  });
  const [notifPromptBusy, setNotifPromptBusy] = useState(false);

  const handleDownloadRecoveryCodesTxt = (codes: string[]) => {
    const content = [
      'Mender — Одноразовые резервные коды восстановления пароля',
      `Аккаунт: @${profile?.username || 'mender_user'}`,
      `Создано: ${new Date().toLocaleString('ru-RU')}`,
      '',
      'Каждый код можно использовать ТОЛЬКО ОДИН РАЗ на экране «Забыли пароль?».',
      'Не передавайте эти коды посторонним.',
      '',
      ...codes.map((c, idx) => `${idx + 1}. ${c}`),
      '',
    ].join('\n');
    try {
      const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `mender-recovery-codes-${profile?.username || 'account'}.txt`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setConfirmedSavedRecoveryCodes(true);
    } catch {
      // ignore download failure
    }
  };

  useEffect(() => {
    setCopiedRecoveryCodesDone(false);
    setConfirmedSavedRecoveryCodes(false);
  }, [newlyIssuedRecoveryCodes]);

  useEffect(() => {
    const handleOpenWallpapers = () => setShowWallpaperModal(true);
    const handleOpenVersions = () => setShowVersionModal(true);
    const handleOpenSearch = () => setShowSearchModal(true);
    const handleOpenRecordingsFolder = (e: Event) => {
      const detail = (
        e as CustomEvent<{ initialTab?: 'list' | 'security'; initialQuery?: string }>
      ).detail;
      setRecordingsInitialTab(detail?.initialTab === 'security' ? 'security' : 'list');
      setRecordingsInitialQuery(detail?.initialQuery || '');
      setShowRecordingsFolderModal(true);
    };
    const handleOpenConnector = () => setShowConnectorModal(true);
    const handleOpenQrScanner = () => setShowQuickQrScanner(true);
    const handleOpenCommunityTab = () => setActiveTab('channels');
    const handleOpenChannelsBot = () => {
      if (!firebaseUser?.uid) return;
      setActiveTab('chats');
      setActiveChatId(`chat_system_channels_${firebaseUser.uid}`);
    };
    const handleOpenSecurityBot = () => {
      if (!firebaseUser?.uid) return;
      setActiveTab('chats');
      setActiveChatId(`chat_system_security_${firebaseUser.uid}`);
    };
    const handleOpenChatEvent = (e: Event) => {
      const chatId = (e as CustomEvent<{ chatId?: string }>).detail?.chatId;
      if (!chatId) return;
      const parsedClient = parseClientDialogId(chatId);
      setActiveTab('chats');
      if (parsedClient) {
        setActiveChatId(null);
        openClientDialogInChats(parsedClient.communityId, parsedClient.clientId);
      } else {
        closeClientDialog();
        setActiveChatId(chatId);
      }
    };
    const handleOpenPostLink = (e: Event) => {
      const detail = (e as CustomEvent<{ postId?: string; commentId?: string }>).detail;
      if (detail?.postId) {
        setPendingDeepLink({
          kind: 'post',
          id: detail.postId,
          commentId: detail.commentId,
        });
      }
      setActiveTab('feed');
    };
    const handleOpenVideoLink = (e: Event) => {
      const detail = (
        e as CustomEvent<{ kind?: 'video' | 'reel'; videoId?: string; commentId?: string }>
      ).detail;
      const targetId = detail?.videoId?.trim();
      if (!targetId) return;
      const targetKind = detail?.kind === 'reel' ? 'reel' : 'video';
      setPendingDeepLink({
        kind: targetKind,
        id: targetId,
        commentId: detail?.commentId,
      });
      setActiveTab('video');
      if (targetKind === 'reel') {
        openReels(targetId);
      } else {
        openVideoPlayer(targetId);
      }
    };
    const handleOpenUserProfileByUsername = (e: Event) => {
      const detail = (e as CustomEvent<{ username?: string }>).detail;
      const username = detail?.username?.trim().toLowerCase();
      if (!username) return;
      const found = usersDirectory.find(
        u => u.username.toLowerCase() === username || u.uid.toLowerCase() === username
      );
      if (found) {
        openUserProfile(found);
      }
    };
    const syncNotifPermission = () => {
      setBrowserNotifPermission(getBrowserNotificationPermission());
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowSearchModal(prev => !prev);
      }
    };
    window.addEventListener('mender:open-wallpapers', handleOpenWallpapers);
    window.addEventListener('mender:open-versions', handleOpenVersions);
    window.addEventListener('mender:open-search', handleOpenSearch);
    window.addEventListener('mender:open-recordings-folder', handleOpenRecordingsFolder);
    window.addEventListener('mender:open-connector', handleOpenConnector);
    window.addEventListener('mender:open-qr-scanner', handleOpenQrScanner);
    window.addEventListener('mender:open-community', handleOpenCommunityTab);
    window.addEventListener('mender:open-channels-bot', handleOpenChannelsBot);
    window.addEventListener('mender:open-security-chat', handleOpenSecurityBot);
    window.addEventListener('mender:open-chat', handleOpenChatEvent);
    window.addEventListener('mender:open-post-link', handleOpenPostLink);
    window.addEventListener('mender:open-video-link', handleOpenVideoLink);
    window.addEventListener('mender:open-user-profile', handleOpenUserProfileByUsername);
    window.addEventListener('mender:notif-permission-changed', syncNotifPermission);
    window.addEventListener('focus', syncNotifPermission);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mender:open-wallpapers', handleOpenWallpapers);
      window.removeEventListener('mender:open-versions', handleOpenVersions);
      window.removeEventListener('mender:open-search', handleOpenSearch);
      window.removeEventListener('mender:open-recordings-folder', handleOpenRecordingsFolder);
      window.removeEventListener('mender:open-connector', handleOpenConnector);
      window.removeEventListener('mender:open-qr-scanner', handleOpenQrScanner);
      window.removeEventListener('mender:open-community', handleOpenCommunityTab);
      window.removeEventListener('mender:open-channels-bot', handleOpenChannelsBot);
      window.removeEventListener('mender:open-security-chat', handleOpenSecurityBot);
      window.removeEventListener('mender:open-chat', handleOpenChatEvent);
      window.removeEventListener('mender:open-post-link', handleOpenPostLink);
      window.removeEventListener('mender:open-video-link', handleOpenVideoLink);
      window.removeEventListener('mender:open-user-profile', handleOpenUserProfileByUsername);
      window.removeEventListener('mender:notif-permission-changed', syncNotifPermission);
      window.removeEventListener('focus', syncNotifPermission);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    setActiveTab,
    setActiveChatId,
    firebaseUser?.uid,
    usersDirectory,
    openUserProfile,
    openClientDialogInChats,
    closeClientDialog,
    openReels,
    openVideoPlayer,
  ]);

  // Native Android (Capacitor) lifecycle, status bar, hardware back button & network listener
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    SplashScreen.hide().catch(() => {});
    StatusBar.setStyle({
      style: themeMode === 'dark' ? StatusBarStyle.Dark : StatusBarStyle.Light,
    }).catch(() => {});
    StatusBar.setBackgroundColor({
      color: themeMode === 'dark' ? '#13161B' : '#FFFFFF',
    }).catch(() => {});

    let backListenerHandle: { remove: () => Promise<void> } | null = null;
    let netListenerHandle: { remove: () => Promise<void> } | null = null;
    let stateListenerHandle: { remove: () => Promise<void> } | null = null;

    CapApp.addListener('backButton', () => {
      if (activeCall && !isCallMinimized) {
        setIsCallMinimized(true);
      } else if (showVersionModal) {
        setShowVersionModal(false);
      } else if (showSearchModal) {
        setShowSearchModal(false);
      } else if (showWallpaperModal) {
        setShowWallpaperModal(false);
      } else if (createModalType) {
        setCreateModalType(null);
      } else if (viewedUserProfile) {
        closeUserProfile();
      } else if (activeTab === 'chats' && activeClientDialog) {
        closeClientDialog();
      } else if (activeTab === 'chats' && activeChatId) {
        setActiveChatId(null);
      } else if (activeTab !== 'chats') {
        setActiveTab('chats');
      } else {
        CapApp.minimizeApp().catch(() => {});
      }
    })
      .then(h => {
        backListenerHandle = h;
      })
      .catch(() => {});

    CapApp.addListener('appStateChange', state => {
      if (state.isActive) {
        window.dispatchEvent(new CustomEvent('mender:visibility-resume'));
        void refreshPageDataNow();
      }
    })
      .then(h => {
        stateListenerHandle = h;
      })
      .catch(() => {});

    CapNetwork.addListener('networkStatusChange', status => {
      if (status.connected) {
        void checkNetworkNow().then(() => refreshPageDataNow({ force: true }));
      } else {
        void checkNetworkNow();
      }
    })
      .then(h => {
        netListenerHandle = h;
      })
      .catch(() => {});

    return () => {
      backListenerHandle?.remove().catch(() => {});
      netListenerHandle?.remove().catch(() => {});
      stateListenerHandle?.remove().catch(() => {});
    };
  }, [
    themeMode,
    activeCall,
    isCallMinimized,
    setIsCallMinimized,
    showVersionModal,
    showSearchModal,
    showWallpaperModal,
    createModalType,
    viewedUserProfile,
    closeUserProfile,
    activeTab,
    activeChatId,
    activeClientDialog,
    closeClientDialog,
    setActiveChatId,
    setActiveTab,
    checkNetworkNow,
    syncOfflineOutboxNow,
    refreshPageDataNow,
  ]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const rootStyle = document.documentElement.style;
    const syncVisualViewport = () => {
      const vv = window.visualViewport;
      const nextHeight = vv && vv.height > 120 ? Math.round(vv.height) : window.innerHeight;
      if (nextHeight > 0) {
        rootStyle.setProperty('--mender-app-height', `${nextHeight}px`);
      }
      if (window.scrollY !== 0 || window.scrollX !== 0) {
        window.scrollTo(0, 0);
      }
      if (document.documentElement.scrollTop !== 0) {
        document.documentElement.scrollTop = 0;
      }
      if (document.body.scrollTop !== 0) {
        document.body.scrollTop = 0;
      }
    };

    syncVisualViewport();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', syncVisualViewport);
    vv?.addEventListener('scroll', syncVisualViewport);
    window.addEventListener('resize', syncVisualViewport);
    return () => {
      vv?.removeEventListener('resize', syncVisualViewport);
      vv?.removeEventListener('scroll', syncVisualViewport);
      window.removeEventListener('resize', syncVisualViewport);
    };
  }, []);

  const isMobileChatOpen =
    activeTab === 'chats' && Boolean((activeChatId && activeChat) || activeClientDialog);

  const mobileTabTitleMap: Record<string, string> = {
    chats: 'Mender',
    people: 'Люди',
    feed: 'Новости',
    video: 'Видео',
    music: 'Музыка',
    channels: 'Сообщества',
    calls: 'Звонки',
    menu: 'Меню',
    settings: 'Профиль',
  };
  const mobileTitle = mobileTabTitleMap[activeTab] || 'Mender';

  return (
    <div
      className="h-[100dvh] w-full overflow-hidden relative flex flex-col bg-[#F7F9FC] text-[#18191C] transition-colors duration-200"
      style={{ height: 'var(--mender-app-height, 100dvh)' }}
    >
      <DesktopTitleBar />

      {!isAuthReady ? (
        <div className="flex-1 min-h-0 w-full bg-[#F7F9FC] flex flex-col items-center justify-center text-[#18191C] gap-3">
          <MenderLogo className="w-11 h-11 rounded-2xl shadow-sm animate-pulse" />
          <span className="text-xs font-medium text-[#717B8C]">
            Подключение к Mender...
          </span>
        </div>
      ) : !firebaseUser || needsOnboarding || needsPinSetup || !isPinVerified ? (
        <div className="flex-1 min-h-0 w-full overflow-hidden flex flex-col">
          <AuthScreen />
        </div>
      ) : (
        <div className="flex-1 min-h-0 w-full overflow-hidden relative flex flex-col">
          {/* Web Top Bar (hidden inside Electron Desktop where DesktopTitleBar serves as native top bar, and hidden on mobile active chat) */}
          <header
            className={`${
              isMobileChatOpen
                ? isElectronApp()
                  ? 'hidden'
                  : 'hidden md:flex'
                : isElectronApp()
                ? 'flex md:hidden'
                : 'flex'
            } h-[52px] w-full px-3 md:px-5 items-center justify-between gap-2 md:gap-4 border-b bg-white/90 backdrop-blur-md border-[#ECEFF4] text-[#18191C] z-30 shrink-0 select-none`}
          >
        {/* Zone 1: Brand Wordmark + Mobile Section Context */}
        <button
          type="button"
          onClick={() => setActiveTab('chats')}
          className="flex items-center gap-2 sm:gap-2.5 cursor-pointer group shrink-0"
        >
          <MenderLogo className="w-7.5 h-7.5 shrink-0 transition-transform group-hover:scale-105" />
          <span className="md:hidden font-bold text-[16px] tracking-tight text-[#18191C] whitespace-nowrap">
            {mobileTitle}
          </span>
          <span className="hidden md:inline font-bold text-[15.5px] tracking-tight text-[#18191C] whitespace-nowrap">
            Mender
          </span>
        </button>

        {/* Zone 2: Wide Lightweight Search Trigger on Desktop/Tablet */}
        <button
          type="button"
          onClick={() => setShowSearchModal(true)}
          className="hidden md:flex items-center justify-between gap-2.5 px-3.5 h-9 rounded-xl text-[13px] cursor-pointer transition-colors flex-1 min-w-0 max-w-lg bg-[#F3F5F8] hover:bg-[#EBEEF3] text-[#717B8C]"
        >
          <span className="flex items-center gap-2 min-w-0">
            <Search className="w-4 h-4 shrink-0" />
            <span className="truncate">Поиск по Mender…</span>
          </span>
          <span className="hidden lg:inline text-[10px] font-mono text-[#717B8C]/75 shrink-0">
            Ctrl+K
          </span>
        </button>

        {/* Zone 3: Mobile Compact Search + Three-dots menu */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowSearchModal(true)}
            className="md:hidden w-10 h-10 rounded-xl hover:bg-[#F3F5F8] text-[#717B8C] hover:text-[#18191C] flex items-center justify-center cursor-pointer transition-colors"
            title="Глобальный поиск"
            aria-label="Поиск"
          >
            <Search className="w-[18px] h-[18px]" />
          </button>

          <div className="relative" ref={headerMenuRef}>
            <button
              type="button"
              onClick={() => setShowHeaderMenu(prev => !prev)}
              className={`relative w-10 h-10 md:w-9 md:h-9 rounded-xl flex items-center justify-center cursor-pointer transition-colors ${
                showHeaderMenu
                  ? 'bg-[#EBF3FF] text-[#0077FF]'
                  : 'hover:bg-[#F3F5F8] text-[#717B8C] hover:text-[#18191C]'
              }`}
              title="Меню"
              aria-label="Открыть меню"
              aria-expanded={showHeaderMenu}
              aria-haspopup="menu"
            >
              <MoreVertical className="w-[18px] h-[18px]" />
              {!localMode && (!isOnline || !isCloudSession) ? (
                <span className="absolute top-2 right-2 w-1.5 h-1.5 rounded-full bg-amber-500" />
              ) : pendingOutboxCount > 0 ? (
                <span className="absolute top-2 right-2 w-1.5 h-1.5 rounded-full bg-[#0077FF]" />
              ) : null}
            </button>

            {showHeaderMenu && (
              <div
                role="menu"
                className="absolute right-0 top-full mt-1.5 w-64 rounded-2xl bg-white border border-[#E1E3E6] shadow-xl p-1.5 z-50 space-y-0.5"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowHeaderMenu(false);
                    try {
                      sessionStorage.setItem('mender_pending_settings_section', 'profile');
                    } catch {
                      // ignore
                    }
                    setActiveTab('settings');
                    window.setTimeout(() => {
                      window.dispatchEvent(
                        new CustomEvent('mender:profile-section', { detail: 'profile' })
                      );
                    }, 0);
                  }}
                  className="w-full px-2.5 py-2 rounded-xl hover:bg-[#F5F6F8] flex items-center gap-2.5 text-left cursor-pointer transition-colors"
                >
                  <Avatar
                    src={profile?.avatarUrl}
                    name={profile?.displayName || 'Профиль'}
                    className="w-8 h-8 rounded-full shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-[#19191A] truncate">
                      {profile?.displayName || 'Мой профиль'}
                    </div>
                    <div className="text-[11px] text-[#717B8C] truncate">
                      {profile?.username ? `@${profile.username}` : 'Открыть профиль'}
                    </div>
                  </div>
                </button>

                <div className="h-px bg-[#ECEFF4] my-1" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowHeaderMenu(false);
                    try {
                      sessionStorage.setItem('mender_pending_settings_section', 'sessions');
                    } catch {
                      // ignore
                    }
                    setActiveTab('settings');
                    window.setTimeout(() => {
                      window.dispatchEvent(
                        new CustomEvent('mender:profile-section', { detail: 'sessions' })
                      );
                    }, 0);
                  }}
                  className="w-full px-2.5 py-2 rounded-xl hover:bg-[#F5F6F8] flex items-center gap-2.5 text-left cursor-pointer transition-colors"
                >
                  <div className="w-8 h-8 rounded-lg bg-[#0077FF]/10 text-[#0077FF] flex items-center justify-center shrink-0">
                    {localMode ? (
                      <Laptop className="w-4 h-4" />
                    ) : !isOnline ? (
                      <WifiOff className="w-4 h-4 text-amber-600" />
                    ) : (
                      <Cloud className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-[#19191A]">
                      Данные и подключение
                    </div>
                    <div className="text-[11px] text-[#717B8C] truncate">
                      {localMode
                        ? 'Локальный режим'
                        : !isOnline
                        ? 'Облачный режим · Офлайн'
                        : isCloudSession
                        ? 'Облако подключено'
                        : 'Облако · нужен вход'}
                    </div>
                  </div>
                  {pendingOutboxCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[#0077FF] text-white text-[10px] font-bold leading-none tabular-nums shrink-0">
                      {pendingOutboxCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowHeaderMenu(false);
                    setShowConnectorModal(true);
                  }}
                  className="w-full px-2.5 py-2 rounded-xl hover:bg-[#F5F6F8] flex items-center gap-2.5 text-left cursor-pointer transition-colors"
                >
                  <div className="w-8 h-8 rounded-lg bg-[#06B6D4]/12 text-[#06B6D4] flex items-center justify-center shrink-0">
                    <QrCode className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-[#19191A]">
                      Синхронизация и QR
                    </div>
                    <div className="text-[11px] text-[#717B8C] truncate">
                      {isAutoSyncing || isSyncingOutbox
                        ? 'Идёт синхронизация…'
                        : 'Быстрая проверка и привязка'}
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const nextMode =
                      themeMode === 'light' ? 'dark' : themeMode === 'dark' ? 'custom' : 'light';
                    setThemeMode(nextMode);
                  }}
                  className="w-full px-2.5 py-2 rounded-xl hover:bg-[#F5F6F8] flex items-center gap-2.5 text-left cursor-pointer transition-colors"
                >
                  <div className="w-8 h-8 rounded-lg bg-[#F59E0B]/12 text-[#D97706] flex items-center justify-center shrink-0">
                    {themeMode === 'light' && <Sun className="w-4 h-4" />}
                    {themeMode === 'dark' && <Moon className="w-4 h-4" />}
                    {themeMode === 'custom' && <Palette className="w-4 h-4 text-[#0077FF]" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-[#19191A]">
                      Тема оформления
                    </div>
                    <div className="text-[11px] text-[#717B8C]">
                      {themeMode === 'light'
                        ? 'Светлая'
                        : themeMode === 'dark'
                        ? 'Тёмная'
                        : 'Свой фон'}
                    </div>
                  </div>
                </button>

                {themeMode === 'custom' && (
                  <div className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] text-[#717B8C]">
                    <span>Цвет фона</span>
                    <input
                      type="color"
                      value={customThemeBgColor}
                      onChange={e => setCustomThemeBgColor(e.target.value)}
                      className="w-7 h-6 rounded-md cursor-pointer border border-[#ECEFF4] bg-transparent"
                      title="Выбрать свой цвет фона"
                    />
                  </div>
                )}

                <div className="h-px bg-[#ECEFF4] my-1" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowHeaderMenu(false);
                    setActiveTab('settings');
                  }}
                  className="w-full px-2.5 py-2 rounded-xl hover:bg-[#F5F6F8] flex items-center gap-2.5 text-left cursor-pointer transition-colors"
                >
                  <div className="w-8 h-8 rounded-lg bg-[#F3F5F8] text-[#626D7A] flex items-center justify-center shrink-0">
                    <Settings className="w-4 h-4" />
                  </div>
                  <div className="text-xs font-semibold text-[#19191A]">
                    Настройки
                  </div>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Индикатор работы без интернета (Автономный офлайн-режим) */}
      {!isOnline && (
        <div className="bg-amber-500/95 text-white px-3 py-1 text-[11.5px] font-medium flex items-center justify-center gap-2 z-30 shrink-0">
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">
            Автономный режим — локальные чаты и медиа доступны
            {pendingOutboxCount > 0
              ? ` · В очереди: ${pendingOutboxCount}`
              : ''}
          </span>
          <button
            type="button"
            onClick={() => void checkNetworkNow()}
            disabled={isCheckingNetwork}
            className="px-2 py-0.5 rounded-lg bg-white/20 hover:bg-white/30 text-[11px] font-semibold cursor-pointer shrink-0 flex items-center gap-1 disabled:opacity-60"
          >
            <RefreshCw className={`w-3 h-3 shrink-0 ${isCheckingNetwork ? 'animate-spin' : ''}`} />
            <span>{isCheckingNetwork ? 'Поиск…' : 'Найти сеть'}</span>
          </button>
        </div>
      )}

      {/* Индикатор автоматической синхронизации очереди с Firebase после восстановления сети */}
      {isOnline && (isSyncingOutbox || pendingOutboxCount > 0) && (
        <div className="bg-[#0077FF]/95 text-white px-3 py-1 text-[11.5px] font-medium flex items-center justify-center gap-2 z-30 shrink-0">
          <RefreshCw
            className={`w-3.5 h-3.5 shrink-0 ${isSyncingOutbox ? 'animate-spin' : ''}`}
          />
          <span className="truncate tabular-nums">
            {isSyncingOutbox
              ? `Синхронизация сообщений с Firebase (${pendingOutboxCount})…`
              : `Ожидают синхронизации: ${pendingOutboxCount}`}
          </span>
          <button
            type="button"
            onClick={() => void syncOfflineOutboxNow()}
            className="px-2 py-0.5 rounded-lg bg-white/20 hover:bg-white/30 text-[11px] font-semibold cursor-pointer shrink-0"
          >
            Синхронизировать
          </button>
        </div>
      )}

      {/* Индикатор подтверждения Email для полной облачной синхронизации Firestore */}
      {isEmailVerificationPending && (
        <div className="bg-[#EBF3FF] border-b border-[#ECEFF4] text-[#0B1E36] px-3 py-1 text-[11.5px] font-medium flex flex-wrap items-center justify-center gap-2 z-30 shrink-0">
          <Mail className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />
          <span className="truncate">
            Подтвердите почту ({firebaseUser?.email}) для полной синхронизации между устройствами.
            {emailBannerNotice ? ` · ${emailBannerNotice}` : ''}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={verifyingEmailBannerBusy}
              onClick={async () => {
                setVerifyingEmailBannerBusy(true);
                try {
                  const verified = await refreshEmailVerification();
                  setEmailBannerNotice(
                    verified ? 'Почта подтверждена!' : 'Письмо ещё не подтверждено'
                  );
                } finally {
                  setVerifyingEmailBannerBusy(false);
                }
              }}
              className="px-2 py-0.5 rounded-lg bg-[#0077FF] hover:bg-[#0066EA] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-60"
            >
              Я подтвердил почту
            </button>
            <button
              type="button"
              disabled={verifyingEmailBannerBusy}
              onClick={async () => {
                setVerifyingEmailBannerBusy(true);
                try {
                  await resendVerificationEmail();
                  setEmailBannerNotice('Письмо отправлено повторно');
                } catch {
                  setEmailBannerNotice('Подождите минуту перед повторной отправкой');
                } finally {
                  setVerifyingEmailBannerBusy(false);
                }
              }}
              className="px-2 py-0.5 rounded-lg bg-white/80 hover:bg-white text-[#0077FF] text-[11px] font-semibold cursor-pointer disabled:opacity-60"
            >
              Отправить ещё раз
            </button>
          </div>
        </div>
      )}

      {/* Запрос разрешения браузера на системные уведомления */}
      {!isElectronApp() &&
        browserNotifPermission === 'default' &&
        privateData?.notificationsEnabled !== false &&
        !notifPromptDismissed &&
        !isEmailVerificationPending &&
        isOnline && (
          <div className="bg-[#EBF3FF] border-b border-[#ECEFF4] text-[#0B1E36] px-3 py-1.5 text-[11.5px] font-medium flex items-center justify-center gap-2 z-30 shrink-0 min-w-0">
            <Bell className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />
            <span className="truncate min-w-0">
              Разрешить уведомления о сообщениях и звонках?
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={notifPromptBusy}
                onClick={async () => {
                  setNotifPromptBusy(true);
                  try {
                    const perm = await requestBrowserNotificationPermission();
                    setBrowserNotifPermission(perm);
                    window.dispatchEvent(new CustomEvent('mender:notif-permission-changed'));
                    if (perm === 'granted') {
                      void updatePrivatePreferences({ notificationsEnabled: true });
                      void showBrowserOrNativeNotification({
                        title: 'Mender уведомления включены',
                        body: 'Теперь вы будете получать оповещения о новых сообщениях и передаче прав.',
                      });
                    }
                  } finally {
                    setNotifPromptBusy(false);
                  }
                }}
                className="px-2.5 py-0.5 rounded-lg bg-[#0077FF] hover:bg-[#0066EA] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-60"
              >
                {notifPromptBusy ? 'Запрос…' : 'Разрешить уведомления'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setNotifPromptDismissed(true);
                  try {
                    localStorage.setItem('mender_notif_prompt_dismissed', '1');
                  } catch {
                    // ignore
                  }
                }}
                className="px-2 py-0.5 rounded-lg bg-white/80 hover:bg-white text-[#505965] text-[11px] font-semibold cursor-pointer"
                title="Скрыть подсказку"
              >
                Позже
              </button>
            </div>
          </div>
        )}

      {/* Main Full-Height Workspace */}
      <div
        className={`relative z-10 flex-1 min-h-0 flex overflow-hidden h-full ${
          isMobileChatOpen ? 'pb-0' : 'mobile-workspace-pb'
        }`}
      >
        <Sidebar />

        <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden h-full">
          <main className="flex-1 min-h-0 min-w-0 w-full flex overflow-hidden h-full bg-[#F7F9FC] transition-colors duration-200">
            {activeTab === 'chats' && (
              <div className="flex-1 min-w-0 w-full flex overflow-hidden h-full">
                <div
                  className={`${
                    isMobileChatOpen ? 'hidden md:flex' : 'flex'
                  } w-full md:w-[300px] lg:w-[344px] xl:w-[376px] min-w-0 h-full border-r border-[#ECEFF4] bg-white shrink-0 overflow-hidden`}
                >
                  <ChatList />
                </div>
                <div
                  className={`${
                    isMobileChatOpen ? 'flex' : 'hidden md:flex'
                  } flex-1 min-w-0 overflow-hidden h-full`}
                >
                  <ChatWindow />
                </div>
              </div>
            )}

            {activeTab === 'people' && <PeopleView />}
            {activeTab === 'feed' && <SocialFeed />}
            {activeTab === 'menu' && <MenuHubView />}
            {activeTab === 'video' && <MenderVideoView />}
            {activeTab === 'music' && <MenderMusicView />}
            {activeTab === 'calls' && <CallsView />}
            {activeTab === 'channels' && <ChannelsView />}
            {activeTab === 'settings' && <SettingsView />}
          </main>

          {/* Компактный мини-плеер и полноэкранный плеер Mender Music, доступные из любого раздела */}
          <GlobalMusicPlayer />
        </div>
      </div>

      {/* Mobile Navigation */}
      <MobileNav />

      {/* Active Call & Incoming Call Modal */}
      <CallModal />

      {/* User Profile Modal (opens when clicking any user's avatar or name) */}
      <UserProfileModal />

      {createModalType && (
        <CreateGroupModal
          defaultType={createModalType}
          onClose={() => setCreateModalType(null)}
        />
      )}
      {showWallpaperModal && (
        <WallpaperStudioModal onClose={() => setShowWallpaperModal(false)} />
      )}
      {showSearchModal && <SearchModal onClose={() => setShowSearchModal(false)} />}
      <RecordingsFolderModal
        open={showRecordingsFolderModal}
        onClose={() => setShowRecordingsFolderModal(false)}
        initialTab={recordingsInitialTab}
        initialSearchQuery={recordingsInitialQuery}
        onOpenAccountPasswordSettings={() => {
          try {
            sessionStorage.setItem('mender_pending_settings_section', 'password_2fa');
          } catch {
            // ignore
          }
          setActiveTab('settings');
          window.setTimeout(() => {
            window.dispatchEvent(
              new CustomEvent('mender:profile-section', { detail: 'password_2fa' })
            );
          }, 30);
        }}
      />
      {showQuickQrScanner && (
        <QrLinkScannerModal
          onClose={() => setShowQuickQrScanner(false)}
          onLinked={res => {
            setShowQuickQrScanner(false);
            setConnectorNotice(
              `Устройство «${res.deviceName || 'Mender'}» подключено. Сеанс активен.`
            );
            setShowConnectorModal(true);
          }}
          onInviteCodeDetected={code => {
            setShowQuickQrScanner(false);
            setInviteParam(code);
          }}
        />
      )}
      {showConnectorModal && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
          onClick={() => setShowConnectorModal(false)}
        >
          <div
            className="w-full max-w-md bg-white border border-[#E1E3E6] rounded-2xl shadow-2xl overflow-hidden text-[#19191A]"
            onClick={e => e.stopPropagation()}
          >
            <div className="px-4 sm:px-5 py-3.5 border-b border-[#E1E3E6] bg-[#F7F8FA] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#0077FF]/12 text-[#0077FF] flex items-center justify-center shrink-0">
                  <Laptop className="w-4.5 h-4.5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-extrabold text-[#19191A] truncate">
                    Подключалка и автосинхронизация
                  </h3>
                  <p className="text-[11px] text-[#626D7A] truncate">
                    {remoteOrigin || backendHealth.origin}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowConnectorModal(false)}
                className="p-1.5 rounded-lg text-[#818C99] hover:bg-[#EDEFEF] hover:text-[#19191A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#626D7A]">
                    {isOnline ? (
                      <Wifi className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <WifiOff className="w-3.5 h-3.5 text-amber-600" />
                    )}
                    <span>Сеть и сессия</span>
                  </div>
                  <div className="font-bold text-[#19191A]">
                    {localMode
                      ? 'Локальный режим'
                      : !isOnline
                      ? 'Облачный режим · Офлайн'
                      : isCloudSession
                      ? 'Облако подключено'
                      : isRelayLocalSession
                      ? 'Облако · QR без токена'
                      : 'Облако · нужен вход'}
                  </div>
                  <div className="text-[11px] text-[#626D7A] truncate">
                    {localMode
                      ? isOnline
                        ? 'Интернет есть, облако выключено'
                        : 'Интернета нет, данные на устройстве'
                      : serverReachable
                      ? 'API доступен'
                      : isOnline
                      ? 'Прямая связь с БД'
                      : 'Локальный кэш и очередь'}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#626D7A]">
                    {isOnline ? (
                      <Cloud className="w-3.5 h-3.5 text-[#0077FF]" />
                    ) : (
                      <CloudOff className="w-3.5 h-3.5 text-amber-600" />
                    )}
                    <span>Сохранение данных</span>
                  </div>
                  <div className="font-bold text-[#19191A]">
                    {isAutoSyncing || isSyncingOutbox
                      ? 'Синхронизация…'
                      : lastSyncedAt
                      ? `В ${new Date(lastSyncedAt).toLocaleTimeString('ru-RU')}`
                      : 'Готово к обмену'}
                  </div>
                  <div className="text-[11px] text-[#626D7A] truncate">
                    В очереди: {pendingOutboxCount} ·{' '}
                    {backendHealth.databaseMatch ? 'БД совпадает' : 'Проверьте БД'}
                  </div>
                </div>
              </div>

              <div
                onClick={() => setAutoSyncEnabled(!autoSyncEnabled)}
                className="p-3.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] flex items-center justify-between gap-3 cursor-pointer select-none"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#19191A]">
                    Автоматическая синхронизация
                  </div>
                  <div className="text-[11px] text-[#626D7A] leading-snug mt-0.5">
                    Обновляет чаты, папки, сообщения, ленту, видео и музыку при входе, возврате в окно и в фоне
                  </div>
                </div>
                <div onClick={e => e.stopPropagation()} className="shrink-0">
                  <Toggle
                    size="sm"
                    checked={autoSyncEnabled}
                    ariaLabel="Автоматическая синхронизация"
                    onChange={setAutoSyncEnabled}
                  />
                </div>
              </div>

              {connectorNotice && (
                <div className="px-3 py-2 rounded-xl bg-[#EBF3FF] border border-[#0077FF]/25 text-xs font-medium text-[#19191A]">
                  {connectorNotice}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={connectorSyncBusy || isSyncingOutbox || isAutoSyncing}
                  onClick={async () => {
                    setConnectorSyncBusy(true);
                    setConnectorNotice(null);
                    try {
                      const [online] = await Promise.all([
                        checkNetworkNow(),
                        refreshBackendHealth(),
                      ]);
                      await syncOfflineOutboxNow();
                      await refreshPageDataNow({ force: true });
                      setConnectorNotice(
                        online
                          ? `Синхронизация завершена (${new Date().toLocaleTimeString('ru-RU')}).`
                          : 'Нет сети — изменения сохранены в локальной очереди.'
                      );
                    } finally {
                      setConnectorSyncBusy(false);
                    }
                  }}
                  className="py-2.5 px-3 rounded-xl bg-[#0077FF] hover:bg-[#0066E0] disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  {connectorSyncBusy || isSyncingOutbox || isAutoSyncing ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <RefreshCw className="w-4 h-4" />
                  )}
                  <span>Синхронизировать сейчас</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowConnectorModal(false);
                    setShowQuickQrScanner(true);
                  }}
                  className="py-2.5 px-3 rounded-xl bg-[#EBF3FF] hover:bg-[#DCEBFF] text-[#0077FF] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <QrCode className="w-4 h-4" />
                  <span>Подключить по QR</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setShowConnectorModal(false);
                  setActiveTab('settings');
                  window.dispatchEvent(new CustomEvent('mender:profile-section', { detail: 'sessions' }));
                }}
                className="w-full py-2 px-3 rounded-xl bg-[#F2F3F5] hover:bg-[#E5E7EB] text-[#19191A] text-xs font-semibold cursor-pointer transition-colors"
              >
                Открыть параметры сервера и активные устройства
              </button>
            </div>
          </div>
        </div>
      )}
      {inviteParam && (
        <InviteJoinModal
          inviteCodeOrChatId={inviteParam}
          onClose={() => {
            setInviteParam(null);
            window.history.replaceState({}, '', window.location.pathname);
          }}
          onJoinedChat={chatId => {
            setInviteParam(null);
            window.history.replaceState({}, '', window.location.pathname);
            window.dispatchEvent(new CustomEvent('mender:chat-joined', { detail: { chatId } }));
            void refreshPageDataNow({ force: true });
            setActiveTab('chats');
            setActiveChatId(chatId);
          }}
        />
      )}

      {/* Модальное окно: Новые версии и история обновлений Mender */}
      {showVersionModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white border border-[#E1E3E6] rounded-2xl w-full max-w-xl max-h-[85vh] flex flex-col shadow-2xl overflow-hidden text-[#19191A]">
            <div className="px-4 sm:px-5 py-3.5 border-b border-[#E1E3E6] flex items-center justify-between gap-3 bg-[#F7F8FA]">
              <div className="flex items-center gap-2.5 min-w-0">
                <MenderLogo className="w-8 h-8 shrink-0" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-extrabold text-[#19191A]">
                      Версии и обновления Mender
                    </h3>
                    <span className="px-2 py-0.5 rounded-full bg-[#0077FF] text-white text-[10px] font-bold">
                      {APP_VERSION_FULL} · Build #{APP_BUILD_NUMBER}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#626D7A] truncate">
                    Дата релиза: {APP_RELEASE_DATE} · APK Lite: {APK_SIZE_LABEL}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowVersionModal(false)}
                className="p-1.5 rounded-lg text-[#818C99] hover:bg-[#EDEFEF] hover:text-[#19191A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-3.5">
              {APP_VERSION_HISTORY.map((rel, idx) => (
                <div
                  key={rel.version}
                  className={`p-3.5 rounded-xl border space-y-2 ${
                    idx === 0
                      ? 'bg-[#EBF3FF]/60 border-[#0077FF]/40'
                      : 'bg-[#F7F8FA] border-[#E1E3E6]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-extrabold text-[#0077FF] font-mono">
                        {rel.version}
                      </span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-white border border-[#E1E3E6] text-[#505965]">
                        Build #{rel.buildNumber} · {rel.date}
                      </span>
                    </div>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        idx === 0
                          ? 'bg-[#0077FF] text-white'
                          : 'bg-[#E5EBF1] text-[#2A5885]'
                      }`}
                    >
                      {rel.badge} · APK {rel.apkSize}
                    </span>
                  </div>

                  <div className="text-xs font-bold text-[#19191A]">{rel.title}</div>

                  <ul className="space-y-1 text-[11px] text-[#3B4E66]">
                    {rel.highlights.map((item, i) => (
                      <li key={i} className="flex items-start gap-1.5 leading-relaxed">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#0077FF] shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>

            <div className="px-4 sm:px-5 py-3 border-t border-[#E1E3E6] bg-[#F7F8FA] space-y-2.5">
              {installingWindowsExe && windowsExeProgress && (
                <div className="p-2.5 rounded-xl bg-white border border-[#0077FF]/30 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-[#19191A]">
                    <span>
                      {windowsExeProgress.phase === 'verifying'
                        ? 'Проверка целостности SHA-256...'
                        : windowsExeProgress.total > 0
                        ? `Загрузка (${(windowsExeProgress.loaded / 1048576).toFixed(1)} / ${(
                            windowsExeProgress.total / 1048576
                          ).toFixed(1)} МБ)`
                        : 'Подготовка загрузки...'}
                    </span>
                    <span className="font-mono text-[#0077FF]">{windowsExeProgress.percent}%</span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-[#E5EBF1] overflow-hidden">
                    <div
                      className="h-full bg-[#0077FF] transition-all duration-150"
                      style={{ width: `${windowsExeProgress.percent}%` }}
                    />
                  </div>
                </div>
              )}
              {windowsInstallNotice && (
                <div className="p-2.5 rounded-xl bg-white border border-[#0077FF]/30 text-xs text-[#19191A] space-y-2">
                  <div>{windowsInstallNotice}</div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => downloadWindowsAppLauncherBat()}
                      className="px-2.5 py-1 rounded-lg bg-[#0077FF] text-white font-semibold cursor-pointer"
                    >
                      Окно Windows (.bat)
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadWindowsDesktopShortcut()}
                      className="px-2.5 py-1 rounded-lg bg-[#EBF3FF] text-[#0077FF] font-semibold cursor-pointer"
                    >
                      Ярлык (.url)
                    </button>
                    <a
                      href={GITHUB_RELEASES_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1 rounded-lg bg-[#F5F6F8] text-[#19191A] font-semibold border border-[#DCE1E6]"
                    >
                      GitHub Releases
                    </a>
                  </div>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                {!isElectronApp() ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {isInstallable && (
                      <button
                        type="button"
                        onClick={() => void installApp()}
                        className="px-3.5 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Установить на ПК (1 клик)</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleImmediateWindowsInstallFromModal}
                      disabled={installingWindowsExe}
                      className="px-3.5 py-2 rounded-xl bg-[#19191A] hover:bg-[#2C3138] disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
                    >
                      {installingWindowsExe ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Monitor className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {installingWindowsExe
                          ? windowsExeProgress && windowsExeProgress.total > 0
                            ? `Загрузка ${windowsExeProgress.percent}%...`
                            : 'Подготовка...'
                          : 'Windows Desktop (.exe)'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (downloadWindowsAppLauncherBat()) {
                          setWindowsInstallNotice(
                            'Файл «Mender-Desktop.bat» скачан! Откройте его на Windows — Mender запустится как отдельное окно приложения.'
                          );
                        }
                      }}
                      className="px-3.5 py-2 rounded-xl bg-white hover:bg-[#F5F8FF] border border-[#0077FF]/40 text-[#0077FF] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Laptop className="w-3.5 h-3.5" />
                      <span>Установить окном (.bat)</span>
                    </button>
                    <a
                      href="/Mender-Lite-Android.apk"
                      download={`Mender-${APP_VERSION_FULL}-Android.apk`}
                      className="px-3.5 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Скачать APK ({APK_SIZE_LABEL})</span>
                    </a>
                  </div>
                ) : (
                  <div className="text-xs font-semibold text-[#0077FF] flex items-center gap-1.5">
                    <Monitor className="w-4 h-4 shrink-0" />
                    <span>Установлено приложение Mender Desktop для Windows</span>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setShowVersionModal(false)}
                  className="px-4 py-2 rounded-xl bg-[#EDEFEF] hover:bg-[#E2E5E8] text-xs font-semibold text-[#19191A] cursor-pointer"
                >
                  Закрыть
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
        </div>
      )}

      {/* Глобальное окно подтверждения восстановления пароля на доверенном устройстве */}
      {firebaseUser && isPinVerified && !needsOnboarding && pendingRecoveryRequests.length > 0 && (() => {
        const req = pendingRecoveryRequests[0];
        const expiresText = new Date(req.expiresAtMs).toLocaleTimeString('ru-RU', {
          hour: '2-digit',
          minute: '2-digit',
        });
        return (
          <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-white border border-[#E1E3E6] rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
              <div className="px-5 py-4 bg-gradient-to-r from-[#0077FF] to-[#005FCC] text-white flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
                  <Shield className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold leading-snug">
                    Запрос на восстановление пароля
                  </h3>
                  <p className="text-[11px] text-white/85">
                    Требуется подтверждение на доверенном устройстве (до {expiresText})
                  </p>
                </div>
              </div>

              <div className="p-5 space-y-3.5 text-sm text-[#19191A]">
                <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-1">
                  <div className="text-[11px] text-[#818C99] font-medium">Устройство, запрашивающее сброс:</div>
                  <div className="text-xs font-bold flex items-center gap-2 text-[#19191A]">
                    <Smartphone className="w-4 h-4 text-[#0077FF] shrink-0" />
                    <span className="break-words">{req.requesterDevice || 'Новое устройство Mender'}</span>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-[#FFF8E1] border border-[#FFE082] text-xs text-[#6D4C00] flex items-start gap-2 leading-relaxed">
                  <AlertTriangle className="w-4 h-4 text-[#F57C00] shrink-0 mt-0.5" />
                  <span>
                    Подтверждайте запрос <strong>только если вы сами</strong> сейчас сбрасываете пароль на другом устройстве. После смены пароля все остальные сеансы будут автоматически завершены.
                  </span>
                </div>

                {recoveryRespondError && (
                  <div className="text-xs font-semibold text-[#E64646] bg-[#FFEAEA] border border-[#FFCCCC] rounded-xl px-3 py-2">
                    {recoveryRespondError}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row gap-2 pt-1">
                  <button
                    type="button"
                    disabled={recoveryRespondBusyId === req.challengeId}
                    onClick={async () => {
                      setRecoveryRespondError(null);
                      setRecoveryRespondBusyId(req.challengeId);
                      try {
                        await respondToRecoveryRequest(req.challengeId, 'approve');
                      } catch (err: any) {
                        setRecoveryRespondError(err?.message || 'Не удалось подтвердить запрос');
                      } finally {
                        setRecoveryRespondBusyId(null);
                      }
                    }}
                    className="flex-1 py-2.5 px-4 rounded-xl bg-[#0077FF] hover:bg-[#0066E0] disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {recoveryRespondBusyId === req.challengeId ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Check className="w-4 h-4" />
                    )}
                    <span>Подтвердить восстановление</span>
                  </button>

                  <button
                    type="button"
                    disabled={recoveryRespondBusyId === req.challengeId}
                    onClick={async () => {
                      setRecoveryRespondError(null);
                      setRecoveryRespondBusyId(req.challengeId);
                      try {
                        await respondToRecoveryRequest(req.challengeId, 'reject');
                      } catch (err: any) {
                        setRecoveryRespondError(err?.message || 'Не удалось отклонить запрос');
                      } finally {
                        setRecoveryRespondBusyId(null);
                      }
                    }}
                    className="flex-1 py-2.5 px-4 rounded-xl bg-[#FFEAEA] hover:bg-[#FFD8D8] disabled:opacity-60 text-[#C62828] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                    <span>Отклонить — это не я</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Одноразовое окно выдачи новых резервных кодов MND-XXXX-XXXX */}
      {firebaseUser && isPinVerified && !needsOnboarding && newlyIssuedRecoveryCodes.length > 0 && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-[#E1E3E6] rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="px-5 py-4 bg-[#19191A] text-white flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#0077FF] flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold">
                  Ваши одноразовые коды восстановления
                </h3>
                <p className="text-[11px] text-white/75">
                  Показываются только один раз — в базе хранятся только их криптографические хеши
                </p>
              </div>
            </div>

            <div className="p-5 space-y-3.5 text-sm text-[#19191A]">
              <div className="p-3 rounded-xl bg-[#FFF8E1] border border-[#FFE082] text-xs text-[#6D4C00] leading-relaxed">
                Сохраните эти 5 кодов формата <strong>MND-XXXX-XXXX</strong> в надёжном месте. Каждый код одноразовый и позволит восстановить доступ, если вы забудете пароль и потеряете доступ к доверенному устройству.
              </div>

              <div className="grid grid-cols-1 gap-2">
                {newlyIssuedRecoveryCodes.map((code, idx) => (
                  <div
                    key={code}
                    className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-[#F0F7FF] border border-[#CFE2FF]"
                  >
                    <span className="text-[11px] font-bold text-[#6B7A8C]">#{idx + 1}</span>
                    <span className="font-mono font-extrabold text-sm tracking-widest text-[#005FCC] select-all">
                      {code}
                    </span>
                    <span className="text-[10px] font-semibold text-[#2E7D32] bg-[#E8F9E8] px-2 py-0.5 rounded-md">
                      1 раз
                    </span>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(newlyIssuedRecoveryCodes.join('\n'));
                      setCopiedRecoveryCodesDone(true);
                      setConfirmedSavedRecoveryCodes(true);
                    } catch {
                      setConfirmedSavedRecoveryCodes(true);
                    }
                  }}
                  className="py-2.5 px-3 rounded-xl bg-[#EDEFEF] hover:bg-[#E2E5E8] text-[#19191A] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {copiedRecoveryCodesDone ? (
                    <Check className="w-4 h-4 text-[#2E7D32]" />
                  ) : (
                    <Copy className="w-4 h-4 text-[#0077FF]" />
                  )}
                  <span>{copiedRecoveryCodesDone ? 'Скопировано' : 'Копировать все'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleDownloadRecoveryCodesTxt(newlyIssuedRecoveryCodes)}
                  className="py-2.5 px-3 rounded-xl bg-[#EDEFEF] hover:bg-[#E2E5E8] text-[#19191A] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-4 h-4 text-[#0077FF]" />
                  <span>Скачать .txt</span>
                </button>
              </div>

              <div
                onClick={() => setConfirmedSavedRecoveryCodes(prev => !prev)}
                className="flex items-center justify-between gap-3 text-xs text-[#3B4E66] cursor-pointer select-none pt-1"
              >
                <span>Я сохранил резервные коды в надёжном месте</span>
                <div onClick={e => e.stopPropagation()} className="shrink-0">
                  <Toggle
                    size="sm"
                    checked={confirmedSavedRecoveryCodes}
                    ariaLabel="Я сохранил резервные коды в надёжном месте"
                    onChange={setConfirmedSavedRecoveryCodes}
                  />
                </div>
              </div>

              <button
                type="button"
                disabled={!confirmedSavedRecoveryCodes}
                onClick={dismissNewlyIssuedRecoveryCodes}
                className="w-full py-2.5 px-4 rounded-xl bg-[#0077FF] hover:bg-[#0066E0] disabled:opacity-45 text-white text-xs font-bold cursor-pointer transition"
              >
                Я сохранил коды — закрыть окно
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default function App() {
  const liveChatStreamId =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('liveChat')?.trim() || ''
      : '';

  if (liveChatStreamId) {
    return <LiveChatOverlayView streamId={liveChatStreamId} />;
  }

  return (
    <AuthProvider>
      <ChatProvider>
        <CommunityProvider>
          <VideoProvider>
            <MusicProvider>
              <MainMessenger />
            </MusicProvider>
          </VideoProvider>
        </CommunityProvider>
      </ChatProvider>
    </AuthProvider>
  );
}

