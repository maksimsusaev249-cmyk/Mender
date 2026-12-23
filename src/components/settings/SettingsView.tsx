import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../../context/AuthContext';
import { useChat } from '../../context/ChatContext';
import { useVideo } from '../../context/VideoContext';
import { isReelVideo } from '../../utils/videoPrivacy';
import {
  Check,
  Sparkles,
  Lock,
  Camera,
  Ban,
  Loader2,
  KeyRound,
  LogOut,
  Save,
  User,
  Settings,
  ArrowLeft,
  Heart,
  Image as ImageIcon,
  Send,
  Trash2,
  Pencil,
  MessageSquare,
  X,
  Film,
  Folder,
  FolderPlus,
  Search,
  Sun,
  Moon,
  Palette,
  Upload,
  Laptop,
  Smartphone,
  Globe,
  Clock,
  XCircle,
  Download,
  Monitor,
  Share2,
  ExternalLink,
  Shield,
  ChevronRight,
  Bell,
  CheckCircle2,
  HelpCircle,
  QrCode,
  Copy,
  Volume2,
  LayoutGrid,
  ArrowUp,
  ArrowDown,
  Eye,
  EyeOff,
  RotateCcw,
  SlidersHorizontal,
  Plus,
  Play,
  Phone,
  Music,
  Users,
  UserPlus,
  UserCheck,
  RefreshCw,
  Menu,
  Smile,
  Star,
  Clapperboard,
  Bookmark,
  FolderLock,
} from 'lucide-react';
import { RecordingsFolderModal } from '../calls/RecordingsFolderModal';
import {
  getRecordingsLockConfig,
  getRecordingsLockLabel,
  RecordingsLockMode,
} from '../../utils/recordingsVault';
import { MenderPlusBadge } from '../common/MenderPlusBadge';
import { MenderPlusSettingsPanel } from './MenderPlusSettingsPanel';
import { HighlightsStrip } from '../stories/StoriesAndHighlights';
import { FolderPickerModal } from '../common/FolderPickerModal';
import { ProfileFoldersModal } from '../common/ProfileFoldersModal';
import { ContentPrivacyModal } from './ContentPrivacyModal';
import { SettingsMenuRow, SettingsSubModal } from './SettingsSectionUI';
import { getContentPrivacyLabel } from '../../utils/contentPrivacy';
import { formatMenderPlusRemaining } from '../../utils/menderPlus';
import {
  CALL_RINGTONES,
  NOTIFICATION_TONES,
  CallRingtoneId,
  NotificationToneId,
  playNotificationTone,
  previewCallRingtone,
  getSavedCallRingtone,
  getSavedNotificationTone,
} from '../../utils/soundEffects';
import { ToggleRow } from '../common/Toggle';
import { Avatar } from '../common/Avatar';
import { usePWAInstall } from '../../utils/usePWAInstall';
import {
  downloadWindowsAppLauncherBat,
  downloadWindowsDesktopShortcut,
  GITHUB_ACTIONS_URL,
  GITHUB_RELEASES_URL,
  isElectronApp,
  isTauriApp,
  startImmediateWindowsInstall,
  WINDOWS_EXE_DOWNLOAD_NAME,
  WindowsInstallProgress,
} from '../../utils/electron';
import {
  getCategoryLabelRu,
  getNetworkOptionById,
  getSavedNetworkSelection,
  NetworkSelectionState,
  resolveNetworkOptionAddress,
} from '../../utils/networkConfig';
import { NetworkMenuModal } from './NetworkMenuModal';
import { getDeviceDetailsString } from '../../utils/securityNotifications';
import {
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  showBrowserOrNativeNotification,
  BrowserNotificationPermissionState,
} from '../../utils/browserNotifications';
import { WallpaperStudioModal } from '../wallpapers/WallpaperStudioModal';
import { CreateGroupModal } from '../chats/CreateGroupModal';
import { ChatFolderModal } from '../chats/ChatFolderModal';
import { QrLinkScannerModal } from '../auth/QrLinkScannerModal';
import { MyProfileQrModal } from '../profile/MyProfileQrModal';
import { WhatsNewComposer } from '../feed/WhatsNewComposer';
import { PostMediaViewer } from '../feed/PostMediaViewer';
import { PrivacyLevel, FriendsPrivacyLevel, ContentPrivacyLevel, Post, PostComment, ChatFolder, ChatType } from '../../types';
import {
  NAV_ITEM_META,
  parseNavAppearance,
  sanitizeNavOrder,
} from '../navigation/MobileNav';
import { MobileNavCustomizerModal } from '../navigation/MobileNavCustomizerModal';
import {
  SidebarButtonConfig,
  SidebarItemId,
  SidebarButtonShape,
  SidebarAccentColor,
  SIDEBAR_ITEM_CATALOG,
  SIDEBAR_ACCENT_STYLES,
  getSidebarShapeClass,
  loadSidebarConfig,
  saveSidebarConfig,
  resetSidebarConfig,
} from '../../utils/sidebarConfig';
import {
  DEFAULT_QUICK_REACTIONS,
  MAX_QUICK_REACTIONS,
  REACTION_EMOJI_CATALOG,
  extractSingleEmojiToken,
  loadQuickReactions,
  saveQuickReactions,
  sanitizeReactionsList,
} from '../../utils/reactionConfig';
import { usePullToRefresh } from '../../utils/usePullToRefresh';
import { PullToRefreshBanner } from '../common/PullToRefreshBanner';
import { normalizeRecoveryCodeInput } from '../../utils/crypto';
import {
  APP_VERSION_FULL,
  APP_BUILD_NUMBER,
  APP_RELEASE_DATE,
  APK_SIZE_LABEL,
  APP_VERSION_HISTORY,
} from '../../version';
import {
  flushVideoUploadQueue,
  listVideoUploads,
  VIDEO_UPLOAD_QUEUE_EVENT,
} from '../../utils/videoUploadQueue';

export const SettingsView: React.FC = () => {
  const {
    firebaseUser,
    profile,
    privateData,
    isCloudSession,
    localMode,
    setLocalMode,
    pendingCloudSyncOffer,
    dismissCloudSyncOffer,
    isRelayLocalSession,
    backendHealth,
    refreshBackendHealth,
    loginWithEmailAccount,
    loginWithGoogle,
    authError,
    themeMode,
    customThemeBgColor,
    customThemeBgImage,
    customThemeCardTone,
    liquidGlassEnabled,
    setThemeMode,
    setCustomThemeBgColor,
    setCustomThemeBgImage,
    setCustomThemeCardTone,
    setLiquidGlassEnabled,
    blocks,
    updatePublicProfile,
    updatePrivatePreferences,
    changeAccountPassword,
    setupOrChangePin,
    resetPinWithReauth,
    toggleTwoFactorPin,
    toggleQr6CodeProtection,
    lockSessionWithPin,
    regenerateRecoveryCodes,
    unblockUser,
    logout,
    deleteAccount,
    userSessions,
    currentSessionId,
    terminateSession,
    terminateAllOtherSessions,
    friendsUids,
    incomingFollowers,
    connections,
    subscribeBackAndBefriend,
    declineFriendRequest,
    removeFriend,
    menderPlus,
  } = useAuth();
  const {
    usersDirectory,
    chats,
    chatFolders,
    createChatFolder,
    updateChatFolder,
    deleteChatFolder,
    setActiveTab,
    posts,
    postLikesByMe,
    postComments,
    commentLikesByMe,
    commentLikesCount,
    myProfileFolders,
    isOnline,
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
    openUserProfile,
    createProfileFolder,
    deleteProfileFolder,
    togglePostInFolder,
    createPost,
    editPost,
    deletePost,
    toggleLikePost,
    loadCommentsForPost,
    addCommentToPost,
    editComment,
    deleteComment,
    toggleLikeComment,
    refreshPageDataNow,
  } = useChat();
  const { likedVideos, openVideoPlayer, openReels, refreshVideosFeed } = useVideo();

  const { pullDistance, isPullRefreshing, pullJustUpdated, pullHandlers } = usePullToRefresh(() =>
    refreshPageDataNow({ force: true })
  );

  useEffect(() => {
    void refreshPageDataNow();
  }, [refreshPageDataNow]);

  const { isInstallable, isInstalled, isIOS, installApp } = usePWAInstall();
  const [showInstallGuideModal, setShowInstallGuideModal] = useState(false);
  const [showQrScannerModal, setShowQrScannerModal] = useState(false);
  const [showMyProfileQrModal, setShowMyProfileQrModal] = useState(false);
  const [showMobileNavMenuModal, setShowMobileNavMenuModal] = useState(false);
  const [buttonEditorScope, setButtonEditorScope] = useState<'desktop' | 'mobile'>('desktop');
  const [sidebarConfig, setSidebarConfig] = useState<SidebarButtonConfig>(() =>
    loadSidebarConfig(profile?.uid)
  );
  const [sidebarEditorNotice, setSidebarEditorNotice] = useState<string | null>(null);
  const [chatFolderModalOpen, setChatFolderModalOpen] = useState(false);
  const [editingChatFolder, setEditingChatFolder] = useState<ChatFolder | null>(null);
  const [chatFolderNotice, setChatFolderNotice] = useState<string | null>(null);
  const [qrLinkSuccessToast, setQrLinkSuccessToast] = useState<string | null>(null);
  const [shortcutCreatedMessage, setShortcutCreatedMessage] = useState<string | null>(null);
  const [installingWindows, setInstallingWindows] = useState(false);
  const [windowsDownloadProgress, setWindowsDownloadProgress] =
    useState<WindowsInstallProgress | null>(null);
  const [showNetworkMenuModal, setShowNetworkMenuModal] = useState(false);
  const [recordingsFolderModalOpen, setRecordingsFolderModalOpen] = useState(false);
  const [recordingsLockMode, setRecordingsLockMode] = useState<RecordingsLockMode>(() =>
    getRecordingsLockConfig(profile?.uid || '').mode
  );
  const [networkSelection, setNetworkSelection] = useState<NetworkSelectionState>(() =>
    getSavedNetworkSelection()
  );

  useEffect(() => {
    const syncRecLock = () => {
      setRecordingsLockMode(getRecordingsLockConfig(profile?.uid || '').mode);
    };
    syncRecLock();
    window.addEventListener('mender:recordings-lock-changed', syncRecLock);
    return () => window.removeEventListener('mender:recordings-lock-changed', syncRecLock);
  }, [profile?.uid]);
  const [serverOriginBusy, setServerOriginBusy] = useState(false);
  const [serverOriginNotice, setServerOriginNotice] = useState<string | null>(null);
  const [googleConnecting, setGoogleConnecting] = useState(false);
  const [googleConnectError, setGoogleConnectError] = useState<string | null>(null);
  const [browserNotifPerm, setBrowserNotifPerm] =
    useState<BrowserNotificationPermissionState>(() => getBrowserNotificationPermission());
  const [browserNotifNotice, setBrowserNotifNotice] = useState<string | null>(null);
  const [browserNotifBusy, setBrowserNotifBusy] = useState(false);

  useEffect(() => {
    const syncPerm = () => setBrowserNotifPerm(getBrowserNotificationPermission());
    window.addEventListener('focus', syncPerm);
    window.addEventListener('mender:notif-permission-changed', syncPerm);
    return () => {
      window.removeEventListener('focus', syncPerm);
      window.removeEventListener('mender:notif-permission-changed', syncPerm);
    };
  }, []);

  // Навигация внутри раздела Профиль:
  // 'profile' — Моя страница (шапка профиля, стена «Что у вас нового?», папки, мои записи и понравившиеся)
  // 'settings' — Настройки (главное меню по референсу: Профиль, Оформление, Редактор кнопок, Папки с чатами, Пароль и 2FA, Активные сеансы, Приватность, Приложение, Выйти)
  // 'menu' — быстрое меню профиля
  const [section, setSection] = useState<'menu' | 'profile' | 'settings'>('profile');
  const [settingsSubTab, setSettingsSubTab] = useState<
    | 'menu'
    | 'profile'
    | 'mender_plus'
    | 'appearance'
    | 'quick_reactions'
    | 'buttons'
    | 'chat_folders'
    | 'password_2fa'
    | 'sessions'
    | 'privacy'
    | 'install_app'
  >('menu');
  const [quickReactions, setQuickReactions] = useState<string[]>(() =>
    loadQuickReactions(profile?.uid, privateData?.quickReactions)
  );
  const [customQuickReactionInput, setCustomQuickReactionInput] = useState('');
  const [quickReactionsNotice, setQuickReactionsNotice] = useState<string | null>(null);
  const [draggingReactionEmoji, setDraggingReactionEmoji] = useState<string | null>(null);
  const [dragOverReactionEmoji, setDragOverReactionEmoji] = useState<string | null>(null);
  const [selectedQuickReaction, setSelectedQuickReaction] = useState<string | null>(null);
  const [profileTab, setProfileTab] = useState<'my_posts' | 'liked_posts'>('my_posts');
  const [likedKindTab, setLikedKindTab] = useState<'all' | 'posts' | 'videos'>('all');

  const handleCreateDesktopShortcut = async () => {
    setShortcutCreatedMessage(null);
    if (isElectronApp()) {
      setShortcutCreatedMessage(
        'Вы уже работаете в отдельной программе Mender Desktop для Windows 10/11 с поддержкой офлайн-хранилища и фоновой синхронизации!'
      );
      return;
    }
    if (isInstallable) {
      const installed = await installApp();
      if (installed) {
        setShortcutCreatedMessage('Приложение Mender успешно установлено на ваш Windows ПК!');
        return;
      }
    }
    if (downloadWindowsDesktopShortcut()) {
      setShortcutCreatedMessage(
        'Ярлык «Mender.url» создан и скачан! Перенесите его на Рабочий стол — двойной клик сразу откроет Mender.'
      );
    } else {
      setShowInstallGuideModal(true);
    }
  };

  const handleDownloadWindowsLauncher = () => {
    setShortcutCreatedMessage(null);
    if (downloadWindowsAppLauncherBat()) {
      setShortcutCreatedMessage(
        'Файл «Mender-Desktop.bat» скачан! Поместите его на Рабочий стол и запустите — Mender откроется в отдельном окне Windows как десктопное приложение (через Edge/Chrome --app).'
      );
    } else {
      setShowInstallGuideModal(true);
    }
  };

  const handleInstallWindowsDesktop = async () => {
    if (installingWindows) return;
    setInstallingWindows(true);
    setShortcutCreatedMessage(null);
    setWindowsDownloadProgress({ loaded: 0, total: 0, percent: 0, phase: 'meta' });
    try {
      const result = await startImmediateWindowsInstall({
        isInstallable,
        installApp,
        onProgress: progress => setWindowsDownloadProgress(progress),
      });
      setShortcutCreatedMessage(result.message);
      if (result.method === 'guide') {
        setShowInstallGuideModal(true);
      }
    } finally {
      setInstallingWindows(false);
      setWindowsDownloadProgress(null);
    }
  };

  useEffect(() => {
    setSidebarConfig(loadSidebarConfig(profile?.uid));
  }, [profile?.uid]);

  useEffect(() => {
    const syncSidebar = () => setSidebarConfig(loadSidebarConfig(profile?.uid));
    window.addEventListener('mender:sidebar-config-updated', syncSidebar);
    return () => window.removeEventListener('mender:sidebar-config-updated', syncSidebar);
  }, [profile?.uid]);

  const updateSidebarConfigState = (next: SidebarButtonConfig, notice?: string) => {
    const saved = saveSidebarConfig(profile?.uid, next);
    setSidebarConfig(saved);
    if (notice) {
      setSidebarEditorNotice(notice);
      window.setTimeout(() => {
        setSidebarEditorNotice(prev => (prev === notice ? null : prev));
      }, 2200);
    }
  };

  useEffect(() => {
    const applySectionTarget = (target: string | null | undefined) => {
      if (!target) return;
      if (target === 'profile' || target === 'settings' || target === 'menu') {
        setSection(target);
        if (target === 'settings') {
          setSettingsSubTab('menu');
        }
      } else if (
        target === 'password_2fa' ||
        target === 'sessions' ||
        target === 'privacy' ||
        target === 'appearance' ||
        target === 'quick_reactions' ||
        target === 'buttons' ||
        target === 'chat_folders' ||
        target === 'install_app'
      ) {
        setSection('settings');
        setSettingsSubTab(target);
      }
    };

    try {
      const pendingTarget = sessionStorage.getItem('mender_pending_settings_section');
      if (pendingTarget) {
        sessionStorage.removeItem('mender_pending_settings_section');
        applySectionTarget(pendingTarget);
      }
      if (sessionStorage.getItem('mender_open_mobile_nav_menu') === '1') {
        sessionStorage.removeItem('mender_open_mobile_nav_menu');
        setSection('settings');
        setSettingsSubTab('buttons');
        setButtonEditorScope('mobile');
        setShowMobileNavMenuModal(true);
      }
      if (sessionStorage.getItem('mender_open_network_menu') === '1') {
        sessionStorage.removeItem('mender_open_network_menu');
        setSection('settings');
        setSettingsSubTab('sessions');
        setShowNetworkMenuModal(true);
      }
      const pendingProfileFolder = sessionStorage.getItem('mender_pending_profile_folder');
      if (pendingProfileFolder) {
        sessionStorage.removeItem('mender_pending_profile_folder');
        setSection('profile');
        setSelectedFolderId(pendingProfileFolder);
      }
    } catch {
      // ignore
    }

    const handler = (e: Event) => {
      const custom = e as CustomEvent<string>;
      applySectionTarget(custom.detail);
    };
    const openProfileFolderHandler = (e: Event) => {
      const custom = e as CustomEvent<string>;
      setSection('profile');
      if (custom.detail) {
        setSelectedFolderId(custom.detail);
      }
    };
    const openMobileNavMenuHandler = () => {
      setSection('settings');
      setSettingsSubTab('buttons');
      setButtonEditorScope('mobile');
      setShowMobileNavMenuModal(true);
    };
    const openNetworkMenuHandler = () => {
      setSection('settings');
      setSettingsSubTab('sessions');
      setShowNetworkMenuModal(true);
    };
    const syncNetworkSelectionHandler = () => {
      setNetworkSelection(getSavedNetworkSelection());
    };
    window.addEventListener('mender:profile-section', handler);
    window.addEventListener('mender:open-profile-folder', openProfileFolderHandler);
    window.addEventListener('mender:open-mobile-nav-menu', openMobileNavMenuHandler);
    window.addEventListener('mender:open-network-menu', openNetworkMenuHandler);
    window.addEventListener('mender:network-selection-changed', syncNetworkSelectionHandler);
    return () => {
      window.removeEventListener('mender:profile-section', handler);
      window.removeEventListener('mender:open-profile-folder', openProfileFolderHandler);
      window.removeEventListener('mender:open-mobile-nav-menu', openMobileNavMenuHandler);
      window.removeEventListener('mender:open-network-menu', openNetworkMenuHandler);
      window.removeEventListener('mender:network-selection-changed', syncNetworkSelectionHandler);
    };
  }, []);

  useEffect(() => {
    setQuickReactions(loadQuickReactions(profile?.uid, privateData?.quickReactions));
  }, [profile?.uid, privateData?.quickReactions]);

  const handleUpdateQuickReactions = (nextList: string[], notice?: string) => {
    const saved = saveQuickReactions(profile?.uid, nextList);
    setQuickReactions(saved);
    void updatePrivatePreferences({ quickReactions: saved }).catch(() => {});
    if (notice) {
      setQuickReactionsNotice(notice);
      window.setTimeout(() => {
        setQuickReactionsNotice(prev => (prev === notice ? null : prev));
      }, 2200);
    }
  };

  const [displayName, setDisplayName] = useState(profile?.displayName || '');
  const [username, setUsername] = useState(
    profile?.username ? `@${profile.username.replace(/^@/, '')}` : '@mender_user'
  );
  const [bio, setBio] = useState(profile?.bio || '');
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);

  // Локальный и облачный режимы: очередь медиа и форма входа Email+пароль при переходе в облако
  const [queuedMediaCount, setQueuedMediaCount] = useState(0);
  const [cloudLoginEmail, setCloudLoginEmail] = useState(privateData?.email || '');
  const [cloudLoginPassword, setCloudLoginPassword] = useState('');
  const [cloudLoginBusy, setCloudLoginBusy] = useState(false);
  const [cloudLoginError, setCloudLoginError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const refreshQueueCount = async () => {
      try {
        const items = await listVideoUploads(firebaseUser?.uid);
        if (active) setQueuedMediaCount(items.length);
      } catch {
        if (active) setQueuedMediaCount(0);
      }
    };
    void refreshQueueCount();
    const onQueueChange = () => void refreshQueueCount();
    window.addEventListener(VIDEO_UPLOAD_QUEUE_EVENT, onQueueChange);
    return () => {
      active = false;
      window.removeEventListener(VIDEO_UPLOAD_QUEUE_EVENT, onQueueChange);
    };
  }, [firebaseUser?.uid]);

  useEffect(() => {
    if (!cloudLoginEmail && privateData?.email && !privateData.email.endsWith('@mender.app')) {
      setCloudLoginEmail(privateData.email);
    }
  }, [privateData?.email, cloudLoginEmail]);

  // Password management: по умолчанию текущий пароль (5 попыток), после 5 попыток — проверка через 2FA PIN, код MND-XXXX-XXXX или Google
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [failedPasswordAttempts, setFailedPasswordAttempts] = useState(0);
  const [enteredSettingsRecoveryCode, setEnteredSettingsRecoveryCode] = useState('');
  const [enteredSettingsPin2FA, setEnteredSettingsPin2FA] = useState('');
  const [passwordSavedMessage, setPasswordSavedMessage] = useState<string | null>(null);
  const [passwordErrorMessage, setPasswordErrorMessage] = useState<string | null>(null);

  // 2FA PIN management (with current PIN verification)
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [pinSavedMessage, setPinSavedMessage] = useState<string | null>(null);
  const [pinErrorMessage, setPinErrorMessage] = useState<string | null>(null);
  const [twoFactorToggleBusy, setTwoFactorToggleBusy] = useState(false);
  const [qr6CodeBusy, setQr6CodeBusy] = useState(false);
  const [qr6CodeSavedMessage, setQr6CodeSavedMessage] = useState<string | null>(null);

  // Резервные коды восстановления MND-XXXX-XXXX
  const [recoveryCodesPwdInput, setRecoveryCodesPwdInput] = useState('');
  const [recoveryCodesPinInput, setRecoveryCodesPinInput] = useState('');
  const [recoveryCodesBusy, setRecoveryCodesBusy] = useState(false);
  const [recoveryCodesError, setRecoveryCodesError] = useState<string | null>(null);
  const [recoveryCodesSuccess, setRecoveryCodesSuccess] = useState<string | null>(null);

  // New Post / Video Composer inside Profile
  const [postContent, setPostContent] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isPublishing, setIsPublishing] = useState(false);
  const [commentInputs, setCommentInputs] = useState<Record<string, string>>({});

  // Editing own post / comment inside Profile
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [editingPostText, setEditingPostText] = useState('');
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentText, setEditingCommentText] = useState('');
  const [openCommentsPostIds, setOpenCommentsPostIds] = useState<Record<string, boolean>>({});

  // Папки в профиле
  const [selectedFolderId, setSelectedFolderId] = useState<string>('all');
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderError, setNewFolderError] = useState<string | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [showCreateFolderForm, setShowCreateFolderForm] = useState(false);
  const [allProfileFoldersModalOpen, setAllProfileFoldersModalOpen] = useState(false);
  const [contentPrivacyModalTarget, setContentPrivacyModalTarget] = useState<'highlights' | 'folders' | null>(null);
  const [privacySectionModal, setPrivacySectionModal] = useState<
    'notifications' | 'last_seen' | 'calls' | 'friends' | 'blacklist' | null
  >(null);
  const [profileSectionModal, setProfileSectionModal] = useState<
    'basic' | 'banner' | 'avatar' | 'relationship' | null
  >(null);
  const [appearanceSectionModal, setAppearanceSectionModal] = useState<'theme' | null>(null);
  const [reactionsSectionModal, setReactionsSectionModal] = useState<'selected' | 'catalog' | null>(
    null
  );
  const [buttonsSectionModal, setButtonsSectionModal] = useState<'desktop' | null>(null);
  const [securitySectionModal, setSecuritySectionModal] = useState<
    'password' | 'twofa' | 'recovery' | null
  >(null);
  const [sessionsSectionModal, setSessionsSectionModal] = useState<'sync' | 'devices' | null>(null);
  const [installSectionModal, setInstallSectionModal] = useState<'install' | 'history' | null>(
    null
  );
  const [newPostFolderId, setNewPostFolderId] = useState<string>('');
  const [folderPickerPostId, setFolderPickerPostId] = useState<string | null>(null);

  const toggleCommentsSection = (post: Post) => {
    const nextState = !openCommentsPostIds[post.postId];
    setOpenCommentsPostIds(prev => ({ ...prev, [post.postId]: nextState }));
    if (nextState && !postComments[post.postId]) {
      loadCommentsForPost(post.postId, post.visibility);
    }
  };

  // Modals
  const [showWallpaperModal, setShowWallpaperModal] = useState(false);
  const [createChatModalType, setCreateChatModalType] = useState<'direct' | 'channel' | null>(null);
  const [showDeleteAccountModal, setShowDeleteAccountModal] = useState(false);
  const [deleteConfirmWord, setDeleteConfirmWord] = useState('');
  const [deleteAccountPassword, setDeleteAccountPassword] = useState('');
  const [deleteAccountPin, setDeleteAccountPin] = useState('');
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [deleteAccountError, setDeleteAccountError] = useState<string | null>(null);

  const openDeleteAccountDialog = () => {
    setDeleteConfirmWord('');
    setDeleteAccountPassword('');
    setDeleteAccountPin('');
    setDeleteAccountError(null);
    setShowDeleteAccountModal(true);
  };

  const handleConfirmDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeleteAccountError(null);
    if (deleteConfirmWord.trim().toUpperCase() !== 'УДАЛИТЬ') {
      setDeleteAccountError('Введите слово УДАЛИТЬ для подтверждения.');
      return;
    }
    if (Boolean(privateData?.pinHash) && !deleteAccountPin.trim()) {
      setDeleteAccountError('Введите ваш 2FA PIN-код безопасности.');
      return;
    }
    if (Boolean(privateData?.passwordHash) && !deleteAccountPassword.trim()) {
      setDeleteAccountError('Введите текущий пароль от аккаунта для подтверждения удаления.');
      return;
    }
    setIsDeletingAccount(true);
    try {
      await deleteAccount({
        password: deleteAccountPassword.trim() || undefined,
        pin: deleteAccountPin.trim() || undefined,
      });
      setShowDeleteAccountModal(false);
    } catch (err: any) {
      setDeleteAccountError(err?.message || 'Ошибка при удалении аккаунта.');
    } finally {
      setIsDeletingAccount(false);
    }
  };

  const avatarInputRef = useRef<HTMLInputElement>(null);
  const bannerInputRef = useRef<HTMLInputElement>(null);
  const postFileInputRef = useRef<HTMLInputElement>(null);
  const customThemeFileInputRef = useRef<HTMLInputElement>(null);
  const [uploadingBanner, setUploadingBanner] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [profileEditMenu, setProfileEditMenu] = useState<
    'basic' | 'banner' | 'avatar' | 'relationship'
  >('basic');
  const [photoLightbox, setPhotoLightbox] = useState<{ url: string; title: string } | null>(null);
  const [selfConnectionsModalTab, setSelfConnectionsModalTab] = useState<'friends' | 'followers' | null>(null);
  const [relationshipMode, setRelationshipMode] = useState<'friends' | 'subscribers'>(() => {
    try {
      if (profile?.relationshipMode === 'subscribers') return 'subscribers';
      return localStorage.getItem('mender_relationship_mode') === 'subscribers'
        ? 'subscribers'
        : 'friends';
    } catch {
      return 'friends';
    }
  });

  useEffect(() => {
    if (profile?.relationshipMode) {
      setRelationshipMode(profile.relationshipMode);
    }
  }, [profile?.relationshipMode]);

  const handleBannerUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !profile) return;
    if (!file.type.startsWith('image/')) {
      setBannerError('Выберите файл изображения (JPG, PNG, WebP).');
      return;
    }
    setBannerError(null);
    setUploadingBanner(true);
    try {
      await updatePublicProfile({ bannerFile: file });
    } catch (err: any) {
      setBannerError(err?.message || 'Не удалось загрузить баннер.');
    } finally {
      setUploadingBanner(false);
    }
  };

  const handleRemoveBanner = async () => {
    if (!profile) return;
    setBannerError(null);
    setUploadingBanner(true);
    try {
      await updatePublicProfile({ bannerUrl: '' });
    } catch (err: any) {
      setBannerError(err?.message || 'Не удалось удалить баннер.');
    } finally {
      setUploadingBanner(false);
    }
  };

  const handleCustomThemeImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCustomThemeBgImage(reader.result);
        setThemeMode('custom');
      }
    };
    reader.readAsDataURL(file);
  };

  const myPosts = posts.filter(p => p.authorId === profile?.uid);
  const likedPosts = posts.filter(p => Boolean(postLikesByMe[p.postId]));
  const baseProfilePosts = profileTab === 'my_posts' ? myPosts : likedPosts;
  const activeFolder = myProfileFolders.find(f => f.folderId === selectedFolderId);

  useEffect(() => {
    if (
      selectedFolderId !== 'all' &&
      !myProfileFolders.some(f => f.folderId === selectedFolderId)
    ) {
      setSelectedFolderId('all');
    }
  }, [selectedFolderId, myProfileFolders]);

  const displayedProfilePosts =
    selectedFolderId === 'all' || !activeFolder
      ? baseProfilePosts
      : baseProfilePosts.filter(p => activeFolder.postIds?.includes(p.postId));

  const displayedProfilePostIdsKey = displayedProfilePosts.map(p => p.postId).join(',');

  useEffect(() => {
    if (section === 'profile') {
      displayedProfilePosts.forEach(p => {
        loadCommentsForPost(p.postId, p.visibility);
      });
    }
  }, [section, profileTab, displayedProfilePostIdsKey, loadCommentsForPost]);

  const [avatarUploadError, setAvatarUploadError] = useState<string | null>(null);

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !profile) return;
    setUploadingAvatar(true);
    setAvatarUploadError(null);
    try {
      await updatePublicProfile({ avatarFile: file });
    } catch (err: any) {
      setAvatarUploadError(
        err?.message || 'Не удалось загрузить аватарку. Попробуйте изображение меньшего размера.'
      );
    } finally {
      setUploadingAvatar(false);
      if (avatarInputRef.current) avatarInputRef.current.value = '';
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUsername = username.replace(/^@/, '').trim() || 'mender_user';
    await updatePublicProfile({
      displayName: displayName.trim() || profile?.displayName || 'Пользователь',
      username: cleanUsername,
      bio,
    });
    setUsername(`@${cleanUsername}`);
    setSavedSuccess(true);
    setTimeout(() => setSavedSuccess(false), 2500);
  };

  const isPasswordRecoveryMode = failedPasswordAttempts >= 5;

  const getPasswordStrengthScore = (pwd: string) => {
    let score = 0;
    if (pwd.length >= 8) score++;
    if (/[a-zA-Zа-яА-ЯёЁ]/.test(pwd)) score++;
    if (/\d/.test(pwd)) score++;
    if (/[^a-zA-Zа-яА-ЯёЁ0-9]/.test(pwd) || (/[a-zа-я]/.test(pwd) && /[A-ZА-Я]/.test(pwd))) {
      score++;
    }
    return score;
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordSavedMessage(null);
    setPasswordErrorMessage(null);

    const hasExistingPassword = Boolean(privateData?.passwordHash);

    if (hasExistingPassword && !isPasswordRecoveryMode) {
      if (!currentPassword) {
        setPasswordErrorMessage('Введите текущий пароль');
        return;
      }
      if (newPassword.length < 8) {
        setPasswordErrorMessage('Новый пароль должен содержать минимум 8 символов (буквы и цифры)');
        return;
      }
      try {
        await changeAccountPassword(newPassword, currentPassword, undefined, false);
        setCurrentPassword('');
        setNewPassword('');
        setConfirmNewPassword('');
        setFailedPasswordAttempts(0);
        setPasswordSavedMessage('Пароль аккаунта успешно изменён!');
        setTimeout(() => setPasswordSavedMessage(null), 4000);
      } catch (err: any) {
        if (err?.message === 'INVALID_CURRENT_PASSWORD') {
          const nextAttempts = failedPasswordAttempts + 1;
          setFailedPasswordAttempts(nextAttempts);
          setCurrentPassword('');
          if (nextAttempts >= 5) {
            setEnteredSettingsRecoveryCode('');
            setEnteredSettingsPin2FA('');
            setPasswordErrorMessage(
              'Использовано 5 из 5 попыток! Включена проверка владельца (2FA PIN, код MND-XXXX-XXXX или Google).'
            );
          } else {
            setPasswordErrorMessage(
              `Неверный текущий пароль! Осталось попыток: ${5 - nextAttempts} из 5.`
            );
          }
        } else {
          setPasswordErrorMessage(err?.message || 'Ошибка смены пароля');
        }
      }
      return;
    }

    // Защищённый режим после 5 неудачных попыток (или если пароль ещё не был установлен)
    if (newPassword.length < 8) {
      setPasswordErrorMessage('Слабый пароль! Новый пароль должен содержать минимум 8 символов (буквы и цифры)');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordErrorMessage('Новый пароль и подтверждение не совпадают!');
      return;
    }
    try {
      await changeAccountPassword(newPassword, undefined, confirmNewPassword, true, {
        pin2FA: enteredSettingsPin2FA || undefined,
        recoveryCode: enteredSettingsRecoveryCode.trim() || undefined,
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setEnteredSettingsRecoveryCode('');
      setEnteredSettingsPin2FA('');
      setFailedPasswordAttempts(0);
      setPasswordSavedMessage('Проверка пройдена! Новый надёжный пароль сохранён.');
      setTimeout(() => setPasswordSavedMessage(null), 4000);
    } catch (err: any) {
      setPasswordErrorMessage(err?.message || 'Ошибка смены пароля');
    }
  };

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinSavedMessage(null);
    setPinErrorMessage(null);
    if (newPin.length < 4) return;
    try {
      await setupOrChangePin(newPin, currentPin);
      setCurrentPin('');
      setNewPin('');
      setPinSavedMessage(
        '2FA PIN-код зашифрован (PBKDF2-SHA256, 100 000 итераций + salt) и активирован!'
      );
      setTimeout(() => setPinSavedMessage(null), 4000);
    } catch (err: any) {
      setPinErrorMessage(err?.message || 'Ошибка сохранения PIN-кода');
    }
  };

  const handleRegenerateRecoveryCodes = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryCodesError(null);
    setRecoveryCodesSuccess(null);
    if (privateData?.passwordHash && !recoveryCodesPwdInput.trim()) {
      setRecoveryCodesError('Введите текущий пароль для перевыпуска резервных кодов');
      return;
    }
    if (!privateData?.passwordHash && privateData?.pinHash && recoveryCodesPinInput.trim().length < 4) {
      setRecoveryCodesError('Введите текущий 2FA PIN-код для перевыпуска резервных кодов');
      return;
    }
    setRecoveryCodesBusy(true);
    try {
      await regenerateRecoveryCodes({
        currentPassword: recoveryCodesPwdInput.trim() || undefined,
        pin2FA: recoveryCodesPinInput.trim() || undefined,
      });
      setRecoveryCodesPwdInput('');
      setRecoveryCodesPinInput('');
      setRecoveryCodesSuccess(
        'Выпущено 5 новых одноразовых кодов MND-XXXX-XXXX. Старые коды аннулированы.'
      );
    } catch (err: any) {
      setRecoveryCodesError(err?.message || 'Не удалось перевыпустить резервные коды');
    } finally {
      setRecoveryCodesBusy(false);
    }
  };

  const handleDisablePin = async () => {
    setPinSavedMessage(null);
    setPinErrorMessage(null);
    try {
      await resetPinWithReauth(currentPin);
      setCurrentPin('');
      setNewPin('');
      setPinSavedMessage('Защита PIN-кодом отключена после проверки текущего PIN.');
    } catch (err: any) {
      setPinErrorMessage(err?.message || 'Для отключения введите верный текущий PIN-код');
    }
  };

  const handleLockWithPinClick = () => {
    if (privateData?.pinHash) {
      lockSessionWithPin();
    } else {
      setSection('settings');
      setPinErrorMessage(
        'Сначала задайте облачный PIN-код (минимум 4 цифры, без 1234/0000), чтобы блокировать экран.'
      );
    }
  };

  const handlePostFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
  };

  const handleCreateFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newFolderName.trim();
    if (!clean || creatingFolder) return;
    setCreatingFolder(true);
    setNewFolderError(null);
    try {
      const createdId = await createProfileFolder(clean);
      setNewFolderName('');
      setShowCreateFolderForm(false);
      setSelectedFolderId(createdId);
    } catch (err: any) {
      setNewFolderError(err?.message || 'Не удалось создать папку');
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleCreatePostInProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!postContent.trim() && !selectedFile) || isPublishing) return;
    setIsPublishing(true);
    try {
      await createPost({
        content: postContent.trim(),
        visibility: 'public',
        mediaFile: selectedFile,
        folderId: newPostFolderId || (selectedFolderId !== 'all' ? selectedFolderId : null),
      });
      setPostContent('');
      setSelectedFile(null);
      setPreviewUrl(null);
      setProfileTab('my_posts');
    } finally {
      setIsPublishing(false);
    }
  };

  const handleSavePostEdit = async (postId: string) => {
    if (!editingPostText.trim()) return;
    await editPost(postId, editingPostText.trim());
    setEditingPostId(null);
    setEditingPostText('');
  };

  const handleAddComment = async (post: Post, e: React.FormEvent) => {
    e.preventDefault();
    const text = commentInputs[post.postId];
    if (!text || !text.trim()) return;
    setCommentInputs(prev => ({ ...prev, [post.postId]: '' }));
    await addCommentToPost(post, text);
  };

  const handleSaveCommentEdit = async (post: Post, comment: PostComment) => {
    if (!editingCommentText.trim()) return;
    await editComment(post, comment, editingCommentText.trim());
    setEditingCommentId(null);
    setEditingCommentText('');
  };

  const formatTime = (ts?: any) => {
    if (!ts) return '';
    try {
      const date = ts.seconds ? new Date(ts.seconds * 1000) : new Date(ts);
      return date.toLocaleString('ru-RU', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  };

  const hasPin = Boolean(privateData?.pinHash);
  const isLoginCodeEnabled = Boolean(hasPin && privateData?.twoFactorEnabled !== false);
  const contactSubtitle =
    privateData?.phone || privateData?.email || `@${profile?.username || 'mender_user'}`;

  const activeDesktopSettingsTab = settingsSubTab === 'menu' ? 'profile' : settingsSubTab;

  return (
    <div
      {...pullHandlers}
      className="flex-1 bg-[#EDEEF0] overflow-y-auto p-3 sm:p-6 text-[#19191A] select-none transition-colors duration-300"
    >
      <div className={section === 'settings' ? 'max-w-5xl mx-auto' : 'max-w-[700px] mx-auto'}>
        <PullToRefreshBanner
          pullDistance={pullDistance}
          isPullRefreshing={isPullRefreshing}
          pullJustUpdated={pullJustUpdated}
        />
        <input
          ref={avatarInputRef}
          type="file"
          accept="image/*"
          onChange={handleAvatarUpload}
          className="hidden"
        />
        <input
          ref={bannerInputRef}
          type="file"
          accept="image/*"
          onChange={handleBannerUpload}
          className="hidden"
        />

        {/* =====================================================================
            ЭКРАН 1: ГЛАВНЫЙ СПИСОК В ПРОФИЛЕ (section === 'menu')
            Кнопки по списку:
            1) Профиль (выкладывать свои посты, видео и смотреть залайканные)
            2) Настройки (настройки профиля, пин-код и т.д.)
            3) Заблокировать пин-кодом
            4) Выйти с аккаунта
        ===================================================================== */}
        {section === 'menu' && (
          <div className="space-y-4">
            <h1 className="text-lg font-bold text-[#19191A]">
              Моя страница
            </h1>

            {/* Карточка пользователя */}
            <div className="bg-white border border-[#E1E3E6] rounded-xl p-5 flex flex-col sm:flex-row items-center gap-4 shadow-xs">
              <div
                onClick={() => avatarInputRef.current?.click()}
                className="relative w-20 h-20 rounded-full bg-[#EDEFEF] overflow-hidden shrink-0 cursor-pointer group"
                title="Нажмите, чтобы сменить фото профиля"
              >
                {profile?.avatarUrl && (
                  <img
                    src={profile.avatarUrl}
                    alt={profile.displayName}
                    className="w-full h-full object-cover"
                  />
                )}
                <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white transition-opacity">
                  {uploadingAvatar ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <Camera className="w-5 h-5" />
                  )}
                </div>
              </div>

              <div className="flex-1 text-center sm:text-left">
                <div className="text-lg font-bold text-[#19191A]">
                  {profile?.displayName || 'Пользователь'}
                </div>
                <div className="text-xs text-[#818C99] mt-0.5">{contactSubtitle}</div>
                {profile?.bio && (
                  <p className="text-xs text-[#19191A] mt-1.5">{profile.bio}</p>
                )}

                <div className="flex items-center justify-center sm:justify-start gap-3 mt-3">
                  <button
                    type="button"
                    onClick={() => {
                      setProfileTab('my_posts');
                      setSection('profile');
                    }}
                    className="px-3 py-1 rounded-lg bg-[#EDEFEF] hover:bg-[#E5E7E8] text-xs text-[#2C3138] font-medium cursor-pointer"
                  >
                    Мои записи: <span className="font-bold text-[#0077FF]">{myPosts.length}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileTab('liked_posts');
                      setSection('profile');
                    }}
                    className="px-3 py-1 rounded-lg bg-[#EDEFEF] hover:bg-[#E5E7E8] text-xs text-[#2C3138] font-medium cursor-pointer"
                  >
                    Понравилось ❤️: <span className="font-bold text-[#E64646]">{likedPosts.length + likedVideos.length}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* КНОПКИ ПО СПИСКУ В ПРОФИЛЕ */}
            <div className="bg-white border border-[#E1E3E6] rounded-xl p-4 space-y-3 shadow-xs">
              <div className="text-xs font-semibold text-[#818C99]">МЕНЮ</div>

              <div className="v7-btn-list">
                <button
                  type="button"
                  onClick={() => {
                    setProfileTab('my_posts');
                    setSection('profile');
                  }}
                  className="v7-btn"
                >
                  <User className="w-4 h-4 shrink-0" />
                  <span>Перейти к записям профиля</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSection('settings')}
                  className="v7-btn-secondary"
                >
                  <Settings className="w-4 h-4 shrink-0 text-[#0077FF]" />
                  <span>Настройки профиля, пароль и устройства</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowInstallGuideModal(true)}
                  className="v7-btn-secondary border-[#0077FF]/30 bg-[#F4F8FF]"
                >
                  <Download className="w-4 h-4 shrink-0 text-[#0077FF]" />
                  <span>Установить приложение на ПК / Телефон (Создать ярлык)</span>
                </button>

                <button
                  type="button"
                  onClick={handleLockWithPinClick}
                  className="v7-btn-secondary"
                >
                  <Lock className="w-4 h-4 shrink-0 text-amber-500" />
                  <span>Заблокировать PIN-кодом</span>
                </button>

                <button
                  type="button"
                  onClick={logout}
                  className="v7-btn-danger"
                >
                  <LogOut className="w-4 h-4 shrink-0" />
                  <span>Выйти из аккаунта</span>
                </button>

                <button
                  type="button"
                  onClick={openDeleteAccountDialog}
                  className="v7-btn-secondary border-[#FFCCCC] text-[#E64646] hover:bg-[#FFEAEA]"
                >
                  <Trash2 className="w-4 h-4 shrink-0 text-[#E64646]" />
                  <span>Удалить аккаунт навсегда</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* =====================================================================
            ЭКРАН 2: МОЯ СТРАНИЦА — ПРОФИЛЬ, ПАПКИ, МОИ ЗАПИСИ И ПОНРАВИВШИЕСЯ (section === 'profile')
        ===================================================================== */}
        {section === 'profile' && (
          <div className="space-y-4">
            {/* Шапка страницы в стиле ВК с баннером и открытием фото */}
            <div className="bg-white border border-[#E1E3E6] rounded-xl overflow-hidden shadow-xs">
              {profile?.bannerUrl ? (
                <div
                  onClick={() =>
                    setPhotoLightbox({
                      url: profile.bannerUrl!,
                      title: `Баннер профиля · ${profile.displayName}`,
                    })
                  }
                  className="relative h-32 sm:h-40 w-full bg-[#DCE5F2] cursor-zoom-in group overflow-hidden"
                  title="Нажмите, чтобы открыть баннер полностью"
                >
                  <img
                    src={profile.bannerUrl}
                    alt="Баннер профиля"
                    className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                  />
                  <button
                    type="button"
                    onClick={e => {
                      e.stopPropagation();
                      bannerInputRef.current?.click();
                    }}
                    className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded-lg bg-black/55 hover:bg-black/75 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer backdrop-blur-xs"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>Сменить баннер</span>
                  </button>
                </div>
              ) : null}

              <div className="p-5 space-y-4">
              <div className="flex flex-col sm:flex-row items-center sm:items-start justify-between gap-4">
                <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4 min-w-0">
                  <div className={`relative shrink-0 ${profile?.bannerUrl ? '-mt-12 sm:-mt-12' : ''}`}>
                    <div
                      onClick={() => {
                        if (profile?.avatarUrl) {
                          setPhotoLightbox({
                            url: profile.avatarUrl,
                            title: `${profile.displayName} (@${profile.username})`,
                          });
                        } else {
                          avatarInputRef.current?.click();
                        }
                      }}
                      className={`w-20 h-20 rounded-full bg-[#EDEFEF] overflow-hidden cursor-zoom-in ${
                        profile?.bannerUrl
                          ? 'ring-4 ring-white border border-[#E1E3E6]'
                          : 'border border-[#E1E3E6]'
                      }`}
                      title={
                        profile?.avatarUrl
                          ? 'Нажмите, чтобы открыть фото полностью'
                          : 'Нажмите, чтобы загрузить фото профиля'
                      }
                    >
                      {profile?.avatarUrl && (
                        <img
                          src={profile.avatarUrl}
                          alt={profile?.displayName}
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => avatarInputRef.current?.click()}
                      className="absolute bottom-0 right-0 w-7 h-7 rounded-full bg-[#0077FF] hover:bg-[#0066EA] text-white flex items-center justify-center ring-2 ring-white cursor-pointer shadow-xs"
                      title="Сменить фото профиля"
                    >
                      {uploadingAvatar ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Camera className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>

                  <div className="text-center sm:text-left min-w-0">
                    <div className="flex items-center justify-center sm:justify-start gap-2">
                      <h1 className="text-lg font-bold text-[#19191A] truncate">
                        {profile?.displayName || 'Пользователь'}
                      </h1>
                      <MenderPlusBadge
                        active={menderPlus.isActive}
                        badgeStyle={menderPlus.badgeStyle}
                        user={{ ...profile, menderPlusShowBadge: menderPlus.showBadge }}
                        size="md"
                      />
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#E8F9E8] text-[#2E7D32] text-[10px] font-semibold">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#4BB34B]" />
                        в сети
                      </span>
                    </div>
                    <div className="text-xs text-[#818C99] mt-0.5 truncate">
                      {contactSubtitle}
                    </div>
                    {profile?.bio && (
                      <p className="text-xs text-[#19191A] mt-1.5 leading-relaxed break-words">
                        {profile.bio}
                      </p>
                    )}

                    {/* Счётчики профиля */}
                    <div className="flex flex-wrap items-center justify-center sm:justify-start gap-4 mt-3 pt-2 border-t border-[#F2F3F5] text-xs">
                      <button
                        type="button"
                        onClick={() => setSelfConnectionsModalTab('friends')}
                        className="flex items-center gap-1 text-[#818C99] hover:text-[#0077FF] cursor-pointer"
                      >
                        <span className="font-bold text-[#19191A]">{friendsUids.length}</span>
                        <span>друзей</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelfConnectionsModalTab('followers')}
                        className="flex items-center gap-1 text-[#818C99] hover:text-[#0077FF] cursor-pointer"
                      >
                        <span className="font-bold text-[#19191A]">{incomingFollowers.length}</span>
                        <span>подписчиков</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setProfileTab('my_posts')}
                        className="flex items-center gap-1 text-[#818C99] hover:text-[#0077FF] cursor-pointer"
                      >
                        <span className="font-bold text-[#19191A]">{myPosts.length}</span>
                        <span>записей</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setProfileTab('liked_posts')}
                        className="flex items-center gap-1 text-[#818C99] hover:text-[#E64646] cursor-pointer"
                      >
                        <span className="font-bold text-[#19191A]">{likedPosts.length + likedVideos.length}</span>
                        <span>понравилось</span>
                      </button>
                      <span className="flex items-center gap-1 text-[#818C99]">
                        <span className="font-bold text-[#19191A]">{myProfileFolders.length}</span>
                        <span>папок</span>
                      </span>
                    </div>
                  </div>
                </div>

                {/* Кнопки действий в шапке профиля */}
                <div className="flex flex-wrap sm:flex-col gap-1.5 shrink-0 w-full sm:w-auto justify-center">
                  <button
                    type="button"
                    onClick={() => {
                      setSection('settings');
                      setSettingsSubTab('profile');
                    }}
                    className="px-3.5 py-2 rounded-[8px] bg-[#0077FF] hover:bg-[#0066EA] text-xs font-semibold text-white flex items-center justify-center gap-1.5 cursor-pointer transition-colors shadow-2xs"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Редактировать</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSection('settings');
                      setSettingsSubTab('menu');
                    }}
                    className="px-3.5 py-2 rounded-[8px] bg-[#EDEFEF] hover:bg-[#E2E5E8] text-xs font-semibold text-[#2C3138] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Settings className="w-3.5 h-3.5 text-[#0077FF]" />
                    <span>Все настройки</span>
                  </button>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleLockWithPinClick}
                      className="flex-1 px-3 py-1.5 rounded-[8px] bg-[#F2F3F5] hover:bg-[#E5E7E8] text-xs font-medium text-[#2C3138] flex items-center justify-center gap-1 cursor-pointer transition-colors"
                      title="Заблокировать экран PIN-кодом"
                    >
                      <Lock className="w-3.5 h-3.5 text-amber-500" />
                      <span>PIN</span>
                    </button>
                    <button
                      type="button"
                      onClick={logout}
                      className="flex-1 px-3 py-1.5 rounded-[8px] bg-[#FFEAEA] hover:bg-[#FFD6D6] text-xs font-medium text-[#E64646] flex items-center justify-center gap-1 cursor-pointer transition-colors"
                      title="Выйти из аккаунта"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Выйти</span>
                    </button>
                  </div>
                </div>
              </div>
              </div>
            </div>

            {/* Актуальное (Highlights) личного профиля */}
            {profile?.uid && (
              <div className="bg-white border border-[#E1E3E6] rounded-xl p-4 shadow-xs">
                <HighlightsStrip
                  ownerType="user"
                  ownerId={profile.uid}
                  ownerName={profile.displayName}
                  canEdit={true}
                  privacyLabel={getContentPrivacyLabel(profile.privacyHighlights)}
                  onOpenPrivacy={() => {
                    setSection('settings');
                    setSettingsSubTab('privacy');
                  }}
                />
              </div>
            )}

            {/* Блок «Что у вас нового?» (текст + выбор папки + до 9 фото/видео: Карусель или Сетка) */}
            <WhatsNewComposer
              defaultFolderId={selectedFolderId !== 'all' ? selectedFolderId : ''}
              onPublished={() => setProfileTab('my_posts')}
            />

            {/* ПАПКИ В ПРОФИЛЕ (переработанный раздел) */}
            <div className="bg-white border border-[#E1E3E6] rounded-2xl p-4 space-y-3 shadow-xs">
              <div className="flex items-start sm:items-center justify-between gap-2.5 flex-wrap">
                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                  <div className="w-8 h-8 rounded-xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center shrink-0">
                    <Folder className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-bold text-[#19191A]">
                        Папки публикаций
                      </span>
                      <span className="px-1.5 py-0.5 rounded-md bg-[#F0F2F5] text-[10px] font-bold text-[#656565] tabular-nums">
                        {myProfileFolders.length}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSection('settings');
                        setSettingsSubTab('privacy');
                      }}
                      className="inline-flex items-center gap-1 text-[11px] text-[#818C99] hover:text-[#0077FF] cursor-pointer transition-colors"
                      title="Настроить, кто видит ваши папки"
                    >
                      <Shield className="w-3 h-3 text-[#0077FF]" />
                      <span>Видят: {getContentPrivacyLabel(profile?.privacyFolders)}</span>
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setAllProfileFoldersModalOpen(true)}
                    className="px-2.5 py-1.5 rounded-xl bg-[#F0F2F5] hover:bg-[#EDEFEF] text-[#19191A] text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <span>Подробнее</span>
                    <ChevronRight className="w-3.5 h-3.5 text-[#0077FF]" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowCreateFolderForm(!showCreateFolderForm);
                      setNewFolderError(null);
                    }}
                    className="px-2.5 py-1.5 rounded-xl bg-[#EBF3FF] hover:bg-[#DCEBFF] text-[#0077FF] text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    <span>Создать</span>
                  </button>
                </div>
              </div>

              {showCreateFolderForm && (
                <form
                  onSubmit={handleCreateFolderSubmit}
                  className="space-y-2 bg-[#F7F8FA] p-2.5 rounded-xl border border-[#E1E3E6]"
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={newFolderName}
                      onChange={e => {
                        setNewFolderName(e.target.value);
                        if (newFolderError) setNewFolderError(null);
                      }}
                      placeholder="Название папки (например: Видео, Фото, Важное)..."
                      className="v7-input text-xs py-2"
                      autoFocus
                      required
                    />
                    <button
                      type="submit"
                      disabled={creatingFolder}
                      className="px-3.5 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer shrink-0"
                    >
                      {creatingFolder ? 'Создаём...' : 'Создать'}
                    </button>
                  </div>
                  {newFolderError && (
                    <div className="text-[11px] font-medium text-[#E64646]">{newFolderError}</div>
                  )}
                </form>
              )}

              {myProfileFolders.length === 0 ? (
                <div className="p-3.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#19191A]">
                      Разложите публикации по темам
                    </div>
                    <div className="text-[11px] text-[#818C99] mt-0.5">
                      Создайте папки, чтобы гостям и вам было проще находить записи. Сейчас показано: Все записи ({baseProfilePosts.length}).
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setSelectedFolderId('all')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                        selectedFolderId === 'all'
                          ? 'bg-[#0077FF] text-white'
                          : 'bg-white border border-[#E1E3E6] text-[#19191A]'
                      }`}
                    >
                      Все ({baseProfilePosts.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowCreateFolderForm(true)}
                      className="px-3 py-1.5 rounded-xl bg-[#EBF3FF] hover:bg-[#DCEBFF] text-[#0077FF] text-xs font-semibold cursor-pointer transition-colors"
                    >
                      + Папка
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedFolderId('all')}
                    className={`px-3 py-2.5 rounded-xl border text-left flex items-center justify-between gap-2 cursor-pointer transition-all ${
                      selectedFolderId === 'all'
                        ? 'bg-[#0077FF] border-[#0077FF] text-white shadow-xs'
                        : 'bg-[#F7F8FA] border-[#E1E3E6] text-[#19191A] hover:border-[#0077FF]/45'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Folder className="w-4 h-4 shrink-0" />
                      <span className="text-xs font-semibold truncate">Все записи</span>
                    </div>
                    <span
                      className={`text-[11px] font-bold tabular-nums shrink-0 ${
                        selectedFolderId === 'all' ? 'text-white/85' : 'text-[#818C99]'
                      }`}
                    >
                      {baseProfilePosts.length}
                    </span>
                  </button>

                  {myProfileFolders.slice(0, 5).map(folder => {
                    const count = baseProfilePosts.filter(p =>
                      folder.postIds?.includes(p.postId)
                    ).length;
                    const isActive = selectedFolderId === folder.folderId;
                    return (
                      <div
                        key={folder.folderId}
                        className={`rounded-xl border flex items-center gap-0.5 transition-all overflow-hidden ${
                          isActive
                            ? 'bg-[#0077FF] border-[#0077FF] text-white shadow-xs'
                            : 'bg-[#F7F8FA] border-[#E1E3E6] text-[#19191A] hover:border-[#0077FF]/45'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedFolderId(folder.folderId)}
                          className="flex-1 min-w-0 px-3 py-2.5 flex items-center justify-between gap-1.5 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Folder
                              className={`w-3.5 h-3.5 shrink-0 ${
                                isActive ? 'text-white' : 'text-[#0077FF]'
                              }`}
                            />
                            <span className="text-xs font-semibold truncate">{folder.name}</span>
                          </div>
                          <span
                            className={`text-[11px] font-bold tabular-nums shrink-0 ${
                              isActive ? 'text-white/85' : 'text-[#818C99]'
                            }`}
                          >
                            {count}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (selectedFolderId === folder.folderId) {
                              setSelectedFolderId('all');
                            }
                            deleteProfileFolder(folder.folderId);
                          }}
                          className={`pr-2 pl-1 py-2.5 cursor-pointer shrink-0 ${
                            isActive
                              ? 'text-white/75 hover:text-white'
                              : 'text-[#818C99] hover:text-[#E64646]'
                          }`}
                          title={`Удалить папку «${folder.name}»`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}

                  {myProfileFolders.length > 5 && (
                    <button
                      type="button"
                      onClick={() => setAllProfileFoldersModalOpen(true)}
                      className="px-3 py-2.5 rounded-xl border border-dashed border-[#0077FF]/45 bg-[#EBF3FF] hover:bg-[#DCEBFF] text-[#0077FF] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Search className="w-3.5 h-3.5" />
                      <span>Ещё {myProfileFolders.length - 5}</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Переключатель стены в стиле ВК: Мои записи | Понравилось */}
            <div className="flex bg-white p-1 rounded-xl border border-[#E1E3E6] shadow-xs">
              <button
                type="button"
                onClick={() => setProfileTab('my_posts')}
                className={`flex-1 py-2 text-xs font-semibold rounded-[8px] transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                  profileTab === 'my_posts'
                    ? 'bg-[#E5EBF1] text-[#0077FF]'
                    : 'text-[#818C99] hover:text-[#19191A]'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>Мои записи ({myPosts.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setProfileTab('liked_posts')}
                className={`flex-1 py-2 text-xs font-semibold rounded-[8px] transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                  profileTab === 'liked_posts'
                    ? 'bg-[#FFEAEA] text-[#E64646]'
                    : 'text-[#818C99] hover:text-[#19191A]'
                }`}
              >
                <Heart className="w-3.5 h-3.5 fill-current" />
                <span>Понравилось ({likedPosts.length + likedVideos.length})</span>
              </button>
            </div>

            {profileTab === 'liked_posts' && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setLikedKindTab('all')}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer transition-colors ${
                    likedKindTab === 'all'
                      ? 'bg-[#0077FF] text-white'
                      : 'bg-white border border-[#E1E3E6] text-[#656565] hover:text-[#19191A]'
                  }`}
                >
                  Все ({likedPosts.length + likedVideos.length})
                </button>
                <button
                  type="button"
                  onClick={() => setLikedKindTab('posts')}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer transition-colors ${
                    likedKindTab === 'posts'
                      ? 'bg-[#0077FF] text-white'
                      : 'bg-white border border-[#E1E3E6] text-[#656565] hover:text-[#19191A]'
                  }`}
                >
                  Публикации ({likedPosts.length})
                </button>
                <button
                  type="button"
                  onClick={() => setLikedKindTab('videos')}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer transition-colors flex items-center gap-1 ${
                    likedKindTab === 'videos'
                      ? 'bg-[#0077FF] text-white'
                      : 'bg-white border border-[#E1E3E6] text-[#656565] hover:text-[#19191A]'
                  }`}
                >
                  <Clapperboard className="w-3.5 h-3.5" />
                  <span>Видео и рилсы ({likedVideos.length})</span>
                </button>
              </div>
            )}

            {/* Понравившиеся видео и рилсы */}
            {profileTab === 'liked_posts' && likedKindTab !== 'posts' && (
              <div className="space-y-2.5">
                {likedVideos.length > 0 ? (
                  <>
                    <div className="flex items-center justify-between px-0.5">
                      <span className="text-xs font-bold text-[#19191A] flex items-center gap-1.5">
                        <Film className="w-3.5 h-3.5 text-[#0077FF]" />
                        <span>Понравившиеся видео и рилсы ({likedVideos.length})</span>
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {likedVideos.map(video => {
                        const reel = isReelVideo(video);
                        return (
                          <button
                            key={video.videoId}
                            type="button"
                            onClick={() => {
                              setActiveTab('video');
                              if (reel) {
                                openReels(video.videoId);
                              } else {
                                openVideoPlayer(video.videoId);
                              }
                            }}
                            className="group bg-white border border-[#E1E3E6] hover:border-[#0077FF]/40 rounded-xl overflow-hidden text-left shadow-xs transition-all cursor-pointer flex flex-col"
                          >
                            <div className="relative aspect-video bg-[#14171A] overflow-hidden">
                              {video.thumbnailUrl ? (
                                <img
                                  src={video.thumbnailUrl}
                                  alt={video.title}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-white/40">
                                  <Film className="w-7 h-7" />
                                </div>
                              )}
                              <div className="absolute inset-0 bg-black/15 group-hover:bg-black/25 transition-colors flex items-center justify-center">
                                <div className="w-9 h-9 rounded-full bg-black/60 text-white flex items-center justify-center">
                                  <Play className="w-4 h-4 fill-current ml-0.5" />
                                </div>
                              </div>
                              {reel && (
                                <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/70 text-white text-[10px] font-bold flex items-center gap-1">
                                  <Clapperboard className="w-3 h-3" />
                                  <span>Рилс</span>
                                </span>
                              )}
                            </div>
                            <div className="p-3 space-y-1 flex-1 flex flex-col justify-between">
                              <h4 className="text-xs font-bold text-[#19191A] line-clamp-2 group-hover:text-[#0077FF] transition-colors">
                                {video.title}
                              </h4>
                              <div className="flex items-center justify-between gap-2 text-[11px] text-[#818C99] pt-1">
                                <span className="truncate">{video.authorName}</span>
                                <span className="shrink-0 flex items-center gap-2 tabular-nums">
                                  <span className="flex items-center gap-0.5">
                                    <Eye className="w-3 h-3" />
                                    {video.viewsCount || 0}
                                  </span>
                                  <span className="flex items-center gap-0.5 text-[#E64646]">
                                    <Heart className="w-3 h-3 fill-current" />
                                    {video.likesCount || 0}
                                  </span>
                                </span>
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </>
                ) : likedKindTab === 'videos' ? (
                  <div className="bg-white border border-[#E1E3E6] rounded-xl p-6 text-center text-xs text-[#818C99] shadow-xs">
                    Вы пока не отметили «Нравится» ни на одном видео или рилсе.
                  </div>
                ) : null}
              </div>
            )}

            {/* Список публикаций на стене */}
            {(profileTab !== 'liked_posts' || likedKindTab !== 'videos') && (
            <div className="space-y-3">
              {displayedProfilePosts.length === 0 ? (
                profileTab === 'liked_posts' && likedKindTab === 'all' && likedVideos.length > 0 ? null : (
                <div className="bg-white border border-[#E1E3E6] rounded-xl p-6 text-center text-xs text-[#818C99] shadow-xs">
                  {selectedFolderId !== 'all'
                    ? 'В выбранной папке пока нет записей. Нажмите «В папку» на любой записи, чтобы добавить её сюда.'
                    : profileTab === 'my_posts'
                    ? 'На стене пока нет ни одной записи. Опубликуйте первую запись выше!'
                    : likedKindTab === 'posts'
                    ? 'Вы пока не отметили «Нравится» ни на одной записи.'
                    : 'Вы пока не отметили «Нравится» ни на одной записи, видео или рилсе.'}
                </div>
                )
              ) : (
                displayedProfilePosts.map((post: Post) => {
                  const isAuthor = Boolean(profile?.uid && post.authorId === profile.uid);
                  const isLiked = Boolean(postLikesByMe[post.postId]);
                  const comments = postComments[post.postId] || [];

                  return (
                    <div
                      key={post.postId}
                      className="bg-white border border-[#E1E3E6] rounded-xl p-4 space-y-3 shadow-xs"
                    >
                      <div className="flex items-center justify-between">
                        <div
                          onClick={() => openUserProfile(post.authorId)}
                          className="flex items-center gap-3 cursor-pointer group"
                          title="Открыть страницу автора"
                        >
                          <img
                            src={post.authorAvatar}
                            alt={post.authorName}
                            className="w-10 h-10 rounded-full object-cover bg-[#EDEFEF] border border-[#E1E3E6]"
                          />
                          <div>
                            <h4 className="text-[13.5px] font-semibold text-[#2A5885] group-hover:underline">
                              {post.authorName}
                            </h4>
                            <p className="text-xs text-[#818C99]">
                              @{post.authorUsername} · {formatTime(post.createdAt)}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1">
                          {/* Кнопка распределения поста по папкам профиля */}
                          <button
                            type="button"
                            onClick={() =>
                              setFolderPickerPostId(
                                folderPickerPostId === post.postId ? null : post.postId
                              )
                            }
                            className="px-2.5 py-1.5 rounded-lg bg-[#F0F2F5] hover:bg-[#EDEFEF] text-xs font-medium text-[#2C3138] flex items-center gap-1 cursor-pointer transition-colors"
                            title="Добавить или убрать из папки профиля"
                          >
                            <Folder className="w-3.5 h-3.5 text-[#0077FF]" />
                            <span>В папку</span>
                          </button>

                          {/* Удалить и редактировать можно ТОЛЬКО свои публикации */}
                          {isAuthor && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingPostId(post.postId);
                                  setEditingPostText(post.content);
                                }}
                                className="p-2 rounded-lg text-[#818C99] hover:text-[#0077FF] hover:bg-[#EDEFEF] cursor-pointer"
                                title="Редактировать свою запись"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => deletePost(post.postId)}
                                className="p-2 rounded-lg text-[#818C99] hover:text-[#E64646] hover:bg-[#FFEAEA] cursor-pointer"
                                title="Удалить свою запись"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Выбор папок для текущего поста */}
                      {folderPickerPostId === post.postId && (
                        <div className="bg-[#F7F8FA] border border-[#E1E3E6] rounded-xl p-3 space-y-2">
                          <div className="text-xs font-semibold text-[#19191A]">
                            Выберите папки для этой записи:
                          </div>
                          {myProfileFolders.length === 0 ? (
                            <p className="text-xs text-[#818C99]">
                              У вас ещё нет папок. Нажмите «Создать» в блоке «Папки публикаций» выше!
                            </p>
                          ) : (
                            <div className="flex flex-wrap gap-2">
                              {myProfileFolders.map(folder => {
                                const inFolder = folder.postIds?.includes(post.postId);
                                return (
                                  <button
                                    key={folder.folderId}
                                    type="button"
                                    onClick={() => togglePostInFolder(folder.folderId, post.postId)}
                                    className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer border ${
                                      inFolder
                                        ? 'bg-[#EBF3FF] border-[#0077FF]/40 text-[#0077FF]'
                                        : 'bg-white border-[#E1E3E6] text-[#656565] hover:text-[#19191A]'
                                    }`}
                                  >
                                    {inFolder ? (
                                      <Check className="w-3.5 h-3.5 text-[#0077FF]" />
                                    ) : (
                                      <Folder className="w-3.5 h-3.5 text-[#818C99]" />
                                    )}
                                    <span>{folder.name}</span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}

                      {editingPostId === post.postId ? (
                        <div className="space-y-2 bg-[#F7F8FA] p-3 rounded-xl border border-[#E1E3E6]">
                          <textarea
                            value={editingPostText}
                            onChange={e => setEditingPostText(e.target.value)}
                            rows={3}
                            className="v7-input text-xs resize-none"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingPostId(null)}
                              className="px-3 py-1.5 rounded-lg bg-[#EDEFEF] text-xs text-[#656565] cursor-pointer"
                            >
                              Отмена
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSavePostEdit(post.postId)}
                              className="px-3 py-1.5 rounded-lg bg-[#0077FF] text-xs font-semibold text-white cursor-pointer"
                            >
                              Сохранить
                            </button>
                          </div>
                        </div>
                      ) : (
                        post.content && (
                          <p className="text-[14px] text-[#19191A] leading-relaxed whitespace-pre-wrap break-words">
                            {post.content}
                          </p>
                        )
                      )}

                      <PostMediaViewer post={post} />

                      {/* Кнопки Лайк и Комментарии в стиле ВК */}
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => toggleLikePost(post)}
                          className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                            isLiked
                              ? 'bg-[#FFEAEA] text-[#E64646]'
                              : 'bg-[#F0F2F5] text-[#656565] hover:bg-[#E5E7EB]'
                          }`}
                        >
                          <Heart className={`w-4 h-4 ${isLiked ? 'fill-current' : ''}`} />
                          <span>{post.likesCount}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => toggleCommentsSection(post)}
                          className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                            openCommentsPostIds[post.postId]
                              ? 'bg-[#E5EBF1] text-[#0077FF]'
                              : 'bg-[#F0F2F5] text-[#656565] hover:bg-[#E5E7EB]'
                          }`}
                        >
                          <MessageSquare className="w-4 h-4" />
                          <span>{post.commentsCount}</span>
                        </button>
                      </div>

                      {/* Выпадающий блок комментариев */}
                      {Boolean(openCommentsPostIds[post.postId]) && (
                        <div className="space-y-2.5 pt-2 border-t border-[#F2F3F5]">
                          {comments.length > 0 ? (
                            <div className="space-y-2">
                              {comments.map((comment: PostComment) => {
                                const isMyComment = Boolean(
                                  profile?.uid && comment.authorId === profile.uid
                                );
                                const commentLiked = Boolean(commentLikesByMe[comment.commentId]);
                                const commentLikes = commentLikesCount[comment.commentId] || 0;

                                return (
                                  <div
                                    key={comment.commentId}
                                    className="flex items-start gap-2.5 text-xs"
                                  >
                                    <img
                                      src={comment.authorAvatar}
                                      alt={comment.authorName}
                                      className="w-7 h-7 rounded-full object-cover shrink-0 mt-0.5 border border-[#E1E3E6]"
                                    />
                                    <div className="flex-1 bg-[#F5F6F8] rounded-xl p-2.5">
                                      <div className="flex items-center justify-between mb-0.5">
                                        <span className="font-semibold text-[#2A5885]">
                                          {comment.authorName}
                                        </span>
                                        <span className="text-[10px] text-[#818C99]">
                                          {formatTime(comment.createdAt)}
                                        </span>
                                      </div>

                                      {editingCommentId === comment.commentId ? (
                                        <div className="space-y-2 mt-1">
                                          <input
                                            type="text"
                                            value={editingCommentText}
                                            onChange={e => setEditingCommentText(e.target.value)}
                                            className="v7-input text-xs py-1.5"
                                          />
                                          <div className="flex justify-end gap-1.5">
                                            <button
                                              type="button"
                                              onClick={() => setEditingCommentId(null)}
                                              className="px-2.5 py-1 rounded-md bg-[#EDEFEF] text-[11px] text-[#656565] cursor-pointer"
                                            >
                                              Отмена
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => handleSaveCommentEdit(post, comment)}
                                              className="px-2.5 py-1 rounded-md bg-[#0077FF] text-[11px] text-white font-semibold cursor-pointer"
                                            >
                                              Сохранить
                                            </button>
                                          </div>
                                        </div>
                                      ) : (
                                        <p className="text-[#19191A] break-words">
                                          {comment.content}
                                        </p>
                                      )}

                                      <div className="flex items-center gap-3 mt-1.5">
                                        <button
                                          type="button"
                                          onClick={() => toggleLikeComment(comment.commentId)}
                                          className={`flex items-center gap-1 text-[11px] font-medium cursor-pointer ${
                                            commentLiked
                                              ? 'text-[#E64646]'
                                              : 'text-[#818C99] hover:text-[#E64646]'
                                          }`}
                                        >
                                          <Heart
                                            className={`w-3 h-3 ${
                                              commentLiked ? 'fill-current' : ''
                                            }`}
                                          />
                                          <span>{commentLikes > 0 ? commentLikes : 'Нравится'}</span>
                                        </button>

                                        {isMyComment && (
                                          <>
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setEditingCommentId(comment.commentId);
                                                setEditingCommentText(comment.content);
                                              }}
                                              className="flex items-center gap-1 text-[11px] text-[#818C99] hover:text-[#0077FF] cursor-pointer"
                                            >
                                              <Pencil className="w-2.5 h-2.5" />
                                              <span>Изм.</span>
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => deleteComment(post, comment)}
                                              className="flex items-center gap-1 text-[11px] text-[#818C99] hover:text-[#E64646] cursor-pointer"
                                            >
                                              <Trash2 className="w-2.5 h-2.5" />
                                              <span>Удалить</span>
                                            </button>
                                          </>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <div className="text-xs text-[#818C99] px-1">
                              Комментариев пока нет. Напишите первый!
                            </div>
                          )}

                          <form
                            onSubmit={e => handleAddComment(post, e)}
                            className="flex items-center gap-2 pt-1"
                          >
                            <input
                              type="text"
                              placeholder="Написать комментарий..."
                              value={commentInputs[post.postId] || ''}
                              onChange={e =>
                                setCommentInputs({
                                  ...commentInputs,
                                  [post.postId]: e.target.value,
                                })
                              }
                              className="v7-input text-xs py-2 rounded-full"
                            />
                            <button
                              type="submit"
                              className="p-2 rounded-full bg-[#0077FF] hover:bg-[#0066EA] text-white cursor-pointer shrink-0"
                            >
                              <Send className="w-4 h-4" />
                            </button>
                          </form>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
            )}
          </div>
        )}

        {/* =====================================================================
            ЭКРАН 3: ПЕРЕРАБОТАННЫЕ НАСТРОЙКИ MENDER (section === 'settings')
            Категоризированный центр настроек:
            - На телефонах: удобное меню карточек ('menu') + переход в выбранный раздел
            - На ПК/планшетах: двухколоночная навигация (слева разделы, справа контент)
        ===================================================================== */}
        {section === 'settings' && (
          <div className="space-y-4 pb-6">
            {/* Верхняя шапка настроек */}
            <div className="bg-white border border-[#E1E3E6] rounded-2xl p-4 flex items-center justify-between gap-3 flex-wrap shadow-xs">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    if (settingsSubTab !== 'menu') {
                      setSettingsSubTab('menu');
                    } else {
                      setSection('profile');
                    }
                  }}
                  className="px-3 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E5E7EB] text-xs font-semibold text-[#19191A] flex items-center gap-1.5 cursor-pointer transition-colors shrink-0"
                >
                  <ArrowLeft className="w-4 h-4 text-[#0077FF]" />
                  <span>
                    {settingsSubTab !== 'menu' ? 'Все настройки' : 'К профилю'}
                  </span>
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h1 className="text-base sm:text-lg font-bold text-[#19191A] truncate">
                      Настройки Mender
                    </h1>
                    <span className="text-xs text-[#818C99]">·</span>
                    <span className="text-xs font-bold text-[#0077FF]">
                      {APP_VERSION_FULL}
                    </span>
                  </div>
                  <p className="text-xs text-[#818C99] truncate">
                    Управление профилем, темой, безопасностью, устройствами и приложением
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {hasPin && (
                  <button
                    type="button"
                    onClick={lockSessionWithPin}
                    className="px-3 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E5E7EB] text-xs font-semibold text-[#19191A] flex items-center gap-1.5 cursor-pointer"
                    title="Заблокировать экран PIN-кодом"
                  >
                    <Lock className="w-3.5 h-3.5 text-amber-500" />
                    <span className="hidden sm:inline">Блокировка</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={logout}
                  className="px-3 py-2 rounded-xl bg-[#FFEAEA] hover:bg-[#FFD6D6] text-xs font-semibold text-[#E64646] flex items-center gap-1.5 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Выйти</span>
                </button>
              </div>
            </div>

            {/* Основная сетка настроек: слева меню категорий, справа выбранный раздел */}
            <div className="grid grid-cols-1 md:grid-cols-[276px_1fr] gap-5 items-start">
              {/* Левая колонка / Мобильный хаб категорий */}
              <div
                className={`${
                  settingsSubTab === 'menu' ? 'block' : 'hidden md:block md:sticky md:top-0'
                } space-y-3`}
              >
                {/* Краткая карточка аккаунта */}
                <div className="bg-white border border-[#E1E3E6] rounded-2xl p-4 flex items-center gap-3.5 shadow-xs">
                  <div
                    onClick={() => avatarInputRef.current?.click()}
                    className="relative w-14 h-14 rounded-2xl bg-[#EDEFEF] border border-[#E1E3E6] overflow-hidden shrink-0 cursor-pointer group"
                    title="Нажмите, чтобы обновить фото"
                  >
                    {profile?.avatarUrl && (
                      <img
                        src={profile.avatarUrl}
                        alt={profile.displayName}
                        className="w-full h-full object-cover"
                      />
                    )}
                    <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white transition-opacity">
                      <Camera className="w-4 h-4" />
                    </div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold text-[#19191A] truncate flex items-center gap-1.5">
                      <span className="truncate">{profile?.displayName || 'Пользователь'}</span>
                      <MenderPlusBadge
                        active={menderPlus.isActive}
                        badgeStyle={menderPlus.badgeStyle}
                        user={{ ...profile, menderPlusShowBadge: menderPlus.showBadge }}
                        size="sm"
                      />
                    </div>
                    <div className="text-xs text-[#818C99] truncate">{contactSubtitle}</div>
                    <div className="text-[11px] text-[#0077FF] font-semibold mt-1">
                      {isLoginCodeEnabled
                        ? 'Запрос 6-кода при входе активен ✓'
                        : hasPin
                        ? '6-код задан (тумблер выкл.)'
                        : '6-код входа не задан'}
                    </div>
                  </div>
                </div>

                {/* Список категорий настроек */}
                <div className="bg-white border border-[#E1E3E6] rounded-2xl p-2 space-y-1 shadow-xs">
                  {[
                    {
                      id: 'profile' as const,
                      title: 'Профиль и данные',
                      subtitle: 'Имя, @username, фото и описание',
                      icon: User,
                      color: 'bg-[#0077FF]/12 text-[#0077FF]',
                    },
                    {
                      id: 'mender_plus' as const,
                      title: 'Mender+ ⭐',
                      subtitle: menderPlus.isActive
                        ? `${menderPlus.isTrial ? 'Пробный период' : 'Активна'} · ${formatMenderPlusRemaining(menderPlus)}`
                        : menderPlus.canClaimTrial
                        ? 'Пробный: 3, 6 или 12 мес. бесплатно'
                        : 'Бесплатный тариф · Подробнее',
                      icon: Star,
                      color: 'bg-amber-500/15 text-amber-600',
                    },
                    {
                      id: 'appearance' as const,
                      title: 'Оформление и темы',
                      subtitle:
                        themeMode === 'light'
                          ? 'Светлая тема · Обои чатов'
                          : themeMode === 'dark'
                          ? 'Тёмная тема · Обои чатов'
                          : 'Свой фон · Обои чатов',
                      icon: Palette,
                      color: 'bg-[#8B5CF6]/12 text-[#8B5CF6]',
                    },
                    {
                      id: 'quick_reactions' as const,
                      title: 'Быстрые реакции',
                      subtitle: `Эмодзи в меню сообщений (${quickReactions.length} / ${MAX_QUICK_REACTIONS})`,
                      icon: Smile,
                      color: 'bg-[#F59E0B]/15 text-[#D97706]',
                    },
                    {
                      id: 'buttons' as const,
                      title: 'Редактор кнопок',
                      subtitle: `ПК: ${SIDEBAR_ITEM_CATALOG.length - sidebarConfig.hiddenIds.length}/${SIDEBAR_ITEM_CATALOG.length} · Телефон: ${sanitizeNavOrder(privateData?.navOrder).length}`,
                      icon: LayoutGrid,
                      color: 'bg-[#0077FF]/12 text-[#0077FF]',
                    },
                    {
                      id: 'chat_folders' as const,
                      title: 'Папки с чатами',
                      subtitle:
                        chatFolders.length > 0
                          ? `Создано папок: ${chatFolders.length}`
                          : 'Создать папку с чатами',
                      icon: FolderPlus,
                      color: 'bg-[#0EA5E9]/12 text-[#0EA5E9]',
                    },
                    {
                      id: 'password_2fa' as const,
                      title: 'Защита, тумблеры и 6-код',
                      subtitle:
                        isLoginCodeEnabled && privateData?.qr6CodeEnabled
                          ? 'Тумблеры: 6-код входа + QR 6-код'
                          : isLoginCodeEnabled
                          ? 'Запрос 6-кода при входе включён'
                          : privateData?.qr6CodeEnabled
                          ? '6-код для входа по QR включён'
                          : 'Тумблеры защиты, пароль и 6-код',
                      icon: Shield,
                      color: 'bg-[#2EA043]/12 text-[#2EA043]',
                    },
                    {
                      id: 'sessions' as const,
                      title: 'Данные и подключение',
                      subtitle: localMode
                        ? `Локальный режим · ${isOnline ? 'Интернет есть' : 'Офлайн'}`
                        : `Облачный режим · ${
                            !isOnline
                              ? 'Офлайн'
                              : isCloudSession
                              ? 'Онлайн'
                              : 'Нужен вход'
                          }`,
                      icon: Laptop,
                      color: 'bg-[#06B6D4]/12 text-[#06B6D4]',
                    },
                    {
                      id: 'privacy' as const,
                      title: 'Приватность и ЧС',
                      subtitle: `Уведомления · В ЧС: ${blocks.length}`,
                      icon: Lock,
                      color: 'bg-[#F59E0B]/15 text-[#D97706]',
                    },
                    {
                      id: 'install_app' as const,
                      title: 'Приложение и версии',
                      subtitle: `Windows · Desktop · Android (${APP_VERSION_FULL})`,
                      icon: Smartphone,
                      color: 'bg-[#EC4899]/12 text-[#EC4899]',
                    },
                  ].map(cat => {
                    const Icon = cat.icon;
                    const isSelected = activeDesktopSettingsTab === cat.id && settingsSubTab !== 'menu';
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSettingsSubTab(cat.id)}
                        className={`w-full p-2.5 rounded-xl flex items-center justify-between gap-3 text-left transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-[#EBF3FF] text-[#0077FF]'
                            : 'hover:bg-[#F5F6F8] text-[#19191A]'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${cat.color}`}
                          >
                            <Icon className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-bold leading-snug truncate">
                              {cat.title}
                            </div>
                            <div className="text-[11px] text-[#818C99] truncate">
                              {cat.subtitle}
                            </div>
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-[#818C99] shrink-0" />
                      </button>
                    );
                  })}

                  <div className="pt-1 border-t border-[#ECEEF2]">
                    <button
                      type="button"
                      onClick={() => setShowQrScannerModal(true)}
                      className="w-full p-2.5 rounded-xl flex items-center justify-between gap-3 text-left transition-all cursor-pointer bg-[#EBF3FF]/70 hover:bg-[#DCEBFF] text-[#0077FF]"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 bg-[#0077FF] text-white">
                          <QrCode className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-bold leading-snug truncate">
                            Подключить ПК (QR)
                          </div>
                          <div className="text-[11px] text-[#4C75A3] truncate">
                            Сканировать QR на компьютере
                          </div>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 shrink-0" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Правая колонка: содержимое выбранной категории */}
              <div
                className={`${
                  settingsSubTab === 'menu' ? 'hidden md:block' : 'block'
                } space-y-4`}
              >
                {/* Мобильная полоса быстрых вкладок внутри открытой категории */}
                <div className="md:hidden flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                  {[
                    { id: 'profile' as const, label: 'Профиль' },
                    { id: 'mender_plus' as const, label: 'Mender+ ⭐' },
                    { id: 'appearance' as const, label: 'Темы' },
                    { id: 'quick_reactions' as const, label: 'Реакции' },
                    { id: 'buttons' as const, label: 'Кнопки' },
                    { id: 'chat_folders' as const, label: 'Папки чатов' },
                    { id: 'password_2fa' as const, label: 'Безопасность' },
                    { id: 'sessions' as const, label: 'Данные' },
                    { id: 'privacy' as const, label: 'Приватность' },
                    { id: 'install_app' as const, label: 'Приложение и версии' },
                  ].map(t => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSettingsSubTab(t.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                        activeDesktopSettingsTab === t.id
                          ? 'bg-[#0077FF] text-white'
                          : 'bg-white border border-[#E1E3E6] text-[#5C6470]'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {/* КАТЕГОРИЯ MENDER+ ⭐ */}
                {activeDesktopSettingsTab === 'mender_plus' && <MenderPlusSettingsPanel />}

                {/* КАТЕГОРИЯ 1: ПРОФИЛЬ И ДАННЫЕ (компактное меню кнопок) */}
                {activeDesktopSettingsTab === 'profile' && (
                  <div className="space-y-3">
                    <div className="bg-white border border-[#E1E3E6] rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
                      <div>
                        <h2 className="text-base font-bold text-[#19191A]">
                          Профиль и данные
                        </h2>
                        <p className="text-xs text-[#818C99] mt-0.5">
                          Выберите нужный пункт для редактирования
                        </p>
                      </div>

                      <div className="space-y-2">
                        <SettingsMenuRow
                          icon={<User className="w-4.5 h-4.5" />}
                          title="Данные профиля"
                          subtitle="Имя, уникальный @username и описание о себе"
                          value={profile?.username ? `@${profile.username}` : undefined}
                          onClick={() => setProfileSectionModal('basic')}
                        />

                        <SettingsMenuRow
                          icon={<Camera className="w-4.5 h-4.5" />}
                          title="Аватар и фото"
                          subtitle="Загрузить, заменить или открыть фото профиля"
                          value={profile?.avatarUrl ? 'Установлен' : 'Нет фото'}
                          onClick={() => setProfileSectionModal('avatar')}
                        />

                        <SettingsMenuRow
                          icon={<ImageIcon className="w-4.5 h-4.5" />}
                          title="Баннер профиля"
                          subtitle="Горизонтальная обложка 16:9 на вашей странице"
                          value={profile?.bannerUrl ? 'Установлен' : 'Нет'}
                          onClick={() => setProfileSectionModal('banner')}
                        />

                        <SettingsMenuRow
                          icon={<SlidersHorizontal className="w-4.5 h-4.5" />}
                          title="Друзья / Подписки"
                          subtitle="Основная кнопка взаимодействия в профиле"
                          value={relationshipMode === 'subscribers' ? 'Подписка' : 'Друзья'}
                          onClick={() => setProfileSectionModal('relationship')}
                        />

                        <SettingsMenuRow
                          icon={<QrCode className="w-4.5 h-4.5" />}
                          title="Мой QR-код приглашения"
                          subtitle="Поделиться ссылкой на профиль"
                          onClick={() => setShowMyProfileQrModal(true)}
                        />

                        <SettingsMenuRow
                          icon={<ExternalLink className="w-4.5 h-4.5" />}
                          title="Открыть мою страницу"
                          subtitle="Перейти к записям, папкам и актуальному"
                          onClick={() => setSection('profile')}
                        />

                        <SettingsMenuRow
                          icon={<Trash2 className="w-4.5 h-4.5" />}
                          title="Удаление аккаунта Mender"
                          subtitle="Безвозвратное удаление профиля и учётной записи"
                          tone="danger"
                          onClick={openDeleteAccountDialog}
                        />
                      </div>
                    </div>

                    {profileSectionModal === 'avatar' && (
                      <SettingsSubModal
                        title="Аватар и фото"
                        subtitle="Фотография вашего профиля в Mender"
                        size="lg"
                        onClose={() => setProfileSectionModal(null)}
                      >
                        <div className="flex items-center gap-4 p-4 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6]">
                          <div
                            onClick={() => {
                              if (profile?.avatarUrl) {
                                setPhotoLightbox({
                                  url: profile.avatarUrl,
                                  title: `${profile.displayName} (@${profile.username})`,
                                });
                              } else {
                                avatarInputRef.current?.click();
                              }
                            }}
                            className="relative w-20 h-20 rounded-2xl bg-[#EDEFEF] border border-[#E1E3E6] overflow-hidden shrink-0 cursor-zoom-in group"
                            title={profile?.avatarUrl ? 'Открыть фото полностью' : 'Загрузить фото'}
                          >
                            {profile?.avatarUrl && (
                              <img
                                src={profile.avatarUrl}
                                alt={profile.displayName}
                                className="w-full h-full object-cover"
                              />
                            )}
                          </div>

                          <div className="min-w-0 flex-1 space-y-2">
                            <div className="flex items-center gap-2 flex-wrap">
                              <div className="text-sm font-bold text-[#19191A] truncate">
                                {profile?.displayName || 'Пользователь'}
                              </div>
                              {profile?.isPrivateAccount && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#EBF3FF] text-[#0077FF] text-[10px] font-semibold shrink-0">
                                  <Lock className="w-3 h-3" />
                                  <span>Личный аккаунт</span>
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-[#818C99] truncate">{contactSubtitle}</div>
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={() => avatarInputRef.current?.click()}
                                disabled={uploadingAvatar}
                                className="px-3 py-1.5 rounded-lg bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                              >
                                {uploadingAvatar ? 'Загрузка…' : 'Загрузить / Заменить фото'}
                              </button>
                              {profile?.avatarUrl && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPhotoLightbox({
                                      url: profile.avatarUrl,
                                      title: `${profile.displayName} (@${profile.username})`,
                                    })
                                  }
                                  className="px-3 py-1.5 rounded-lg bg-white border border-[#E1E3E6] hover:border-[#0077FF] text-xs font-semibold text-[#19191A] cursor-pointer"
                                >
                                  Открыть полностью
                                </button>
                              )}
                            </div>
                            {avatarUploadError && (
                              <div className="text-[11px] text-rose-600 bg-rose-50 border border-rose-200 px-3 py-1.5 rounded-lg mt-2">
                                {avatarUploadError}
                              </div>
                            )}
                          </div>
                        </div>
                      </SettingsSubModal>
                    )}

                    {profileSectionModal === 'banner' && (
                      <SettingsSubModal
                        title="Баннер профиля"
                        subtitle="Рекомендуемый размер — горизонтальное изображение 16:9"
                        size="lg"
                        onClose={() => setProfileSectionModal(null)}
                      >
                        <div className="rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] overflow-hidden">
                          <div className="relative h-40 sm:h-48 w-full bg-gradient-to-br from-[#0077FF]/20 via-[#DCEBFF] to-[#EDF4FF] flex items-center justify-center overflow-hidden">
                            {profile?.bannerUrl ? (
                              <img
                                src={profile.bannerUrl}
                                alt="Предпросмотр баннера"
                                onClick={() =>
                                  setPhotoLightbox({
                                    url: profile.bannerUrl!,
                                    title: `Баннер профиля · ${profile.displayName}`,
                                  })
                                }
                                className="w-full h-full object-cover cursor-zoom-in"
                              />
                            ) : (
                              <div className="text-center text-xs text-[#5C6470] px-4">
                                <ImageIcon className="w-7 h-7 mx-auto mb-1 text-[#0077FF]/70" />
                                <div className="font-semibold">Баннер ещё не установлен</div>
                                <div className="text-[11px] text-[#818C99]">
                                  Рекомендуемый размер — горизонтальное изображение 16:9
                                </div>
                              </div>
                            )}
                            <div className="absolute bottom-3 left-4 flex items-center gap-2.5 bg-white px-3 py-1.5 rounded-xl shadow-xs">
                              <div className="w-8 h-8 rounded-full bg-[#EDEFEF] overflow-hidden shrink-0">
                                {profile?.avatarUrl && (
                                  <img
                                    src={profile.avatarUrl}
                                    alt={profile.displayName}
                                    className="w-full h-full object-cover"
                                  />
                                )}
                              </div>
                              <span className="text-xs font-bold text-[#19191A]">
                                {profile?.displayName}
                              </span>
                            </div>
                          </div>

                          <div className="p-4 flex flex-wrap items-center justify-between gap-2.5 bg-white border-t border-[#E1E3E6]">
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={uploadingBanner}
                                onClick={() => bannerInputRef.current?.click()}
                                className="px-3.5 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                              >
                                {uploadingBanner ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Upload className="w-3.5 h-3.5" />
                                )}
                                <span>
                                  {profile?.bannerUrl ? 'Заменить баннер' : 'Загрузить баннер'}
                                </span>
                              </button>
                              {profile?.bannerUrl && (
                                <>
                                  <button
                                    type="button"
                                    disabled={uploadingBanner}
                                    onClick={() =>
                                      setPhotoLightbox({
                                        url: profile.bannerUrl!,
                                        title: `Баннер профиля · ${profile.displayName}`,
                                      })
                                    }
                                    className="px-3 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E4E6EB] text-xs font-semibold text-[#19191A] cursor-pointer"
                                  >
                                    Предпросмотр
                                  </button>
                                  <button
                                    type="button"
                                    disabled={uploadingBanner}
                                    onClick={() => void handleRemoveBanner()}
                                    className="px-3 py-2 rounded-xl bg-[#FFEAEA] hover:bg-[#FFD6D6] text-[#E64646] text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-60"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span>Удалить</span>
                                  </button>
                                </>
                              )}
                            </div>
                            {bannerError && (
                              <span className="text-xs font-medium text-[#E64646]">{bannerError}</span>
                            )}
                          </div>
                        </div>
                      </SettingsSubModal>
                    )}

                    {profileSectionModal === 'relationship' && (
                      <SettingsSubModal
                        title="Друзья / Подписки"
                        subtitle="Основная кнопка взаимодействия в профиле"
                        size="md"
                        onClose={() => setProfileSectionModal(null)}
                      >
                        <p className="text-xs text-[#818C99] leading-relaxed">
                          Выберите единый вариант кнопки на вашей странице и в списке людей — без дублирующихся кнопок. Все входящие можно принять в разделе «Подписчики».
                        </p>
                        <div className="space-y-2">
                          {[
                            {
                              id: 'friends' as const,
                              title: 'Добавить в друзья',
                              desc: 'Классический режим заявок в друзья',
                            },
                            {
                              id: 'subscribers' as const,
                              title: 'Подписаться',
                              desc: 'Люди подписываются на вас, а вы принимаете их в разделе «Подписчики»',
                            },
                          ].map(opt => {
                            const selected = relationshipMode === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => {
                                  setRelationshipMode(opt.id);
                                  void updatePublicProfile({ relationshipMode: opt.id });
                                }}
                                className={`w-full p-3.5 rounded-xl border text-left cursor-pointer transition-all ${
                                  selected
                                    ? 'bg-[#EBF3FF] border-[#0077FF] text-[#0077FF]'
                                    : 'bg-[#F7F8FA] border-[#E1E3E6] text-[#19191A] hover:border-[#0077FF]/40'
                                }`}
                              >
                                <div className="flex items-center justify-between text-xs font-bold">
                                  <span>{opt.title}</span>
                                  {selected && <Check className="w-4 h-4 shrink-0" />}
                                </div>
                                <div className="text-[11px] text-[#656565] mt-1 leading-snug">
                                  {opt.desc}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </SettingsSubModal>
                    )}

                    {profileSectionModal === 'basic' && (
                      <SettingsSubModal
                        title="Данные профиля"
                        subtitle="Отображаемое имя, @username и описание"
                        size="lg"
                        onClose={() => setProfileSectionModal(null)}
                      >
                        <div className="flex items-center gap-4 p-3.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6]">
                          <div
                            onClick={() => avatarInputRef.current?.click()}
                            className="relative w-16 h-16 rounded-2xl bg-[#EDEFEF] border border-[#E1E3E6] overflow-hidden shrink-0 cursor-pointer group"
                          >
                            {profile?.avatarUrl && (
                              <img
                                src={profile.avatarUrl}
                                alt={profile.displayName}
                                className="w-full h-full object-cover"
                              />
                            )}
                            <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white transition-opacity">
                              <Camera className="w-5 h-5" />
                            </div>
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <div className="text-sm font-bold text-[#19191A] truncate">
                                {profile?.displayName || 'Пользователь'}
                              </div>
                              {profile?.isPrivateAccount && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#EBF3FF] text-[#0077FF] text-[10px] font-semibold shrink-0">
                                  <Lock className="w-3 h-3" />
                                  <span>Личный аккаунт</span>
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-[#818C99] truncate">{contactSubtitle}</div>
                            <div className="flex flex-wrap gap-2 mt-2">
                              <button
                                type="button"
                                onClick={() => avatarInputRef.current?.click()}
                                className="px-3 py-1 rounded-lg bg-white border border-[#E1E3E6] hover:border-[#0077FF] text-xs font-semibold text-[#0077FF] cursor-pointer"
                              >
                                Сменить фото
                              </button>
                              <button
                                type="button"
                                onClick={() => setProfileSectionModal('banner')}
                                className="px-3 py-1 rounded-lg bg-white border border-[#E1E3E6] hover:border-[#0077FF] text-xs font-semibold text-[#19191A] cursor-pointer"
                              >
                                Баннер профиля
                              </button>
                            </div>
                          </div>
                        </div>

                        <form onSubmit={handleSaveProfile} className="space-y-3.5">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div className="space-y-1">
                              <label className="text-xs font-semibold text-[#5C6470]">
                                Отображаемое имя
                              </label>
                              <input
                                type="text"
                                value={displayName}
                                onChange={e => setDisplayName(e.target.value)}
                                placeholder="Ваше имя"
                                className="v7-input"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="text-xs font-semibold text-[#5C6470]">
                                Имя пользователя (@username)
                              </label>
                              <input
                                type="text"
                                value={username}
                                onChange={e => setUsername(e.target.value)}
                                placeholder="@mender_user"
                                className="v7-input"
                              />
                            </div>
                          </div>

                          <div className="space-y-1">
                            <label className="text-xs font-semibold text-[#5C6470]">
                              О себе (статус или описание профиля)
                            </label>
                            <input
                              type="text"
                              value={bio}
                              onChange={e => setBio(e.target.value)}
                              placeholder="Расскажите коротко о себе..."
                              className="v7-input"
                            />
                          </div>

                          {savedSuccess && (
                            <div className="text-xs font-semibold text-[#2E7D32] bg-[#E8F9E8] border border-[#C8E6C9] rounded-xl px-3 py-2 flex items-center gap-1.5">
                              <Check className="w-4 h-4" />
                              <span>Данные профиля успешно сохранены!</span>
                            </div>
                          )}

                          <div className="pt-1 flex flex-wrap gap-2">
                            <button type="submit" className="v7-btn sm:w-auto px-5">
                              <Save className="w-4 h-4 shrink-0" />
                              <span>Сохранить изменения</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setProfileSectionModal(null);
                                setSection('profile');
                              }}
                              className="v7-btn-secondary sm:w-auto px-4"
                            >
                              <User className="w-4 h-4 text-[#0077FF] shrink-0" />
                              <span>Открыть мою страницу</span>
                            </button>
                          </div>
                        </form>
                      </SettingsSubModal>
                    )}
                  </div>
                )}

                {/* КАТЕГОРИЯ 2: ОФОРМЛЕНИЕ, ТЕМЫ И ОБОИ ЧАТОВ (компактное меню кнопок) */}
                {activeDesktopSettingsTab === 'appearance' && (
                  <div className="space-y-3">
                    <div className="bg-white border border-[#E1E3E6] rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
                      <div>
                        <h2 className="text-base font-bold text-[#19191A]">
                          Оформление, темы и обои
                        </h2>
                        <p className="text-xs text-[#818C99] mt-0.5">
                          Выберите нужный пункт для настройки внешнего вида
                        </p>
                      </div>

                      <div className="space-y-2">
                        <div className="px-3.5 py-2.5 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6]">
                          <ToggleRow
                            label="Тёмная тема Mender"
                            description="Мгновенное переключение палитры"
                            icon={<Moon className="w-4 h-4 text-[#0077FF]" />}
                            checked={themeMode === 'dark'}
                            onChange={enabled => setThemeMode(enabled ? 'dark' : 'light')}
                            className="py-0.5"
                          />
                        </div>

                        <div className="px-3.5 py-2.5 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6]">
                          <ToggleRow
                            label="Эффект Liquid Glass"
                            description="Матовые карточки и мягкие блики"
                            icon={<Sparkles className="w-4 h-4 text-[#0077FF]" />}
                            checked={liquidGlassEnabled}
                            onChange={enabled => setLiquidGlassEnabled(enabled)}
                            className="py-0.5"
                          />
                        </div>

                        <SettingsMenuRow
                          icon={<Palette className="w-4.5 h-4.5" />}
                          title="Тема и свой стиль"
                          subtitle="Светлая, тёмная, свой цвет, оттенок карточек и фото фона"
                          value={
                            themeMode === 'dark'
                              ? 'Тёмная'
                              : themeMode === 'custom'
                              ? 'Свой стиль'
                              : 'Светлая'
                          }
                          onClick={() => setAppearanceSectionModal('theme')}
                        />

                        <SettingsMenuRow
                          icon={<ImageIcon className="w-4.5 h-4.5" />}
                          title="Студия обоев для чатов"
                          subtitle="Фирменные обои или своя картинка в диалогах"
                          onClick={() => setShowWallpaperModal(true)}
                        />

                        {(() => {
                          const activeNavItems = sanitizeNavOrder(privateData?.navOrder);
                          const navAppearance = parseNavAppearance(privateData?.navButtonShape);
                          return (
                            <SettingsMenuRow
                              icon={<LayoutGrid className="w-4.5 h-4.5" />}
                              title="Кнопки нижней панели"
                              subtitle={`Порядок и вид${!navAppearance.showLabels ? ' · без подписей' : ''}`}
                              value={`${activeNavItems.length} кнопок`}
                              onClick={() => setShowMobileNavMenuModal(true)}
                            />
                          );
                        })()}
                      </div>
                    </div>

                    {appearanceSectionModal === 'theme' && (
                      <SettingsSubModal
                        title="Тема и свой стиль"
                        subtitle="Настройка цветовой схемы и фона приложения"
                        size="lg"
                        onClose={() => setAppearanceSectionModal(null)}
                      >
                        <div className="grid grid-cols-3 gap-2.5">
                          <button
                            type="button"
                            onClick={() => setThemeMode('light')}
                            className={`py-3 px-3 rounded-xl border text-xs font-bold flex flex-col items-center justify-center gap-1.5 cursor-pointer transition-all ${
                              themeMode === 'light'
                                ? 'bg-[#0077FF] text-white border-[#0077FF] shadow-xs'
                                : 'bg-[#F7F8FA] text-[#19191A] border-[#E1E3E6] hover:border-[#0077FF]'
                            }`}
                          >
                            <Sun className="w-5 h-5 shrink-0" />
                            <span>Светлая</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setThemeMode('dark')}
                            className={`py-3 px-3 rounded-xl border text-xs font-bold flex flex-col items-center justify-center gap-1.5 cursor-pointer transition-all ${
                              themeMode === 'dark'
                                ? 'bg-[#0077FF] text-white border-[#0077FF] shadow-xs'
                                : 'bg-[#F7F8FA] text-[#19191A] border-[#E1E3E6] hover:border-[#0077FF]'
                            }`}
                          >
                            <Moon className="w-5 h-5 shrink-0" />
                            <span>Тёмная</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setThemeMode('custom')}
                            className={`py-3 px-3 rounded-xl border text-xs font-bold flex flex-col items-center justify-center gap-1.5 cursor-pointer transition-all ${
                              themeMode === 'custom'
                                ? 'bg-[#0077FF] text-white border-[#0077FF] shadow-xs'
                                : 'bg-[#F7F8FA] text-[#19191A] border-[#E1E3E6] hover:border-[#0077FF]'
                            }`}
                          >
                            <Palette className="w-5 h-5 shrink-0" />
                            <span>Свой стиль</span>
                          </button>
                        </div>

                        {themeMode === 'custom' && (
                          <div className="p-4 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-3.5">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <span className="text-xs font-semibold text-[#19191A]">
                                Цвет фона приложения:
                              </span>
                              <div className="flex items-center gap-2 flex-wrap">
                                {[
                                  { hex: '#1E293B', label: 'Сапфир' },
                                  { hex: '#0F172A', label: 'Ночь' },
                                  { hex: '#1E1B4B', label: 'Индиго' },
                                  { hex: '#064E3B', label: 'Изумруд' },
                                  { hex: '#3B071E', label: 'Бордо' },
                                  { hex: '#EAE4F7', label: 'Лаванда' },
                                  { hex: '#F5EFE6', label: 'Песочный' },
                                  { hex: '#E0F2FE', label: 'Небо' },
                                ].map(p => (
                                  <button
                                    key={p.hex}
                                    type="button"
                                    onClick={() => setCustomThemeBgColor(p.hex)}
                                    className={`w-6 h-6 rounded-full border cursor-pointer transition-transform ${
                                      customThemeBgColor === p.hex
                                        ? 'scale-110 ring-2 ring-[#0077FF]'
                                        : 'border-[#E1E3E6]'
                                    }`}
                                    style={{ backgroundColor: p.hex }}
                                    title={p.label}
                                  />
                                ))}
                                <input
                                  type="color"
                                  value={customThemeBgColor}
                                  onChange={e => setCustomThemeBgColor(e.target.value)}
                                  className="w-7 h-7 rounded-lg cursor-pointer border border-[#E1E3E6] bg-transparent"
                                  title="Выбрать любой цвет"
                                />
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 flex-wrap pt-2 border-t border-[#E1E3E6]">
                              <span className="text-xs font-semibold text-[#19191A]">
                                Оттенок карточек:
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setCustomThemeCardTone('light')}
                                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer border ${
                                    customThemeCardTone === 'light'
                                      ? 'bg-[#0077FF] text-white border-[#0077FF]'
                                      : 'bg-white text-[#19191A] border-[#E1E3E6]'
                                  }`}
                                >
                                  Светлые
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setCustomThemeCardTone('dark')}
                                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer border ${
                                    customThemeCardTone === 'dark'
                                      ? 'bg-[#0077FF] text-white border-[#0077FF]'
                                      : 'bg-white text-[#19191A] border-[#E1E3E6]'
                                  }`}
                                >
                                  Тёмные
                                </button>
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 flex-wrap pt-2 border-t border-[#E1E3E6]">
                              <input
                                ref={customThemeFileInputRef}
                                type="file"
                                accept="image/*"
                                onChange={handleCustomThemeImageUpload}
                                className="hidden"
                              />
                              <button
                                type="button"
                                onClick={() => customThemeFileInputRef.current?.click()}
                                className="px-3.5 py-2 rounded-lg bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                              >
                                <Upload className="w-3.5 h-3.5" />
                                <span>Загрузить своё фото на фон</span>
                              </button>

                              {customThemeBgImage && (
                                <button
                                  type="button"
                                  onClick={() => setCustomThemeBgImage('')}
                                  className="px-3 py-2 rounded-lg bg-[#FFEAEA] text-[#E64646] text-xs font-semibold cursor-pointer"
                                >
                                  Удалить фото фона
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </SettingsSubModal>
                    )}
                  </div>
                )}

                {/* КАТЕГОРИЯ 2.3: БЫСТРЫЕ РЕАКЦИИ (компактное меню кнопок) */}
                {activeDesktopSettingsTab === 'quick_reactions' && (
                  <div className="space-y-3">
                    <div className="bg-white border border-[#E1E3E6] rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h2 className="text-base font-bold text-[#19191A]">
                            Быстрые реакции
                          </h2>
                          <p className="text-xs text-[#818C99] mt-0.5">
                            Панель эмодзи при нажатии на сообщение ({quickReactions.length} / {MAX_QUICK_REACTIONS})
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateQuickReactions(
                              [...DEFAULT_QUICK_REACTIONS],
                              'Восстановлен стандартный набор реакций'
                            )
                          }
                          className="px-3 py-2 rounded-xl bg-[#F2F3F5] hover:bg-[#E5E8EC] text-xs font-bold text-[#19191A] flex items-center gap-1.5 cursor-pointer shrink-0"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Сбросить</span>
                        </button>
                      </div>

                      {quickReactionsNotice && (
                        <div className="px-3 py-2 rounded-xl bg-[#E8F9E8] border border-[#C8E6C9] text-xs font-semibold text-[#2E7D32] flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>{quickReactionsNotice}</span>
                        </div>
                      )}

                      <div className="p-3.5 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-2">
                        <div className="text-[11px] font-semibold text-[#626D7A]">
                          Предпросмотр панели
                        </div>
                        <div className="inline-flex max-w-full overflow-x-auto items-center gap-1 px-2.5 py-1.5 rounded-full bg-white border border-[#E1E3E6]">
                          {quickReactions.map(emoji => (
                            <span
                              key={`preview_${emoji}`}
                              className="w-8 h-8 rounded-full flex items-center justify-center text-xl shrink-0 select-none"
                            >
                              {emoji}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="space-y-2">
                        <SettingsMenuRow
                          icon={<Smile className="w-4.5 h-4.5" />}
                          title="Выбранные реакции и порядок"
                          subtitle="Перетаскивание, выбор главной (#1) и удаление"
                          value={`${quickReactions.length} / ${MAX_QUICK_REACTIONS}`}
                          onClick={() => setReactionsSectionModal('selected')}
                        />

                        <SettingsMenuRow
                          icon={<Plus className="w-4.5 h-4.5" />}
                          title="Добавить эмодзи из каталога"
                          subtitle="Каталог эмодзи или свой символ"
                          value={`Свободно: ${Math.max(0, MAX_QUICK_REACTIONS - quickReactions.length)}`}
                          onClick={() => setReactionsSectionModal('catalog')}
                        />
                      </div>
                    </div>

                    {reactionsSectionModal === 'selected' && (
                      <SettingsSubModal
                        title="Ваши выбранные реакции"
                        subtitle="Перетащите эмодзи для порядка · 1-я реакция — быстрая"
                        size="lg"
                        onClose={() => setReactionsSectionModal(null)}
                      >
                        {quickReactionsNotice && (
                          <div className="px-3 py-2 rounded-xl bg-[#E8F9E8] border border-[#C8E6C9] text-xs font-semibold text-[#2E7D32] flex items-center gap-2">
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            <span>{quickReactionsNotice}</span>
                          </div>
                        )}

                        <div className="flex flex-wrap gap-2.5">
                          {quickReactions.map((emoji, idx) => {
                            const isPrimary = idx === 0;
                            const isPicked = selectedQuickReaction === emoji;
                            const isDragTarget =
                              dragOverReactionEmoji === emoji && draggingReactionEmoji !== emoji;
                            return (
                              <div
                                key={`selected_${emoji}`}
                                draggable
                                onDragStart={() => setDraggingReactionEmoji(emoji)}
                                onDragOver={e => {
                                  e.preventDefault();
                                  if (draggingReactionEmoji && draggingReactionEmoji !== emoji) {
                                    setDragOverReactionEmoji(emoji);
                                  }
                                }}
                                onDragLeave={() => {
                                  if (dragOverReactionEmoji === emoji) {
                                    setDragOverReactionEmoji(null);
                                  }
                                }}
                                onDrop={e => {
                                  e.preventDefault();
                                  if (draggingReactionEmoji && draggingReactionEmoji !== emoji) {
                                    const fromIdx = quickReactions.indexOf(draggingReactionEmoji);
                                    const toIdx = quickReactions.indexOf(emoji);
                                    if (fromIdx !== -1 && toIdx !== -1) {
                                      const reordered = [...quickReactions];
                                      const [moved] = reordered.splice(fromIdx, 1);
                                      reordered.splice(toIdx, 0, moved);
                                      handleUpdateQuickReactions(reordered);
                                    }
                                  }
                                  setDraggingReactionEmoji(null);
                                  setDragOverReactionEmoji(null);
                                }}
                                onDragEnd={() => {
                                  setDraggingReactionEmoji(null);
                                  setDragOverReactionEmoji(null);
                                }}
                                onClick={() =>
                                  setSelectedQuickReaction(prev => (prev === emoji ? null : emoji))
                                }
                                title={
                                  isPrimary
                                    ? 'Главная быстрая реакция (перетащите или нажмите)'
                                    : 'Нажмите или перетащите для изменения порядка'
                                }
                                className={`group relative w-11 h-11 rounded-2xl border flex items-center justify-center text-2xl select-none cursor-grab active:cursor-grabbing transition-all ${
                                  isDragTarget
                                    ? 'bg-[#DCEBFF] border-[#0077FF] scale-110 shadow-sm'
                                    : isPicked
                                    ? 'bg-[#EBF3FF] border-[#0077FF] ring-2 ring-[#0077FF]/30'
                                    : isPrimary
                                    ? 'bg-[#EBF3FF] border-[#0077FF]/55 shadow-2xs'
                                    : 'bg-[#F7F8FA] border-[#E1E3E6] hover:border-[#0077FF]/45 hover:bg-white'
                                } ${draggingReactionEmoji === emoji ? 'opacity-45 scale-95' : ''}`}
                              >
                                <span className="leading-none">{emoji}</span>

                                {isPrimary && (
                                  <span className="absolute -bottom-1 -left-1 px-1.5 py-px rounded-full bg-[#0077FF] text-white text-[9px] font-bold leading-tight shadow-2xs">
                                    #1
                                  </span>
                                )}

                                {quickReactions.length > 1 && (
                                  <button
                                    type="button"
                                    title="Убрать реакцию"
                                    onClick={e => {
                                      e.stopPropagation();
                                      if (selectedQuickReaction === emoji) {
                                        setSelectedQuickReaction(null);
                                      }
                                      handleUpdateQuickReactions(
                                        quickReactions.filter(item => item !== emoji),
                                        `Реакция ${emoji} удалена`
                                      );
                                    }}
                                    className="absolute -top-1.5 -right-1.5 w-4.5 h-4.5 rounded-full bg-white border border-[#E1E3E6] text-[#818C99] hover:text-rose-500 hover:border-rose-300 shadow-xs flex items-center justify-center opacity-85 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer"
                                  >
                                    <X className="w-2.5 h-2.5" />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {selectedQuickReaction && quickReactions.includes(selectedQuickReaction) && (
                          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6]">
                            <div className="flex items-center gap-2 text-xs text-[#19191A]">
                              <span className="text-lg leading-none">{selectedQuickReaction}</span>
                              <span className="font-semibold">
                                Позиция: #{quickReactions.indexOf(selectedQuickReaction) + 1}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {quickReactions.indexOf(selectedQuickReaction) > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const filtered = quickReactions.filter(
                                      e => e !== selectedQuickReaction
                                    );
                                    handleUpdateQuickReactions(
                                      [selectedQuickReaction, ...filtered],
                                      `Реакция ${selectedQuickReaction} теперь главная (#1)`
                                    );
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-[#0077FF] hover:bg-[#0066EA] text-white text-[11px] font-bold cursor-pointer"
                                >
                                  Сделать главной (#1)
                                </button>
                              )}
                              {quickReactions.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const target = selectedQuickReaction;
                                    setSelectedQuickReaction(null);
                                    handleUpdateQuickReactions(
                                      quickReactions.filter(e => e !== target),
                                      `Реакция ${target} удалена`
                                    );
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-white border border-[#E1E3E6] hover:border-rose-300 text-rose-500 text-[11px] font-bold cursor-pointer"
                                >
                                  Удалить
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </SettingsSubModal>
                    )}

                    {reactionsSectionModal === 'catalog' && (
                      <SettingsSubModal
                        title="Добавить эмодзи"
                        subtitle={`Осталось слотов: ${Math.max(0, MAX_QUICK_REACTIONS - quickReactions.length)} из ${MAX_QUICK_REACTIONS}`}
                        size="lg"
                        fullHeightOnDesktop
                        onClose={() => setReactionsSectionModal(null)}
                      >
                        <div className="flex flex-wrap gap-1.5">
                          {REACTION_EMOJI_CATALOG.map(emoji => {
                            const isAdded = quickReactions.includes(emoji);
                            const isLimitReached =
                              !isAdded && quickReactions.length >= MAX_QUICK_REACTIONS;
                            return (
                              <button
                                key={`catalog_${emoji}`}
                                type="button"
                                disabled={isLimitReached}
                                onClick={() => {
                                  if (isAdded) {
                                    if (quickReactions.length <= 1) return;
                                    handleUpdateQuickReactions(
                                      quickReactions.filter(e => e !== emoji),
                                      `Реакция ${emoji} убрана`
                                    );
                                  } else {
                                    handleUpdateQuickReactions(
                                      [...quickReactions, emoji],
                                      `Реакция ${emoji} добавлена`
                                    );
                                  }
                                }}
                                className={`w-9 h-9 rounded-xl border text-lg flex items-center justify-center transition-all cursor-pointer disabled:opacity-40 ${
                                  isAdded
                                    ? 'bg-[#EBF3FF] border-[#0077FF] ring-1 ring-[#0077FF]'
                                    : 'bg-white border-[#E1E3E6] hover:border-[#0077FF]/50 hover:scale-105'
                                }`}
                                title={isAdded ? 'Нажмите, чтобы убрать' : 'Добавить реакцию'}
                              >
                                {emoji}
                              </button>
                            );
                          })}
                        </div>

                        <div className="flex items-center gap-2 pt-3 border-t border-[#E1E3E6]">
                          <input
                            type="text"
                            value={customQuickReactionInput}
                            onChange={e => setCustomQuickReactionInput(e.target.value)}
                            placeholder="Введите любой эмодзи (например 🫶 или 🍓)"
                            maxLength={16}
                            className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] text-xs text-[#19191A] outline-none focus:border-[#0077FF]"
                          />
                          <button
                            type="button"
                            disabled={quickReactions.length >= MAX_QUICK_REACTIONS}
                            onClick={() => {
                              const token = extractSingleEmojiToken(customQuickReactionInput);
                              if (!token) return;
                              const next = sanitizeReactionsList(
                                [...quickReactions, token],
                                MAX_QUICK_REACTIONS,
                                true
                              );
                              setCustomQuickReactionInput('');
                              handleUpdateQuickReactions(next, `Реакция ${token} добавлена`);
                            }}
                            className="px-3.5 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Добавить</span>
                          </button>
                        </div>
                      </SettingsSubModal>
                    )}
                  </div>
                )}

                {/* КАТЕГОРИЯ 2.5: РЕДАКТОР КНОПОК (компактное меню кнопок) */}
                {activeDesktopSettingsTab === 'buttons' && (
                  <div className="space-y-3">
                    <div className="bg-white border border-[#E1E3E6] rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
                      <div>
                        <h2 className="text-base font-bold text-[#19191A]">
                          Редактор кнопок навигации
                        </h2>
                        <p className="text-xs text-[#818C99] mt-0.5">
                          Выберите панель для настройки порядка, видимости и стиля
                        </p>
                      </div>

                      {sidebarEditorNotice && (
                        <div className="px-3 py-2 rounded-xl bg-[#E8F9E8] border border-[#C8E6C9] text-xs font-semibold text-[#2E7D32] flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>{sidebarEditorNotice}</span>
                        </div>
                      )}

                      <div className="space-y-2">
                        <SettingsMenuRow
                          icon={<Monitor className="w-4.5 h-4.5" />}
                          title="Боковая панель (ПК)"
                          subtitle="Порядок, видимость, форма, акцент и тумблеры"
                          value={`${
                            sidebarConfig.order.filter(
                              id => id === 'chats' || !sidebarConfig.hiddenIds.includes(id)
                            ).length
                          } видно`}
                          onClick={() => setButtonsSectionModal('desktop')}
                        />

                        {(() => {
                          const activeNavItems = sanitizeNavOrder(privateData?.navOrder);
                          const navAppearance = parseNavAppearance(privateData?.navButtonShape);
                          return (
                            <SettingsMenuRow
                              icon={<Smartphone className="w-4.5 h-4.5" />}
                              title="Нижняя панель (Телефон)"
                              subtitle={`Живой редактор · ${
                                navAppearance.showLabels ? 'с подписями' : 'без подписей'
                              }`}
                              value={`${activeNavItems.length} кнопок`}
                              onClick={() => setShowMobileNavMenuModal(true)}
                            />
                          );
                        })()}
                      </div>
                    </div>

                    {buttonsSectionModal === 'desktop' && (
                      <SettingsSubModal
                        title="Боковая панель (ПК)"
                        subtitle="Порядок, отображение и стиль кнопок"
                        size="xl"
                        fullHeightOnDesktop
                        onClose={() => setButtonsSectionModal(null)}
                      >
                        <div className="p-3.5 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-2">
                          <div className="flex items-center justify-between text-xs font-bold text-[#19191A]">
                            <span className="flex items-center gap-1.5">
                              <Monitor className="w-3.5 h-3.5 text-[#0077FF]" />
                              <span>Предпросмотр кнопок боковой панели</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                const defaults = resetSidebarConfig(profile?.uid);
                                setSidebarConfig(defaults);
                                setSidebarEditorNotice('Кнопки боковой панели сброшены по умолчанию');
                              }}
                              className="px-2.5 py-1 rounded-lg bg-white border border-[#E1E3E6] hover:border-[#0077FF] text-[11px] font-semibold text-[#0077FF] flex items-center gap-1 cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Сбросить</span>
                            </button>
                          </div>

                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {sidebarConfig.order
                              .filter(
                                id => id === 'chats' || !sidebarConfig.hiddenIds.includes(id)
                              )
                              .map((id, i) => {
                                const meta = SIDEBAR_ITEM_CATALOG.find(item => item.id === id);
                                if (!meta) return null;
                                const accent = SIDEBAR_ACCENT_STYLES[sidebarConfig.accent];
                                const shapeCls = getSidebarShapeClass(sidebarConfig.shape);
                                const isSampleActive = i === 0;
                                return (
                                  <span
                                    key={id}
                                    className={`px-3 py-1.5 ${shapeCls} text-xs font-semibold transition-all ${
                                      isSampleActive
                                        ? accent.activeLight
                                        : 'bg-white border border-[#E1E3E6] text-[#2C3138]'
                                    }`}
                                  >
                                    {meta.label}
                                  </span>
                                );
                              })}
                            {sidebarConfig.showCreateButton && (
                              <span
                                className={`px-3 py-1.5 ${getSidebarShapeClass(
                                  sidebarConfig.shape
                                )} text-xs font-semibold flex items-center gap-1 ${
                                  SIDEBAR_ACCENT_STYLES[sidebarConfig.accent].createLight
                                }`}
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Создать</span>
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="space-y-2">
                          <div className="text-xs font-bold text-[#19191A]">
                            Порядок и отображение разделов
                          </div>
                          <div className="space-y-1.5">
                            {sidebarConfig.order.map((id, idx) => {
                              const meta = SIDEBAR_ITEM_CATALOG.find(item => item.id === id);
                              if (!meta) return null;
                              const isHidden =
                                id !== 'chats' && sidebarConfig.hiddenIds.includes(id);

                              const moveItem = (dir: -1 | 1) => {
                                const targetIdx = idx + dir;
                                if (targetIdx < 0 || targetIdx >= sidebarConfig.order.length) return;
                                const nextOrder = [...sidebarConfig.order];
                                const [moved] = nextOrder.splice(idx, 1);
                                nextOrder.splice(targetIdx, 0, moved);
                                updateSidebarConfigState(
                                  { ...sidebarConfig, order: nextOrder },
                                  'Порядок кнопок обновлён'
                                );
                              };

                              const toggleVisibility = () => {
                                if (id === 'chats') return;
                                const nextHidden = isHidden
                                  ? sidebarConfig.hiddenIds.filter(h => h !== id)
                                  : [...sidebarConfig.hiddenIds, id];
                                updateSidebarConfigState(
                                  { ...sidebarConfig, hiddenIds: nextHidden },
                                  isHidden
                                    ? `Кнопка «${meta.label}» включена`
                                    : `Кнопка «${meta.label}» скрыта`
                                );
                              };

                              return (
                                <div
                                  key={id}
                                  className={`p-2.5 rounded-xl border flex items-center justify-between gap-3 ${
                                    isHidden
                                      ? 'bg-[#F3F5F8] border-[#E1E3E6] opacity-65'
                                      : 'bg-[#F7F8FA] border-[#E1E3E6]'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="text-xs font-bold text-[#19191A] flex items-center gap-2">
                                      <span>{meta.label}</span>
                                      {id === 'chats' && (
                                        <span className="px-1.5 py-0.5 rounded-md bg-[#EBF3FF] text-[#0077FF] text-[10px] font-semibold">
                                          Основной
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11px] text-[#818C99] truncate">
                                      {meta.description}
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      disabled={idx === 0}
                                      onClick={() => moveItem(-1)}
                                      className="p-1.5 rounded-lg bg-white hover:bg-[#EDEFEF] border border-[#E1E3E6] disabled:opacity-35 text-[#2C3138] cursor-pointer"
                                      title="Выше"
                                    >
                                      <ArrowUp className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={idx === sidebarConfig.order.length - 1}
                                      onClick={() => moveItem(1)}
                                      className="p-1.5 rounded-lg bg-white hover:bg-[#EDEFEF] border border-[#E1E3E6] disabled:opacity-35 text-[#2C3138] cursor-pointer"
                                      title="Ниже"
                                    >
                                      <ArrowDown className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={id === 'chats'}
                                      onClick={toggleVisibility}
                                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-40 ${
                                        isHidden
                                          ? 'bg-white border border-[#E1E3E6] text-[#626D7A]'
                                          : 'bg-[#EBF3FF] text-[#0077FF]'
                                      }`}
                                      title={
                                        id === 'chats'
                                          ? 'Раздел «Чаты» всегда отображается'
                                          : isHidden
                                          ? 'Показать кнопку'
                                          : 'Скрыть кнопку'
                                      }
                                    >
                                      {isHidden ? (
                                        <>
                                          <EyeOff className="w-3.5 h-3.5" />
                                          <span>Скрыта</span>
                                        </>
                                      ) : (
                                        <>
                                          <Eye className="w-3.5 h-3.5" />
                                          <span>Видна</span>
                                        </>
                                      )}
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#E1E3E6]">
                          <div className="space-y-1.5">
                            <div className="text-xs font-bold text-[#19191A]">Форма кнопок</div>
                            <div className="flex flex-wrap gap-1.5">
                              {(
                                [
                                  { id: 'rounded', label: 'Округлые' },
                                  { id: 'pill', label: 'Капсула' },
                                  { id: 'squircle', label: 'Squircle' },
                                  { id: 'square', label: 'Строгие' },
                                  { id: 'soft', label: 'С рамкой' },
                                ] as { id: SidebarButtonShape; label: string }[]
                              ).map(s => (
                                <button
                                  key={s.id}
                                  type="button"
                                  onClick={() =>
                                    updateSidebarConfigState(
                                      { ...sidebarConfig, shape: s.id },
                                      `Форма кнопок: ${s.label}`
                                    )
                                  }
                                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                                    sidebarConfig.shape === s.id
                                      ? 'bg-[#0077FF] text-white border-[#0077FF]'
                                      : 'bg-[#F7F8FA] text-[#2C3138] border-[#E1E3E6]'
                                  }`}
                                >
                                  {s.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            <div className="text-xs font-bold text-[#19191A]">Акцент кнопок</div>
                            <div className="flex flex-wrap gap-1.5">
                              {(Object.keys(SIDEBAR_ACCENT_STYLES) as SidebarAccentColor[]).map(
                                accKey => {
                                  const acc = SIDEBAR_ACCENT_STYLES[accKey];
                                  const active = sidebarConfig.accent === accKey;
                                  return (
                                    <button
                                      key={accKey}
                                      type="button"
                                      onClick={() =>
                                        updateSidebarConfigState(
                                          { ...sidebarConfig, accent: accKey },
                                          `Цвет акцента: ${acc.label}`
                                        )
                                      }
                                      className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1.5 cursor-pointer ${
                                        active
                                          ? 'bg-[#0077FF] text-white border-[#0077FF]'
                                          : 'bg-[#F7F8FA] text-[#2C3138] border-[#E1E3E6]'
                                      }`}
                                    >
                                      <span
                                        className="w-2.5 h-2.5 rounded-full shrink-0"
                                        style={{ backgroundColor: acc.hex }}
                                      />
                                      <span>{acc.label}</span>
                                    </button>
                                  );
                                }
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="space-y-2 pt-2 border-t border-[#E1E3E6]">
                          <ToggleRow
                            label="Показывать заголовки групп"
                            description="Отображать подписи «Общение», «Медиа и сообщества», «Экосистема»"
                            checked={sidebarConfig.showGroupLabels}
                            onChange={val =>
                              updateSidebarConfigState({
                                ...sidebarConfig,
                                showGroupLabels: val,
                              })
                            }
                            className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6]"
                          />
                          <ToggleRow
                            label="Кнопка быстрого создания «Создать»"
                            description="Показывать синюю кнопку создания чата, поста и канала в боковой панели"
                            checked={sidebarConfig.showCreateButton}
                            onChange={val =>
                              updateSidebarConfigState({
                                ...sidebarConfig,
                                showCreateButton: val,
                              })
                            }
                            className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6]"
                          />
                        </div>
                      </SettingsSubModal>
                    )}
                  </div>
                )}

                {/* КАТЕГОРИЯ 2.6: ПАПКИ С ЧАТАМИ */}
                {activeDesktopSettingsTab === 'chat_folders' && (
                  <div className="space-y-4">
                    <div className="bg-white border border-[#E1E3E6] rounded-2xl p-5 shadow-xs space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <h2 className="text-base font-bold text-[#19191A] flex items-center gap-2">
                            <FolderPlus className="w-4 h-4 text-[#0077FF]" />
                            <span>Папки с чатами</span>
                          </h2>
                          <p className="text-xs text-[#818C99] mt-0.5">
                            Создавайте собственные папки, объединяйте личные диалоги, беседы и каналы в удобные вкладки
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            setEditingChatFolder(null);
                            setChatFolderModalOpen(true);
                          }}
                          className="px-4 py-2.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold flex items-center gap-2 cursor-pointer shrink-0"
                        >
                          <FolderPlus className="w-4 h-4" />
                          <span>Создать папку с чатами</span>
                        </button>
                      </div>

                      {chatFolderNotice && (
                        <div className="px-3 py-2 rounded-xl bg-[#E8F9E8] dark:bg-emerald-500/15 border border-[#C8E6C9] dark:border-emerald-500/30 text-xs font-semibold text-[#2E7D32] dark:text-emerald-300 flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>{chatFolderNotice}</span>
                        </div>
                      )}

                      {chatFolders.length === 0 ? (
                        <div className="p-6 rounded-2xl bg-[#F7F8FA] border border-dashed border-[#CBD5E1] dark:border-[#343A46] text-center space-y-3">
                          <Folder className="w-10 h-10 text-[#0077FF]/60 mx-auto" />
                          <div className="space-y-1">
                            <div className="text-sm font-bold text-[#19191A]">
                              У вас пока нет папок с чатами
                            </div>
                            <p className="text-xs text-[#626D7A] max-w-md mx-auto">
                              Разделите переписки по темам — например «Работа», «Друзья» или «Каналы». Новая папка сразу появится в списке чатов.
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                            {(
                              [
                                { name: 'Работа', icon: '💼', includeTypes: [] as ChatType[] },
                                { name: 'Личные', icon: '💬', includeTypes: ['direct'] as ChatType[] },
                                { name: 'Беседы и каналы', icon: '📢', includeTypes: ['group', 'channel'] as ChatType[] },
                              ] as const
                            ).map(preset => (
                              <button
                                key={preset.name}
                                type="button"
                                onClick={async () => {
                                  await createChatFolder({
                                    name: preset.name,
                                    icon: preset.icon,
                                    chatIds: [],
                                    includeTypes: [...preset.includeTypes],
                                  });
                                  setChatFolderNotice(`Папка «${preset.name}» создана`);
                                  window.setTimeout(() => setChatFolderNotice(null), 2200);
                                }}
                                className="px-3 py-1.5 rounded-xl bg-white hover:bg-[#EBF3FF] border border-[#E1E3E6] hover:border-[#0077FF]/45 text-xs font-semibold text-[#19191A] cursor-pointer transition-colors"
                              >
                                {preset.icon} + {preset.name}
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          {chatFolders.map(folder => {
                            const includeTypes = Array.isArray(folder.includeTypes)
                              ? folder.includeTypes
                              : [];
                            const matchedCount = chats.filter(
                              c =>
                                !c.isArchived &&
                                ((folder.chatIds && folder.chatIds.includes(c.chatId)) ||
                                  includeTypes.includes(c.type))
                            ).length;
                            const typeLabels = includeTypes
                              .map(t =>
                                t === 'direct'
                                  ? 'Личные'
                                  : t === 'group'
                                  ? 'Беседы'
                                  : 'Каналы'
                              )
                              .join(', ');

                            return (
                              <div
                                key={folder.folderId}
                                className="p-3.5 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <div className="w-10 h-10 rounded-xl bg-white border border-[#E1E3E6] text-lg flex items-center justify-center shrink-0">
                                    {folder.icon || '📁'}
                                  </div>
                                  <div className="min-w-0">
                                    <div className="text-sm font-bold text-[#19191A] truncate">
                                      {folder.name}
                                    </div>
                                    <div className="text-[11px] text-[#626D7A] truncate">
                                      Чатов в папке: {matchedCount}
                                      {typeLabels ? ` · Типы: ${typeLabels}` : ''}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      try {
                                        sessionStorage.setItem(
                                          'mender_pending_chat_folder',
                                          folder.folderId
                                        );
                                      } catch {
                                        // ignore
                                      }
                                      setActiveTab('chats');
                                      window.setTimeout(() => {
                                        window.dispatchEvent(
                                          new CustomEvent('mender:open-chat-folder', {
                                            detail: folder.folderId,
                                          })
                                        );
                                      }, 30);
                                    }}
                                    className="px-3 py-1.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold cursor-pointer"
                                  >
                                    Открыть в чатах
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingChatFolder(folder);
                                      setChatFolderModalOpen(true);
                                    }}
                                    className="p-2 rounded-xl bg-white border border-[#E1E3E6] hover:border-[#0077FF] text-[#2C3138] hover:text-[#0077FF] cursor-pointer"
                                    title="Редактировать папку"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await deleteChatFolder(folder.folderId);
                                      setChatFolderNotice(`Папка «${folder.name}» удалена`);
                                      window.setTimeout(() => setChatFolderNotice(null), 2200);
                                    }}
                                    className="p-2 rounded-xl bg-white border border-[#E1E3E6] hover:border-[#E64646] text-[#818C99] hover:text-[#E64646] cursor-pointer"
                                    title="Удалить папку"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* КАТЕГОРИЯ 3: ПАРОЛЬ И 2FA PIN-КОД (компактное меню кнопок) */}
                {activeDesktopSettingsTab === 'password_2fa' && (
                  <div className="space-y-3">
                    <div className="bg-white border border-[#E1E3E6] rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
                      <div>
                        <h2 className="text-base font-bold text-[#19191A]">
                          Пароль и 2FA PIN-код
                        </h2>
                        <p className="text-xs text-[#818C99] mt-0.5">
                          Выберите раздел безопасности для настройки
                        </p>
                      </div>

                      <div className="space-y-2">
                        <SettingsMenuRow
                          icon={<Lock className="w-4.5 h-4.5" />}
                          title="Пароль аккаунта"
                          subtitle={
                            !privateData?.passwordHash
                              ? 'Установить пароль (от 8 символов)'
                              : isPasswordRecoveryMode
                              ? 'Защищённый сброс после 5 попыток'
                              : `Смена пароля · Попыток: ${5 - failedPasswordAttempts} из 5`
                          }
                          value={privateData?.passwordHash ? 'Задан' : 'Не задан'}
                          onClick={() => setSecuritySectionModal('password')}
                        />

                        <SettingsMenuRow
                          icon={<Shield className="w-4.5 h-4.5" />}
                          title="Защита входа и 6-код (2FA)"
                          subtitle="Тумблеры входа, QR 6-код и PIN-код безопасности"
                          value={isLoginCodeEnabled ? 'Вкл' : hasPin ? 'Код задан' : 'Выкл'}
                          onClick={() => setSecuritySectionModal('twofa')}
                        />

                        {(() => {
                          const codes = privateData?.recoveryCodes || [];
                          const activeCount = codes.filter(
                            c => !c.used && Boolean(c.codeHash)
                          ).length;
                          return (
                            <SettingsMenuRow
                              icon={<KeyRound className="w-4.5 h-4.5" />}
                              title="Резервные коды восстановления"
                              subtitle="Одноразовые коды MND-XXXX-XXXX для сброса пароля"
                              value={
                                codes.length > 0 ? `${activeCount} из ${codes.length}` : 'Не выпущены'
                              }
                              onClick={() => setSecuritySectionModal('recovery')}
                            />
                          );
                        })()}

                        <SettingsMenuRow
                          icon={<FolderLock className="w-4.5 h-4.5" />}
                          title="Папка записей звонков"
                          subtitle="Защита записей паролем аккаунта или отдельным паролем"
                          value={getRecordingsLockLabel(recordingsLockMode)}
                          onClick={() => setRecordingsFolderModalOpen(true)}
                        />
                      </div>
                    </div>

                    {securitySectionModal === 'password' && (
                      <SettingsSubModal
                        title="Пароль аккаунта"
                        subtitle={
                          !privateData?.passwordHash
                            ? 'Установите пароль (от 8 символов, буквы + цифры)'
                            : isPasswordRecoveryMode
                            ? 'Защищённый сброс после 5 попыток'
                            : `Смена пароля · Попыток: ${5 - failedPasswordAttempts} из 5`
                        }
                        size="lg"
                        onClose={() => setSecuritySectionModal(null)}
                      >
                        <form onSubmit={handleSavePassword} className="space-y-3">
                          {Boolean(privateData?.passwordHash) && !isPasswordRecoveryMode ? (
                            <>
                              <input
                                type="password"
                                value={currentPassword}
                                onChange={e => setCurrentPassword(e.target.value)}
                                placeholder="Введите текущий пароль *"
                                className="v7-input"
                              />
                              <input
                                type="password"
                                value={newPassword}
                                onChange={e => setNewPassword(e.target.value)}
                                placeholder="Новый пароль (минимум 8 символов, буквы + цифры)"
                                className="v7-input"
                              />
                            </>
                          ) : (
                            <>
                              {Boolean(privateData?.passwordHash) && isPasswordRecoveryMode && (() => {
                                const hasGoogleLinked = Boolean(
                                  firebaseUser &&
                                    'providerData' in firebaseUser &&
                                    Array.isArray(firebaseUser.providerData) &&
                                    firebaseUser.providerData.some(p => p.providerId === 'google.com')
                                );
                                return (
                                  <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-2.5">
                                    <div className="text-xs font-semibold text-[#19191A]">
                                      Подтверждение владельца для сброса пароля:
                                    </div>
                                    {privateData?.pinHash ? (
                                      <input
                                        type="password"
                                        inputMode="numeric"
                                        maxLength={8}
                                        value={enteredSettingsPin2FA}
                                        onChange={e =>
                                          setEnteredSettingsPin2FA(e.target.value.replace(/\D/g, ''))
                                        }
                                        placeholder="Введите ваш 2FA PIN-код безопасности *"
                                        className="v7-input font-mono"
                                      />
                                    ) : (
                                      <div className="space-y-2">
                                        <input
                                          type="text"
                                          value={enteredSettingsRecoveryCode}
                                          onChange={e =>
                                            setEnteredSettingsRecoveryCode(
                                              normalizeRecoveryCodeInput(e.target.value)
                                            )
                                          }
                                          placeholder="Одноразовый код MND-XXXX-XXXX *"
                                          className="v7-input font-mono uppercase tracking-wider"
                                        />
                                        {hasGoogleLinked && (
                                          <button
                                            type="button"
                                            disabled={newPassword.length < 8 || newPassword !== confirmNewPassword}
                                            onClick={async () => {
                                              setPasswordErrorMessage(null);
                                              setPasswordSavedMessage(null);
                                              try {
                                                await changeAccountPassword(
                                                  newPassword,
                                                  undefined,
                                                  confirmNewPassword,
                                                  true,
                                                  { useGoogleReauth: true }
                                                );
                                                setCurrentPassword('');
                                                setNewPassword('');
                                                setConfirmNewPassword('');
                                                setFailedPasswordAttempts(0);
                                                setPasswordSavedMessage(
                                                  'Личность подтверждена через Google! Новый пароль сохранён.'
                                                );
                                              } catch (err: any) {
                                                setPasswordErrorMessage(
                                                  err?.message || 'Ошибка подтверждения через Google'
                                                );
                                              }
                                            }}
                                            className="w-full py-2 px-3 rounded-xl bg-white hover:bg-[#F2F3F5] border border-[#E1E3E6] text-xs font-semibold text-[#19191A] cursor-pointer disabled:opacity-50"
                                          >
                                            Подтвердить через Google и сохранить новый пароль
                                          </button>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                );
                              })()}

                              <input
                                type="password"
                                value={newPassword}
                                onChange={e => setNewPassword(e.target.value)}
                                placeholder="Новый пароль (от 8 символов, буквы + цифры)"
                                className="v7-input"
                              />
                              <input
                                type="password"
                                value={confirmNewPassword}
                                onChange={e => setConfirmNewPassword(e.target.value)}
                                placeholder="Подтвердите новый пароль"
                                className="v7-input"
                              />
                            </>
                          )}

                          {newPassword.length > 0 && (
                            <div className="space-y-1">
                              <div className="grid grid-cols-4 gap-1">
                                {[1, 2, 3, 4].map(level => {
                                  const score = getPasswordStrengthScore(newPassword);
                                  const active = score >= level;
                                  const color =
                                    score <= 1
                                      ? 'bg-[#E64646]'
                                      : score <= 2
                                      ? 'bg-[#FFA000]'
                                      : 'bg-[#4BB34B]';
                                  return (
                                    <div
                                      key={level}
                                      className={`h-1 rounded-full transition-colors ${
                                        active ? color : 'bg-[#DCE1E6]'
                                      }`}
                                    />
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {passwordErrorMessage && (
                            <div className="text-xs font-semibold text-[#E64646] bg-[#FFEAEA] border border-[#FFCCCC] rounded-xl px-3 py-2">
                              {passwordErrorMessage}
                            </div>
                          )}

                          {passwordSavedMessage && (
                            <div className="text-xs font-semibold text-[#2E7D32] bg-[#E8F9E8] border border-[#C8E6C9] rounded-xl px-3 py-2">
                              {passwordSavedMessage}
                            </div>
                          )}

                          <button
                            type="submit"
                            disabled={
                              newPassword.length < 8 ||
                              (Boolean(privateData?.passwordHash) && !isPasswordRecoveryMode
                                ? !currentPassword
                                : !confirmNewPassword)
                            }
                            className="v7-btn"
                          >
                            <Save className="w-4 h-4 shrink-0" />
                            <span>Сохранить пароль аккаунта</span>
                          </button>
                        </form>
                      </SettingsSubModal>
                    )}

                    {securitySectionModal === 'twofa' && (
                      <SettingsSubModal
                        title="Защита входа и 6-код (2FA)"
                        subtitle={
                          isLoginCodeEnabled
                            ? 'Запрос защитного 6-кода при входе включён'
                            : hasPin
                            ? 'Секретный код сохранён, запрос при входе выключен'
                            : 'Задайте секретный 6-код (или PIN 4–8 цифр)'
                        }
                        size="xl"
                        fullHeightOnDesktop
                        onClose={() => setSecuritySectionModal(null)}
                      >
                        <div className="space-y-2.5">
                          <ToggleRow
                            label="Запрашивать защитный 6-код при входе в аккаунт"
                            description="Если тумблер включён, при любом входе в аккаунт (по паролю, Google или QR) потребуется ввести ваш секретный код. Слово «код» в чате больше не выдаёт коды без проверки вашего секретного кода."
                            icon={<Shield className="w-4 h-4 text-[#0077FF]" />}
                            checked={isLoginCodeEnabled}
                            disabled={!privateData}
                            loading={twoFactorToggleBusy}
                            className="p-3.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6]"
                            title={
                              isLoginCodeEnabled
                                ? 'Выключить запрос 6-кода при входе'
                                : 'Включить запрос 6-кода при входе'
                            }
                            onChange={async nextEnabled => {
                              if (!privateData) return;
                              setPinErrorMessage(null);
                              setPinSavedMessage(null);
                              if (!hasPin) {
                                setPinErrorMessage(
                                  'Сначала введите и сохраните новый 6-значный код в поле ниже — тумблер включится автоматически.'
                                );
                                return;
                              }
                              if (!nextEnabled && currentPin.length < 4) {
                                setPinErrorMessage(
                                  'Чтобы выключить запрос кода при входе, сначала введите ваш текущий защитный код в поле ниже.'
                                );
                                return;
                              }
                              setTwoFactorToggleBusy(true);
                              try {
                                await toggleTwoFactorPin(nextEnabled, currentPin);
                                setCurrentPin('');
                                setPinSavedMessage(
                                  nextEnabled
                                    ? 'Тумблер включён: теперь при каждом входе запрашивается ваш защитный 6-код!'
                                    : 'Тумблер выключен: вход выполняется без запроса дополнительного кода.'
                                );
                              } catch (err: any) {
                                setPinErrorMessage(
                                  err?.message || 'Не удалось переключить тумблер защиты входа'
                                );
                              } finally {
                                setTwoFactorToggleBusy(false);
                              }
                            }}
                          />

                          <ToggleRow
                            label="Запрашивать одноразовый 6-код при входе по QR"
                            description="Если тумблер включён, после сканирования QR-кода компьютер дополнительно запросит одноразовый 6-значный код с телефона перед входом."
                            icon={<QrCode className="w-4 h-4 text-[#0077FF]" />}
                            checked={Boolean(privateData?.qr6CodeEnabled)}
                            disabled={!privateData}
                            loading={qr6CodeBusy}
                            className="p-3.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6]"
                            title={
                              privateData?.qr6CodeEnabled
                                ? 'Выключить 6-код для QR'
                                : 'Включить 6-код для QR'
                            }
                            onChange={async nextVal => {
                              if (!privateData) return;
                              setPinErrorMessage(null);
                              setQr6CodeSavedMessage(null);
                              if (!nextVal && hasPin && currentPin.length < 4) {
                                setPinErrorMessage(
                                  'Чтобы выключить 6-код для QR, сначала введите ваш текущий защитный код в поле ниже.'
                                );
                                return;
                              }
                              setQr6CodeBusy(true);
                              try {
                                await toggleQr6CodeProtection(nextVal, currentPin);
                                if (!nextVal && hasPin) {
                                  setCurrentPin('');
                                }
                                setQr6CodeSavedMessage(
                                  nextVal
                                    ? 'Тумблер включён: 6-код подтверждения при входе по QR активен.'
                                    : 'Тумблер выключен: 6-код при входе по QR отключён.'
                                );
                              } catch (err: any) {
                                setPinErrorMessage(
                                  err?.message || 'Не удалось переключить 6-код для QR'
                                );
                              } finally {
                                setQr6CodeBusy(false);
                              }
                            }}
                          />

                          {qr6CodeSavedMessage && (
                            <div className="text-xs font-semibold text-[#2E7D32] bg-[#E8F9E8] border border-[#C8E6C9] rounded-xl px-3 py-2">
                              {qr6CodeSavedMessage}
                            </div>
                          )}
                        </div>

                        <form onSubmit={handleSavePin} className="space-y-3 pt-3 border-t border-[#ECEEF2]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#19191A]">
                              {hasPin
                                ? 'Сменить или отключить защитный 6-код (PIN)'
                                : 'Установить защитный 6-код для входа'}
                            </span>
                            <span className="text-[11px] font-semibold text-[#0077FF]">
                              {newPin.length > 0 ? `${newPin.length} цифр` : 'Рекомендуется 6 цифр'}
                            </span>
                          </div>

                          {hasPin && (
                            <input
                              type="password"
                              inputMode="numeric"
                              maxLength={8}
                              value={currentPin}
                              onChange={e => setCurrentPin(e.target.value.replace(/\D/g, ''))}
                              placeholder="Введите текущий защитный 6-код для подтверждения *"
                              className="v7-input font-mono"
                            />
                          )}

                          <input
                            type="password"
                            inputMode="numeric"
                            maxLength={8}
                            value={newPin}
                            onChange={e => setNewPin(e.target.value.replace(/\D/g, ''))}
                            placeholder="Введите новый 6-значный защитный код (или 4–8 цифр)"
                            className="v7-input font-mono"
                          />

                          {pinErrorMessage && (
                            <div className="text-xs font-semibold text-[#E64646] bg-[#FFEAEA] border border-[#FFCCCC] rounded-xl px-3 py-2">
                              {pinErrorMessage}
                            </div>
                          )}

                          {pinSavedMessage && (
                            <div className="text-xs font-semibold text-[#2E7D32] bg-[#E8F9E8] border border-[#C8E6C9] rounded-xl px-3 py-2">
                              {pinSavedMessage}
                            </div>
                          )}

                          <div className="v7-btn-list">
                            <button
                              type="submit"
                              disabled={newPin.length < 4 || (hasPin && currentPin.length < 4)}
                              className="v7-btn"
                            >
                              <KeyRound className="w-4 h-4 shrink-0" />
                              <span>
                                {hasPin
                                  ? 'Сохранить новый 6-код и включить защиту'
                                  : 'Установить 6-код и включить запрос при входе'}
                              </span>
                            </button>

                            {hasPin && (
                              <button
                                type="button"
                                onClick={lockSessionWithPin}
                                className="v7-btn-secondary"
                              >
                                <Lock className="w-4 h-4 shrink-0 text-[#0077FF]" />
                                <span>Проверить: заблокировать экран кодом сейчас</span>
                              </button>
                            )}

                            {hasPin && (
                              <button
                                type="button"
                                disabled={currentPin.length < 4}
                                onClick={handleDisablePin}
                                className="v7-btn-danger disabled:opacity-40"
                              >
                                <KeyRound className="w-4 h-4 shrink-0" />
                                <span>Удалить защитный 6-код полностью</span>
                              </button>
                            )}
                          </div>
                        </form>
                      </SettingsSubModal>
                    )}

                    {securitySectionModal === 'recovery' && (
                      <SettingsSubModal
                        title="Резервные коды восстановления"
                        subtitle="Одноразовые коды MND-XXXX-XXXX (PBKDF2-SHA256)"
                        size="lg"
                        fullHeightOnDesktop
                        onClose={() => setSecuritySectionModal(null)}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs text-[#818C99] leading-relaxed">
                            Одноразовые индивидуальные коды хранятся только в хешированном виде. Подходят для сброса забытого пароля на экране «Забыли пароль?».
                          </p>
                          {(() => {
                            const codes = privateData?.recoveryCodes || [];
                            const activeCount = codes.filter(c => !c.used && Boolean(c.codeHash)).length;
                            return (
                              <span
                                className={`text-[11px] font-bold px-2.5 py-1 rounded-xl shrink-0 ${
                                  activeCount > 0
                                    ? 'bg-[#E8F9E8] text-[#2E7D32] border border-[#C8E6C9]'
                                    : 'bg-[#FFF3E0] text-[#E65100] border border-[#FFE0B2]'
                                }`}
                              >
                                {activeCount} из {codes.length || 5}
                              </span>
                            );
                          })()}
                        </div>

                        {privateData?.recoveryCodes && privateData.recoveryCodes.length > 0 ? (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {privateData.recoveryCodes.map((rec, idx) => (
                              <div
                                key={rec.id || idx}
                                className={`flex items-center justify-between px-3 py-2 rounded-xl border text-xs ${
                                  rec.used
                                    ? 'bg-[#F7F8FA] border-[#E1E3E6] text-[#99A2AD]'
                                    : 'bg-[#F0F7FF] border-[#CFE2FF] text-[#19191A]'
                                }`}
                              >
                                <span
                                  className={`font-mono font-bold tracking-wide ${
                                    rec.used ? 'line-through' : ''
                                  }`}
                                >
                                  {rec.hint || `MND-****-**#${idx + 1}`}
                                </span>
                                <span
                                  className={`text-[10px] font-bold px-2 py-0.5 rounded-lg ${
                                    rec.used
                                      ? 'bg-[#E5EBF1] text-[#818C99]'
                                      : 'bg-[#EBF3FF] text-[#0077FF]'
                                  }`}
                                >
                                  {rec.used ? 'Использован' : 'Активен'}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="p-3 rounded-xl bg-[#FFF8E1] border border-[#FFE082] text-xs text-[#6D4C00]">
                            Для этого аккаунта резервные коды ещё не выпущены. Выпустите набор из 5 одноразовых кодов ниже и сохраните их в надёжном месте.
                          </div>
                        )}

                        <form onSubmit={handleRegenerateRecoveryCodes} className="space-y-2.5 pt-3 border-t border-[#ECEEF2]">
                          {privateData?.passwordHash ? (
                            <input
                              type="password"
                              value={recoveryCodesPwdInput}
                              onChange={e => setRecoveryCodesPwdInput(e.target.value)}
                              placeholder="Текущий пароль для подтверждения выпуска кодов *"
                              className="v7-input"
                            />
                          ) : privateData?.pinHash ? (
                            <input
                              type="password"
                              inputMode="numeric"
                              maxLength={8}
                              value={recoveryCodesPinInput}
                              onChange={e => setRecoveryCodesPinInput(e.target.value.replace(/\D/g, ''))}
                              placeholder="Текущий 2FA PIN-код для подтверждения *"
                              className="v7-input font-mono"
                            />
                          ) : null}

                          {recoveryCodesError && (
                            <div className="text-xs font-semibold text-[#E64646] bg-[#FFEAEA] border border-[#FFCCCC] rounded-xl px-3 py-2">
                              {recoveryCodesError}
                            </div>
                          )}
                          {recoveryCodesSuccess && (
                            <div className="text-xs font-semibold text-[#2E7D32] bg-[#E8F9E8] border border-[#C8E6C9] rounded-xl px-3 py-2">
                              {recoveryCodesSuccess}
                            </div>
                          )}

                          <button
                            type="submit"
                            disabled={recoveryCodesBusy}
                            className="v7-btn-secondary w-full justify-center"
                          >
                            {recoveryCodesBusy ? (
                              <Loader2 className="w-4 h-4 animate-spin text-[#0077FF]" />
                            ) : (
                              <Copy className="w-4 h-4 text-[#0077FF]" />
                            )}
                            <span>
                              {privateData?.recoveryCodes && privateData.recoveryCodes.length > 0
                                ? 'Сгенерировать новые 5 кодов (старые станут недействительны)'
                                : 'Выпустить 5 резервных кодов восстановления'}
                            </span>
                          </button>
                        </form>
                      </SettingsSubModal>
                    )}
                  </div>
                )}

                {/* КАТЕГОРИЯ 4: ДАННЫЕ И ПОДКЛЮЧЕНИЕ (локальный/облачный режим, синхронизация и устройства) */}
                {activeDesktopSettingsTab === 'sessions' && (
                  <div className="space-y-3">
                    <div className="bg-white border border-[#E1E3E6] rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
                      <div>
                        <h2 className="text-base font-bold text-[#19191A]">
                          Данные и подключение
                        </h2>
                        <p className="text-xs text-[#818C99] mt-0.5">
                          Переключатель локального режима, синхронизация и подключённые устройства
                        </p>
                      </div>

                      <div className="px-3.5 py-2.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6]">
                        <ToggleRow
                          label="Локальный режим"
                          description={
                            localMode
                              ? 'Включён: данные хранятся на устройстве, локальные чаты, файлы и скачанные видео доступны. Новые данные не отправляются в облако автоматически. Google не требуется.'
                              : 'Выключен (облачный режим): автоматическое подключение к Firebase и синхронизация между Android, Windows и браузером. Поддерживается вход по Email и паролю.'
                          }
                          icon={<Laptop className="w-4 h-4 text-[#0077FF]" />}
                          checked={localMode}
                          onChange={enabled => {
                            setLocalMode(enabled);
                            setCloudLoginError(null);
                            setServerOriginNotice(
                              enabled
                                ? 'Локальный режим включён. Существующие данные сохранены; автоматическая отправка в облако остановлена.'
                                : 'Облачный режим включён. Данные сохранены — синхронизируйте локальные изменения при наличии интернета.'
                            );
                          }}
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                        <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-1">
                          <div className="text-[11px] font-semibold text-[#626D7A]">
                            Режим хранения
                          </div>
                          <div className="font-bold text-[#19191A]">
                            {localMode ? (
                              <span className="text-[#0077FF]">Локальный режим</span>
                            ) : isCloudSession ? (
                              <span className="text-[#2E7D32]">Облачный режим · Firebase подключён</span>
                            ) : (
                              <span className="text-amber-600">Облачный режим · нужен вход</span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#626D7A]">
                            {localMode
                              ? 'Автосинхронизация с облаком отключена'
                              : isCloudSession
                              ? 'Синхронизация между устройствами активна'
                              : 'Войдите по Email и паролю или Google'}
                          </div>
                        </div>

                        <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-1">
                          <div className="text-[11px] font-semibold text-[#626D7A]">
                            Сеть и очередь синхронизации
                          </div>
                          <div className="font-bold text-[#19191A]">
                            {isOnline ? (
                              <span className="text-[#2E7D32]">
                                Интернет есть{serverReachable ? ' · API доступен' : ' · прямая БД'}
                              </span>
                            ) : (
                              <span className="text-amber-600">Офлайн (нет интернета)</span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#626D7A]">
                            В очереди: сообщений {pendingOutboxCount} · медиа {queuedMediaCount}
                            {lastSyncedAt
                              ? ` · Синхр.: ${new Date(lastSyncedAt).toLocaleTimeString('ru-RU')}`
                              : ''}
                          </div>
                        </div>
                      </div>

                      {!isCloudSession && !(pendingCloudSyncOffer && !localMode) && (
                        <div className="p-3.5 rounded-xl bg-[#EBF3FF] border border-[#0077FF]/25 space-y-2.5">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-[#0077FF] flex items-center gap-1.5">
                                <Laptop className="w-4 h-4 shrink-0" />
                                <span>
                                  {localMode
                                    ? 'Локальный режим (данные на устройстве)'
                                    : isRelayLocalSession
                                    ? 'Облачный режим · нужен вход (QR без токена)'
                                    : 'Облачный режим · локальная копия профиля'}
                                </span>
                              </div>
                              <p className="text-[11px] text-[#3B4E66] mt-0.5 leading-relaxed">
                                {localMode
                                  ? 'Новые чаты и файлы сохраняются только на этом устройстве и не отправляются в облако автоматически. Google не требуется.'
                                  : 'Для синхронизации между Android, Windows и браузером войдите по Email и паролю (или через Google).'}
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <button
                                type="button"
                                disabled={googleConnecting}
                                onClick={() => {
                                  setGoogleConnectError(null);
                                  setServerOriginNotice(null);
                                  setGoogleConnecting(true);
                                  loginWithGoogle()
                                    .catch((err: any) => {
                                      const msg =
                                        err?.message ||
                                        'Не удалось открыть окно входа Google. Разрешите всплывающие окна или откройте сайт в отдельной вкладке.';
                                      setGoogleConnectError(msg);
                                    })
                                    .finally(() => {
                                      setGoogleConnecting(false);
                                    });
                                }}
                                className="px-3 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-60 text-white text-xs font-bold shrink-0 cursor-pointer flex items-center justify-center gap-1.5"
                              >
                                {googleConnecting ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                ) : (
                                  <Shield className="w-3.5 h-3.5 shrink-0" />
                                )}
                                <span>
                                  {googleConnecting ? 'Открываем Google...' : 'Подключить Google'}
                                </span>
                              </button>
                              <button
                                type="button"
                                disabled={serverOriginBusy || isSyncingOutbox || isAutoSyncing}
                                onClick={async () => {
                                  setGoogleConnectError(null);
                                  setServerOriginBusy(true);
                                  setServerOriginNotice(null);
                                  try {
                                    const [online, health] = await Promise.all([
                                      checkNetworkNow(),
                                      refreshBackendHealth(),
                                    ]);
                                    await Promise.all([
                                      syncOfflineOutboxNow(),
                                      flushVideoUploadQueue(firebaseUser?.uid),
                                      refreshPageDataNow({ force: true }),
                                      refreshVideosFeed(),
                                    ]);
                                    setServerOriginNotice(
                                      localMode
                                        ? 'Включён локальный режим. Автоматическая отправка в облако отключена.'
                                        : online
                                        ? `Сервер подключён (${health.origin || remoteOrigin || 'API'}). Данные синхронизированы в ${new Date().toLocaleTimeString('ru-RU')}.`
                                        : 'Нет подключения к интернету. Все локальные данные и очередь отправки сохранены на устройстве.'
                                    );
                                    setSessionsSectionModal('sync');
                                  } catch (err: any) {
                                    setServerOriginNotice(
                                      err?.message ||
                                        'Не удалось выполнить синхронизацию с сервером. Проверьте подключение.'
                                    );
                                  } finally {
                                    setServerOriginBusy(false);
                                  }
                                }}
                                className="px-3 py-2 rounded-xl bg-white hover:bg-[#F5F8FC] disabled:opacity-60 border border-[#0077FF]/30 text-[#0077FF] text-xs font-semibold shrink-0 cursor-pointer flex items-center justify-center gap-1.5"
                              >
                                {serverOriginBusy || isSyncingOutbox || isAutoSyncing ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                ) : (
                                  <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                                )}
                                <span>Сервер и синхронизация</span>
                              </button>
                            </div>
                          </div>
                          {(googleConnectError || authError) && (
                            <div className="px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-[11px] text-red-700 font-medium">
                              {googleConnectError || authError}
                            </div>
                          )}
                        </div>
                      )}

                      {pendingCloudSyncOffer && !localMode && (
                        <div className="p-3.5 rounded-xl bg-[#EBF3FF] border border-[#0077FF]/25 space-y-2.5">
                          <div>
                            <div className="text-xs font-bold text-[#0077FF]">
                              Синхронизировать локальные данные в облако?
                            </div>
                            <p className="text-[11px] text-[#3B4E66] mt-0.5 leading-relaxed">
                              {isCloudSession
                                ? 'Вы перешли в облачный режим. Все локальные данные сохранены — отправьте очередь сообщений и медиа в Firebase сейчас или позже.'
                                : 'Вы перешли в облачный режим. Войдите в свой аккаунт по Email и паролю (Google не обязателен), чтобы синхронизировать данные между устройствами без дубликатов.'}
                            </p>
                          </div>

                          {isCloudSession ? (
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={serverOriginBusy || isSyncingOutbox || isAutoSyncing}
                                onClick={async () => {
                                  setServerOriginBusy(true);
                                  setServerOriginNotice(null);
                                  try {
                                    const [online] = await Promise.all([
                                      checkNetworkNow(),
                                      refreshBackendHealth(),
                                    ]);
                                    if (!online) {
                                      setServerOriginNotice(
                                        'Нет подключения к интернету. Очередь синхронизации сохранена и отправится автоматически при появлении сети.'
                                      );
                                      return;
                                    }
                                    await Promise.all([
                                      syncOfflineOutboxNow(),
                                      flushVideoUploadQueue(firebaseUser?.uid),
                                      refreshPageDataNow({ force: true }),
                                      refreshVideosFeed(),
                                    ]);
                                    dismissCloudSyncOffer();
                                    setServerOriginNotice(
                                      `Синхронизация завершена (${new Date().toLocaleTimeString('ru-RU')}).`
                                    );
                                  } finally {
                                    setServerOriginBusy(false);
                                  }
                                }}
                                className="px-3.5 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-60 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5"
                              >
                                {serverOriginBusy || isSyncingOutbox || isAutoSyncing ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <RefreshCw className="w-3.5 h-3.5" />
                                )}
                                <span>Синхронизировать сейчас</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => dismissCloudSyncOffer()}
                                className="px-3.5 py-2 rounded-xl bg-white hover:bg-[#F5F8FC] border border-[#0077FF]/25 text-[#3B4E66] text-xs font-semibold cursor-pointer"
                              >
                                Позже
                              </button>
                            </div>
                          ) : (
                            <form
                              onSubmit={async e => {
                                e.preventDefault();
                                setCloudLoginBusy(true);
                                setCloudLoginError(null);
                                try {
                                  await loginWithEmailAccount(cloudLoginEmail, cloudLoginPassword);
                                  setCloudLoginPassword('');
                                  const online = await checkNetworkNow();
                                  if (online) {
                                    await Promise.all([
                                      syncOfflineOutboxNow(),
                                      flushVideoUploadQueue(firebaseUser?.uid),
                                      refreshPageDataNow({ force: true }),
                                      refreshVideosFeed(),
                                    ]);
                                    dismissCloudSyncOffer();
                                  }
                                  setServerOriginNotice(
                                    online
                                      ? 'Вход в облако выполнен и данные синхронизированы.'
                                      : 'Вход выполнен. Очередь синхронизации отправится при появлении интернета.'
                                  );
                                } catch (err: any) {
                                  setCloudLoginError(
                                    err?.message || 'Не удалось войти по Email и паролю.'
                                  );
                                } finally {
                                  setCloudLoginBusy(false);
                                }
                              }}
                              className="space-y-2"
                            >
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                  type="email"
                                  value={cloudLoginEmail}
                                  onChange={e => setCloudLoginEmail(e.target.value)}
                                  placeholder="Email аккаунта"
                                  className="v7-input bg-white text-xs"
                                  required
                                />
                                <input
                                  type="password"
                                  value={cloudLoginPassword}
                                  onChange={e => setCloudLoginPassword(e.target.value)}
                                  placeholder="Пароль"
                                  className="v7-input bg-white text-xs"
                                  required
                                />
                              </div>
                              {cloudLoginError && (
                                <div className="text-[11px] font-medium text-[#E64646]">
                                  {cloudLoginError}
                                </div>
                              )}
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="submit"
                                  disabled={cloudLoginBusy}
                                  className="px-3.5 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-60 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5"
                                >
                                  {cloudLoginBusy ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                  )}
                                  <span>Войти и синхронизировать</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={googleConnecting}
                                  onClick={() => {
                                    setGoogleConnectError(null);
                                    setGoogleConnecting(true);
                                    loginWithGoogle()
                                      .catch((err: any) => {
                                        setCloudLoginError(
                                          err?.message || 'Не удалось выполнить вход через Google.'
                                        );
                                      })
                                      .finally(() => setGoogleConnecting(false));
                                  }}
                                  className="px-3 py-2 rounded-xl bg-white hover:bg-[#F5F8FC] border border-[#0077FF]/25 text-[#0077FF] text-xs font-semibold cursor-pointer"
                                >
                                  {googleConnecting ? 'Google...' : 'Через Google'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => dismissCloudSyncOffer()}
                                  className="px-3 py-2 rounded-xl bg-white hover:bg-[#F5F8FC] border border-[#E1E3E6] text-[#626D7A] text-xs font-semibold cursor-pointer"
                                >
                                  Позже
                                </button>
                              </div>
                            </form>
                          )}
                        </div>
                      )}

                      {serverOriginNotice && (
                        <div className="text-[11px] font-medium text-[#19191A] bg-[#F7F8FA] border border-[#E1E3E6] rounded-xl px-3 py-2">
                          {serverOriginNotice}
                        </div>
                      )}

                      {qrLinkSuccessToast && (
                        <div className="p-3 rounded-xl bg-[#E8F8E8] border border-[#4BB34B]/30 text-[#2E7D32] text-xs font-medium flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            <span>{qrLinkSuccessToast}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setQrLinkSuccessToast(null)}
                            className="p-1 rounded-lg hover:bg-black/5 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}

                      <div className="space-y-2">
                        <SettingsMenuRow
                          icon={<Globe className="w-4.5 h-4.5" />}
                          title="Синхронизация и сервер"
                          subtitle="API-сервер, прокси/DNS, база данных и очередь сообщений"
                          value={
                            localMode
                              ? 'Локально'
                              : isOnline
                              ? serverReachable
                                ? 'Онлайн'
                                : 'Прямая БД'
                              : 'Офлайн'
                          }
                          onClick={() => setSessionsSectionModal('sync')}
                        />

                        <SettingsMenuRow
                          icon={<Laptop className="w-4.5 h-4.5" />}
                          title="Активные устройства и сеансы"
                          subtitle="Подключённые браузеры, IP-адреса и завершение сеансов"
                          value={Math.max(1, userSessions.length)}
                          onClick={() => setSessionsSectionModal('devices')}
                        />

                        <SettingsMenuRow
                          icon={<QrCode className="w-4.5 h-4.5" />}
                          title="Подключить устройство по QR-коду"
                          subtitle="Быстрый вход на другом компьютере или браузере"
                          tone="accent"
                          onClick={() => setShowQrScannerModal(true)}
                        />
                      </div>
                    </div>

                    {sessionsSectionModal === 'sync' && (
                      <SettingsSubModal
                        title="Синхронизация и сервер"
                        subtitle="Единое подключение Web + Desktop и Firestore"
                        size="xl"
                        fullHeightOnDesktop
                        onClose={() => setSessionsSectionModal(null)}
                      >
                        <button
                          type="button"
                          onClick={async () => {
                            if (localMode) {
                              await checkNetworkNow();
                              setServerOriginNotice(
                                'Включён локальный режим. Автоматическая отправка в облако отключена; выключите «Локальный режим», чтобы синхронизировать данные.'
                              );
                              return;
                            }
                            setServerOriginBusy(true);
                            setServerOriginNotice(null);
                            try {
                              const [online] = await Promise.all([
                                checkNetworkNow(),
                                refreshBackendHealth(),
                              ]);
                              await Promise.all([
                                syncOfflineOutboxNow(),
                                flushVideoUploadQueue(firebaseUser?.uid),
                                refreshPageDataNow({ force: true }),
                                refreshVideosFeed(),
                              ]);
                              setServerOriginNotice(
                                online
                                  ? `Синхронизация завершена (${new Date().toLocaleTimeString('ru-RU')}). Чаты, папки, лента, видео и музыка обновлены.`
                                  : 'Нет подключения к интернету. Все локальные данные и очередь отправки сохранены на устройстве.'
                              );
                            } finally {
                              setServerOriginBusy(false);
                            }
                          }}
                          disabled={serverOriginBusy || isSyncingOutbox || isAutoSyncing}
                          className="w-full px-3.5 py-2.5 rounded-xl bg-[#EBF3FF] hover:bg-[#DCEBFF] text-[#0077FF] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          {serverOriginBusy || isSyncingOutbox || isAutoSyncing ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          <span>{localMode ? 'Проверить сеть (локальный режим)' : 'Проверить и синхронизировать'}</span>
                        </button>

                        <div className="px-3.5 py-2.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6]">
                          <ToggleRow
                            label="Локальный режим"
                            description="Когда включён, данные хранятся на устройстве и не отправляются в облако автоматически. Google не требуется."
                            icon={<Laptop className="w-4 h-4 text-[#0077FF]" />}
                            checked={localMode}
                            onChange={enabled => {
                              setLocalMode(enabled);
                              setServerOriginNotice(
                                enabled
                                  ? 'Локальный режим включён. Новые данные не отправляются в облако.'
                                  : 'Облачный режим включён. Нажмите «Проверить и синхронизировать», чтобы отправить очередь.'
                              );
                            }}
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                          <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-1">
                            <div className="text-[11px] font-semibold text-[#626D7A]">
                              Текущая среда и авторизация
                            </div>
                            <div className="font-bold text-[#19191A]">
                              {isTauriApp()
                                ? 'Windows Desktop (Tauri / Rust)'
                                : isElectronApp()
                                ? 'Windows Desktop (Electron)'
                                : 'Web-версия / PWA'} ·{' '}
                              {localMode ? (
                                <span className="text-[#0077FF]">Локальный режим</span>
                              ) : isCloudSession ? (
                                <span className="text-[#2E7D32]">Облачная сессия активна</span>
                              ) : isRelayLocalSession ? (
                                <span className="text-amber-600">Облако · QR без токена</span>
                              ) : (
                                <span className="text-amber-600">Облако · нужен вход</span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#626D7A] truncate">
                              API-сервер: <span className="font-mono">{remoteOrigin || backendHealth.origin}</span>
                            </div>
                          </div>

                          <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-1">
                            <div className="text-[11px] font-semibold text-[#626D7A]">
                              База данных и очередь сообщений
                            </div>
                            <div className="font-bold text-[#19191A]">
                              {backendHealth.databaseMatch ? (
                                <span className="text-[#2E7D32]">
                                  База совпадает ({backendHealth.expectedProjectId})
                                </span>
                              ) : (
                                <span className="text-[#E64646]">
                                  Несовпадение проекта: {backendHealth.firebaseProjectId} ≠{' '}
                                  {backendHealth.expectedProjectId}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#626D7A] truncate">
                              Сеть: {isOnline ? (serverReachable ? 'Онлайн · API доступен' : 'Онлайн · прямая БД') : 'Офлайн'} · В очереди: {pendingOutboxCount} / медиа {queuedMediaCount}
                              {lastSyncedAt
                                ? ` · Синхр.: ${new Date(lastSyncedAt).toLocaleTimeString()}`
                                : ''}
                            </div>
                          </div>
                        </div>

                        <div className="px-3.5 py-2.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6]">
                          <ToggleRow
                            label="Автоматическая синхронизация"
                            description="Автоматически синхронизирует чаты, сообщения, папки, ленту, видео и музыку в облачном режиме при входе, возврате в приложение, восстановлении сети и каждые 45 сек."
                            icon={<RefreshCw className={`w-4 h-4 text-[#0077FF] ${isAutoSyncing ? 'animate-spin' : ''}`} />}
                            checked={autoSyncEnabled}
                            onChange={setAutoSyncEnabled}
                          />
                        </div>

                        {(() => {
                          const activeOpt = getNetworkOptionById(networkSelection.selectedId);
                          const activeAddr = resolveNetworkOptionAddress(
                            activeOpt,
                            networkSelection.customValues
                          );
                          return (
                            <div className="space-y-2 pt-1">
                              <div className="p-3.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                <div className="min-w-0 space-y-1">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="text-xs font-bold text-[#19191A]">
                                      Сервер, прокси или DNS
                                    </span>
                                    <span className="px-2 py-0.5 rounded-md bg-[#EBF3FF] text-[#0077FF] text-[10px] font-bold">
                                      {getCategoryLabelRu(activeOpt.category)}
                                    </span>
                                  </div>
                                  <div className="text-xs font-semibold text-[#19191A] truncate">
                                    {activeOpt.title}
                                  </div>
                                  <div className="text-[11px] font-mono text-[#626D7A] truncate">
                                    {activeAddr}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setShowNetworkMenuModal(true)}
                                  className="px-4 py-2.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold flex items-center justify-center gap-2 shrink-0 cursor-pointer shadow-xs"
                                >
                                  <Menu className="w-4 h-4" />
                                  <span>Меню</span>
                                </button>
                              </div>
                              {serverOriginNotice && (
                                <div className="text-[11px] font-medium text-[#19191A] bg-[#F7F8FA] border border-[#E1E3E6] rounded-xl px-3 py-2">
                                  {serverOriginNotice}
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </SettingsSubModal>
                    )}

                    {sessionsSectionModal === 'devices' && (
                      <SettingsSubModal
                        title={`Активные устройства (${Math.max(1, userSessions.length)})`}
                        subtitle="Подключённые устройства, браузеры и IP-адреса"
                        size="xl"
                        fullHeightOnDesktop
                        onClose={() => setSessionsSectionModal(null)}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setShowQrScannerModal(true)}
                            className="px-3.5 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                            <span>Подключить устройство по QR-коду</span>
                          </button>
                          {userSessions.length > 1 && (
                            <button
                              type="button"
                              onClick={() => terminateAllOtherSessions()}
                              className="px-3.5 py-2 rounded-xl bg-[#FFEAEA] hover:bg-[#FFD6D6] text-[#E64646] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                            >
                              <LogOut className="w-3.5 h-3.5" />
                              <span>Завершить остальные сеансы</span>
                            </button>
                          )}
                        </div>

                        <div className="space-y-2.5">
                          {(userSessions.length > 0
                            ? userSessions
                            : [
                                {
                                  sessionId: currentSessionId,
                                  userId: profile?.uid || '',
                                  device: getDeviceDetailsString(),
                                  ip: '178.154.201.55',
                                  status: 'active' as const,
                                },
                              ]
                          ).map(session => {
                            const isCurrent = session.sessionId === currentSessionId;
                            const resolvedDeviceName = session.device || getDeviceDetailsString();
                            const isMobile =
                              resolvedDeviceName.includes('Android') ||
                              resolvedDeviceName.includes('iOS') ||
                              resolvedDeviceName.includes('iPhone') ||
                              resolvedDeviceName.includes('Mobile');

                            return (
                              <div
                                key={session.sessionId}
                                className={`p-3.5 rounded-xl border flex items-center justify-between gap-3 transition-colors bg-[#F7F8FA] ${
                                  isCurrent
                                    ? 'border-[#0077FF] ring-1 ring-[#0077FF]/30'
                                    : 'border-[#E1E3E6]'
                                }`}
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <div
                                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                                      isCurrent
                                        ? 'bg-[#0077FF] text-white shadow-xs'
                                        : 'bg-[#EDEFEF] text-[#626D7A]'
                                    }`}
                                  >
                                    {isMobile ? (
                                      <Smartphone className="w-5 h-5" />
                                    ) : (
                                      <Laptop className="w-5 h-5" />
                                    )}
                                  </div>

                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="text-sm font-bold text-[#19191A] break-words">
                                        Устройство: {resolvedDeviceName}
                                      </span>
                                      {isCurrent && (
                                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-[#0077FF] text-white shrink-0">
                                          Текущий сеанс
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-3 text-xs text-[#626D7A] mt-1">
                                      <span className="font-mono text-[#0077FF] flex items-center gap-1 font-semibold">
                                        <Globe className="w-3.5 h-3.5" />
                                        IP: {session.ip || '178.154.201.55'}
                                      </span>
                                      <span className="flex items-center gap-1 text-[#19191A] font-medium">
                                        <Clock className="w-3.5 h-3.5 text-[#4BB34B]" />
                                        {isCurrent ? 'В сети сейчас' : 'Активен недавно'}
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                {!isCurrent && (
                                  <button
                                    type="button"
                                    onClick={() => terminateSession(session.sessionId)}
                                    className="px-3 py-1.5 rounded-lg bg-[#FFEAEA] hover:bg-[#FFD6D6] text-[#E64646] text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors shrink-0"
                                  >
                                    <XCircle className="w-3.5 h-3.5" />
                                    <span>Завершить</span>
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </SettingsSubModal>
                    )}
                  </div>
                )}

                {/* КАТЕГОРИЯ 5: ПРИВАТНОСТЬ, УВЕДОМЛЕНИЯ И ЧЁРНЫЙ СПИСОК (компактное меню кнопок) */}
                {activeDesktopSettingsTab === 'privacy' && (
                  <div className="space-y-3">
                    <div className="bg-white border border-[#E1E3E6] rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
                      <div>
                        <h2 className="text-base font-bold text-[#19191A]">
                          Приватность и ЧС
                        </h2>
                        <p className="text-xs text-[#818C99] mt-0.5">
                          Выберите нужный пункт для настройки
                        </p>
                      </div>

                      <div className="space-y-2">
                        {/* 1. Приватный аккаунт (быстрый переключатель) */}
                        <div className="px-3.5 py-2.5 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6]">
                          <ToggleRow
                            label="Приватный аккаунт"
                            description={
                              profile?.isPrivateAccount
                                ? 'Виден только друзьям'
                                : 'Открыт для всех'
                            }
                            icon={<Lock className="w-4 h-4 text-[#0077FF]" />}
                            checked={Boolean(profile?.isPrivateAccount)}
                            onChange={enabled =>
                              updatePublicProfile({
                                isPrivateAccount: enabled,
                              })
                            }
                            className="py-0.5"
                          />
                        </div>

                        {/* 2. Уведомления и звуки */}
                        <button
                          type="button"
                          onClick={() => setPrivacySectionModal('notifications')}
                          className="w-full px-3.5 py-3 rounded-2xl bg-[#F7F8FA] hover:bg-[#EDEFEF] border border-[#E1E3E6] flex items-center justify-between gap-3 text-left cursor-pointer transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center shrink-0">
                              <Bell className="w-4.5 h-4.5" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs sm:text-sm font-bold text-[#19191A] truncate">
                                Уведомления и звуки
                              </div>
                              <div className="text-[11px] text-[#818C99] truncate">
                                Оповещения, браузер, рингтоны и сигналы
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-xs font-semibold text-[#818C99]">
                              {privateData?.notificationsEnabled === false ? 'Выкл' : 'Вкл'}
                            </span>
                            <ChevronRight className="w-4 h-4 text-[#0077FF]" />
                          </div>
                        </button>

                        {/* 3. Статус «В сети» */}
                        <button
                          type="button"
                          onClick={() => setPrivacySectionModal('last_seen')}
                          className="w-full px-3.5 py-3 rounded-2xl bg-[#F7F8FA] hover:bg-[#EDEFEF] border border-[#E1E3E6] flex items-center justify-between gap-3 text-left cursor-pointer transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center shrink-0">
                              <Eye className="w-4.5 h-4.5" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs sm:text-sm font-bold text-[#19191A] truncate">
                                Статус «В сети»
                              </div>
                              <div className="text-[11px] text-[#818C99] truncate">
                                Кто видит время последнего визита
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-xs font-semibold text-[#818C99]">
                              {profile?.privacyLastSeen === 'contacts'
                                ? 'Контакты'
                                : profile?.privacyLastSeen === 'nobody'
                                ? 'Никто'
                                : 'Все'}
                            </span>
                            <ChevronRight className="w-4 h-4 text-[#0077FF]" />
                          </div>
                        </button>

                        {/* 4. Кто может звонить */}
                        <button
                          type="button"
                          onClick={() => setPrivacySectionModal('calls')}
                          className="w-full px-3.5 py-3 rounded-2xl bg-[#F7F8FA] hover:bg-[#EDEFEF] border border-[#E1E3E6] flex items-center justify-between gap-3 text-left cursor-pointer transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center shrink-0">
                              <Phone className="w-4.5 h-4.5" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs sm:text-sm font-bold text-[#19191A] truncate">
                                Входящие звонки
                              </div>
                              <div className="text-[11px] text-[#818C99] truncate">
                                Кто может звонить вам
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-xs font-semibold text-[#818C99]">
                              {profile?.privacyCalls === 'contacts'
                                ? 'Контакты'
                                : profile?.privacyCalls === 'nobody'
                                ? 'Никто'
                                : 'Все'}
                            </span>
                            <ChevronRight className="w-4 h-4 text-[#0077FF]" />
                          </div>
                        </button>

                        {/* 5. Друзья и подписчики */}
                        <button
                          type="button"
                          onClick={() => setPrivacySectionModal('friends')}
                          className="w-full px-3.5 py-3 rounded-2xl bg-[#F7F8FA] hover:bg-[#EDEFEF] border border-[#E1E3E6] flex items-center justify-between gap-3 text-left cursor-pointer transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center shrink-0">
                              <Users className="w-4.5 h-4.5" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs sm:text-sm font-bold text-[#19191A] truncate">
                                Друзья и подписчики
                              </div>
                              <div className="text-[11px] text-[#818C99] truncate">
                                Кто видит ваш список связей
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-xs font-semibold text-[#818C99]">
                              {profile?.privacyFriends === 'friends'
                                ? 'Друзья'
                                : profile?.privacyFriends === 'friends_and_followers'
                                ? 'Подписчики'
                                : profile?.privacyFriends === 'nobody'
                                ? 'Никто'
                                : 'Все'}
                            </span>
                            <ChevronRight className="w-4 h-4 text-[#0077FF]" />
                          </div>
                        </button>

                        {/* 6. Кто может смотреть «Актуальное» */}
                        <button
                          type="button"
                          onClick={() => setContentPrivacyModalTarget('highlights')}
                          className="w-full px-3.5 py-3 rounded-2xl bg-[#F7F8FA] hover:bg-[#EDEFEF] border border-[#E1E3E6] flex items-center justify-between gap-3 text-left cursor-pointer transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-500 flex items-center justify-center shrink-0">
                              <Bookmark className="w-4.5 h-4.5" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs sm:text-sm font-bold text-[#19191A] truncate">
                                Кто может смотреть «Актуальное»
                              </div>
                              <div className="text-[11px] text-[#818C99] truncate">
                                Подборки историй в вашем профиле
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-xs font-semibold text-[#818C99]">
                              {getContentPrivacyLabel(profile?.privacyHighlights)}
                            </span>
                            <ChevronRight className="w-4 h-4 text-[#0077FF]" />
                          </div>
                        </button>

                        {/* 7. Кто может смотреть мои папки */}
                        <button
                          type="button"
                          onClick={() => setContentPrivacyModalTarget('folders')}
                          className="w-full px-3.5 py-3 rounded-2xl bg-[#F7F8FA] hover:bg-[#EDEFEF] border border-[#E1E3E6] flex items-center justify-between gap-3 text-left cursor-pointer transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center shrink-0">
                              <Folder className="w-4.5 h-4.5" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs sm:text-sm font-bold text-[#19191A] truncate">
                                Кто может смотреть мои папки
                              </div>
                              <div className="text-[11px] text-[#818C99] truncate">
                                Папки публикаций на вашей странице
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-xs font-semibold text-[#818C99]">
                              {getContentPrivacyLabel(profile?.privacyFolders)}
                            </span>
                            <ChevronRight className="w-4 h-4 text-[#0077FF]" />
                          </div>
                        </button>

                        {/* 8. Чёрный список */}
                        <button
                          type="button"
                          onClick={() => setPrivacySectionModal('blacklist')}
                          className="w-full px-3.5 py-3 rounded-2xl bg-[#F7F8FA] hover:bg-[#EDEFEF] border border-[#E1E3E6] flex items-center justify-between gap-3 text-left cursor-pointer transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-[#FFEAEA] text-[#E64646] flex items-center justify-center shrink-0">
                              <Ban className="w-4.5 h-4.5" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs sm:text-sm font-bold text-[#19191A] truncate">
                                Чёрный список
                              </div>
                              <div className="text-[11px] text-[#818C99] truncate">
                                Заблокированные пользователи
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="px-2 py-0.5 rounded-full bg-white border border-[#E1E3E6] text-[11px] font-bold text-[#19191A] tabular-nums">
                              {blocks.length}
                            </span>
                            <ChevronRight className="w-4 h-4 text-[#0077FF]" />
                          </div>
                        </button>
                      </div>
                    </div>

                    {/* Полноэкранные под-окна раздела «Приватность и ЧС» */}
                    {privacySectionModal &&
                      createPortal(
                        <div
                          className="fixed inset-0 z-[245] bg-black/55 backdrop-blur-xs flex items-stretch sm:items-center justify-center p-0 sm:p-6"
                          onClick={e => {
                            e.stopPropagation();
                            setPrivacySectionModal(null);
                          }}
                        >
                          <div
                            onClick={e => e.stopPropagation()}
                            className={`w-full h-full ${
                              privacySectionModal === 'notifications'
                                ? 'sm:max-w-2xl sm:h-[calc(100dvh-3rem)]'
                                : 'sm:max-w-md sm:h-auto sm:max-h-[calc(100dvh-3rem)]'
                            } bg-white sm:border sm:border-[#E1E3E6] rounded-none sm:rounded-2xl shadow-2xl text-[#19191A] flex flex-col overflow-hidden`}
                          >
                            {/* Шапка под-окна */}
                            <div className="px-4 sm:px-5 py-3.5 border-b border-[#E1E3E6] bg-[#F7F8FA] flex items-center justify-between gap-2 shrink-0">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <button
                                  type="button"
                                  onClick={() => setPrivacySectionModal(null)}
                                  className="min-h-[38px] px-2.5 rounded-xl bg-white hover:bg-[#EDEFEF] border border-[#E1E3E6] text-[#19191A] text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
                                >
                                  <ArrowLeft className="w-4 h-4 text-[#0077FF]" />
                                  <span>Назад</span>
                                </button>
                                <h4 className="text-sm font-bold text-[#19191A] truncate">
                                  {privacySectionModal === 'notifications'
                                    ? 'Уведомления и звуки'
                                    : privacySectionModal === 'last_seen'
                                    ? 'Статус «В сети»'
                                    : privacySectionModal === 'calls'
                                    ? 'Входящие звонки'
                                    : privacySectionModal === 'friends'
                                    ? 'Друзья и подписчики'
                                    : `Чёрный список (${blocks.length})`}
                                </h4>
                              </div>
                              <button
                                type="button"
                                onClick={() => setPrivacySectionModal(null)}
                                className="p-2 rounded-xl text-[#818C99] hover:text-[#19191A] hover:bg-[#EDEFEF] cursor-pointer shrink-0"
                                title="Закрыть"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </div>

                            {/* Содержимое под-окна */}
                            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-3">
                              {privacySectionModal === 'notifications' && (
                                <>
                                  <div className="px-3.5 py-2.5 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] divide-y divide-[#E1E3E6]">
                                    <ToggleRow
                                      label="Уведомления о сообщениях и звонках"
                                      description="Всплывающие оповещения о новых сообщениях и входящих звонках"
                                      icon={<Bell className="w-4 h-4 text-[#0077FF]" />}
                                      checked={privateData?.notificationsEnabled ?? true}
                                      onChange={enabled => {
                                        void updatePrivatePreferences({
                                          notificationsEnabled: enabled,
                                        });
                                        if (
                                          enabled &&
                                          !isElectronApp() &&
                                          getBrowserNotificationPermission() === 'default'
                                        ) {
                                          void requestBrowserNotificationPermission().then(perm => {
                                            setBrowserNotifPerm(perm);
                                            window.dispatchEvent(
                                              new CustomEvent('mender:notif-permission-changed')
                                            );
                                          });
                                        }
                                      }}
                                      className="py-2.5"
                                    />

                                    <ToggleRow
                                      label="Звуковые эффекты и сигналы"
                                      description="Звук отправки/получения сообщений и рингтонов внутри приложения"
                                      icon={<Volume2 className="w-4 h-4 text-[#0077FF]" />}
                                      checked={privateData?.soundEnabled ?? true}
                                      onChange={enabled =>
                                        updatePrivatePreferences({
                                          soundEnabled: enabled,
                                        })
                                      }
                                      className="py-2.5"
                                    />
                                  </div>

                                  {!isElectronApp() && (
                                    <div className="p-3.5 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                      <div className="min-w-0">
                                        <div className="font-semibold text-xs sm:text-sm text-[#19191A] flex items-center gap-2 flex-wrap">
                                          <span>Доступ браузера к уведомлениям</span>
                                          <span
                                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                              browserNotifPerm === 'granted'
                                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                                : browserNotifPerm === 'denied'
                                                ? 'bg-[#FFEAEA] text-[#E64646] border border-[#FFCCCC]'
                                                : 'bg-[#EBF3FF] text-[#0077FF] border border-[#CFE2FF]'
                                            }`}
                                          >
                                            {browserNotifPerm === 'granted'
                                              ? 'Разрешено'
                                              : browserNotifPerm === 'denied'
                                              ? 'Заблокировано в браузере'
                                              : browserNotifPerm === 'unsupported'
                                              ? 'Не поддерживается'
                                              : 'Требуется разрешение'}
                                          </span>
                                        </div>
                                        <div className="text-[11px] text-[#818C99] mt-0.5">
                                          {browserNotifPerm === 'denied'
                                            ? 'Нажмите на значок замка/настроек сайта слева от адресной строки браузера и разрешите уведомления.'
                                            : browserNotifPerm === 'granted'
                                            ? 'Браузер может показывать уведомления о сообщениях и запросах прав.'
                                            : 'Нажмите кнопку справа, чтобы браузер запросил разрешение на уведомления.'}
                                        </div>
                                        {browserNotifNotice && (
                                          <div className="text-[11px] font-medium text-[#0077FF] mt-1">
                                            {browserNotifNotice}
                                          </div>
                                        )}
                                      </div>
                                      {browserNotifPerm !== 'unsupported' && (
                                        <div className="flex items-center gap-2 shrink-0">
                                          {browserNotifPerm === 'granted' ? (
                                            <button
                                              type="button"
                                              onClick={async () => {
                                                const sent = await showBrowserOrNativeNotification({
                                                  title: 'Mender · Проверка уведомлений',
                                                  body: 'Уведомления в браузере работают корректно!',
                                                  silent: privateData?.soundEnabled === false,
                                                });
                                                setBrowserNotifNotice(
                                                  sent
                                                    ? 'Тестовое уведомление отправлено'
                                                    : 'Не удалось показать уведомление'
                                                );
                                              }}
                                              className="px-3 py-1.5 rounded-xl bg-[#EBF3FF] hover:bg-[#DCEBFF] text-[#0077FF] text-xs font-semibold cursor-pointer"
                                            >
                                              Проверить уведомление
                                            </button>
                                          ) : browserNotifPerm === 'denied' ? (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                const current = getBrowserNotificationPermission();
                                                setBrowserNotifPerm(current);
                                                window.dispatchEvent(
                                                  new CustomEvent('mender:notif-permission-changed')
                                                );
                                                setBrowserNotifNotice(
                                                  current === 'granted'
                                                    ? 'Доступ к уведомлениям разрешён!'
                                                    : 'Уведомления всё ещё заблокированы в настройках сайта в браузере'
                                                );
                                              }}
                                              className="px-3 py-1.5 rounded-xl bg-white border border-[#E1E3E6] hover:bg-[#EDEFEF] text-[#19191A] text-xs font-semibold cursor-pointer"
                                            >
                                              Обновить статус
                                            </button>
                                          ) : (
                                            <button
                                              type="button"
                                              disabled={browserNotifBusy}
                                              onClick={async () => {
                                                setBrowserNotifBusy(true);
                                                setBrowserNotifNotice(null);
                                                try {
                                                  const perm =
                                                    await requestBrowserNotificationPermission();
                                                  setBrowserNotifPerm(perm);
                                                  window.dispatchEvent(
                                                    new CustomEvent(
                                                      'mender:notif-permission-changed'
                                                    )
                                                  );
                                                  if (perm === 'granted') {
                                                    void updatePrivatePreferences({
                                                      notificationsEnabled: true,
                                                    });
                                                    await showBrowserOrNativeNotification({
                                                      title: 'Mender уведомления включены',
                                                      body: 'Теперь вы будете получать оповещения о новых сообщениях и передаче прав.',
                                                      silent: privateData?.soundEnabled === false,
                                                    });
                                                    setBrowserNotifNotice(
                                                      'Доступ к уведомлениям разрешён!'
                                                    );
                                                  } else if (perm === 'denied') {
                                                    setBrowserNotifNotice(
                                                      'Доступ отклонён. Разрешите уведомления в настройках сайта в браузере.'
                                                    );
                                                  }
                                                } finally {
                                                  setBrowserNotifBusy(false);
                                                }
                                              }}
                                              className="px-3.5 py-1.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                                            >
                                              {browserNotifBusy ? 'Запрос…' : 'Разрешить браузеру'}
                                            </button>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  )}

                                  <div className="p-3.5 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-2.5">
                                    <div className="flex items-center gap-2 text-xs font-bold text-[#19191A]">
                                      <Phone className="w-4 h-4 text-[#0077FF]" />
                                      <span>Мелодия входящего звонка</span>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                      {CALL_RINGTONES.map(opt => {
                                        const currentRingtone =
                                          (privateData?.callRingtoneId as
                                            | CallRingtoneId
                                            | undefined) || getSavedCallRingtone(profile?.uid);
                                        const selected = currentRingtone === opt.id;
                                        return (
                                          <div
                                            key={opt.id}
                                            onClick={() =>
                                              void updatePrivatePreferences({
                                                callRingtoneId: opt.id,
                                              })
                                            }
                                            role="button"
                                            tabIndex={0}
                                            onKeyDown={e => {
                                              if (e.key === 'Enter' || e.key === ' ') {
                                                e.preventDefault();
                                                void updatePrivatePreferences({
                                                  callRingtoneId: opt.id,
                                                });
                                              }
                                            }}
                                            className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all flex flex-col justify-between gap-2 ${
                                              selected
                                                ? 'bg-[#EBF3FF] border-[#0077FF]'
                                                : 'bg-white border-[#E1E3E6] hover:border-[#0077FF]/40'
                                            }`}
                                          >
                                            <div>
                                              <div className="flex items-center justify-between gap-1 text-xs font-bold text-[#19191A]">
                                                <span className="truncate">{opt.name}</span>
                                                {selected && (
                                                  <Check className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />
                                                )}
                                              </div>
                                              <div className="text-[10.5px] text-[#818C99] mt-0.5 leading-snug">
                                                {opt.description}
                                              </div>
                                            </div>
                                            <button
                                              type="button"
                                              onClick={e => {
                                                e.stopPropagation();
                                                previewCallRingtone(opt.id);
                                              }}
                                              className="w-full py-1.5 rounded-lg bg-[#F0F2F5] hover:bg-[#DCEBFF] text-[#0077FF] text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                                            >
                                              <Play className="w-3 h-3" />
                                              <span>Прослушать</span>
                                            </button>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </div>

                                  <div className="p-3.5 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-2.5">
                                    <div className="flex items-center gap-2 text-xs font-bold text-[#19191A]">
                                      <Music className="w-4 h-4 text-[#0077FF]" />
                                      <span>Сигнал уведомлений и сообщений</span>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                      {NOTIFICATION_TONES.map(opt => {
                                        const currentNotifTone =
                                          (privateData?.notificationToneId as
                                            | NotificationToneId
                                            | undefined) || getSavedNotificationTone(profile?.uid);
                                        const selected = currentNotifTone === opt.id;
                                        return (
                                          <div
                                            key={opt.id}
                                            onClick={() =>
                                              void updatePrivatePreferences({
                                                notificationToneId: opt.id,
                                              })
                                            }
                                            role="button"
                                            tabIndex={0}
                                            onKeyDown={e => {
                                              if (e.key === 'Enter' || e.key === ' ') {
                                                e.preventDefault();
                                                void updatePrivatePreferences({
                                                  notificationToneId: opt.id,
                                                });
                                              }
                                            }}
                                            className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all flex flex-col justify-between gap-2 ${
                                              selected
                                                ? 'bg-[#EBF3FF] border-[#0077FF]'
                                                : 'bg-white border-[#E1E3E6] hover:border-[#0077FF]/40'
                                            }`}
                                          >
                                            <div>
                                              <div className="flex items-center justify-between gap-1 text-xs font-bold text-[#19191A]">
                                                <span className="truncate">{opt.name}</span>
                                                {selected && (
                                                  <Check className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />
                                                )}
                                              </div>
                                              <div className="text-[10.5px] text-[#818C99] mt-0.5 leading-snug">
                                                {opt.description}
                                              </div>
                                            </div>
                                            <button
                                              type="button"
                                              onClick={e => {
                                                e.stopPropagation();
                                                playNotificationTone(opt.id, profile?.uid);
                                              }}
                                              className="w-full py-1.5 rounded-lg bg-[#F0F2F5] hover:bg-[#DCEBFF] text-[#0077FF] text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                                            >
                                              <Play className="w-3 h-3" />
                                              <span>Прослушать</span>
                                            </button>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </div>
                                </>
                              )}

                              {(privacySectionModal === 'last_seen' ||
                                privacySectionModal === 'calls') && (
                                <div className="space-y-2">
                                  {(
                                    [
                                      {
                                        id: 'everyone' as PrivacyLevel,
                                        label: 'Все',
                                        desc:
                                          privacySectionModal === 'last_seen'
                                            ? 'Все пользователи видят ваш статус «В сети»'
                                            : 'Любой пользователь может позвонить вам',
                                      },
                                      {
                                        id: 'contacts' as PrivacyLevel,
                                        label: 'Только контакты',
                                        desc:
                                          privacySectionModal === 'last_seen'
                                            ? 'Видят только ваши контакты и друзья'
                                            : 'Звонить могут только контакты и друзья',
                                      },
                                      {
                                        id: 'nobody' as PrivacyLevel,
                                        label: 'Никто',
                                        desc:
                                          privacySectionModal === 'last_seen'
                                            ? 'Время последнего визита скрыто от всех'
                                            : 'Входящие звонки полностью отключены',
                                      },
                                    ]
                                  ).map(opt => {
                                    const current =
                                      privacySectionModal === 'last_seen'
                                        ? profile?.privacyLastSeen || 'everyone'
                                        : profile?.privacyCalls || 'everyone';
                                    const active = current === opt.id;
                                    return (
                                      <button
                                        key={opt.id}
                                        type="button"
                                        onClick={() => {
                                          if (privacySectionModal === 'last_seen') {
                                            void updatePublicProfile({ privacyLastSeen: opt.id });
                                          } else {
                                            void updatePublicProfile({ privacyCalls: opt.id });
                                          }
                                          setPrivacySectionModal(null);
                                        }}
                                        className={`w-full p-3.5 rounded-2xl border text-left flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                                          active
                                            ? 'bg-[#EBF3FF] border-[#0077FF] text-[#0077FF]'
                                            : 'bg-[#F7F8FA] border-[#E1E3E6] text-[#19191A] hover:border-[#0077FF]/45'
                                        }`}
                                      >
                                        <div className="min-w-0">
                                          <div className="text-sm font-bold">{opt.label}</div>
                                          <div className="text-[11px] text-[#818C99] mt-0.5">
                                            {opt.desc}
                                          </div>
                                        </div>
                                        <div
                                          className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 border ${
                                            active
                                              ? 'bg-[#0077FF] border-[#0077FF] text-white'
                                              : 'bg-white border-[#DCE1E6] text-transparent'
                                          }`}
                                        >
                                          <Check className="w-3.5 h-3.5" />
                                        </div>
                                      </button>
                                    );
                                  })}
                                </div>
                              )}

                              {privacySectionModal === 'friends' && (
                                <div className="space-y-2">
                                  {(
                                    [
                                      {
                                        id: 'everyone' as FriendsPrivacyLevel,
                                        label: 'Все',
                                        desc: 'Список друзей и подписчиков открыт всем',
                                      },
                                      {
                                        id: 'friends' as FriendsPrivacyLevel,
                                        label: 'Только друзья',
                                        desc: 'Видят только взаимные друзья',
                                      },
                                      {
                                        id: 'friends_and_followers' as FriendsPrivacyLevel,
                                        label: 'Друзья и подписчики',
                                        desc: 'Видят друзья и ваши подписчики',
                                      },
                                      {
                                        id: 'nobody' as FriendsPrivacyLevel,
                                        label: 'Никто',
                                        desc: 'Список полностью скрыт от других',
                                      },
                                    ]
                                  ).map(opt => {
                                    const active = (profile?.privacyFriends || 'everyone') === opt.id;
                                    return (
                                      <button
                                        key={opt.id}
                                        type="button"
                                        onClick={() => {
                                          void updatePublicProfile({ privacyFriends: opt.id });
                                          setPrivacySectionModal(null);
                                        }}
                                        className={`w-full p-3.5 rounded-2xl border text-left flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                                          active
                                            ? 'bg-[#EBF3FF] border-[#0077FF] text-[#0077FF]'
                                            : 'bg-[#F7F8FA] border-[#E1E3E6] text-[#19191A] hover:border-[#0077FF]/45'
                                        }`}
                                      >
                                        <div className="min-w-0">
                                          <div className="text-sm font-bold">{opt.label}</div>
                                          <div className="text-[11px] text-[#818C99] mt-0.5">
                                            {opt.desc}
                                          </div>
                                        </div>
                                        <div
                                          className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 border ${
                                            active
                                              ? 'bg-[#0077FF] border-[#0077FF] text-white'
                                              : 'bg-white border-[#DCE1E6] text-transparent'
                                          }`}
                                        >
                                          <Check className="w-3.5 h-3.5" />
                                        </div>
                                      </button>
                                    );
                                  })}
                                </div>
                              )}

                              {privacySectionModal === 'blacklist' && (
                                <div className="space-y-3">
                                  <p className="text-xs text-[#818C99]">
                                    Заблокированные пользователи не могут писать и звонить вам.
                                  </p>
                                  {blocks.length === 0 ? (
                                    <div className="p-6 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] text-center space-y-2">
                                      <Ban className="w-8 h-8 text-[#818C99] mx-auto opacity-70" />
                                      <div className="text-xs font-bold text-[#19191A]">
                                        Чёрный список пуст
                                      </div>
                                      <p className="text-[11px] text-[#818C99]">
                                        Здесь появятся пользователи, которых вы заблокируете.
                                      </p>
                                    </div>
                                  ) : (
                                    <div className="space-y-2">
                                      {blocks.map(block => {
                                        const blockedUser = usersDirectory.find(
                                          u => u.uid === block.blockedUserId
                                        );
                                        return (
                                          <div
                                            key={block.blockedUserId}
                                            className="flex items-center justify-between gap-3 p-3 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6]"
                                          >
                                            <span className="text-xs font-bold text-[#19191A] truncate">
                                              {blockedUser
                                                ? `${blockedUser.displayName} (@${blockedUser.username})`
                                                : block.blockedUserId}
                                            </span>
                                            <button
                                              type="button"
                                              onClick={() => unblockUser(block.blockedUserId)}
                                              className="px-3 py-1.5 rounded-xl bg-white border border-[#E1E3E6] hover:border-[#0077FF] text-xs font-semibold text-[#0077FF] cursor-pointer shrink-0"
                                            >
                                              Разблокировать
                                            </button>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        </div>,
                        document.body
                      )}
                  </div>
                )}

                {/* КАТЕГОРИЯ 6: УСТАНОВКА ПРИЛОЖЕНИЯ, APK И ИСТОРИЯ ВЕРСИЙ (компактное меню кнопок) */}
                {activeDesktopSettingsTab === 'install_app' && (
                  <div className="space-y-3">
                    <div className="bg-white border border-[#E1E3E6] rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
                      <div>
                        <h2 className="text-base font-bold text-[#19191A]">
                          Установка приложения
                        </h2>
                        <p className="text-xs text-[#818C99] mt-0.5">
                          Mender {APP_VERSION_FULL} · Build #{APP_BUILD_NUMBER} · APK {APK_SIZE_LABEL}
                        </p>
                      </div>

                      <div className="space-y-2">
                        <SettingsMenuRow
                          icon={<Download className="w-4.5 h-4.5" />}
                          title="Установить Mender"
                          subtitle="Windows (.exe / .bat / ярлык), Android APK и PWA"
                          value={isElectronApp() ? 'Активен' : APP_VERSION_FULL}
                          onClick={() => setInstallSectionModal('install')}
                        />

                        <SettingsMenuRow
                          icon={<Clock className="w-4.5 h-4.5" />}
                          title="История обновлений"
                          subtitle="Полный журнал релизов и изменений платформы"
                          value={`${APP_VERSION_HISTORY.length} версий`}
                          onClick={() => setInstallSectionModal('history')}
                        />

                        <SettingsMenuRow
                          icon={<HelpCircle className="w-4.5 h-4.5" />}
                          title="Все способы установки"
                          subtitle="Пошаговая инструкция для Windows и Android"
                          onClick={() => setShowInstallGuideModal(true)}
                        />
                      </div>
                    </div>

                    {installSectionModal === 'install' && (
                      <SettingsSubModal
                        title={`Установить Mender (${APP_VERSION_FULL})`}
                        subtitle={`Build #${APP_BUILD_NUMBER} · Релиз от ${APP_RELEASE_DATE}`}
                        size="xl"
                        onClose={() => setInstallSectionModal(null)}
                      >
                        <div className="p-4 rounded-2xl bg-[#EBF3FF] border border-[#0077FF]/30 space-y-3">
                          <div className="flex items-center gap-3">
                            <div className="w-11 h-11 rounded-2xl bg-[#0077FF] text-white flex items-center justify-center shrink-0 shadow-xs">
                              <Download className="w-5 h-5" />
                            </div>
                            <div>
                              <div className="text-sm font-bold text-[#0B1E36]">
                                Mender для Windows и Android
                              </div>
                              <p className="text-xs text-[#1E3A8A] mt-0.5">
                                Размер APK: {APK_SIZE_LABEL} · Полная поддержка офлайн-режима
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {isInstallable && !isElectronApp() && (
                              <button
                                type="button"
                                onClick={() => void installApp()}
                                className="px-4 py-2.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold flex items-center gap-2 cursor-pointer shadow-xs"
                              >
                                <Download className="w-4 h-4" />
                                <span>Установить на Windows (1 клик)</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={handleInstallWindowsDesktop}
                              disabled={installingWindows}
                              className="px-4 py-2.5 rounded-xl bg-[#19191A] hover:bg-[#2C3138] disabled:opacity-60 text-white text-xs font-bold flex items-center gap-2 cursor-pointer shadow-xs"
                            >
                              {installingWindows ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <Monitor className="w-4 h-4" />
                              )}
                              <span>
                                {installingWindows
                                  ? windowsDownloadProgress?.phase === 'verifying'
                                    ? 'Проверка SHA-256...'
                                    : windowsDownloadProgress && windowsDownloadProgress.total > 0
                                    ? `Скачивание ${windowsDownloadProgress.percent}%...`
                                    : 'Подготовка .exe...'
                                  : 'Установщик Windows 10/11 (.exe)'}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={handleDownloadWindowsLauncher}
                              className="px-4 py-2.5 rounded-xl bg-white hover:bg-[#F4F8FF] border border-[#0077FF]/45 text-[#0077FF] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                            >
                              <Laptop className="w-4 h-4" />
                              <span>Установить окном Windows (.bat)</span>
                            </button>
                            <button
                              type="button"
                              onClick={handleCreateDesktopShortcut}
                              className="px-4 py-2.5 rounded-xl bg-white hover:bg-[#F4F8FF] border border-[#DCE1E6] text-[#19191A] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                            >
                              <Download className="w-4 h-4 text-[#0077FF]" />
                              <span>{isElectronApp() ? 'Mender Desktop активен' : 'Ярлык на рабочий стол (.url)'}</span>
                            </button>
                            <a
                              href="/Mender-Lite-Android.apk"
                              download={`Mender-${APP_VERSION_FULL}-Android.apk`}
                              className="px-4 py-2.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold flex items-center gap-2 cursor-pointer shadow-xs"
                            >
                              <Smartphone className="w-4 h-4" />
                              <span>Скачать Android APK ({APK_SIZE_LABEL})</span>
                            </a>
                          </div>
                        </div>

                        {installingWindows && windowsDownloadProgress && (
                          <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#0077FF]/30 space-y-2">
                            <div className="flex items-center justify-between text-xs font-semibold text-[#19191A]">
                              <span>
                                {windowsDownloadProgress.phase === 'verifying'
                                  ? 'Проверка целостности файла (SHA-256)...'
                                  : windowsDownloadProgress.total > 0
                                  ? `Загрузка ${WINDOWS_EXE_DOWNLOAD_NAME} (${(
                                      windowsDownloadProgress.loaded / 1048576
                                    ).toFixed(1)} / ${(windowsDownloadProgress.total / 1048576).toFixed(
                                      1
                                    )} МБ)`
                                  : 'Подготовка защищённой загрузки установщика...'}
                              </span>
                              <span className="font-mono text-[#0077FF]">
                                {windowsDownloadProgress.percent}%
                              </span>
                            </div>
                            <div className="w-full h-2 rounded-full bg-[#E5EBF1] overflow-hidden">
                              <div
                                className="h-full bg-[#0077FF] transition-all duration-150"
                                style={{ width: `${windowsDownloadProgress.percent}%` }}
                              />
                            </div>
                          </div>
                        )}

                        {isElectronApp() && (
                          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2 font-medium">
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                            <span>
                              Запущено как программа Mender Desktop (Windows) — локальный кэш чатов, фото, скачанной музыки и видео активен, синхронизация с Web и телефоном через сервер включена.
                            </span>
                          </div>
                        )}

                        {shortcutCreatedMessage && (
                          <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#0077FF]/30 text-xs text-[#19191A] space-y-2">
                            <div>{shortcutCreatedMessage}</div>
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={handleDownloadWindowsLauncher}
                                className="px-3 py-1.5 rounded-lg bg-[#0077FF] text-white font-semibold cursor-pointer"
                              >
                                Скачать окно Windows (.bat)
                              </button>
                              <button
                                type="button"
                                onClick={handleCreateDesktopShortcut}
                                className="px-3 py-1.5 rounded-lg bg-[#EBF3FF] text-[#0077FF] font-semibold cursor-pointer"
                              >
                                Ярлык (.url)
                              </button>
                              <a
                                href={GITHUB_RELEASES_URL}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-3 py-1.5 rounded-lg bg-white text-[#19191A] font-semibold border border-[#DCE1E6]"
                              >
                                GitHub Releases (.exe)
                              </a>
                            </div>
                          </div>
                        )}
                      </SettingsSubModal>
                    )}

                    {installSectionModal === 'history' && (
                      <SettingsSubModal
                        title="История обновлений"
                        subtitle="Полный журнал релизов и изменений платформы Mender"
                        size="xl"
                        fullHeightOnDesktop
                        onClose={() => setInstallSectionModal(null)}
                      >
                        <div className="space-y-3">
                          {APP_VERSION_HISTORY.map((rel, idx) => (
                            <div
                              key={rel.version}
                              className={`p-4 rounded-xl border space-y-2 ${
                                idx === 0
                                  ? 'bg-[#EBF3FF] border-[#0077FF]/40'
                                  : 'bg-[#F7F8FA] border-[#E1E3E6]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <span className="text-xs font-extrabold text-[#0077FF] font-mono">
                                  {rel.version} · Build #{rel.buildNumber}
                                </span>
                                <span className="text-[11px] font-semibold text-[#626D7A]">
                                  {rel.date} · {rel.badge} ({rel.apkSize})
                                </span>
                              </div>
                              <div className="text-xs sm:text-sm font-bold text-[#19191A]">
                                {rel.title}
                              </div>
                              <ul className="space-y-1 text-xs text-[#3B4E66]">
                                {rel.highlights.map((h, i) => (
                                  <li key={i} className="flex items-start gap-2">
                                    <CheckCircle2 className="w-3.5 h-3.5 text-[#0077FF] shrink-0 mt-0.5" />
                                    <span>{h}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ))}
                        </div>
                      </SettingsSubModal>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {showWallpaperModal && (
        <WallpaperStudioModal onClose={() => setShowWallpaperModal(false)} />
      )}
      {createChatModalType && (
        <CreateGroupModal
          defaultType={createChatModalType}
          onClose={() => setCreateChatModalType(null)}
        />
      )}
      {showInstallGuideModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-xl border border-[#E1E3E6] animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-[#E1E3E6] pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[#0077FF] text-white flex items-center justify-center font-bold">
                  <Download className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-[#19191A]">Установка Mender на Windows и Android</h3>
                  <p className="text-xs text-[#626D7A]">Прямые кнопки установки без поиска</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowInstallGuideModal(false)}
                className="p-1 rounded-lg text-[#818C99] hover:bg-[#EDEFEF] hover:text-[#19191A] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3.5 text-xs text-[#2C3138]">
              <div className="p-3.5 rounded-xl bg-[#E5F1FF] border border-[#0077FF]/35 space-y-2.5">
                <div className="font-bold text-[#0B1E36] flex items-center gap-1.5">
                  <Monitor className="w-4 h-4 text-[#0077FF]" />
                  <span>Установить на Windows 10/11 прямо сейчас</span>
                </div>
                <p className="text-[#1E3A8A] leading-relaxed">
                  {shortcutCreatedMessage ||
                    'Выберите установку отдельным окном Windows, скачайте ярлык на Рабочий стол или проверьте готовый .exe в GitHub Releases.'}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {isInstallable && !isElectronApp() && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowInstallGuideModal(false);
                        void installApp();
                      }}
                      className="sm:col-span-2 px-3.5 py-2.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white font-bold flex items-center justify-center gap-2 cursor-pointer shadow-xs"
                    >
                      <Download className="w-4 h-4 shrink-0" />
                      <span>Установить Mender в 1 клик (отдельное окно Windows)</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleDownloadWindowsLauncher}
                    className="px-3.5 py-2.5 rounded-xl bg-[#19191A] hover:bg-[#2C3138] text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Laptop className="w-4 h-4 shrink-0" />
                    <span>Скачать окно Windows (.bat)</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCreateDesktopShortcut}
                    className="px-3.5 py-2.5 rounded-xl bg-white hover:bg-[#F5F8FF] border border-[#0077FF]/40 text-[#0077FF] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-4 h-4 shrink-0" />
                    <span>Скачать ярлык (.url)</span>
                  </button>
                  <a
                    href={typeof window !== 'undefined' ? window.location.origin : '/'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-2 rounded-xl bg-white hover:bg-[#F5F6F8] border border-[#DCE1E6] text-[#19191A] font-semibold flex items-center justify-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />
                    <span>Открыть в новой вкладке</span>
                  </a>
                  <a
                    href={GITHUB_RELEASES_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-2 rounded-xl bg-white hover:bg-[#F5F6F8] border border-[#DCE1E6] text-[#19191A] font-semibold flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />
                    <span>GitHub Releases (.exe)</span>
                  </a>
                </div>
                <p className="text-[11px] text-[#3B4E66]">
                  Подсказка: если Mender открыт внутри встроенного окна предпросмотра, нажмите «Открыть в новой вкладке» — в адресной строке Edge/Chrome сразу появится значок «Установить (⊕)».
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-bold text-[#0B1E36] flex items-center gap-1.5">
                    <Smartphone className="w-4 h-4 text-[#0077FF]" />
                    <span>Android APK — Установить на телефон</span>
                  </div>
                  <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-[#0077FF] text-white">
                    {APK_SIZE_LABEL}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <a
                    href="/Mender-Lite-Android.apk"
                    download={`Mender-${APP_VERSION_FULL}-Android.apk`}
                    className="px-3.5 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white font-bold flex items-center justify-center gap-1.5 flex-1"
                  >
                    <Download className="w-4 h-4 shrink-0" />
                    <span>Скачать Android APK</span>
                  </a>
                  <a
                    href={GITHUB_ACTIONS_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-2 rounded-xl bg-white hover:bg-[#F5F6F8] border border-[#DCE1E6] text-[#19191A] font-semibold flex items-center justify-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />
                    <span>Сборки GitHub Actions</span>
                  </a>
                </div>
                <p className="text-[#505965] leading-relaxed">
                  • <strong>Android:</strong> Скачайте <strong>Mender-Lite-Android.apk</strong> выше или нажмите <strong>«⋮»</strong> → <strong>«Добавить на главный экран»</strong>.<br />
                  • <strong>iPhone (Safari):</strong> Нажмите иконку <strong>«Поделиться»</strong> → <strong>«На экран Домой»</strong>.
                </p>
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setShowInstallGuideModal(false)}
                className="v7-btn justify-center"
              >
                <span>Закрыть</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {showDeleteAccountModal && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md p-6 space-y-4 shadow-xl border border-[#ECEFF4] animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-[#ECEFF4] pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#FFEAEA] text-[#E64646] flex items-center justify-center">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-[#19191A]">Удалить аккаунт навсегда?</h3>
                  <p className="text-xs text-[#717B8C]">Это действие нельзя отменить</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !isDeletingAccount && setShowDeleteAccountModal(false)}
                className="p-1.5 rounded-xl text-[#818C99] hover:bg-[#F2F4F8] hover:text-[#19191A] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmDeleteAccount} className="space-y-3.5">
              <div className="p-3.5 rounded-xl bg-[#FFF5F5] border border-[#FFD6D6] text-xs text-[#7A271A] space-y-1.5 leading-relaxed">
                <div className="font-bold text-[#D92D20]">Что будет удалено:</div>
                <ul className="list-disc list-inside space-y-0.5">
                  <li>Профиль <strong>{profile?.displayName}</strong> (@{profile?.username})</li>
                  <li>Приватные данные, сеансы устройств, папки и подписки</li>
                  <li>Ваши публикации, заявки в друзья и локальный кэш на устройстве</li>
                  <li>Учётная запись входа Firebase Authentication</li>
                </ul>
              </div>

              {Boolean(privateData?.pinHash) && (
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-[#5C6470]">
                    Ваш 2FA PIN-код безопасности *
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={8}
                    value={deleteAccountPin}
                    onChange={e => setDeleteAccountPin(e.target.value.replace(/\D/g, ''))}
                    placeholder="Введите PIN-код (4–8 цифр)"
                    className="v7-input font-mono"
                    disabled={isDeletingAccount}
                  />
                </div>
              )}

              {Boolean(privateData?.passwordHash) && (
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-[#5C6470]">
                    Пароль от аккаунта (для подтверждения) *
                  </label>
                  <input
                    type="password"
                    value={deleteAccountPassword}
                    onChange={e => setDeleteAccountPassword(e.target.value)}
                    placeholder="Введите текущий пароль"
                    className="v7-input"
                    disabled={isDeletingAccount}
                    required
                  />
                </div>
              )}

              <div className="space-y-1">
                <label className="text-xs font-semibold text-[#5C6470]">
                  Введите слово <span className="font-mono font-bold text-[#E64646]">УДАЛИТЬ</span> для подтверждения *
                </label>
                <input
                  type="text"
                  value={deleteConfirmWord}
                  onChange={e => setDeleteConfirmWord(e.target.value)}
                  placeholder="УДАЛИТЬ"
                  className="v7-input font-mono uppercase"
                  disabled={isDeletingAccount}
                />
              </div>

              {deleteAccountError && (
                <div className="text-xs font-semibold text-[#E64646] bg-[#FFEAEA] border border-[#FFCCCC] rounded-xl px-3 py-2">
                  {deleteAccountError}
                </div>
              )}

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowDeleteAccountModal(false)}
                  disabled={isDeletingAccount}
                  className="px-4 py-2 rounded-xl bg-[#F2F4F8] hover:bg-[#E5E8EF] text-xs font-semibold text-[#19191A] cursor-pointer"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={
                    isDeletingAccount ||
                    deleteConfirmWord.trim().toUpperCase() !== 'УДАЛИТЬ'
                  }
                  className="px-4 py-2 rounded-xl bg-[#E64646] hover:bg-[#D92D20] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  {isDeletingAccount ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Удаление...</span>
                    </>
                  ) : (
                    <>
                      <Trash2 className="w-4 h-4" />
                      <span>Удалить навсегда</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showQrScannerModal && (
        <QrLinkScannerModal
          onClose={() => setShowQrScannerModal(false)}
          onLinked={res => {
            setQrLinkSuccessToast(
              res.requires6DigitCode && res.verificationCode
                ? `Для входа на «${res.deviceName}» введите 6-код: ${res.verificationCode}`
                : `Устройство «${res.deviceName}» подтверждено и подключается к вашему аккаунту.`
            );
          }}
        />
      )}

      {showMyProfileQrModal && (
        <MyProfileQrModal onClose={() => setShowMyProfileQrModal(false)} />
      )}

      <MobileNavCustomizerModal
        isOpen={showMobileNavMenuModal}
        onClose={() => setShowMobileNavMenuModal(false)}
      />

      <ChatFolderModal
        isOpen={chatFolderModalOpen}
        onClose={() => {
          setChatFolderModalOpen(false);
          setEditingChatFolder(null);
        }}
        editingFolder={editingChatFolder}
        chats={chats.filter(c => !c.isArchived)}
        onSave={async data => {
          if (editingChatFolder) {
            await updateChatFolder(editingChatFolder.folderId, data);
            setChatFolderNotice(`Папка «${data.name}» обновлена`);
          } else {
            await createChatFolder(data);
            setChatFolderNotice(`Папка «${data.name}» создана`);
          }
          window.setTimeout(() => setChatFolderNotice(null), 2200);
        }}
        onDelete={async folderId => {
          await deleteChatFolder(folderId);
          setChatFolderNotice('Папка удалена');
          window.setTimeout(() => setChatFolderNotice(null), 2200);
        }}
      />

      <ProfileFoldersModal
        open={allProfileFoldersModalOpen}
        title="Папки публикаций"
        folders={myProfileFolders}
        posts={baseProfilePosts}
        activeFolderId={selectedFolderId}
        canEdit={true}
        privacyLabel={getContentPrivacyLabel(profile?.privacyFolders)}
        onOpenPrivacy={() => {
          setSection('settings');
          setSettingsSubTab('privacy');
        }}
        onSelectFolder={id => setSelectedFolderId(id)}
        onCreateFolder={async name => createProfileFolder(name)}
        onDeleteFolder={id => {
          if (selectedFolderId === id) setSelectedFolderId('all');
          deleteProfileFolder(id);
        }}
        onClose={() => setAllProfileFoldersModalOpen(false)}
      />

      <ContentPrivacyModal
        open={contentPrivacyModalTarget !== null}
        title={
          contentPrivacyModalTarget === 'highlights'
            ? 'Кто может смотреть «Актуальное»'
            : 'Кто может смотреть мои папки'
        }
        subtitle={
          contentPrivacyModalTarget === 'highlights'
            ? 'Выберите, кому видны подборки историй в профиле'
            : 'Выберите, кому видны папки публикаций в профиле'
        }
        value={
          (contentPrivacyModalTarget === 'highlights'
            ? profile?.privacyHighlights
            : profile?.privacyFolders) || 'everyone'
        }
        onSelect={(next: ContentPrivacyLevel) => {
          if (contentPrivacyModalTarget === 'highlights') {
            void updatePublicProfile({ privacyHighlights: next });
          } else if (contentPrivacyModalTarget === 'folders') {
            void updatePublicProfile({ privacyFolders: next });
          }
        }}
        onClose={() => setContentPrivacyModalTarget(null)}
      />

      {selfConnectionsModalTab !== null && (
        <div
          className="fixed inset-0 z-[65] bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setSelfConnectionsModalTab(null)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md bg-white border border-[#E1E3E6] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[82vh]"
          >
            <div className="px-4 py-3.5 border-b border-[#E1E3E6] flex items-center justify-between bg-[#F7F8FA]">
              <div className="flex items-center gap-2 min-w-0">
                <Users className="w-4 h-4 text-[#0077FF] shrink-0" />
                <span className="text-sm font-bold text-[#19191A] truncate">
                  Мои друзья и подписчики
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelfConnectionsModalTab(null)}
                className="p-1.5 rounded-xl text-[#818C99] hover:text-[#19191A] hover:bg-[#EDEFEF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-4 pt-3 pb-2 border-b border-[#F2F3F5] flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelfConnectionsModalTab('friends')}
                className={`flex-1 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                  selfConnectionsModalTab === 'friends'
                    ? 'bg-[#0077FF] text-white'
                    : 'bg-[#F0F2F5] text-[#656565] hover:bg-[#E5E7E8]'
                }`}
              >
                Друзья ({friendsUids.length})
              </button>
              <button
                type="button"
                onClick={() => setSelfConnectionsModalTab('followers')}
                className={`flex-1 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                  selfConnectionsModalTab === 'followers'
                    ? 'bg-[#0077FF] text-white'
                    : 'bg-[#F0F2F5] text-[#656565] hover:bg-[#E5E7E8]'
                }`}
              >
                Подписчики ({incomingFollowers.length})
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {selfConnectionsModalTab === 'friends' ? (
                friendsUids.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[#818C99]">
                    У вас пока нет добавленных друзей.
                  </div>
                ) : (
                  friendsUids.map(fUid => {
                    const dirUser = usersDirectory.find(u => u.uid === fUid);
                    const conn = connections.find(c => c.peerUid === fUid);
                    const displayName = dirUser?.displayName || conn?.displayName || 'Пользователь';
                    const username = dirUser?.username || conn?.username || 'user';
                    const avatarUrl = dirUser?.avatarUrl || conn?.avatarUrl || '';
                    return (
                      <div
                        key={fUid}
                        className="p-2.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] flex items-center justify-between gap-2"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setSelfConnectionsModalTab(null);
                            openUserProfile(dirUser || fUid);
                          }}
                          className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer group"
                        >
                          <Avatar
                            src={avatarUrl}
                            name={displayName}
                            className="w-10 h-10 rounded-full shrink-0 border border-[#E1E3E6]"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-bold text-[#19191A] group-hover:text-[#0077FF] truncate">
                              {displayName}
                            </div>
                            <div className="text-[11px] text-[#818C99] truncate">
                              @{username}
                            </div>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => void removeFriend(fUid)}
                          className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-[#FFEAEA] border border-[#E1E3E6] hover:border-[#FFCCCC] text-[11px] font-semibold text-[#656565] hover:text-[#E64646] cursor-pointer shrink-0"
                        >
                          Удалить
                        </button>
                      </div>
                    );
                  })
                )
              ) : incomingFollowers.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#818C99]">
                  У вас пока нет подписчиков.
                </div>
              ) : (
                incomingFollowers.map(req => {
                  const dirUser = usersDirectory.find(u => u.uid === req.fromUid);
                  const displayName = dirUser?.displayName || req.fromName;
                  const username = dirUser?.username || req.fromUsername;
                  const avatarUrl = dirUser?.avatarUrl || req.fromAvatar;
                  return (
                    <div
                      key={req.requestId}
                      className="p-2.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] flex items-center justify-between gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelfConnectionsModalTab(null);
                          openUserProfile(dirUser || req.fromUid);
                        }}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer group"
                      >
                        <Avatar
                          src={avatarUrl}
                          name={displayName}
                          className="w-10 h-10 rounded-full shrink-0 border border-[#E1E3E6]"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-[#19191A] group-hover:text-[#0077FF] truncate">
                            {displayName}
                          </div>
                          <div className="text-[11px] text-[#818C99] truncate">
                            @{username}
                          </div>
                        </div>
                      </button>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void subscribeBackAndBefriend(req)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#0077FF] hover:bg-[#0066EA] text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Стать другом
                        </button>
                        <button
                          type="button"
                          onClick={() => void declineFriendRequest(req, true)}
                          className="p-1.5 rounded-lg bg-white hover:bg-[#FFEAEA] border border-[#E1E3E6] text-[#818C99] hover:text-[#E64646] cursor-pointer"
                          title="Убрать из подписчиков"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="px-4 py-3 border-t border-[#E1E3E6] bg-[#F7F8FA] flex items-center justify-between gap-2 text-[11px]">
              <span className="text-[#818C99]">
                Видимость:{' '}
                <strong className="text-[#19191A]">
                  {profile?.privacyFriends === 'friends'
                    ? 'Только друзья'
                    : profile?.privacyFriends === 'friends_and_followers'
                    ? 'Друзья и подписчики'
                    : profile?.privacyFriends === 'nobody'
                    ? 'Скрыто от всех'
                    : 'Все'}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelfConnectionsModalTab(null);
                  setSection('settings');
                  setSettingsSubTab('privacy');
                }}
                className="font-semibold text-[#0077FF] hover:underline cursor-pointer shrink-0"
              >
                Настроить приватность
              </button>
            </div>
          </div>
        </div>
      )}

      {photoLightbox && (
        <div
          className="fixed inset-0 z-[70] bg-black/90 backdrop-blur-sm flex flex-col items-center justify-center p-4"
          onClick={() => setPhotoLightbox(null)}
        >
          <div className="w-full max-w-4xl flex items-center justify-between text-white pb-3">
            <span className="text-sm font-semibold truncate">{photoLightbox.title}</span>
            <button
              type="button"
              onClick={() => setPhotoLightbox(null)}
              className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              title="Закрыть"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <img
            src={photoLightbox.url}
            alt={photoLightbox.title}
            onClick={e => e.stopPropagation()}
            className="max-w-full max-h-[82vh] rounded-2xl object-contain shadow-2xl"
          />
        </div>
      )}
      {showNetworkMenuModal && (
        <NetworkMenuModal
          onClose={() => setShowNetworkMenuModal(false)}
          onApplied={async message => {
            setNetworkSelection(getSavedNetworkSelection());
            setServerOriginNotice(message);
            await Promise.all([checkNetworkNow(), refreshBackendHealth()]);
          }}
        />
      )}

      <RecordingsFolderModal
        open={recordingsFolderModalOpen}
        onClose={() => setRecordingsFolderModalOpen(false)}
        initialTab="security"
        onOpenAccountPasswordSettings={() => {
          setSection('settings');
          setSettingsSubTab('password_2fa');
          setSecuritySectionModal('password');
        }}
      />
    </div>
  );
};
