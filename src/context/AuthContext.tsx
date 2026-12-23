import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  User as FirebaseUser,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signInWithCredential,
  GoogleAuthProvider,
  getRedirectResult,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  updateProfile as updateFirebaseAuthProfile,
  signInWithPhoneNumber,
  signInWithCustomToken,
  RecaptchaVerifier,
  ConfirmationResult,
  signOut,
  deleteUser,
  EmailAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  limit,
  onSnapshot,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  authPersistenceReady,
  db,
  googleProvider,
  handleFirestoreError,
  isRecoverableFirestoreWatchError,
  isTargetIdCollisionError,
  OperationType,
} from '../firebase';
import {
  UserPublic,
  UserPrivate,
  UserBlock,
  Subscription,
  FriendRequest,
  PrivacyLevel,
  FriendsPrivacyLevel,
  ContentPrivacyLevel,
  UserConnection,
  UserStatus,
  UserSessionDoc,
  RecoveryCodeRecord,
  PasswordRecoveryRequestDoc,
  MenderPlusStatusPayload,
} from '../types';
import {
  getMenderPlusState,
  type MenderPlusBadgeStyle,
  type MenderPlusComputedState,
} from '../utils/menderPlus';
import {
  generateSalt,
  hashPin,
  verifyPinHash,
  hashPassword,
  verifyPasswordHash,
  deriveUidFromEmail,
  sanitizeId,
  generateUniqueRecoveryCodesClient,
  findMatchingRecoveryCodeClient,
  normalizeRecoveryCodeInput,
  isValidRecoveryCodeFormat,
} from '../utils/crypto';
import { uploadMediaFile } from '../utils/media';
import {
  CallRingtoneId,
  NotificationToneId,
  normalizeCallRingtoneId,
  normalizeNotificationToneId,
  saveCallRingtone,
  saveNotificationTone,
} from '../utils/soundEffects';
import {
  sendSystemLoginSecurityNotification,
  sendSecurityEventNotification,
  getDeviceDetailsString,
  appendLocalSecurityMessage,
  getSecurityChatId,
} from '../utils/securityNotifications';
import { resolveApiUrl, getActiveApiOrigin } from '../utils/api';
import { getMenderDesktop, REMOTE_MENDER_ORIGIN } from '../utils/electron';
import {
  getBackendMode,
  markFirebaseLatency,
  markFirebaseFailure,
  isFirebaseDegradedError,
  relayWriteBatch,
  relayReadCollection,
} from '../utils/serverFailover';
import { clearUserOfflineSnapshots } from '../utils/offlineSync';
import {
  isLocalModeEnabled,
  setLocalModeEnabled,
  subscribeLocalMode,
  hasPendingCloudSyncOffer,
  markPendingCloudSyncOffer,
  subscribePendingCloudSyncOffer,
} from '../utils/appMode';
import firebaseConfig from '../../firebase-applet-config.json';

const EMAIL_SESSION_STORAGE_KEY = 'mender_email_session_v1';
const RELAY_LOCAL_UID_STORAGE_KEY = 'mender_relay_local_uid';
const RELAY_SYNC_TOKEN_PREFIX = 'mender_relay_sync_token_';
const LOCAL_ACCOUNTS_STORAGE_KEY = 'mender_local_accounts_v1';
const MAX_PIN_ATTEMPTS = 5;
const PIN_LOCKOUT_DURATION_MS = 60000; // Base 60s lockout after 5 wrong attempts

function computePinLockoutDurationMs(attempts: number): number {
  if (attempts < MAX_PIN_ATTEMPTS) return 0;
  if (attempts === 5) return 60 * 1000;
  if (attempts === 6) return 2 * 60 * 1000;
  if (attempts === 7) return 5 * 60 * 1000;
  return 15 * 60 * 1000;
}

function isWeakPinPattern(cleanPin: string): boolean {
  if (/^(\d)\1+$/.test(cleanPin)) return true;
  if ('0123456789'.includes(cleanPin) || '9876543210'.includes(cleanPin)) return true;
  if (/^(\d)(\d)\1\2(?:\1\2)?$/.test(cleanPin)) return true;
  if (/^(\d)\1(\d)\2(\d)\3$/.test(cleanPin)) return true;
  const trivialPins = new Set([
    '0123',
    '1234',
    '4321',
    '2580',
    '0852',
    '1357',
    '2468',
    '1122',
    '2211',
    '123456',
    '654321',
    '012345',
    '258025',
    '12345678',
    '87654321',
  ]);
  return trivialPins.has(cleanPin);
}

interface LocalAccountRecord {
  uid: string;
  normalizedEmail: string;
  publicDoc: Omit<UserPublic, 'createdAt' | 'updatedAt'> & { createdAtMs: number; updatedAtMs: number };
  privateDoc: Omit<UserPrivate, 'createdAt' | 'updatedAt'> & { createdAtMs: number; updatedAtMs: number };
}

function readLocalAccountsMap(): Record<string, LocalAccountRecord> {
  let map: Record<string, LocalAccountRecord> = {};
  try {
    const raw = localStorage.getItem(LOCAL_ACCOUNTS_STORAGE_KEY);
    if (raw) {
      map = JSON.parse(raw) as Record<string, LocalAccountRecord>;
    }
  } catch {
    map = {};
  }
  try {
    const nowMs = Date.now();
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('mender_offline_profile_')) {
        const uid = key.slice('mender_offline_profile_'.length);
        if (uid && !map[uid]) {
          const pubRaw = localStorage.getItem(key);
          const privRaw = localStorage.getItem(`mender_offline_private_${uid}`);
          if (pubRaw) {
            const pub = JSON.parse(pubRaw) as UserPublic;
            const priv = privRaw ? (JSON.parse(privRaw) as UserPrivate) : null;
            const email = (priv?.email || `${pub.username || uid}@mender.app`).toLowerCase();
            map[uid] = {
              uid,
              normalizedEmail: email,
              publicDoc: { ...pub, createdAtMs: nowMs, updatedAtMs: nowMs },
              privateDoc: {
                uid,
                email,
                phone: priv?.phone || '',
                pinHash: priv?.pinHash || '',
                pinSalt: priv?.pinSalt || '',
                passwordHash: priv?.passwordHash,
                passwordSalt: priv?.passwordSalt,
                darkMode: Boolean(priv?.darkMode),
                notificationsEnabled: priv?.notificationsEnabled !== false,
                soundEnabled: priv?.soundEnabled !== false,
                twoFactorEnabled: Boolean(priv?.pinHash && priv?.twoFactorEnabled !== false),
                qr6CodeEnabled: Boolean(priv?.qr6CodeEnabled),
                createdAtMs: nowMs,
                updatedAtMs: nowMs,
              },
            };
          }
        }
      }
    }
  } catch {
    // ignore storage scan errors
  }
  return map;
}

function writeLocalAccountsMap(map: Record<string, LocalAccountRecord>): void {
  try {
    localStorage.setItem(LOCAL_ACCOUNTS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

function isCloudAuthUser(uid?: string | null): boolean {
  return Boolean(!isLocalModeEnabled() && auth.currentUser && uid && auth.currentUser.uid === uid);
}

function getPinVerifiedStorageKey(uid?: string | null): string {
  return uid ? `mender_pin_verified_${uid}` : 'mender_pin_verified';
}

function getPinAttemptsStorageKey(uid?: string | null): string {
  return uid ? `mender_pin_attempts_${uid}` : 'mender_pin_attempts';
}

function getPinLockoutStorageKey(uid?: string | null): string {
  return uid ? `mender_pin_lockout_${uid}` : 'mender_pin_lockout';
}

export type AppThemeMode = 'light' | 'dark' | 'custom';

export interface SessionUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  phoneNumber: string | null;
}

export interface QrLinkSessionChallenge {
  sessionId: string;
  desktopSecret: string;
  qrPayload: string;
  expiresAt: number;
  ttlSeconds: number;
}

export interface QrLinkPollResult {
  status: 'pending' | 'scanned' | 'awaiting_code' | 'approved' | 'cancelled' | 'expired' | 'consumed';
  expiresAt?: number;
  scannedAt?: number;
  requires6DigitCode?: boolean;
  attemptsLeft?: number;
  error?: string;
}

export interface QrLinkInspectResult {
  sessionId: string;
  deviceName: string;
  expiresAt: number;
  createdAtMs: number;
}

export interface QrLinkConfirmResult {
  sessionId: string;
  deviceName: string;
  status: 'approved' | 'awaiting_code';
  authMode?: 'firebase_custom_token' | 'session_relay';
  requires6DigitCode?: boolean;
  verificationCode?: string;
  codeExpiresAt?: number;
}

export interface BackendHealthStatus {
  reachable: boolean;
  origin: string;
  customAuthConfigured: boolean;
  firebaseProjectId: string;
  firestoreDatabaseId: string;
  expectedProjectId: string;
  expectedDatabaseId: string;
  databaseMatch: boolean;
  checkedAt: number | null;
  error?: string;
}

export interface RecoveryChallengeInfo {
  challengeId: string;
  recoverySecret: string;
  challengeToken: string;
  expiresAt: number;
  ttlSeconds: number;
  hasTrustedDevices: boolean;
  trustedDevicesCount: number;
  hasRecoveryCodes: boolean;
  unusedRecoveryCodesCount: number;
  authMode: 'firebase_custom_token' | 'session_relay' | 'local';
}

export interface RecoveryStatusResult {
  status: 'pending' | 'approved' | 'rejected' | 'consumed' | 'expired' | 'locked';
  expiresAt?: number;
  attemptsLeft?: number;
  verifiedMethod?: 'trusted_device' | 'recovery_code';
  approvedDevice?: string;
}

export interface PendingRecoveryRequestItem {
  challengeId: string;
  uid: string;
  requesterDevice: string;
  createdAtMs: number;
  expiresAtMs: number;
  status: string;
  source: 'firestore' | 'server' | 'local';
}

interface AuthContextType {
  firebaseUser: SessionUser | FirebaseUser | null;
  profile: UserPublic | null;
  privateData: UserPrivate | null;
  themeMode: AppThemeMode;
  customThemeBgColor: string;
  customThemeBgImage: string;
  customThemeCardTone: 'light' | 'dark';
  liquidGlassEnabled: boolean;
  setThemeMode: (mode: AppThemeMode) => void;
  setCustomThemeBgColor: (color: string) => void;
  setCustomThemeBgImage: (url: string) => void;
  setCustomThemeCardTone: (tone: 'light' | 'dark') => void;
  setLiquidGlassEnabled: (enabled: boolean) => void;
  blocks: UserBlock[];
  subscriptions: Subscription[];
  connections: UserConnection[];
  friendRequests: FriendRequest[];
  incomingFriendRequests: FriendRequest[];
  incomingFollowers: FriendRequest[];
  outgoingFriendRequests: FriendRequest[];
  friendsUids: string[];
  getFriendStatus: (targetUid: string) => 'none' | 'friends' | 'incoming_pending' | 'outgoing_pending' | 'declined';
  sendFriendRequest: (targetUser: UserPublic) => Promise<void>;
  acceptFriendRequest: (requestOrUid: FriendRequest | string) => Promise<void>;
  subscribeBackAndBefriend: (targetOrRequest: FriendRequest | UserPublic | string) => Promise<void>;
  declineFriendRequest: (requestOrUid: FriendRequest | string, removeCompletely?: boolean) => Promise<void>;
  cancelFriendRequest: (requestOrUid: FriendRequest | string) => Promise<void>;
  removeFriend: (friendUid: string) => Promise<void>;
  fetchUserConnections: (targetUser: UserPublic) => Promise<{
    friends: UserConnection[];
    followers: UserConnection[];
    hiddenByPrivacy: boolean;
    privacy: FriendsPrivacyLevel;
    viewerIsFriend: boolean;
    viewerIsFollower: boolean;
  }>;
  isAuthReady: boolean;
  isCloudSession: boolean;
  localMode: boolean;
  setLocalMode: (enabled: boolean) => void;
  pendingCloudSyncOffer: boolean;
  dismissCloudSyncOffer: () => void;
  isRelayLocalSession: boolean;
  relaySyncToken: string | null;
  getSyncAuthHeader: () => Promise<Record<string, string>>;
  backendHealth: BackendHealthStatus;
  refreshBackendHealth: () => Promise<BackendHealthStatus>;
  isEmailVerificationPending: boolean;
  resendVerificationEmail: () => Promise<void>;
  refreshEmailVerification: () => Promise<boolean>;
  isPinVerified: boolean;
  needsOnboarding: boolean;
  needsPinSetup: boolean;
  failedPinAttempts: number;
  maxPinAttempts: number;
  pinLockoutSecondsLeft: number;
  authError: string | null;
  clearAuthError: () => void;
  loginWithEmailAccount: (email: string, password: string) => Promise<void>;
  registerWithEmailAccount: (params: {
    email: string;
    displayName: string;
    username?: string;
    password: string;
    pin2FA?: string;
  }) => Promise<void>;
  loginWithQuickEmail: (email: string, displayName?: string, pin?: string) => Promise<void>;
  loginInstantDemo: () => Promise<void>;
  loginWithGoogle: () => Promise<void>;
  sendPhoneOtp: (phoneNumber: string, recaptchaContainerId: string) => Promise<void>;
  confirmPhoneOtp: (code: string) => Promise<void>;
  completeOnboardingProfile: (params: {
    displayName: string;
    username: string;
    bio: string;
    phone: string;
    pin: string;
    avatarFile?: File | null;
  }) => Promise<void>;
  changeAccountPassword: (
    newPassword: string,
    currentPassword?: string,
    confirmPassword?: string,
    isRecoveryAfter5Attempts?: boolean,
    securityVerification?: {
      otpCode?: string;
      expectedOtpCode?: string;
      pin2FA?: string;
      recoveryCode?: string;
      useGoogleReauth?: boolean;
    }
  ) => Promise<void>;
  newlyIssuedRecoveryCodes: string[];
  dismissNewlyIssuedRecoveryCodes: () => void;
  regenerateRecoveryCodes: (params?: { currentPassword?: string; pin2FA?: string }) => Promise<string[]>;
  pendingRecoveryRequests: PendingRecoveryRequestItem[];
  respondToRecoveryRequest: (challengeId: string, decision: 'approve' | 'reject') => Promise<void>;
  requestPasswordRecoveryChallenge: (params: {
    username: string;
    email?: string;
    displayName?: string;
    secondaryValue?: string;
  }) => Promise<RecoveryChallengeInfo>;
  pollPasswordRecoveryStatus: (challengeId: string, recoverySecret: string) => Promise<RecoveryStatusResult>;
  verifyRecoveryCodeStep: (params: {
    challengeId: string;
    recoverySecret: string;
    recoveryCode: string;
  }) => Promise<{ verifiedMethod: 'recovery_code'; codeHint: string }>;
  resetForgottenPassword: (params: {
    challengeId: string;
    recoverySecret: string;
    username: string;
    email?: string;
    displayName?: string;
    secondaryValue?: string;
    newPassword: string;
    confirmPassword: string;
    recoveryCode?: string;
  }) => Promise<{ revokedSessionsCount: number; remainingRecoveryCodesCount: number }>;
  setupOrChangePin: (newPin: string, currentPin?: string) => Promise<void>;
  verifySessionPin: (pin: string) => Promise<boolean>;
  verifySecurityPinAction: (pin: string) => Promise<{
    ok: boolean;
    locked: boolean;
    lockoutSecondsLeft: number;
    attemptsLeft: number;
  }>;
  resetPinWithReauth: (
    currentPin?: string,
    ownerVerification?: {
      accountPassword?: string;
      recoveryCode?: string;
      useGoogleReauth?: boolean;
      trustedDeviceChallenge?: {
        challengeId: string;
        recoverySecret: string;
      };
    }
  ) => Promise<void>;
  toggleTwoFactorPin: (enabled: boolean, currentPin?: string) => Promise<void>;
  toggleQr6CodeProtection: (enabled: boolean, currentPin?: string) => Promise<void>;
  lockSessionWithPin: () => void;
  updatePublicProfile: (updates: {
    displayName?: string;
    username?: string;
    bio?: string;
    bannerUrl?: string;
    bannerFile?: File | null;
    status?: UserStatus;
    privacyLastSeen?: PrivacyLevel;
    privacyPhoto?: PrivacyLevel;
    privacyCalls?: PrivacyLevel;
    privacyFriends?: FriendsPrivacyLevel;
    privacyHighlights?: ContentPrivacyLevel;
    privacyFolders?: ContentPrivacyLevel;
    isPrivateAccount?: boolean;
    relationshipMode?: 'friends' | 'subscribers';
    avatarFile?: File | null;
  }) => Promise<void>;
  updatePrivatePreferences: (updates: {
    phone?: string;
    darkMode?: boolean;
    notificationsEnabled?: boolean;
    soundEnabled?: boolean;
    callRingtoneId?: CallRingtoneId;
    notificationToneId?: NotificationToneId;
    qr6CodeEnabled?: boolean;
    navOrder?: string[];
    navButtonShape?: string;
    navPlusStyle?: string;
    quickReactions?: string[];
  }) => Promise<void>;
  blockUser: (targetUid: string, reason?: string) => Promise<void>;
  unblockUser: (targetUid: string) => Promise<void>;
  isUserBlocked: (targetUid: string) => boolean;
  toggleSubscription: (targetId: string, targetType: 'user' | 'channel') => Promise<void>;
  isSubscribed: (targetId: string) => boolean;
  submitReport: (
    targetId: string,
    targetType:
      | 'user'
      | 'chat'
      | 'post'
      | 'message'
      | 'video'
      | 'video_comment'
      | 'community'
      | 'community_post',
    reason: string
  ) => Promise<void>;
  userSessions: UserSessionDoc[];
  currentSessionId: string;
  terminateSession: (sessionId: string) => Promise<void>;
  terminateAllOtherSessions: () => Promise<void>;
  createQrLoginSession: () => Promise<QrLinkSessionChallenge>;
  pollQrLoginStatus: (sessionId: string, desktopSecret: string) => Promise<QrLinkPollResult>;
  verifyQrLoginCode: (
    sessionId: string,
    desktopSecret: string,
    code: string
  ) => Promise<{ status: 'approved' }>;
  cancelQrLoginSession: (sessionId: string, desktopSecret: string) => Promise<void>;
  inspectQrLinkPayload: (qrPayload: string) => Promise<QrLinkInspectResult>;
  confirmQrLinkPayload: (qrPayload: string) => Promise<QrLinkConfirmResult>;
  cancelQrLinkByMobile: (qrPayload: string) => Promise<void>;
  menderPlus: MenderPlusComputedState;
  menderPlusServerStatus: MenderPlusStatusPayload | null;
  refreshMenderPlusStatus: () => Promise<MenderPlusStatusPayload | null>;
  claimMenderPlusTrial: (trialDays?: 90 | 180 | 365) => Promise<MenderPlusStatusPayload>;
  updateMenderPlusBadge: (params: {
    badgeStyle?: MenderPlusBadgeStyle;
    showBadge?: boolean;
  }) => Promise<void>;
  logout: () => Promise<void>;
  deleteAccount: (params?: { password?: string; pin?: string }) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<SessionUser | FirebaseUser | null>(null);
  const recoverySessionStateRef = React.useRef<
    Map<
      string,
      {
        uid: string;
        username: string;
        email: string;
        recoverySecret: string;
        challengeToken: string;
        mode: 'firebase_custom_token' | 'session_relay' | 'local';
      }
    >
  >(new Map());
  const sessionCreatedAtMsRef = React.useRef<number>((() => {
    try {
      const stored = Number(localStorage.getItem('mender_current_session_created_at_ms') || '0');
      if (stored > 0) return stored;
      const now = Date.now();
      localStorage.setItem('mender_current_session_created_at_ms', String(now));
      return now;
    } catch {
      return Date.now();
    }
  })());
  const googlePopupInFlightRef = React.useRef<boolean>(false);
  const [newlyIssuedRecoveryCodes, setNewlyIssuedRecoveryCodes] = useState<string[]>([]);
  const [pendingRecoveryRequests, setPendingRecoveryRequests] = useState<PendingRecoveryRequestItem[]>([]);
  const [profile, setProfile] = useState<UserPublic | null>(null);
  const [privateData, setPrivateData] = useState<UserPrivate | null>(null);
  const [menderPlusServerStatus, setMenderPlusServerStatus] =
    useState<MenderPlusStatusPayload | null>(null);
  const [menderPlusTickMs, setMenderPlusTickMs] = useState<number>(() => Date.now());
  const [blocks, setBlocks] = useState<UserBlock[]>([]);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [connections, setConnections] = useState<UserConnection[]>([]);
  const backfilledConnPairsRef = useRef<Map<string, string>>(new Map());
  const [friendRequests, setFriendRequests] = useState<FriendRequest[]>([]);
  const [userSessions, setUserSessions] = useState<UserSessionDoc[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState<string>(() => {
    let sid = localStorage.getItem('mender_current_session_id');
    if (!sid) {
      sid = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      localStorage.setItem('mender_current_session_id', sid);
      try {
        localStorage.setItem('mender_current_session_created_at_ms', String(Date.now()));
      } catch {
        // ignore
      }
    }
    return sid;
  });
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [isPinVerified, setIsPinVerified] = useState<boolean>(false);
  const [failedPinAttempts, setFailedPinAttempts] = useState<number>(0);
  const [pinLockoutSecondsLeft, setPinLockoutSecondsLeft] = useState<number>(0);
  const [confirmationResult, setConfirmationResult] = useState<ConfirmationResult | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [localMode, setLocalModeState] = useState<boolean>(() => isLocalModeEnabled());
  const [pendingCloudSyncOffer, setPendingCloudSyncOfferState] = useState<boolean>(() =>
    hasPendingCloudSyncOffer()
  );

  useEffect(() => {
    const unsubMode = subscribeLocalMode((enabled, previous) => {
      setLocalModeState(enabled);
      if (previous && !enabled) {
        setPendingCloudSyncOfferState(true);
      }
    });
    const unsubOffer = subscribePendingCloudSyncOffer(pending => {
      setPendingCloudSyncOfferState(pending);
    });
    return () => {
      unsubMode();
      unsubOffer();
    };
  }, []);

  const setLocalMode = useCallback((enabled: boolean) => {
    const prev = isLocalModeEnabled();
    setLocalModeEnabled(enabled);
    setLocalModeState(enabled);
    if (prev && !enabled) {
      setPendingCloudSyncOfferState(true);
    }
  }, []);

  const dismissCloudSyncOffer = useCallback(() => {
    markPendingCloudSyncOffer(false);
    setPendingCloudSyncOfferState(false);
  }, []);

  const [relayLocalUid, setRelayLocalUid] = useState<string | null>(() => {
    try {
      return localStorage.getItem(RELAY_LOCAL_UID_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [relaySyncToken, setRelaySyncToken] = useState<string | null>(() => {
    try {
      const uid = localStorage.getItem(RELAY_LOCAL_UID_STORAGE_KEY);
      return uid ? localStorage.getItem(`${RELAY_SYNC_TOKEN_PREFIX}${uid}`) : null;
    } catch {
      return null;
    }
  });
  const [backendHealth, setBackendHealth] = useState<BackendHealthStatus>(() => ({
    reachable: false,
    origin: getActiveApiOrigin(),
    customAuthConfigured: false,
    firebaseProjectId: firebaseConfig.projectId,
    firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
    expectedProjectId: firebaseConfig.projectId,
    expectedDatabaseId: firebaseConfig.firestoreDatabaseId,
    databaseMatch: true,
    checkedAt: null,
  }));
  const lastSyncedDarkModeRef = React.useRef<boolean | null>(null);
  const themeModeRef = React.useRef<AppThemeMode>('light');
  const isDeletingAccountRef = useRef<boolean>(false);
  const registeringUidRef = useRef<string | null>(null);
  const seenCloudPublicDocRef = useRef<string | null>(null);

  const purgeLocalAccountStorage = useCallback(async (targetUid: string, emailHint?: string) => {
    const localMap = readLocalAccountsMap();
    let mapChanged = false;
    const cleanEmailHint = (emailHint || '').trim().toLowerCase();
    for (const [key, record] of Object.entries(localMap)) {
      if (
        record.uid === targetUid ||
        (cleanEmailHint &&
          (key.toLowerCase() === cleanEmailHint ||
            String(record.normalizedEmail || '').toLowerCase() === cleanEmailHint))
      ) {
        delete localMap[key];
        mapChanged = true;
      }
    }
    if (mapChanged) {
      writeLocalAccountsMap(localMap);
    }

    const keysToRemove = [
      EMAIL_SESSION_STORAGE_KEY,
      RELAY_LOCAL_UID_STORAGE_KEY,
      'mender_current_session_created_at_ms',
      `mender_offline_profile_${targetUid}`,
      `mender_offline_private_${targetUid}`,
      `mender_offline_friend_requests_${targetUid}`,
      `mender_offline_connections_${targetUid}`,
      `mender_chat_prefs_${targetUid}`,
      `mender_chat_folders_${targetUid}`,
      `mender_chat_mute_${targetUid}`,
      `${RELAY_SYNC_TOKEN_PREFIX}${targetUid}`,
      getPinVerifiedStorageKey(targetUid),
      getPinAttemptsStorageKey(targetUid),
      getPinLockoutStorageKey(targetUid),
    ];
    keysToRemove.forEach(k => {
      try {
        localStorage.removeItem(k);
        sessionStorage.removeItem(k);
      } catch {
        // ignore
      }
    });
    try {
      sessionStorage.removeItem('mender_pin_verified');
    } catch {
      // ignore
    }

    await clearUserOfflineSnapshots(targetUid);
    try {
      window.dispatchEvent(new CustomEvent('mender:user-deleted', { detail: { uid: targetUid } }));
    } catch {
      // ignore
    }
  }, []);

  const [themeMode, setThemeModeState] = useState<AppThemeMode>(() => {
    const saved = localStorage.getItem('mender_theme_mode');
    if (saved === 'light' || saved === 'dark' || saved === 'custom') return saved;
    return 'light';
  });
  const [customThemeBgColor, setCustomThemeBgColorState] = useState<string>(() => {
    return localStorage.getItem('mender_custom_bg_color') || '#1E293B';
  });
  const [customThemeBgImage, setCustomThemeBgImageState] = useState<string>(() => {
    return localStorage.getItem('mender_custom_bg_image') || '';
  });
  const [customThemeCardTone, setCustomThemeCardToneState] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('mender_custom_card_tone');
    return saved === 'dark' ? 'dark' : 'light';
  });
  const [liquidGlassEnabled, setLiquidGlassEnabledState] = useState<boolean>(() => {
    return localStorage.getItem('mender_liquid_glass') === '1';
  });

  const setThemeMode = useCallback(
    (mode: AppThemeMode) => {
      setThemeModeState(mode);
      localStorage.setItem('mender_theme_mode', mode);
      if (firebaseUser && isCloudAuthUser(firebaseUser.uid)) {
        updateDoc(doc(db, 'users_private', firebaseUser.uid), {
          darkMode: mode === 'dark',
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    },
    [firebaseUser]
  );

  const setCustomThemeBgColor = useCallback((color: string) => {
    setCustomThemeBgColorState(color);
    localStorage.setItem('mender_custom_bg_color', color);
    // Automatically pick readable card tone based on color luminance if user hasn't locked it
    const hex = color.replace('#', '');
    if (hex.length === 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      const autoTone = lum < 0.45 ? 'dark' : 'light';
      setCustomThemeCardToneState(autoTone);
      localStorage.setItem('mender_custom_card_tone', autoTone);
    }
  }, []);

  const setCustomThemeBgImage = useCallback((url: string) => {
    setCustomThemeBgImageState(url);
    try {
      localStorage.setItem('mender_custom_bg_image', url);
    } catch {
      // ignore quota if large data URL
    }
  }, []);

  const setCustomThemeCardTone = useCallback((tone: 'light' | 'dark') => {
    setCustomThemeCardToneState(tone);
    localStorage.setItem('mender_custom_card_tone', tone);
  }, []);

  const setLiquidGlassEnabled = useCallback((enabled: boolean) => {
    setLiquidGlassEnabledState(enabled);
    try {
      localStorage.setItem('mender_liquid_glass', enabled ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, []);

  // Apply theme classes & CSS variables to document.body
  useEffect(() => {
    const body = document.body;
    const root = document.documentElement;
    body.classList.remove(
      'theme-light',
      'theme-dark',
      'theme-custom',
      'theme-liquid-glass',
      'custom-cards-dark',
      'custom-cards-light',
      'dark'
    );
    root.classList.remove('dark');

    if (liquidGlassEnabled) {
      body.classList.add('theme-liquid-glass');
    }

    if (themeMode === 'dark') {
      body.classList.add('theme-dark', 'dark');
      root.classList.add('dark');
      body.style.removeProperty('--custom-app-bg');
      body.style.removeProperty('--custom-app-image');
    } else if (themeMode === 'custom') {
      body.classList.add('theme-custom');
      if (customThemeCardTone === 'dark') {
        body.classList.add('theme-dark', 'custom-cards-dark', 'dark');
        root.classList.add('dark');
      } else {
        body.classList.add('theme-light', 'custom-cards-light');
      }
      body.style.setProperty('--custom-app-bg', customThemeBgColor);
      if (customThemeBgImage) {
        body.style.setProperty('--custom-app-image', `url("${customThemeBgImage}")`);
      } else {
        body.style.removeProperty('--custom-app-image');
      }
    } else {
      body.classList.add('theme-light');
      body.style.removeProperty('--custom-app-bg');
      body.style.removeProperty('--custom-app-image');
    }
  }, [themeMode, customThemeBgColor, customThemeBgImage, customThemeCardTone, liquidGlassEnabled]);

  useEffect(() => {
    themeModeRef.current = themeMode;
  }, [themeMode]);

  const refreshBackendHealth = useCallback(async (): Promise<BackendHealthStatus> => {
    const expectedProjectId = firebaseConfig.projectId;
    const expectedDatabaseId = firebaseConfig.firestoreDatabaseId;
    const desktop = getMenderDesktop();
    if (desktop?.checkNetworkConnection) {
      try {
        const res = await desktop.checkNetworkConnection();
        const remotePid = res.firebaseProjectId || expectedProjectId;
        const remoteDbId = res.firestoreDatabaseId || expectedDatabaseId;
        const nextStatus: BackendHealthStatus = {
          reachable: Boolean(res.serverReachable),
          origin: res.remoteOrigin || REMOTE_MENDER_ORIGIN,
          customAuthConfigured: Boolean(res.customAuthConfigured),
          firebaseProjectId: remotePid,
          firestoreDatabaseId: remoteDbId,
          expectedProjectId,
          expectedDatabaseId,
          databaseMatch:
            remotePid === expectedProjectId && remoteDbId === expectedDatabaseId,
          checkedAt: Date.now(),
          error: res.error,
        };
        setBackendHealth(nextStatus);
        return nextStatus;
      } catch {
        // fallback below
      }
    }

    const origin = getActiveApiOrigin();
    try {
      const response = await fetch(resolveApiUrl('/api/health'), {
        method: 'GET',
        cache: 'no-store',
        signal: AbortSignal.timeout(4500),
      });
      const json = (await response.json().catch(() => null)) as Record<string, any> | null;
      const reachable = Boolean(response.ok && json && json.offline !== true && json.ok !== false);
      const remotePid =
        typeof json?.firebaseProjectId === 'string' && json.firebaseProjectId
          ? json.firebaseProjectId
          : expectedProjectId;
      const remoteDbId =
        typeof json?.firestoreDatabaseId === 'string' && json.firestoreDatabaseId
          ? json.firestoreDatabaseId
          : expectedDatabaseId;
      const nextStatus: BackendHealthStatus = {
        reachable,
        origin,
        customAuthConfigured: Boolean(json?.customAuthConfigured),
        firebaseProjectId: remotePid,
        firestoreDatabaseId: remoteDbId,
        expectedProjectId,
        expectedDatabaseId,
        databaseMatch:
          remotePid === expectedProjectId && remoteDbId === expectedDatabaseId,
        checkedAt: Date.now(),
        error: typeof json?.error === 'string' ? json.error : undefined,
      };
      setBackendHealth(nextStatus);
      return nextStatus;
    } catch (err: any) {
      const nextStatus: BackendHealthStatus = {
        reachable: false,
        origin,
        customAuthConfigured: false,
        firebaseProjectId: expectedProjectId,
        firestoreDatabaseId: expectedDatabaseId,
        expectedProjectId,
        expectedDatabaseId,
        databaseMatch: true,
        checkedAt: Date.now(),
        error: err?.message || 'NETWORK_UNREACHABLE',
      };
      setBackendHealth(nextStatus);
      return nextStatus;
    }
  }, []);

  useEffect(() => {
    void refreshBackendHealth();
    const onOriginChanged = () => {
      void refreshBackendHealth();
    };
    window.addEventListener('mender:api-origin-changed', onOriginChanged);
    return () => window.removeEventListener('mender:api-origin-changed', onOriginChanged);
  }, [refreshBackendHealth]);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  // Load persistent brute-force state (local + Firestore) and countdown timer for current user
  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid) {
      setFailedPinAttempts(0);
      setPinLockoutSecondsLeft(0);
      return;
    }

    const localAttempts = Number(localStorage.getItem(getPinAttemptsStorageKey(uid)) || '0');
    const cloudAttempts = Number(privateData?.pinFailedAttempts || 0);
    const mergedAttempts = Math.max(
      Number.isFinite(localAttempts) ? localAttempts : 0,
      Number.isFinite(cloudAttempts) ? cloudAttempts : 0
    );
    setFailedPinAttempts(mergedAttempts);
    localStorage.setItem(getPinAttemptsStorageKey(uid), String(mergedAttempts));

    const updateLockoutTimer = () => {
      const localUntil = Number(localStorage.getItem(getPinLockoutStorageKey(uid)) || '0');
      const cloudUntil = Number(privateData?.pinLockoutUntilMs || 0);
      const lockoutUntil = Math.max(
        Number.isFinite(localUntil) ? localUntil : 0,
        Number.isFinite(cloudUntil) ? cloudUntil : 0
      );
      const now = Date.now();
      if (lockoutUntil > now) {
        localStorage.setItem(getPinLockoutStorageKey(uid), String(lockoutUntil));
        setPinLockoutSecondsLeft(Math.ceil((lockoutUntil - now) / 1000));
      } else {
        setPinLockoutSecondsLeft(0);
        if (localUntil > 0) {
          localStorage.removeItem(getPinLockoutStorageKey(uid));
        }
      }
    };

    updateLockoutTimer();
    const timer = window.setInterval(updateLockoutTimer, 1000);
    return () => clearInterval(timer);
  }, [firebaseUser?.uid, privateData?.pinFailedAttempts, privateData?.pinLockoutUntilMs]);

  // Listen to Firebase Auth state AND restore persisted local/offline desktop session cleanly
  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | null = null;

    authPersistenceReady.finally(() => {
      if (!active) return;
      let shouldCheckRedirect = false;
      try {
        shouldCheckRedirect = sessionStorage.getItem('mender_google_redirect_pending') === '1';
      } catch {
        shouldCheckRedirect = false;
      }
      if (shouldCheckRedirect) {
        getRedirectResult(auth)
          .then(res => {
            if (active && res?.user) {
              setIsPinVerified(false);
              sessionStorage.removeItem(getPinVerifiedStorageKey(res.user.uid));
              setFirebaseUser(res.user);
            }
          })
          .catch(() => {})
          .finally(() => {
            try {
              sessionStorage.removeItem('mender_google_redirect_pending');
            } catch {
              // ignore
            }
          });
      }

      unsubscribe = onAuthStateChanged(auth, async fbUser => {
        if (!active) return;
        if (fbUser) {
          // Clear stale unauthenticated fallback marker so real Firebase Auth stays authoritative
          try {
            localStorage.removeItem(RELAY_LOCAL_UID_STORAGE_KEY);
          } catch {
            // ignore
          }
          setRelayLocalUid(null);
          try {
            const savedRaw = localStorage.getItem(EMAIL_SESSION_STORAGE_KEY);
            if (savedRaw) {
              const saved = JSON.parse(savedRaw) as SessionUser;
              if (saved?.uid && saved.uid !== fbUser.uid) {
                localStorage.removeItem(EMAIL_SESSION_STORAGE_KEY);
              }
            }
            const hasCachedProfile = Boolean(
              localStorage.getItem(`mender_offline_profile_${fbUser.uid}`) &&
                localStorage.getItem(`mender_offline_private_${fbUser.uid}`)
            );
            if (!hasCachedProfile) {
              setIsAuthReady(false);
            }
          } catch {
            setIsAuthReady(false);
          }
          setFirebaseUser(fbUser);
          return;
        }

        // Restore local/offline Mender Desktop account session if previously signed in without Custom Token
        try {
          const savedRaw = localStorage.getItem(EMAIL_SESSION_STORAGE_KEY);
          if (savedRaw) {
            const savedSession = JSON.parse(savedRaw) as SessionUser;
            if (savedSession?.uid) {
              const localAccounts = readLocalAccountsMap();
              const record = localAccounts[savedSession.uid];
              const offlinePubRaw = localStorage.getItem(`mender_offline_profile_${savedSession.uid}`);
              const offlinePrivRaw = localStorage.getItem(`mender_offline_private_${savedSession.uid}`);

              const restoredPub = offlinePubRaw
                ? (JSON.parse(offlinePubRaw) as UserPublic)
                : (record?.publicDoc as unknown as UserPublic | undefined) || null;
              const restoredPriv = offlinePrivRaw
                ? (JSON.parse(offlinePrivRaw) as UserPrivate)
                : (record?.privateDoc as unknown as UserPrivate | undefined) || null;

              if (restoredPub) setProfile(restoredPub);
              if (restoredPriv) {
                setPrivateData(restoredPriv);
                const requiresPin = Boolean(
                  restoredPriv.pinHash && restoredPriv.twoFactorEnabled !== false
                );
                if (!requiresPin) {
                  setIsPinVerified(true);
                } else {
                  const verifiedInSession =
                    sessionStorage.getItem(getPinVerifiedStorageKey(savedSession.uid)) === 'true';
                  setIsPinVerified(verifiedInSession);
                }
              } else {
                setIsPinVerified(true);
              }
              setFirebaseUser(savedSession);
              setIsAuthReady(true);
              return;
            }
          }
        } catch {
          // ignore corrupted local session JSON
        }

        setFirebaseUser(null);
        setProfile(null);
        setPrivateData(null);
        setBlocks([]);
        setSubscriptions([]);
        setFriendRequests([]);
        setUserSessions([]);
        setIsPinVerified(false);
        setIsAuthReady(true);
      });
    });

    return () => {
      active = false;
      if (unsubscribe) unsubscribe();
    };
  }, []);

  // Attach real-time Firestore listeners only when authenticated with Firebase Auth; always hydrate offline cache
  useEffect(() => {
    if (!firebaseUser) return;

    const uid = firebaseUser.uid;
    const publicRef = doc(db, 'users', uid);
    const privateRef = doc(db, 'users_private', uid);
    const offlineProfileKey = `mender_offline_profile_${uid}`;
    const offlinePrivateKey = `mender_offline_private_${uid}`;
    const hasCloudAuth = isCloudAuthUser(uid);

    let publicLoaded = false;
    let privateLoaded = false;
    seenCloudPublicDocRef.current = null;

    // Мгновенное восстановление профиля из локального кэша или локального реестра ПК (Офлайн/Desktop режим)
    try {
      const localAccounts = readLocalAccountsMap();
      const localRec = localAccounts[uid];
      const cachedPub = localStorage.getItem(offlineProfileKey);
      const cachedPriv = localStorage.getItem(offlinePrivateKey);
      if (cachedPub) {
        setProfile(JSON.parse(cachedPub) as UserPublic);
        publicLoaded = true;
      } else if (localRec?.publicDoc) {
        setProfile(localRec.publicDoc as unknown as UserPublic);
        publicLoaded = true;
      }

      if (cachedPriv) {
        const parsedPriv = JSON.parse(cachedPriv) as UserPrivate;
        setPrivateData(parsedPriv);
        const requiresPin = Boolean(parsedPriv.pinHash && parsedPriv.twoFactorEnabled !== false);
        if (!requiresPin) {
          setIsPinVerified(true);
        } else {
          const verifiedInSession =
            sessionStorage.getItem(getPinVerifiedStorageKey(uid)) === 'true';
          setIsPinVerified(verifiedInSession);
        }
        privateLoaded = true;
      } else if (localRec?.privateDoc) {
        const parsedPriv = localRec.privateDoc as unknown as UserPrivate;
        setPrivateData(parsedPriv);
        const requiresPin = Boolean(parsedPriv.pinHash && parsedPriv.twoFactorEnabled !== false);
        if (!requiresPin) {
          setIsPinVerified(true);
        } else {
          const verifiedInSession =
            sessionStorage.getItem(getPinVerifiedStorageKey(uid)) === 'true';
          setIsPinVerified(verifiedInSession);
        }
        privateLoaded = true;
      }
      if ((publicLoaded && privateLoaded) || !hasCloudAuth) {
        setIsAuthReady(true);
      }
    } catch {
      // ignore localStorage parse errors
    }

    if (!hasCloudAuth) {
      // В локальном Desktop/Офлайн-режиме без Firebase Auth токена не открываем защищённые Firestore слушатели
      const localSess: UserSessionDoc = {
        sessionId: currentSessionId,
        userId: uid,
        device: getDeviceDetailsString(),
        ip: '127.0.0.1 (Локально)',
        status: 'active',
        isCurrent: true,
        lastActiveAt: { seconds: Math.floor(Date.now() / 1000) },
      };
      setUserSessions([localSess]);
      setIsAuthReady(true);
      return;
    }

    const checkReady = () => {
      if (publicLoaded && privateLoaded) {
        setIsAuthReady(true);
      }
    };

    let disposed = false;
    const retryTimers: number[] = [];
    const activeUnsubs = new Set<() => void>();

    const subscribeWithRecovery = (
      attach: (onError: (err: unknown) => void) => () => void,
      operationType: OperationType,
      path: string
    ) => {
      let currentUnsub: (() => void) | null = null;
      let attempts = 0;

      const start = () => {
        if (disposed) return;
        if (currentUnsub) {
          activeUnsubs.delete(currentUnsub);
          try {
            currentUnsub();
          } catch {
            // ignore
          }
          currentUnsub = null;
        }

        currentUnsub = attach(err => {
          if (disposed) return;
          if (isTargetIdCollisionError(err) && attempts < 4) {
            attempts += 1;
            console.warn(`[Mender] Переподключение Firestore (${path}), попытка ${attempts}:`, err);
            const timerId = window.setTimeout(() => {
              start();
            }, 250 * attempts);
            retryTimers.push(timerId);
            return;
          }
          if (isRecoverableFirestoreWatchError(err)) {
            return;
          }
          if (typeof navigator !== 'undefined' && navigator.onLine && isCloudAuthUser(uid)) {
            handleFirestoreError(err, operationType, path);
          }
        });
        activeUnsubs.add(currentUnsub);
      };

      start();
    };

    // Hydrate cached offline friend requests & connections immediately
    try {
      const cachedFr = localStorage.getItem(`mender_offline_friend_requests_${uid}`);
      if (cachedFr) {
        setFriendRequests(JSON.parse(cachedFr) as FriendRequest[]);
      }
      const cachedConn = localStorage.getItem(`mender_offline_connections_${uid}`);
      if (cachedConn) {
        setConnections(JSON.parse(cachedConn) as UserConnection[]);
      }
    } catch {
      // ignore
    }

    subscribeWithRecovery(
      onErr =>
        onSnapshot(
          publicRef,
          snap => {
            if (snap.exists()) {
              const pubData = snap.data() as UserPublic;
              if (!snap.metadata.fromCache) {
                seenCloudPublicDocRef.current = uid;
              }
              setProfile(pubData);
              try {
                localStorage.setItem(offlineProfileKey, JSON.stringify(pubData));
              } catch {
                // ignore
              }
              publicLoaded = true;
              checkReady();
            } else if (!snap.metadata.fromCache) {
              if (registeringUidRef.current === uid) {
                return;
              }
              if (seenCloudPublicDocRef.current === uid && !isDeletingAccountRef.current) {
                void (async () => {
                  await purgeLocalAccountStorage(uid);
                  setFirebaseUser(null);
                  setProfile(null);
                  setPrivateData(null);
                  setBlocks([]);
                  setSubscriptions([]);
                  setConnections([]);
                  setFriendRequests([]);
                  setUserSessions([]);
                  setIsPinVerified(false);
                  try {
                    await signOut(auth);
                  } catch {
                    // ignore
                  }
                })();
                return;
              }
              if (!isDeletingAccountRef.current && auth.currentUser?.uid === uid) {
                void auth.currentUser.reload().catch((reloadErr: any) => {
                  const rCode = String(reloadErr?.code || '');
                  if (
                    rCode === 'auth/user-not-found' ||
                    rCode === 'auth/user-disabled' ||
                    rCode === 'auth/invalid-user-token' ||
                    rCode === 'auth/user-token-expired'
                  ) {
                    void (async () => {
                      await purgeLocalAccountStorage(uid);
                      setFirebaseUser(null);
                      setProfile(null);
                      setPrivateData(null);
                      setBlocks([]);
                      setSubscriptions([]);
                      setConnections([]);
                      setFriendRequests([]);
                      setUserSessions([]);
                      setIsPinVerified(false);
                      try {
                        await signOut(auth);
                      } catch {
                        // ignore
                      }
                    })();
                  }
                });
              }
              setProfile(null);
              publicLoaded = true;
              checkReady();
            } else if (publicLoaded) {
              checkReady();
            }
          },
          err => {
            publicLoaded = true;
            checkReady();
            onErr(err);
          }
        ),
      OperationType.GET,
      `users/${uid}`
    );

    subscribeWithRecovery(
      onErr =>
        onSnapshot(
          privateRef,
          snap => {
            if (snap.exists()) {
              const data = snap.data() as UserPrivate;
              const revokedBefore = Number(data.sessionsRevokedBeforeMs || 0);
              if (
                revokedBefore > sessionCreatedAtMsRef.current &&
                currentSessionId !== data.latestRecoverySessionId &&
                !snap.metadata.fromCache
              ) {
                setAuthError(
                  'Пароль аккаунта был восстановлен с другого устройства — этот сеанс завершён для безопасности.'
                );
                void logout();
                return;
              }
              setPrivateData(data);
              try {
                localStorage.setItem(offlinePrivateKey, JSON.stringify(data));
              } catch {
                // ignore
              }
              if (typeof data.darkMode === 'boolean') {
                const remoteDark = data.darkMode;
                const changedRemotely =
                  lastSyncedDarkModeRef.current !== null &&
                  lastSyncedDarkModeRef.current !== remoteDark;
                lastSyncedDarkModeRef.current = remoteDark;
                if (changedRemotely || themeModeRef.current !== 'custom') {
                  const nextTheme: AppThemeMode = remoteDark ? 'dark' : 'light';
                  if (themeModeRef.current !== nextTheme) {
                    setThemeModeState(nextTheme);
                    try {
                      localStorage.setItem('mender_theme_mode', nextTheme);
                    } catch {
                      // ignore
                    }
                  }
                }
              }
              const requiresPin = Boolean(data.pinHash && data.twoFactorEnabled !== false);
              if (!requiresPin) {
                setIsPinVerified(true);
              } else {
                const verifiedInSession =
                  sessionStorage.getItem(getPinVerifiedStorageKey(uid)) === 'true';
                setIsPinVerified(verifiedInSession);
              }
              privateLoaded = true;
              checkReady();
            } else if (!snap.metadata.fromCache) {
              if (!privateLoaded) {
                setPrivateData(null);
              }
              privateLoaded = true;
              checkReady();
            } else if (privateLoaded) {
              checkReady();
            }
          },
          err => {
            privateLoaded = true;
            checkReady();
            onErr(err);
          }
        ),
      OperationType.GET,
      `users_private/${uid}`
    );

    const blocksQuery = query(
      collection(db, 'users_private', uid, 'blocks'),
      where('blockerId', '==', uid)
    );
    subscribeWithRecovery(
      onErr =>
        onSnapshot(
          blocksQuery,
          snap => {
            setBlocks(snap.docs.map(d => d.data() as UserBlock));
          },
          onErr
        ),
      OperationType.LIST,
      `users_private/${uid}/blocks`
    );

    const subsQuery = query(
      collection(db, 'users', uid, 'subscriptions'),
      where('subscriberId', '==', uid)
    );
    subscribeWithRecovery(
      onErr =>
        onSnapshot(
          subsQuery,
          snap => {
            setSubscriptions(snap.docs.map(d => d.data() as Subscription));
          },
          onErr
        ),
      OperationType.LIST,
      `users/${uid}/subscriptions`
    );

    // Cross-platform Friend Requests (outgoing + incoming)
    let outgoingReqs: FriendRequest[] = [];
    let incomingReqs: FriendRequest[] = [];
    const mergeAndCacheFriendRequests = () => {
      const merged = new Map<string, FriendRequest>();
      [...outgoingReqs, ...incomingReqs].forEach(r => merged.set(r.requestId, r));
      const list = Array.from(merged.values());
      setFriendRequests(list);
      try {
        localStorage.setItem(`mender_offline_friend_requests_${uid}`, JSON.stringify(list));
      } catch {
        // ignore
      }
    };

    const outgoingFrQuery = query(
      collection(db, 'friend_requests'),
      where('fromUid', '==', uid)
    );
    subscribeWithRecovery(
      onErr =>
        onSnapshot(
          outgoingFrQuery,
          snap => {
            outgoingReqs = snap.docs.map(d => d.data() as FriendRequest);
            mergeAndCacheFriendRequests();
          },
          onErr
        ),
      OperationType.LIST,
      'friend_requests (outgoing)'
    );

    const incomingFrQuery = query(
      collection(db, 'friend_requests'),
      where('toUid', '==', uid)
    );
    subscribeWithRecovery(
      onErr =>
        onSnapshot(
          incomingFrQuery,
          snap => {
            incomingReqs = snap.docs.map(d => d.data() as FriendRequest);
            mergeAndCacheFriendRequests();
          },
          onErr
        ),
      OperationType.LIST,
      'friend_requests (incoming)'
    );

    const connectionsQuery = query(
      collection(db, 'users', uid, 'connections'),
      where('uid', '==', uid),
      limit(250)
    );
    subscribeWithRecovery(
      onErr =>
        onSnapshot(
          connectionsQuery,
          snap => {
            const list = snap.docs.map(d => d.data() as UserConnection);
            setConnections(list);
            try {
              localStorage.setItem(`mender_offline_connections_${uid}`, JSON.stringify(list));
            } catch {
              // ignore
            }
          },
          onErr
        ),
      OperationType.LIST,
      `users/${uid}/connections`
    );

    // Register / update current session in Firestore immediately before watching sessions
    const deviceStr = getDeviceDetailsString();
    let currentIp = '178.154.201.55';
    const sessRef = doc(db, 'users', uid, 'activeSessions', currentSessionId);
    let sessionConfirmedActive = false;

    const saveCurrentSessionDoc = () => {
      if (disposed) return;
      setDoc(
        sessRef,
        {
          sessionId: currentSessionId,
          userId: uid,
          device: deviceStr,
          ip: currentIp,
          status: 'active',
          lastActiveAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      ).catch(() => {});
    };

    // Always write active status immediately so stale 'terminated' docs never auto-kick on login
    saveCurrentSessionDoc();

    if (typeof navigator === 'undefined' || navigator.onLine) {
      fetch('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(2000) })
        .then(res => res.json())
        .then(data => {
          if (data?.ip && !disposed) {
            currentIp = data.ip;
            saveCurrentSessionDoc();
          }
        })
        .catch(() => {});
    }

    const sessionsQuery = query(
      collection(db, 'users', uid, 'activeSessions'),
      where('userId', '==', uid)
    );
    subscribeWithRecovery(
      onErr =>
        onSnapshot(
          sessionsQuery,
          snap => {
            const allSessions = snap.docs.map(d => d.data() as UserSessionDoc);
            const activeSessions = allSessions.filter(s => s.status !== 'terminated');
            setUserSessions(activeSessions);

            const currentSessDoc = allSessions.find(s => s.sessionId === currentSessionId);
            if (currentSessDoc?.status === 'active') {
              sessionConfirmedActive = true;
            } else if (currentSessDoc && currentSessDoc.status === 'terminated') {
              if (sessionConfirmedActive && !snap.metadata.fromCache) {
                logout();
              } else {
                saveCurrentSessionDoc();
              }
            }
          },
          onErr
        ),
      OperationType.LIST,
      `users/${uid}/activeSessions`
    );

    // Watch trusted-device password recovery requests targeted at this account
    const recReqQuery = query(
      collection(db, 'users', uid, 'recoveryRequests'),
      where('userId', '==', uid),
      where('status', '==', 'pending')
    );
    subscribeWithRecovery(
      onErr =>
        onSnapshot(
          recReqQuery,
          snap => {
            const nowMs = Date.now();
            const activeReqs: PendingRecoveryRequestItem[] = snap.docs
              .map(d => d.data() as PasswordRecoveryRequestDoc)
              .filter(r => r.status === 'pending' && Number(r.expiresAtMs || 0) > nowMs)
              .filter(
                r =>
                  !Array.isArray(r.eligibleSessionIds) ||
                  r.eligibleSessionIds.length === 0 ||
                  r.eligibleSessionIds.includes(currentSessionId)
              )
              .map(r => ({
                challengeId: r.requestId,
                uid: r.uid || r.userId || uid,
                requesterDevice: r.requesterDevice || r.deviceName || 'Новое устройство',
                createdAtMs: Number(r.createdAtMs || nowMs),
                expiresAtMs: Number(r.expiresAtMs || nowMs + 300_000),
                status: r.status,
                source: 'firestore' as const,
              }));
            setPendingRecoveryRequests(prev => {
              const serverOnly = prev.filter(p => p.source !== 'firestore' && p.expiresAtMs > nowMs);
              const byId = new Map<string, PendingRecoveryRequestItem>();
              serverOnly.forEach(item => byId.set(item.challengeId, item));
              activeReqs.forEach(item => byId.set(item.challengeId, item));
              return Array.from(byId.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
            });
          },
          onErr
        ),
      OperationType.LIST,
      `users/${uid}/recoveryRequests`
    );

    return () => {
      disposed = true;
      retryTimers.forEach(t => window.clearTimeout(t));
      activeUnsubs.forEach(u => {
        try {
          u();
        } catch {
          // ignore
        }
      });
      activeUnsubs.clear();
    };
  }, [firebaseUser?.uid, currentSessionId, localMode]);

  // Background relay sync (recovery codes + trusted session IDs) & trusted-device recovery polling
  useEffect(() => {
    if (!firebaseUser || !profile || !privateData) return;
    if (!isCloudAuthUser(firebaseUser.uid) || !auth.currentUser) return;

    let cancelled = false;
    const syncAndPoll = async () => {
      try {
        const curUser = auth.currentUser;
        if (!curUser || cancelled) return;
        const idToken = await curUser.getIdToken();
        if (!idToken || cancelled) return;

        const syncRes = await fetch(resolveApiUrl('/api/auth/recovery-codes/sync'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            username: profile.username,
            email: privateData.email,
            displayName: profile.displayName,
            avatarUrl: profile.avatarUrl,
            recoveryCodes: privateData.recoveryCodes || [],
            activeSessionIds: Array.from(
              new Set([currentSessionId, ...userSessions.map(s => s.sessionId).filter(Boolean)])
            ),
          }),
        }).catch(() => null);

        if (syncRes && syncRes.ok) {
          const syncData = (await syncRes.json().catch(() => null)) as {
            sessionsRevokedBeforeMs?: number;
            latestRecoverySessionId?: string;
          } | null;
          if (
            syncData &&
            Number(syncData.sessionsRevokedBeforeMs || 0) > sessionCreatedAtMsRef.current &&
            currentSessionId !== syncData.latestRecoverySessionId
          ) {
            setAuthError(
              'Пароль аккаунта был восстановлен с другого устройства — этот сеанс завершён.'
            );
            void logout();
            return;
          }
        }

        const pendingRes = await fetch(
          resolveApiUrl(`/api/auth/recovery/pending?sessionId=${encodeURIComponent(currentSessionId)}`),
          {
            headers: { Authorization: `Bearer ${idToken}` },
          }
        ).catch(() => null);

        if (pendingRes && pendingRes.ok && !cancelled) {
          const pendingJson = (await pendingRes.json().catch(() => null)) as {
            requests?: Array<{
              challengeId: string;
              uid: string;
              requesterDevice: string;
              createdAtMs: number;
              expiresAtMs: number;
              status: string;
            }>;
          } | null;
          if (pendingJson && Array.isArray(pendingJson.requests)) {
            const nowMs = Date.now();
            setPendingRecoveryRequests(prev => {
              const firestoreOnly = prev.filter(p => p.source === 'firestore' && p.expiresAtMs > nowMs);
              const byId = new Map<string, PendingRecoveryRequestItem>();
              pendingJson.requests!.forEach(r =>
                byId.set(r.challengeId, { ...r, source: 'server' })
              );
              firestoreOnly.forEach(r => byId.set(r.challengeId, r));
              return Array.from(byId.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
            });
          }
        }
      } catch {
        // non-fatal background poll
      }
    };

    void syncAndPoll();
    const timer = window.setInterval(syncAndPoll, 6000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [
    firebaseUser?.uid,
    profile?.username,
    privateData?.email,
    privateData?.recoveryCodesUpdatedAtMs,
    currentSessionId,
    userSessions.length,
    localMode,
  ]);

  /**
   * Вход в существующий аккаунт по:
   * - @юзернейму (например: @maksim или maksim)
   * - имени пользователя (например: Максим)
   * - электронной почте (например: user@mail.ru)
   * и обычному паролю (PBKDF2).
   * Если у пользователя включён 2FA PIN-код (twoFactorEnabled && pinHash),
   * после успешной проверки пароля открывается второй шаг — подтверждение 2FA PIN-кодом.
   */
  const toLatinUsernameSlug = (val: string): string => {
    const cyrillicMap: Record<string, string> = {
      а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh',
      з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o',
      п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts',
      ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
    };
    return val
      .trim()
      .toLowerCase()
      .replace(/^@/, '')
      .split('')
      .map(ch => cyrillicMap[ch] ?? ch)
      .join('')
      .replace(/[^a-z0-9_]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '');
  };

  const shouldUseDirectFirestoreFallback = (
    status: number,
    parsed: Record<string, any> | null
  ): boolean => {
    if (!parsed) return true;
    const errStr = typeof parsed.error === 'string' ? parsed.error : '';
    if (
      status === 503 ||
      status === 502 ||
      status === 504 ||
      Boolean(parsed.networkError) ||
      errStr.includes('NETWORK_UNREACHABLE') ||
      errStr.includes('SERVER_FIREBASE_CREDENTIALS_NOT_CONFIGURED') ||
      errStr.includes('INVALID_FIREBASE_SERVICE_ACCOUNT_JSON') ||
      errStr.includes('OAuth2 token exchange failed')
    ) {
      return true;
    }
    if (status === 404) {
      return true;
    }
    return false;
  };

  const findAccountByIdentifierClient = async (
    rawIdentifier: string
  ): Promise<{
    uid: string;
    normalizedEmail: string;
    pubDoc: UserPublic | null;
    privDoc: UserPrivate | null;
  }> => {
    const lowered = rawIdentifier.trim().toLowerCase();
    const isEmailFormat = lowered.includes('@') && !lowered.startsWith('@');
    const cleanUname = lowered.replace(/^@/, '').trim();
    const slugUname = toLatinUsernameSlug(cleanUname);
    const normalizedEmail = isEmailFormat
      ? lowered
      : `${(slugUname || cleanUname)}@mender.app`;

    let uid = await deriveUidFromEmail(normalizedEmail);
    const localAccounts = readLocalAccountsMap();
    const localMatch =
      localAccounts[uid] ||
      Object.values(localAccounts).find(acc => {
        const uname = (acc.publicDoc.username || '').toLowerCase();
        const dname = (acc.publicDoc.displayName || '').trim().toLowerCase();
        const mail = (acc.privateDoc.email || '').toLowerCase();
        return (
          mail === lowered ||
          mail === normalizedEmail ||
          uname === cleanUname ||
          (slugUname && uname === slugUname) ||
          dname === lowered
        );
      }) ||
      null;

    if (localMatch) {
      return {
        uid: localMatch.uid,
        normalizedEmail: localMatch.normalizedEmail,
        pubDoc: localMatch.publicDoc as unknown as UserPublic,
        privDoc: localMatch.privateDoc as unknown as UserPrivate,
      };
    }

    if (isLocalModeEnabled() || !auth.currentUser) {
      return { uid, normalizedEmail, pubDoc: null, privDoc: null };
    }

    let [pubSnap, privSnap] = await Promise.all([
      getDoc(doc(db, 'users', uid)),
      getDoc(doc(db, 'users_private', uid)),
    ]);

    let pubDoc = pubSnap.exists() ? (pubSnap.data() as UserPublic) : null;
    let privDoc = privSnap.exists() ? (privSnap.data() as UserPrivate) : null;

    if (!pubDoc) {
      const usersSnap = await getDocs(
        query(
          collection(db, 'users'),
          where('status', 'in', ['online', 'offline', 'busy']),
          limit(300)
        )
      );
      const allUsers = usersSnap.docs.map(d => d.data() as UserPublic);
      const matched =
        allUsers.find(
          u =>
            u.username &&
            (u.username.toLowerCase() === cleanUname ||
              (slugUname && u.username.toLowerCase() === slugUname))
        ) ||
        allUsers.find(u => u.displayName && u.displayName.trim().toLowerCase() === lowered) ||
        allUsers.find(
          u =>
            cleanUname.length >= 2 &&
            u.displayName &&
            u.displayName.trim().toLowerCase().includes(lowered)
        ) ||
        null;

      if (matched?.uid) {
        uid = matched.uid;
        const [mPub, mPriv] = await Promise.all([
          getDoc(doc(db, 'users', uid)),
          getDoc(doc(db, 'users_private', uid)),
        ]);
        pubDoc = mPub.exists() ? (mPub.data() as UserPublic) : matched;
        privDoc = mPriv.exists() ? (mPriv.data() as UserPrivate) : null;
      }
    }

    return { uid, normalizedEmail, pubDoc, privDoc };
  };

  const markSessionCreatedNow = () => {
    const nowMs = Date.now();
    sessionCreatedAtMsRef.current = nowMs;
    try {
      localStorage.setItem('mender_current_session_created_at_ms', String(nowMs));
    } catch {
      // ignore
    }
  };

  const persistDirectSessionUser = (
    sessionUser: SessionUser,
    requires2FaPin: boolean,
    publicProfileDoc?: UserPublic | null,
    privateProfileDoc?: UserPrivate | null
  ) => {
    markSessionCreatedNow();
    try {
      localStorage.setItem(EMAIL_SESSION_STORAGE_KEY, JSON.stringify(sessionUser));
      if (publicProfileDoc) {
        localStorage.setItem(
          `mender_offline_profile_${sessionUser.uid}`,
          JSON.stringify(publicProfileDoc)
        );
        setProfile(publicProfileDoc);
      }
      if (privateProfileDoc) {
        localStorage.setItem(
          `mender_offline_private_${sessionUser.uid}`,
          JSON.stringify(privateProfileDoc)
        );
        setPrivateData(privateProfileDoc);
      }
    } catch {
      // ignore storage errors
    }
    if (requires2FaPin) {
      setIsPinVerified(false);
      sessionStorage.removeItem(getPinVerifiedStorageKey(sessionUser.uid));
    } else {
      setIsPinVerified(true);
      sessionStorage.setItem(getPinVerifiedStorageKey(sessionUser.uid), 'true');
    }
    setFirebaseUser(sessionUser);
    setIsAuthReady(true);
  };

  /**
   * Вход в существующий аккаунт по:
   * - @юзернейму (например: @maksim или maksim)
   * - имени пользователя (например: Максим)
   * - электронной почте (например: user@mail.ru)
   * и обычному паролю (PBKDF2).
   * Если у пользователя включён 2FA PIN-код (twoFactorEnabled && pinHash),
   * после успешной проверки пароля открывается второй шаг — подтверждение 2FA PIN-кодом.
   */
  const loginWithEmailAccount = async (rawIdentifier: string, rawPassword: string) => {
    setAuthError(null);
    const trimmed = rawIdentifier.trim();
    const lowered = trimmed.toLowerCase();
    if (!lowered) {
      const msg = 'Введите @юзернейм, имя или почту';
      setAuthError(msg);
      throw new Error(msg);
    }

    if (!rawPassword || rawPassword.length < 4) {
      const msg = 'Введите пароль от вашего аккаунта';
      setAuthError(msg);
      throw new Error(msg);
    }

    const attemptScope = sanitizeId(`id_${lowered}`);
    const lockoutUntil = Number(localStorage.getItem(getPinLockoutStorageKey(attemptScope)) || '0');
    if (lockoutUntil > Date.now()) {
      const sec = Math.ceil((lockoutUntil - Date.now()) / 1000);
      const msg = `Слишком много неверных попыток! Подождите ${sec} сек.`;
      setAuthError(msg);
      throw new Error(msg);
    }

    const recordInvalidPasswordAttempt = (): never => {
      const prevAttempts = Number(localStorage.getItem(getPinAttemptsStorageKey(attemptScope)) || '0');
      const nextAttempts = prevAttempts + 1;
      localStorage.setItem(getPinAttemptsStorageKey(attemptScope), String(nextAttempts));
      setFailedPinAttempts(nextAttempts);

      if (nextAttempts >= MAX_PIN_ATTEMPTS) {
        const resetMsg =
          'Вы не вспомнили пароль за 5 попыток. Введите новый пароль и подтвердите его.';
        setAuthError(resetMsg);
        throw new Error('MAX_PASSWORD_ATTEMPTS_REACHED');
      }

      const left = Math.max(0, MAX_PIN_ATTEMPTS - nextAttempts);
      const errMsg = `Неверный пароль! Осталось попыток: ${left} из ${MAX_PIN_ATTEMPTS}.`;
      setAuthError(errMsg);
      throw new Error(errMsg);
    };

    const isLocalMode = isLocalModeEnabled();
    let useDirectFallback = isLocalMode;
    let responseStatus = 0;
    let parsed: Record<string, any> | null = null;

    if (!isLocalMode) {
      try {
        const response = await fetch(resolveApiUrl('/api/auth/login'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: trimmed, password: rawPassword }),
        });
        responseStatus = response.status;
        const text = await response.text();
        try {
          parsed = text ? (JSON.parse(text) as Record<string, any>) : null;
        } catch {
          parsed = null;
        }
        if (shouldUseDirectFirestoreFallback(responseStatus, parsed)) {
          useDirectFallback = true;
        }
      } catch {
        useDirectFallback = true;
      }
    }

    if (!useDirectFallback && parsed) {
      const data = parsed as {
        error?: string;
        code?: string;
        customToken?: string;
        uid?: string;
        requires2FaPin?: boolean;
      };

      if (responseStatus < 200 || responseStatus >= 300 || !data.customToken || !data.uid) {
        if (data.code === 'INVALID_PASSWORD') {
          recordInvalidPasswordAttempt();
        }
        const msg = data.error || 'Не удалось выполнить вход';
        setAuthError(msg);
        throw new Error(msg);
      }

      localStorage.setItem(getPinAttemptsStorageKey(attemptScope), '0');
      localStorage.removeItem(getPinLockoutStorageKey(attemptScope));
      localStorage.setItem(getPinAttemptsStorageKey(data.uid), '0');
      localStorage.removeItem(getPinLockoutStorageKey(data.uid));
      setFailedPinAttempts(0);

      if (data.requires2FaPin) {
        setIsPinVerified(false);
        sessionStorage.removeItem(getPinVerifiedStorageKey(data.uid));
      } else {
        setIsPinVerified(true);
        sessionStorage.setItem(getPinVerifiedStorageKey(data.uid), 'true');
      }

      markSessionCreatedNow();
      try {
        const cred = await Promise.race([
          signInWithCustomToken(auth, data.customToken),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('FIREBASE_TIMEOUT')), 3500)),
        ]);
        setFirebaseUser(cred.user);
        sendSystemLoginSecurityNotification(data.uid).catch(() => {});
      } catch {
        // Если Firebase тупит или недоступен — мгновенно переходим на проверенную сервером сессию
        const sessionUser: SessionUser = {
          uid: data.uid,
          email: (data as any).email || (trimmed.includes('@') ? trimmed : `${trimmed}@mender.app`),
          displayName: null,
          photoURL: null,
          phoneNumber: null,
        };
        persistDirectSessionUser(sessionUser, Boolean(data.requires2FaPin));
      }
      return;
    }

    // Direct Firebase Email Auth (cross-device) + Offline PBKDF2 cache fallback when Server Custom Token is not provisioned
    const looksLikeRealEmail =
      lowered.includes('@') && !lowered.startsWith('@') && !lowered.endsWith('@mender.app');

    if (!isLocalMode && looksLikeRealEmail) {
      try {
        const cred = await signInWithEmailAndPassword(auth, lowered, rawPassword);
        markSessionCreatedNow();
        localStorage.setItem(getPinAttemptsStorageKey(attemptScope), '0');
        localStorage.removeItem(getPinLockoutStorageKey(attemptScope));
        localStorage.setItem(getPinAttemptsStorageKey(cred.user.uid), '0');
        localStorage.removeItem(getPinLockoutStorageKey(cred.user.uid));
        setFailedPinAttempts(0);

        const [pubSnap, privSnap] = await Promise.all([
          getDoc(doc(db, 'users', cred.user.uid)).catch(() => null),
          getDoc(doc(db, 'users_private', cred.user.uid)).catch(() => null),
        ]);
        const pubData = pubSnap?.exists() ? (pubSnap.data() as UserPublic) : null;
        const privData = privSnap?.exists() ? (privSnap.data() as UserPrivate) : null;

        if (pubData) {
          try {
            localStorage.setItem(`mender_offline_profile_${cred.user.uid}`, JSON.stringify(pubData));
          } catch {
            // ignore
          }
        }
        if (privData) {
          try {
            localStorage.setItem(`mender_offline_private_${cred.user.uid}`, JSON.stringify(privData));
          } catch {
            // ignore
          }
        }

        // Backfill missing Firestore user doc for legacy unverified email accounts created prior to fix
        if (!pubSnap?.exists()) {
          try {
            const cachedPubRaw = localStorage.getItem(`mender_offline_profile_${cred.user.uid}`);
            const cachedPrivRaw = localStorage.getItem(`mender_offline_private_${cred.user.uid}`);
            if (cachedPubRaw) {
              const cachedPub = JSON.parse(cachedPubRaw) as UserPublic;
              const batch = writeBatch(db);
              batch.set(doc(db, 'users', cred.user.uid), {
                ...cachedPub,
                uid: cred.user.uid,
                status: 'online',
                followersCount: Number(cachedPub.followersCount || 0),
                followingCount: Number(cachedPub.followingCount || 0),
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              if (!privSnap?.exists() && cachedPrivRaw) {
                const cachedPriv = JSON.parse(cachedPrivRaw) as UserPrivate;
                batch.set(doc(db, 'users_private', cred.user.uid), {
                  ...cachedPriv,
                  uid: cred.user.uid,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }
              await batch.commit();
            }
          } catch {
            // ignore backfill error
          }
        }

        if (privData?.pinHash && privData?.twoFactorEnabled !== false) {
          setIsPinVerified(false);
          sessionStorage.removeItem(getPinVerifiedStorageKey(cred.user.uid));
        } else {
          setIsPinVerified(true);
          sessionStorage.setItem(getPinVerifiedStorageKey(cred.user.uid), 'true');
        }
        setFirebaseUser(cred.user);
        sendSystemLoginSecurityNotification(cred.user.uid).catch(() => {});
        return;
      } catch (fbErr: any) {
        const fbCode = String(fbErr?.code || '');
        const isOffline =
          fbCode === 'auth/network-request-failed' ||
          (typeof navigator !== 'undefined' && !navigator.onLine);
        if ((fbCode === 'auth/wrong-password' || fbCode === 'auth/invalid-credential') && !isOffline) {
          // Do not silently downgrade a wrong cloud password into a split-brain local session
          recordInvalidPasswordAttempt();
        } else if (fbCode === 'auth/too-many-requests') {
          const msg = 'Слишком много попыток входа. Попробуйте позже или сбросьте пароль.';
          setAuthError(msg);
          throw new Error(msg);
        } else if (fbCode === 'auth/invalid-email') {
          const msg = 'Некорректный адрес электронной почты.';
          setAuthError(msg);
          throw new Error(msg);
        } else if (fbCode === 'auth/operation-not-allowed') {
          const msg =
            'Вход по Email и паролю не включён в настройках Firebase Authentication (Email/Password).';
          setAuthError(msg);
          throw new Error(msg);
        } else if (fbCode !== 'auth/user-not-found' && !isOffline) {
          console.warn('Firebase Email Auth fallback info:', fbCode);
        }
      }
    }

    const { uid, normalizedEmail, pubDoc, privDoc } = await findAccountByIdentifierClient(trimmed);
    if (!pubDoc) {
      const msg =
        !looksLikeRealEmail && useDirectFallback
          ? 'Для входа с нового устройства укажите вашу почту (Email) и пароль, либо войдите через Google или SMS.'
          : 'Аккаунт с таким @юзернеймом, именем или почтой не найден! Нажмите «Регистрация», чтобы создать аккаунт.';
      setAuthError(msg);
      throw new Error(msg);
    }

    const canWriteCloud = isCloudAuthUser(uid);
    let updatedPrivDoc: UserPrivate | null = privDoc;
    let pinVerifiedInPasswordBox = false;

    if (privDoc?.passwordHash && privDoc?.passwordSalt) {
      const valid = await verifyPasswordHash(
        rawPassword,
        String(privDoc.passwordSalt),
        String(privDoc.passwordHash)
      );
      if (!valid) {
        recordInvalidPasswordAttempt();
      }
    } else if (privDoc?.pinHash && privDoc?.pinSalt) {
      const digitsOnly = rawPassword.replace(/\D/g, '');
      const matchesLegacyPin =
        digitsOnly.length >= 4 &&
        (await verifyPinHash(digitsOnly, String(privDoc.pinSalt), String(privDoc.pinHash)));
      if (!matchesLegacyPin) {
        recordInvalidPasswordAttempt();
      }
      pinVerifiedInPasswordBox = true;
      const pwdSalt = generateSalt(16);
      const pwdHash = await hashPassword(rawPassword, pwdSalt);
      updatedPrivDoc = { ...privDoc, passwordHash: pwdHash, passwordSalt: pwdSalt };
      if (canWriteCloud) {
        await updateDoc(doc(db, 'users_private', uid), {
          passwordHash: pwdHash,
          passwordSalt: pwdSalt,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    } else {
      const msg =
        'Для этого аккаунта ещё не задан пароль входа. Войдите через Google, SMS или QR-код.';
      setAuthError(msg);
      throw new Error(msg);
    }

    localStorage.setItem(getPinAttemptsStorageKey(attemptScope), '0');
    localStorage.removeItem(getPinLockoutStorageKey(attemptScope));
    localStorage.setItem(getPinAttemptsStorageKey(uid), '0');
    localStorage.removeItem(getPinLockoutStorageKey(uid));
    setFailedPinAttempts(0);

    const nowTs = { seconds: Math.floor(Date.now() / 1000) };
    const nextPubDoc: UserPublic = { ...pubDoc, status: 'online', updatedAt: nowTs };
    const nextPrivDoc: UserPrivate | null = updatedPrivDoc
      ? { ...updatedPrivDoc, updatedAt: nowTs }
      : null;

    const localAccounts = readLocalAccountsMap();
    if (localAccounts[uid] && nextPrivDoc) {
      localAccounts[uid] = {
        ...localAccounts[uid],
        publicDoc: {
          ...nextPubDoc,
          createdAtMs: localAccounts[uid].publicDoc.createdAtMs || Date.now(),
          updatedAtMs: Date.now(),
        },
        privateDoc: {
          ...nextPrivDoc,
          createdAtMs: localAccounts[uid].privateDoc.createdAtMs || Date.now(),
          updatedAtMs: Date.now(),
        },
      };
      writeLocalAccountsMap(localAccounts);
    }

    if (canWriteCloud) {
      await updateDoc(doc(db, 'users', uid), {
        status: 'online',
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }

    const requires2FaPin =
      !pinVerifiedInPasswordBox &&
      Boolean(nextPrivDoc?.pinHash && nextPrivDoc?.twoFactorEnabled !== false);
    persistDirectSessionUser(
      {
        uid,
        email: nextPrivDoc?.email || normalizedEmail,
        displayName: nextPubDoc.displayName,
        photoURL: nextPubDoc.avatarUrl,
        phoneNumber: nextPrivDoc?.phone || null,
      },
      requires2FaPin,
      nextPubDoc,
      nextPrivDoc
    );
    if (canWriteCloud) {
      sendSystemLoginSecurityNotification(uid).catch(() => {});
    }
  };

  /**
   * Регистрация нового аккаунта (Server Firebase Custom Token + автоматический локальный/офлайн режим PBKDF2)
   */
  const registerWithEmailAccount = async (params: {
    email: string;
    displayName: string;
    username?: string;
    password: string;
    pin2FA?: string;
  }) => {
    setAuthError(null);

    const isLocalMode = isLocalModeEnabled();
    let useDirectFallback = isLocalMode;
    let responseStatus = 0;
    let parsed: Record<string, any> | null = null;

    if (!isLocalMode) {
      try {
        const response = await fetch(resolveApiUrl('/api/auth/register'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params),
        });
        responseStatus = response.status;
        const rawText = await response.text();
        try {
          parsed = rawText ? (JSON.parse(rawText) as Record<string, any>) : null;
        } catch {
          parsed = null;
        }
        if (shouldUseDirectFirestoreFallback(responseStatus, parsed)) {
          useDirectFallback = true;
        }
      } catch {
        useDirectFallback = true;
      }
    }

    if (!useDirectFallback && parsed) {
      const data = parsed as {
        error?: string;
        customToken?: string;
        uid?: string;
        recoveryCodes?: string[];
      };

      if (responseStatus < 200 || responseStatus >= 300 || !data.customToken || !data.uid) {
        const msg = data.error || `Ошибка регистрации аккаунта (HTTP ${responseStatus})`;
        setAuthError(msg);
        throw new Error(msg);
      }

      if (Array.isArray(data.recoveryCodes) && data.recoveryCodes.length > 0) {
        setNewlyIssuedRecoveryCodes(data.recoveryCodes);
      }
      sessionCreatedAtMsRef.current = Date.now();
      try {
        localStorage.setItem('mender_current_session_created_at_ms', String(sessionCreatedAtMsRef.current));
      } catch {
        // ignore
      }
      setIsPinVerified(true);
      sessionStorage.setItem(getPinVerifiedStorageKey(data.uid), 'true');
      registeringUidRef.current = data.uid;
      try {
        const cred = await Promise.race([
          signInWithCustomToken(auth, data.customToken),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('FIREBASE_TIMEOUT')), 3500)),
        ]);
        await cred.user.getIdToken(true).catch(() => '');
        const [pubSnap, privSnap] = await Promise.all([
          getDoc(doc(db, 'users', data.uid)).catch(() => null),
          getDoc(doc(db, 'users_private', data.uid)).catch(() => null),
        ]);
        const pubDoc = pubSnap?.exists() ? (pubSnap.data() as UserPublic) : null;
        const privDoc = privSnap?.exists() ? (privSnap.data() as UserPrivate) : null;
        if (pubDoc) {
          seenCloudPublicDocRef.current = data.uid;
          setProfile(pubDoc);
          try {
            localStorage.setItem(`mender_offline_profile_${data.uid}`, JSON.stringify(pubDoc));
          } catch {
            // ignore
          }
        }
        if (privDoc) {
          setPrivateData(privDoc);
          try {
            localStorage.setItem(`mender_offline_private_${data.uid}`, JSON.stringify(privDoc));
          } catch {
            // ignore
          }
        }
        setFirebaseUser(cred.user);
        setIsAuthReady(true);
        try {
          window.dispatchEvent(
            new CustomEvent('mender:user-registered', { detail: { uid: data.uid, user: pubDoc || undefined } })
          );
        } catch {
          // ignore
        }
      } catch {
        // Если Firebase тупит или недоступен — мгновенно переходим на локальную/серверную сессию
        const sessionUser: SessionUser = {
          uid: data.uid,
          email: params.email,
          displayName: params.displayName,
          photoURL: null,
          phoneNumber: null,
        };
        persistDirectSessionUser(sessionUser, false);
      } finally {
        registeringUidRef.current = null;
      }
      return;
    }

    // Direct Local PBKDF2 registration (and Firestore when Cloud Auth exists)
    const cleanName = String(params.displayName || '').trim();
    const trimmedEmail = String(params.email || '').trim().toLowerCase();
    const rawUsernameInput = toLatinUsernameSlug(String(params.username || ''));
    const password = String(params.password || '');
    const cleanPin = String(params.pin2FA || '').replace(/\D/g, '');

    if (!cleanName) {
      const msg = 'Введите ваше имя';
      setAuthError(msg);
      throw new Error(msg);
    }

    const fallbackPrefix = trimmedEmail
      ? toLatinUsernameSlug(trimmedEmail.split('@')[0] || '')
      : toLatinUsernameSlug(cleanName) || `user_${Math.floor(1000 + Math.random() * 9000)}`;

    const baseUsername =
      rawUsernameInput || fallbackPrefix || `user_${Math.floor(1000 + Math.random() * 9000)}`;
    const cleanUsername = (baseUsername.length >= 3 ? baseUsername : `user_${baseUsername}`).slice(
      0,
      40
    );

    if (!password || password.length < 6) {
      const msg = 'Пароль должен содержать минимум 6 символов (буквы, цифры или спецсимволы)';
      setAuthError(msg);
      throw new Error(msg);
    }

    if (cleanPin) {
      if (cleanPin.length < 4 || cleanPin.length > 8) {
        const msg = '2FA PIN-код должен содержать от 4 до 8 цифр (или оставьте поле пустым)';
        setAuthError(msg);
        throw new Error(msg);
      }
      if (/^(\d)\1+$/.test(cleanPin) || cleanPin === '1234' || cleanPin === '123456') {
        const msg = 'Слабый 2FA PIN-код! Не используйте одинаковые цифры (0000, 1111) или 1234.';
        setAuthError(msg);
        throw new Error(msg);
      }
    }

    const hasRealEmail =
      Boolean(trimmedEmail) && trimmedEmail.includes('@') && !trimmedEmail.endsWith('@mender.app');

    // Cross-device Firebase Email + Password registration when Server Custom Token API is unavailable
    const candidateEmail =
      hasRealEmail
        ? trimmedEmail
        : `${cleanUsername}@mender.app`;

    if (!isLocalMode && (hasRealEmail || useDirectFallback)) {
      let createdCredUser: FirebaseUser | null = null;
      try {
        const cred = await createUserWithEmailAndPassword(auth, candidateEmail, password);
        createdCredUser = cred.user;
        const fbUid = cred.user.uid;
        registeringUidRef.current = fbUid;
        await cred.user.getIdToken(true).catch(() => {});
        await updateFirebaseAuthProfile(cred.user, { displayName: cleanName }).catch(() => {});

        // Ensure unique username across existing cloud users
        let finalUsername = cleanUsername;
        try {
          const activeUsersSnap = await getDocs(
            query(
              collection(db, 'users'),
              where('status', 'in', ['online', 'offline', 'busy']),
              limit(2000)
            )
          );
          const takenSet = new Set(
            activeUsersSnap.docs
              .filter(d => d.id !== fbUid)
              .map(d => String((d.data() as UserPublic).username || '').toLowerCase())
              .filter(Boolean)
          );
          if (takenSet.has(finalUsername)) {
            if (rawUsernameInput) {
              await deleteUser(cred.user).catch(() => {});
              createdCredUser = null;
              const msg = `Юзернейм @${finalUsername} уже занят. Выберите другой @username или войдите в существующий аккаунт.`;
              setAuthError(msg);
              throw new Error(msg);
            }
            const suffix = String(Math.floor(1000 + Math.random() * 9000));
            finalUsername = `${finalUsername.slice(0, 34)}_${suffix}`;
          }
        } catch (usernameCheckErr: any) {
          if (String(usernameCheckErr?.message || '').includes('уже занят')) {
            throw usernameCheckErr;
          }
        }

        if (hasRealEmail && !cred.user.emailVerified) {
          void sendEmailVerification(cred.user).catch(() => {});
        }

        const defaultAvatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(
          cleanName
        )}&background=0077FF&color=fff&bold=true`;
        const passwordSalt = generateSalt(16);
        const passwordHash = await hashPassword(password, passwordSalt);
        const pinSalt = cleanPin ? generateSalt(16) : '';
        const pinHash = cleanPin ? await hashPin(cleanPin, pinSalt) : '';
        const { plaintextCodes: recoveryPlaintext, records: recoveryCodeRecords } =
          await generateUniqueRecoveryCodesClient(5);
        const nowMs = Date.now();
        const nowTs = { seconds: Math.floor(nowMs / 1000) };

        const publicDoc: UserPublic = {
          uid: fbUid,
          displayName: cleanName.slice(0, 80),
          username: finalUsername,
          avatarUrl: defaultAvatar,
          bio: 'Привет! Я на связи в Mender.',
          status: 'online',
          privacyLastSeen: 'everyone',
          privacyPhoto: 'everyone',
          privacyCalls: 'everyone',
          privacyFriends: 'everyone',
          followersCount: 0,
          followingCount: 0,
          createdAt: nowTs,
          updatedAt: nowTs,
        };
        const privateDoc: UserPrivate = {
          uid: fbUid,
          email: candidateEmail.slice(0, 254),
          phone: '',
          pinHash,
          pinSalt,
          passwordHash,
          passwordSalt,
          recoveryCodes: recoveryCodeRecords,
          recoveryCodesUpdatedAtMs: nowMs,
          darkMode: false,
          notificationsEnabled: true,
          soundEnabled: true,
          twoFactorEnabled: Boolean(pinHash),
          createdAt: nowTs,
          updatedAt: nowTs,
        };

        // Always write public & private user profiles to Firestore immediately so the user appears in "Люди" right away
        const commitCloudProfile = async () => {
          const batch = writeBatch(db);
          batch.set(doc(db, 'users', fbUid), {
            ...publicDoc,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users_private', fbUid), {
            ...privateDoc,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          await batch.commit();
        };

        try {
          await commitCloudProfile();
        } catch {
          await cred.user.getIdToken(true).catch(() => {});
          await setDoc(doc(db, 'users', fbUid), {
            ...publicDoc,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          await setDoc(doc(db, 'users_private', fbUid), {
            ...privateDoc,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        seenCloudPublicDocRef.current = fbUid;

        try {
          localStorage.setItem(`mender_offline_profile_${fbUid}`, JSON.stringify(publicDoc));
          localStorage.setItem(`mender_offline_private_${fbUid}`, JSON.stringify(privateDoc));
        } catch {
          // ignore
        }
        setProfile(publicDoc);
        setPrivateData(privateDoc);
        setNewlyIssuedRecoveryCodes(recoveryPlaintext);
        sessionCreatedAtMsRef.current = nowMs;
        try {
          localStorage.setItem('mender_current_session_created_at_ms', String(nowMs));
        } catch {
          // ignore
        }
        setIsPinVerified(true);
        sessionStorage.setItem(getPinVerifiedStorageKey(fbUid), 'true');

        setFirebaseUser(cred.user);
        setIsAuthReady(true);
        try {
          window.dispatchEvent(
            new CustomEvent('mender:user-registered', { detail: { uid: fbUid, user: publicDoc } })
          );
        } catch {
          // ignore
        }
        return;
      } catch (fbErr: any) {
        const code = String(fbErr?.code || '');
        if (createdCredUser) {
          // Never leave an orphaned Firebase Auth user without a Firestore profile or fall back to split-brain local storage
          await deleteUser(createdCredUser).catch(() => {});
          await signOut(auth).catch(() => {});
        }
        if (code === 'auth/email-already-in-use') {
          const msg = hasRealEmail
            ? 'Эта почта уже зарегистрирована! Нажмите «Войти» и введите свой пароль.'
            : `Юзернейм @${cleanUsername} уже занят! Выберите другой @username или войдите в существующий аккаунт.`;
          setAuthError(msg);
          throw new Error(msg);
        }
        if (code === 'auth/weak-password') {
          const msg = 'Пароль должен содержать минимум 6 символов.';
          setAuthError(msg);
          throw new Error(msg);
        }
        if (code === 'auth/invalid-email') {
          const msg = 'Некорректный адрес электронной почты.';
          setAuthError(msg);
          throw new Error(msg);
        }
        if (code === 'auth/operation-not-allowed') {
          const msg =
            'Регистрация по Email и паролю не включена в настройках Firebase Authentication (Email/Password).';
          setAuthError(msg);
          throw new Error(msg);
        }
        if (String(fbErr?.message || '').includes('уже занят')) {
          throw fbErr;
        }
        const isOfflineNetErr =
          code === 'auth/network-request-failed' ||
          (typeof navigator !== 'undefined' && !navigator.onLine);
        if (!isOfflineNetErr) {
          const errMsg = fbErr?.message || 'Не удалось создать профиль в облаке. Попробуйте ещё раз.';
          setAuthError(errMsg);
          throw new Error(errMsg);
        }
        console.warn('Offline signup fallback:', fbErr);
      } finally {
        registeringUidRef.current = null;
      }
    }

    const normalizedEmail = trimmedEmail
      ? trimmedEmail.includes('@')
        ? trimmedEmail
        : `${trimmedEmail}@mender.app`
      : `${cleanUsername}@mender.app`;

    const uid = await deriveUidFromEmail(normalizedEmail);

    try {
      const localAccounts = readLocalAccountsMap();
      if (localAccounts[uid]) {
        const msg = 'Такой аккаунт уже зарегистрирован! Нажмите «Войти» и введите свой пароль.';
        setAuthError(msg);
        throw new Error(msg);
      }
      const dupLocalUsername = Object.values(localAccounts).some(
        acc => String(acc.publicDoc.username || '').toLowerCase() === cleanUsername
      );
      if (dupLocalUsername) {
        const msg = `Юзернейм @${cleanUsername} уже занят. Выберите другой @username или войдите в существующий аккаунт.`;
        setAuthError(msg);
        throw new Error(msg);
      }

      const canWriteCloud = isCloudAuthUser(uid);
      if (canWriteCloud) {
        const existingPub = await getDoc(doc(db, 'users', uid));
        if (existingPub.exists()) {
          const msg = 'Такой аккаунт уже зарегистрирован! Нажмите «Войти» и введите свой пароль.';
          setAuthError(msg);
          throw new Error(msg);
        }

        const activeUsersSnap = await getDocs(
          query(
            collection(db, 'users'),
            where('status', 'in', ['online', 'offline', 'busy']),
            limit(300)
          )
        );
        const dupUsername = activeUsersSnap.docs.some(
          d => String((d.data() as UserPublic).username || '').toLowerCase() === cleanUsername
        );
        if (dupUsername) {
          const msg = `Юзернейм @${cleanUsername} уже занят. Выберите другой @username или войдите в существующий аккаунт.`;
          setAuthError(msg);
          throw new Error(msg);
        }
      }

      const defaultAvatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(
        cleanName
      )}&background=0077FF&color=fff&bold=true`;

      const passwordSalt = generateSalt(16);
      const passwordHash = await hashPassword(password, passwordSalt);
      const pinSalt = cleanPin ? generateSalt(16) : '';
      const pinHash = cleanPin ? await hashPin(cleanPin, pinSalt) : '';
      const { plaintextCodes: localRecoveryPlaintext, records: localRecoveryRecords } =
        await generateUniqueRecoveryCodesClient(5);
      const nowMs = Date.now();
      const nowTs = { seconds: Math.floor(nowMs / 1000) };

      const publicDoc: UserPublic = {
        uid,
        displayName: cleanName.slice(0, 80),
        username: cleanUsername,
        avatarUrl: defaultAvatar,
        bio: 'Привет! Я на связи в Mender.',
        status: 'online',
        privacyLastSeen: 'everyone',
        privacyPhoto: 'everyone',
        privacyCalls: 'everyone',
        privacyFriends: 'everyone',
        followersCount: 0,
        followingCount: 0,
        createdAt: nowTs,
        updatedAt: nowTs,
      };

      const privateDoc: UserPrivate = {
        uid,
        email: normalizedEmail.slice(0, 254),
        phone: '',
        pinHash,
        pinSalt,
        passwordHash,
        passwordSalt,
        recoveryCodes: localRecoveryRecords,
        recoveryCodesUpdatedAtMs: nowMs,
        darkMode: false,
        notificationsEnabled: true,
        soundEnabled: true,
        twoFactorEnabled: Boolean(pinHash),
        createdAt: nowTs,
        updatedAt: nowTs,
      };

      localAccounts[uid] = {
        uid,
        normalizedEmail,
        publicDoc: { ...publicDoc, createdAtMs: nowMs, updatedAtMs: nowMs },
        privateDoc: { ...privateDoc, createdAtMs: nowMs, updatedAtMs: nowMs },
      };
      writeLocalAccountsMap(localAccounts);

      if (canWriteCloud) {
        const batch = writeBatch(db);
        batch.set(doc(db, 'users', uid), {
          ...publicDoc,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'users_private', uid), {
          ...privateDoc,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
      }

      setNewlyIssuedRecoveryCodes(localRecoveryPlaintext);
      sessionCreatedAtMsRef.current = nowMs;
      try {
        localStorage.setItem('mender_current_session_created_at_ms', String(nowMs));
      } catch {
        // ignore
      }

      persistDirectSessionUser(
        {
          uid,
          email: normalizedEmail,
          displayName: publicDoc.displayName,
          photoURL: publicDoc.avatarUrl,
          phoneNumber: null,
        },
        false,
        publicDoc,
        privateDoc
      );
      try {
        window.dispatchEvent(
          new CustomEvent('mender:user-registered', { detail: { uid, user: publicDoc } })
        );
      } catch {
        // ignore
      }
    } catch (err: any) {
      const msg = err?.message || 'Ошибка регистрации аккаунта';
      setAuthError(msg);
      throw err;
    }
  };

  /**
   * Быстрый вход по почте:
   * запрещает обход аккаунтов, защищённых паролем или PIN-кодом.
   */
  const loginWithQuickEmail = async (
    rawEmail: string,
    customDisplayName?: string,
    providedPin?: string
  ) => {
    setAuthError(null);
    try {
      const isLocalMode = isLocalModeEnabled();
      let useDirectFallback = isLocalMode;
      let responseStatus = 0;
      let parsed: Record<string, any> | null = null;

      if (!isLocalMode) {
        try {
          const response = await fetch(resolveApiUrl('/api/auth/quick-email'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email: rawEmail,
              displayName: customDisplayName,
              pin: providedPin,
            }),
          });
          responseStatus = response.status;
          const rawText = await response.text();
          try {
            parsed = rawText ? (JSON.parse(rawText) as Record<string, any>) : null;
          } catch {
            parsed = null;
          }
          if (shouldUseDirectFirestoreFallback(responseStatus, parsed)) {
            useDirectFallback = true;
          }
        } catch {
          useDirectFallback = true;
        }
      }

      if (!useDirectFallback && parsed) {
        const data = parsed as {
          error?: string;
          customToken?: string;
          uid?: string;
          requires2FaPin?: boolean;
        };

        if (responseStatus < 200 || responseStatus >= 300 || !data.customToken || !data.uid) {
          const msg = data.error || `Не удалось выполнить вход по почте (HTTP ${responseStatus})`;
          setAuthError(msg);
          throw new Error(msg);
        }

        if (data.requires2FaPin) {
          setIsPinVerified(false);
          sessionStorage.removeItem(getPinVerifiedStorageKey(data.uid));
        } else {
          setIsPinVerified(true);
          sessionStorage.setItem(getPinVerifiedStorageKey(data.uid), 'true');
        }
        const cred = await signInWithCustomToken(auth, data.customToken);
        setFirebaseUser(cred.user);
        return;
      }

      const trimmed = String(rawEmail || '').trim().toLowerCase();
      if (!trimmed) {
        throw new Error('Введите адрес электронной почты');
      }
      const cleanPin = providedPin ? providedPin.replace(/\D/g, '') : '';
      if (cleanPin && (cleanPin.length < 4 || cleanPin.length > 8)) {
        throw new Error('Защитный PIN-код должен содержать от 4 до 8 цифр');
      }

      const normalizedEmail = trimmed.includes('@') ? trimmed : `${trimmed}@mender.app`;
      const uid = await deriveUidFromEmail(normalizedEmail);
      const canWriteCloud = isCloudAuthUser(uid);
      const localAccounts = readLocalAccountsMap();

      let existingPub = (localAccounts[uid]?.publicDoc as unknown as UserPublic | undefined) || null;
      let existingPriv = (localAccounts[uid]?.privateDoc as unknown as UserPrivate | undefined) || null;

      if (canWriteCloud && (!existingPub || !existingPriv)) {
        const [pubSnap, privSnap] = await Promise.all([
          getDoc(doc(db, 'users', uid)),
          getDoc(doc(db, 'users_private', uid)),
        ]);
        existingPub = pubSnap.exists() ? (pubSnap.data() as UserPublic) : existingPub;
        existingPriv = privSnap.exists() ? (privSnap.data() as UserPrivate) : existingPriv;
      }

      if (existingPriv?.passwordHash) {
        throw new Error('Этот аккаунт защищён паролем. Используйте стандартный вход с паролем.');
      }
      if (existingPriv?.pinHash && existingPriv?.pinSalt) {
        if (!cleanPin) {
          throw new Error('Для входа в этот аккаунт необходимо ввести защитный PIN-код.');
        }
        const pinOk = await verifyPinHash(cleanPin, existingPriv.pinSalt, existingPriv.pinHash);
        if (!pinOk) {
          throw new Error('Неверный защитный PIN-код для этого аккаунта!');
        }
      }

      const emailPrefix = normalizedEmail.split('@')[0] || 'user';
      const rawUsername = toLatinUsernameSlug(emailPrefix);
      const cleanUsername = (rawUsername.length >= 3 ? rawUsername : `user_${rawUsername}`).slice(
        0,
        40
      );
      const resolvedName = (customDisplayName?.trim() || emailPrefix).slice(0, 80);
      const defaultAvatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(
        resolvedName
      )}&background=4f46e5&color=fff&bold=true`;

      const nowMs = Date.now();
      const nowTs = { seconds: Math.floor(nowMs / 1000) };

      const nextPub: UserPublic = existingPub
        ? { ...existingPub, status: 'online', updatedAt: nowTs }
        : {
            uid,
            displayName: resolvedName,
            username: cleanUsername,
            avatarUrl: defaultAvatar,
            bio: 'Привет! Я на связи в Mender.',
            status: 'online',
            privacyLastSeen: 'everyone',
            privacyPhoto: 'everyone',
            privacyCalls: 'everyone',
            privacyFriends: 'everyone',
            followersCount: 0,
            followingCount: 0,
            createdAt: nowTs,
            updatedAt: nowTs,
          };

      const newSalt = !existingPriv && cleanPin ? generateSalt(16) : '';
      const newHash = !existingPriv && cleanPin ? await hashPin(cleanPin, newSalt) : '';
      const nextPriv: UserPrivate = existingPriv || {
        uid,
        email: normalizedEmail.slice(0, 254),
        phone: '',
        pinHash: newHash,
        pinSalt: newSalt,
        darkMode: false,
        notificationsEnabled: true,
        soundEnabled: true,
        twoFactorEnabled: Boolean(newHash),
        createdAt: nowTs,
        updatedAt: nowTs,
      };

      localAccounts[uid] = {
        uid,
        normalizedEmail,
        publicDoc: {
          ...nextPub,
          createdAtMs: localAccounts[uid]?.publicDoc.createdAtMs || nowMs,
          updatedAtMs: nowMs,
        },
        privateDoc: {
          ...nextPriv,
          createdAtMs: localAccounts[uid]?.privateDoc.createdAtMs || nowMs,
          updatedAtMs: nowMs,
        },
      };
      writeLocalAccountsMap(localAccounts);

      if (canWriteCloud) {
        if (!existingPub) {
          await setDoc(doc(db, 'users', uid), {
            ...nextPub,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          await updateDoc(doc(db, 'users', uid), {
            status: 'online',
            updatedAt: serverTimestamp(),
          });
        }
        if (!existingPriv) {
          await setDoc(doc(db, 'users_private', uid), {
            ...nextPriv,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }

      persistDirectSessionUser(
        {
          uid,
          email: normalizedEmail,
          displayName: nextPub.displayName,
          photoURL: nextPub.avatarUrl,
          phoneNumber: nextPriv.phone || null,
        },
        false,
        nextPub,
        nextPriv
      );
    } catch (err: any) {
      setAuthError(err?.message || 'Не удалось выполнить вход по почте');
      throw err;
    }
  };

  const loginInstantDemo = async () => {
    setAuthError(null);
    try {
      // 1. Попытка создания сессии через собственный быстрый сервер (без задержек Firebase)
      try {
        const res = await fetch(resolveApiUrl('/api/auth/demo-session'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        });
        if (res.ok) {
          const data = (await res.json().catch(() => null)) as {
            uid?: string;
            email?: string;
            relaySyncToken?: string;
          } | null;
          if (data?.uid && data?.email) {
            if (data.relaySyncToken) {
              setRelaySyncToken(data.relaySyncToken);
              setRelayLocalUid(data.uid);
              try {
                localStorage.setItem(`${RELAY_SYNC_TOKEN_PREFIX}${data.uid}`, data.relaySyncToken);
                localStorage.setItem(RELAY_LOCAL_UID_STORAGE_KEY, data.uid);
              } catch {
                // ignore
              }
            }
            const sessionUser: SessionUser = {
              uid: data.uid,
              email: data.email,
              displayName: '',
              photoURL: null,
              phoneNumber: null,
            };
            persistDirectSessionUser(sessionUser, false, null, null);
            return;
          }
        }
      } catch {
        // Серверный вызов не удался — переходим к автономному локальному режиму
      }

      // 2. Автономный локальный режим (работает мгновенно даже при полном отказе сети и Firebase)
      const nowMs = Date.now();
      const randSuffix = Math.floor(1000 + Math.random() * 9000);
      const randHex = Math.random().toString(36).slice(2, 8);
      const uid = `u_${nowMs.toString(36)}_${randHex}`;
      const demoEmail = `user_${randSuffix}@mender.app`;

      const sessionUser: SessionUser = {
        uid,
        email: demoEmail,
        displayName: '',
        photoURL: null,
        phoneNumber: null,
      };
      persistDirectSessionUser(sessionUser, false, null, null);
    } catch (err: any) {
      setAuthError(err?.message || 'Не удалось выполнить быстрый вход');
      throw err;
    }
  };

  const loginWithGoogle = async () => {
    if (googlePopupInFlightRef.current) return;
    if (isLocalModeEnabled()) {
      setLocalMode(false);
    }
    googlePopupInFlightRef.current = true;
    setAuthError(null);
    try {
      const desktop = getMenderDesktop();
      if (desktop?.loginWithGooglePopup) {
        const oauthRes = await desktop.loginWithGooglePopup();
        if (oauthRes?.idToken || oauthRes?.accessToken) {
          const googleCred = GoogleAuthProvider.credential(
            oauthRes.idToken || null,
            oauthRes.accessToken || null
          );
          const cred = await signInWithCredential(auth, googleCred);
          if (cred?.user) {
            markSessionCreatedNow();
            setIsPinVerified(false);
            sessionStorage.removeItem(getPinVerifiedStorageKey(cred.user.uid));
            setFirebaseUser(cred.user);
            sendSystemLoginSecurityNotification(cred.user.uid).catch(() => {});
          }
          return;
        }
        if (oauthRes?.cancelled) {
          const msg = 'Окно входа Google было закрыто до завершения входа.';
          setAuthError(msg);
          throw new Error(msg);
        }
        if (oauthRes?.error === 'WEB_BRIDGE_NOT_DEPLOYED') {
          const msg =
            'Обновите Web-сайт на Vercel (последний деплой с ?mender_desktop_oauth=1) или добавьте localhost в Authorized Domains Firebase, затем повторите вход через Google.';
          setAuthError(msg);
          throw new Error(msg);
        }
        if (oauthRes?.error?.startsWith('REMOTE_UNREACHABLE')) {
          const msg =
            'Не удалось открыть окно входа Google: нет связи с сервером. Проверьте интернет или войдите по Email и паролю.';
          setAuthError(msg);
          throw new Error(msg);
        }
        if (oauthRes?.error) {
          const msg = `Ошибка входа через Google: ${oauthRes.error}`;
          setAuthError(msg);
          throw new Error(msg);
        }
      }

      const cred = await signInWithPopup(auth, googleProvider);
      if (cred?.user) {
        markSessionCreatedNow();
        setIsPinVerified(false);
        sessionStorage.removeItem(getPinVerifiedStorageKey(cred.user.uid));
        setFirebaseUser(cred.user);
        sendSystemLoginSecurityNotification(cred.user.uid).catch(() => {});
      }
    } catch (err: any) {
      const code = String(err?.code || '');
      const errMsg = String(err?.message || '');
      if (
        errMsg.includes('INTERNAL ASSERTION FAILED') ||
        errMsg.includes('Pending promise was never set')
      ) {
        if (auth.currentUser) {
          setIsPinVerified(false);
          sessionStorage.removeItem(getPinVerifiedStorageKey(auth.currentUser.uid));
          setFirebaseUser(auth.currentUser);
          return;
        }
        setAuthError(
          'Окно входа Google было сброшено браузером. Попробуйте ещё раз или войдите по Email и паролю.'
        );
        return;
      }
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment'
      ) {
        let isInIframe = false;
        try {
          isInIframe = typeof window !== 'undefined' && window.self !== window.top;
        } catch {
          isInIframe = true;
        }
        if (isInIframe) {
          const msg =
            'Браузер или встроенное окно заблокировали всплывающее окно Google. Разрешите всплывающие окна для этого сайта или откройте приложение в отдельной вкладке.';
          setAuthError(msg);
          throw new Error(msg);
        }
        try {
          try {
            sessionStorage.setItem('mender_google_redirect_pending', '1');
          } catch {
            // ignore
          }
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr: any) {
          try {
            sessionStorage.removeItem('mender_google_redirect_pending');
          } catch {
            // ignore
          }
          setAuthError(redirectErr?.message || 'Не удалось открыть вход Google.');
          throw redirectErr;
        }
      } else if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setAuthError('Окно входа Google было закрыто до завершения входа.');
      } else if (code === 'auth/operation-not-allowed') {
        setAuthError(
          'Вход через Google не активирован в настройках Firebase Authentication. Воспользуйтесь мгновенным входом в 1 клик или входом по Email и паролю.'
        );
      } else if (
        code === 'auth/unauthorized-domain' ||
        code === 'auth/bad-request' ||
        errMsg.toLowerCase().includes('requested action is invalid')
      ) {
        setAuthError(
          'Домен ещё не добавлен в Firebase Authorized Domains. Воспользуйтесь мгновенным входом в 1 клик или входом по Email + пароль.'
        );
      } else if (code === 'auth/network-request-failed') {
        setAuthError('Нет подключения к сети для входа через Google. Войдите по сохранённому паролю офлайн.');
      } else {
        setAuthError(err?.message || 'Ошибка входа через Google');
      }
      throw err;
    } finally {
      googlePopupInFlightRef.current = false;
    }
  };

  const sendPhoneOtp = async (phoneNumber: string, recaptchaContainerId: string) => {
    setAuthError(null);
    try {
      const existingVerifier = (window as any).recaptchaVerifier;
      if (existingVerifier) {
        try {
          existingVerifier.clear();
        } catch {
          // ignore
        }
      }
      const verifier = new RecaptchaVerifier(auth, recaptchaContainerId, {
        size: 'invisible',
      });
      (window as any).recaptchaVerifier = verifier;
      const result = await signInWithPhoneNumber(auth, phoneNumber, verifier);
      setConfirmationResult(result);
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'auth/operation-not-allowed' || code === 'auth/billing-not-enabled') {
        setAuthError(
          'Провайдер SMS-аутентификации (Phone Auth) ещё не включён в вашей консоли Firebase. Используйте вход по почте с защитным PIN-кодом.'
        );
      } else {
        setAuthError(err?.message || 'Не удалось отправить SMS-код');
      }
      throw err;
    }
  };

  const confirmPhoneOtp = async (code: string) => {
    setAuthError(null);
    if (!confirmationResult) {
      setAuthError('Сначала запросите SMS-код');
      return;
    }
    try {
      const cred = await confirmationResult.confirm(code);
      if (cred?.user) {
        setIsPinVerified(false);
        sessionStorage.removeItem(getPinVerifiedStorageKey(cred.user.uid));
      }
    } catch (err: any) {
      setAuthError(err?.message || 'Неверный код подтверждения');
      throw err;
    }
  };

  const completeOnboardingProfile = async (params: {
    displayName: string;
    username: string;
    bio: string;
    phone: string;
    pin: string;
    avatarFile?: File | null;
  }) => {
    if (!firebaseUser) throw new Error('Пользователь не авторизован');
    setAuthError(null);

    const uid = firebaseUser.uid;
    const cleanUsername = toLatinUsernameSlug(params.username || '').slice(0, 40);

    if (cleanUsername.length < 3) {
      throw new Error(
        'Имя пользователя (username) должно содержать минимум 3 символа (латиница, цифры, _)'
      );
    }

    let avatarUrl =
      firebaseUser.photoURL ||
      `https://ui-avatars.com/api/?name=${encodeURIComponent(
        params.displayName.trim()
      )}&background=4f46e5&color=fff&bold=true`;

    if (params.avatarFile) {
      avatarUrl = await uploadMediaFile(params.avatarFile, uid, 'avatars', params.avatarFile.name);
    }

    const salt = generateSalt(16);
    const pinHash = params.pin ? await hashPin(params.pin, salt) : '';

    const nowMs = Date.now();
    const nowTs = { seconds: Math.floor(nowMs / 1000) };

    const publicDoc: UserPublic = {
      uid,
      displayName: params.displayName.trim().slice(0, 80),
      username: cleanUsername,
      avatarUrl: avatarUrl.slice(0, 150000),
      bio: (params.bio || 'В сети Mender').trim().slice(0, 500),
      status: 'online',
      privacyLastSeen: 'everyone',
      privacyPhoto: 'everyone',
      privacyCalls: 'everyone',
      privacyFriends: 'everyone',
      followersCount: 0,
      followingCount: 0,
      createdAt: nowTs,
      updatedAt: nowTs,
    };

    const privateDoc: UserPrivate = {
      uid,
      email: (firebaseUser.email || '').slice(0, 254),
      phone: (params.phone || firebaseUser.phoneNumber || '').trim().slice(0, 32),
      pinHash,
      pinSalt: salt,
      darkMode: themeMode === 'dark',
      notificationsEnabled: true,
      soundEnabled: true,
      twoFactorEnabled: Boolean(pinHash),
      createdAt: nowTs,
      updatedAt: nowTs,
    };

    setProfile(publicDoc);
    setPrivateData(privateDoc);
    setIsPinVerified(true);
    sessionStorage.setItem(getPinVerifiedStorageKey(uid), 'true');
    try {
      localStorage.setItem(`mender_offline_profile_${uid}`, JSON.stringify(publicDoc));
      localStorage.setItem(`mender_offline_private_${uid}`, JSON.stringify(privateDoc));
      const localAccounts = readLocalAccountsMap();
      localAccounts[uid] = {
        uid,
        normalizedEmail: privateDoc.email || `${cleanUsername}@mender.app`,
        publicDoc: { ...publicDoc, createdAtMs: nowMs, updatedAtMs: nowMs },
        privateDoc: { ...privateDoc, createdAtMs: nowMs, updatedAtMs: nowMs },
      };
      writeLocalAccountsMap(localAccounts);
    } catch {
      // ignore storage quota errors
    }

    if (!isCloudAuthUser(uid)) return;

    try {
      const [existingPubSnap, existingPrivSnap, usernameCollisionSnap] = await Promise.all([
        getDoc(doc(db, 'users', uid)),
        getDoc(doc(db, 'users_private', uid)),
        getDocs(
          query(
            collection(db, 'users'),
            where('status', 'in', ['online', 'offline', 'busy']),
            limit(200)
          )
        ).catch(() => null),
      ]);
      if (existingPubSnap.exists() && existingPrivSnap.exists()) {
        const restoredPub = existingPubSnap.data() as UserPublic;
        const restoredPriv = existingPrivSnap.data() as UserPrivate;
        setProfile(restoredPub);
        setPrivateData(restoredPriv);
        try {
          localStorage.setItem(`mender_offline_profile_${uid}`, JSON.stringify(restoredPub));
          localStorage.setItem(`mender_offline_private_${uid}`, JSON.stringify(restoredPriv));
        } catch {
          // ignore
        }
        return;
      }

      const takenByOther = Boolean(
        usernameCollisionSnap?.docs.some(
          d =>
            d.id !== uid &&
            String((d.data() as UserPublic).username || '').toLowerCase() === cleanUsername
        )
      );
      if (takenByOther) {
        const dupMsg = `Юзернейм @${cleanUsername} уже занят другим пользователем. Выберите другой @username.`;
        setAuthError(dupMsg);
        throw new Error(dupMsg);
      }

      const batch = writeBatch(db);
      if (!existingPubSnap.exists()) {
        batch.set(doc(db, 'users', uid), {
          ...publicDoc,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      if (!existingPrivSnap.exists()) {
        batch.set(doc(db, 'users_private', uid), {
          ...privateDoc,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      seenCloudPublicDocRef.current = uid;
      try {
        window.dispatchEvent(
          new CustomEvent('mender:user-registered', { detail: { uid, user: publicDoc } })
        );
      } catch {
        // ignore
      }
    } catch (err) {
      if (
        auth.currentUser &&
        !auth.currentUser.emailVerified &&
        auth.currentUser.providerData.some(p => p.providerId === 'password')
      ) {
        // Pending email verification: local profile saved; cloud sync unlocks after verifying email
        return;
      }
      handleFirestoreError(err, OperationType.CREATE, `users/${uid}`);
    }
  };

  /**
   * Проверка надёжности пароля:
   * - минимум 8 символов
   * - обязательно буквы + цифры
   * - запрет простых комбинаций (12345678, qwerty, одинаковые символы, совпадение с логином)
   */
  const validateStrongPassword = (pwd: string, usernameOrName?: string): string | null => {
    if (!pwd || pwd.length < 8) {
      return 'Слабый пароль! Пароль должен содержать минимум 8 символов.';
    }
    if (!/[a-zA-Zа-яА-ЯёЁ]/.test(pwd) || !/\d/.test(pwd)) {
      return 'Слабый пароль! Используйте сочетание букв и цифр.';
    }
    if (/^(.)\1+$/.test(pwd)) {
      return 'Слабый пароль! Нельзя использовать одинаковые символы.';
    }
    const lower = pwd.toLowerCase();
    const weakList = [
      '12345678',
      '123456789',
      '1234567890',
      'qwerty123',
      'qwertyui',
      'password',
      'password1',
      'пароль123',
      'йцукен123',
    ];
    if (weakList.includes(lower)) {
      return 'Этот пароль слишком простой и легко угадывается! Придумайте более сложный.';
    }
    if (
      usernameOrName &&
      usernameOrName.trim().length >= 3 &&
      lower.includes(usernameOrName.replace(/^@/, '').trim().toLowerCase())
    ) {
      return 'Пароль не должен содержать ваш @юзернейм или имя!';
    }
    return null;
  };

  /**
   * Смена пароля аккаунта:
   * - По умолчанию проверяет текущий пароль (до 5 попыток).
   * - После 5 неудачных попыток (isRecoveryAfter5Attempts === true) требует:
   *   1) 6-значный одноразовый защитный код (OTP)
   *   2) 2FA PIN-код (если подключён на аккаунте) или подтверждение своего @username
   *   3) Новый надёжный пароль (от 8 символов, буквы + цифры, не совпадающий со старым) + подтверждение
   */
  const changeAccountPassword = async (
    newPassword: string,
    currentPassword?: string,
    confirmPassword?: string,
    isRecoveryAfter5Attempts?: boolean,
    securityVerification?: {
      otpCode?: string;
      expectedOtpCode?: string;
      pin2FA?: string;
      recoveryCode?: string;
      useGoogleReauth?: boolean;
    }
  ) => {
    if (!firebaseUser || !privateData) return;

    const strengthError = validateStrongPassword(newPassword, profile?.username);
    if (strengthError) {
      throw new Error(strengthError);
    }

    let consumedRecoveryCodeId: string | null = null;
    const nowMs = Date.now();

    if (privateData.passwordHash && privateData.passwordSalt) {
      if (isRecoveryAfter5Attempts) {
        if (!securityVerification) {
          throw new Error('Требуется пройти проверку безопасности для сброса пароля');
        }
        if (privateData.pinHash && privateData.pinSalt) {
          const cleanPin = (securityVerification.pin2FA || '').replace(/\D/g, '');
          if (cleanPin.length < 4) {
            throw new Error('Для сброса пароля введите ваш 2FA PIN-код безопасности');
          }
          const pinRes = await verifyPinWithLockout(cleanPin);
          if (!pinRes.ok) {
            throw new Error(
              pinRes.locked
                ? `Слишком много неверных попыток! Повторите через ${pinRes.lockoutSecondsLeft} сек.`
                : `Неверный 2FA PIN-код! Осталось попыток: ${pinRes.attemptsLeft} из ${MAX_PIN_ATTEMPTS}.`
            );
          }
        } else if (securityVerification.recoveryCode) {
          const cleanCode = normalizeRecoveryCodeInput(securityVerification.recoveryCode);
          const matched = await findMatchingRecoveryCodeClient(
            cleanCode,
            privateData.recoveryCodes || []
          );
          if (!matched) {
            throw new Error('Неверный или уже использованный одноразовый код MND-XXXX-XXXX!');
          }
          consumedRecoveryCodeId = matched.id;
        } else if (securityVerification.useGoogleReauth) {
          const uid = firebaseUser.uid;
          const hasGoogleProvider = Boolean(
            isCloudAuthUser(uid) &&
              auth.currentUser?.providerData?.some(p => p.providerId === 'google.com')
          );
          if (!hasGoogleProvider || !auth.currentUser) {
            throw new Error('Повторная проверка через Google недоступна для этого аккаунта.');
          }
          const reauthRes = await reauthenticateWithPopup(auth.currentUser, googleProvider);
          if (reauthRes.user.uid !== uid) {
            throw new Error('Выбран другой Google-аккаунт. Сброс пароля отклонён.');
          }
        } else {
          throw new Error(
            'Для сброса пароля введите 2FA PIN-код, одноразовый резервный код MND-XXXX-XXXX или подтвердите вход через Google.'
          );
        }
        if (!confirmPassword || newPassword !== confirmPassword) {
          throw new Error('Новый пароль и подтверждение пароля не совпадают!');
        }
      } else {
        if (!currentPassword) {
          throw new Error('Введите текущий пароль');
        }
        const isCurrentValid = await verifyPasswordHash(
          currentPassword,
          privateData.passwordSalt,
          privateData.passwordHash
        );
        if (!isCurrentValid) {
          throw new Error('INVALID_CURRENT_PASSWORD');
        }
      }

      const isSameAsOld = await verifyPasswordHash(
        newPassword,
        privateData.passwordSalt,
        privateData.passwordHash
      );
      if (isSameAsOld) {
        throw new Error('Новый пароль не должен совпадать с предыдущим паролем!');
      }
    } else if (confirmPassword !== undefined && newPassword !== confirmPassword) {
      throw new Error('Новый пароль и подтверждение пароля не совпадают!');
    }

    const passwordSalt = generateSalt(16);
    const passwordHash = await hashPassword(newPassword, passwordSalt);
    const uid = firebaseUser.uid;
    const updatedCodes = consumedRecoveryCodeId
      ? (privateData.recoveryCodes || []).map(c =>
          c.id === consumedRecoveryCodeId
            ? { ...c, used: true, usedAtMs: nowMs, codeHash: '', tag: '' }
            : c
        )
      : privateData.recoveryCodes;

    const nextPriv: UserPrivate = {
      ...privateData,
      passwordHash,
      passwordSalt,
      ...(updatedCodes ? { recoveryCodes: updatedCodes } : {}),
      updatedAt: { seconds: Math.floor(nowMs / 1000) },
    };
    setPrivateData(nextPriv);
    try {
      localStorage.setItem(`mender_offline_private_${uid}`, JSON.stringify(nextPriv));
      const localAccounts = readLocalAccountsMap();
      if (localAccounts[uid]) {
        localAccounts[uid] = {
          ...localAccounts[uid],
          privateDoc: {
            ...localAccounts[uid].privateDoc,
            passwordHash,
            passwordSalt,
            ...(updatedCodes ? { recoveryCodes: updatedCodes } : {}),
            updatedAtMs: nowMs,
          },
        };
        writeLocalAccountsMap(localAccounts);
      }
    } catch {
      // ignore
    }

    if (!isCloudAuthUser(uid)) return;

    try {
      await updateDoc(doc(db, 'users_private', uid), {
        passwordHash,
        passwordSalt,
        ...(consumedRecoveryCodeId && updatedCodes ? { recoveryCodes: updatedCodes } : {}),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users_private/${uid}`);
    }
  };

  const dismissNewlyIssuedRecoveryCodes = () => {
    setNewlyIssuedRecoveryCodes([]);
  };

  const regenerateRecoveryCodes = async (params?: {
    currentPassword?: string;
    pin2FA?: string;
  }): Promise<string[]> => {
    if (!firebaseUser || !privateData) {
      throw new Error('Вы не авторизованы в аккаунте');
    }
    setAuthError(null);
    const uid = firebaseUser.uid;
    const currentPassword = String(params?.currentPassword || '');
    const cleanPin = String(params?.pin2FA || '').replace(/\D/g, '');

    if (privateData.passwordHash && privateData.passwordSalt) {
      if (!currentPassword) {
        throw new Error('Введите текущий пароль для перевыпуска резервных кодов');
      }
      const pwdOk = await verifyPasswordHash(
        currentPassword,
        privateData.passwordSalt,
        privateData.passwordHash
      );
      if (!pwdOk) {
        throw new Error('Неверный текущий пароль!');
      }
    } else if (privateData.pinHash && privateData.pinSalt) {
      if (cleanPin.length < 4) {
        throw new Error('Введите текущий 2FA PIN-код');
      }
      const pinRes = await verifyPinWithLockout(cleanPin);
      if (!pinRes.ok) {
        throw new Error(
          pinRes.locked
            ? `Слишком много неверных попыток! Повторите через ${pinRes.lockoutSecondsLeft} сек.`
            : `Неверный 2FA PIN-код! Осталось попыток: ${pinRes.attemptsLeft} из ${MAX_PIN_ATTEMPTS}.`
        );
      }
    }

    if (isCloudAuthUser(uid) && auth.currentUser && backendHealth.customAuthConfigured) {
      try {
        const idToken = await auth.currentUser.getIdToken();
        const res = await fetch(resolveApiUrl('/api/auth/recovery-codes/regenerate'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ currentPassword, pin2FA: cleanPin }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          recoveryCodes?: string[];
        };
        if (res.ok && Array.isArray(data.recoveryCodes) && data.recoveryCodes.length > 0) {
          setNewlyIssuedRecoveryCodes(data.recoveryCodes);
          sendSecurityEventNotification(uid, {
            type: 'recovery_codes_regenerated',
            count: data.recoveryCodes.length,
          }).catch(() => {});
          return data.recoveryCodes;
        }
        if (res.status === 400 || res.status === 401) {
          throw new Error(data.error || 'Неверные учётные данные');
        }
      } catch (err: any) {
        if (err?.message && (err.message.includes('Неверный') || err.message.includes('Введите'))) {
          throw err;
        }
      }
    }

    // Client / Firestore direct generation
    const { plaintextCodes, records } = await generateUniqueRecoveryCodesClient(5);
    const nowMs = Date.now();
    const updatedPriv: UserPrivate = {
      ...privateData,
      recoveryCodes: records,
      recoveryCodesUpdatedAtMs: nowMs,
      updatedAt: { seconds: Math.floor(nowMs / 1000) },
    };
    setPrivateData(updatedPriv);

    const localAccounts = readLocalAccountsMap();
    if (localAccounts[uid]) {
      localAccounts[uid] = {
        ...localAccounts[uid],
        privateDoc: {
          ...localAccounts[uid].privateDoc,
          recoveryCodes: records,
          recoveryCodesUpdatedAtMs: nowMs,
          updatedAtMs: nowMs,
        },
      };
      writeLocalAccountsMap(localAccounts);
    }
    try {
      localStorage.setItem(`mender_offline_private_${uid}`, JSON.stringify(updatedPriv));
    } catch {
      // ignore
    }

    if (isCloudAuthUser(uid)) {
      await updateDoc(doc(db, 'users_private', uid), {
        recoveryCodes: records,
        recoveryCodesUpdatedAtMs: nowMs,
        updatedAt: serverTimestamp(),
      });
    }

    sendSecurityEventNotification(uid, {
      type: 'recovery_codes_regenerated',
      count: plaintextCodes.length,
    }).catch(() => {});
    setNewlyIssuedRecoveryCodes(plaintextCodes);
    return plaintextCodes;
  };

  const respondToRecoveryRequest = async (
    challengeId: string,
    decision: 'approve' | 'reject'
  ): Promise<void> => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    const deviceName = getDeviceDetailsString();

    if (isCloudAuthUser(uid) && auth.currentUser) {
      const idToken = await auth.currentUser.getIdToken();
      const res = await fetch(resolveApiUrl('/api/auth/recovery/device-respond'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          challengeId,
          decision,
          sessionId: currentSessionId,
          deviceName,
        }),
      }).catch(() => null);

      const data = res ? ((await res.json().catch(() => ({}))) as { error?: string }) : {};
      if (res && !res.ok && !shouldUseDirectFirestoreFallback(res.status, data)) {
        throw new Error(data.error || 'Не удалось отправить ответ устройства');
      }

      // Also update Firestore recoveryRequests directly in case server operated in relay/limited mode
      await updateDoc(doc(db, 'users', uid, 'recoveryRequests', challengeId), {
        status: decision === 'approve' ? 'approved' : 'rejected',
        respondedAtMs: Date.now(),
        updatedAtMs: Date.now(),
      }).catch(() => {});
    }

    setPendingRecoveryRequests(prev => prev.filter(r => r.challengeId !== challengeId));
  };

  /**
   * Шаг 1–2 восстановления пароля:
   * Требует @никнейм и (привязанную почту ИЛИ имя профиля). Восстановление только по одному имени или никнейму запрещено.
   */
  const requestPasswordRecoveryChallenge = async (params: {
    username: string;
    email?: string;
    displayName?: string;
    secondaryValue?: string;
  }): Promise<RecoveryChallengeInfo> => {
    setAuthError(null);
    const cleanUsername = String(params.username || '').trim().replace(/^@/, '').toLowerCase();
    const rawSecondary = String(params.secondaryValue || '').trim();
    const cleanEmail = String(
      params.email || (rawSecondary.includes('@') ? rawSecondary : '')
    )
      .trim()
      .toLowerCase();
    const cleanDisplayName = String(
      params.displayName || (!rawSecondary.includes('@') ? rawSecondary : '')
    )
      .trim()
      .toLowerCase();

    const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail);
    const nameOk = cleanDisplayName.length >= 2 && cleanDisplayName.length <= 80;

    if (!/^[a-z0-9_]{3,40}$/.test(cleanUsername) || (!emailOk && !nameOk)) {
      const msg =
        'Укажите @никнейм и имя профиля или привязанную почту. Восстановление только по имени или никнейму запрещено.';
      setAuthError(msg);
      throw new Error(msg);
    }

    let response: Response | null = null;
    let data: Record<string, any> = {};
    try {
      response = await fetch(resolveApiUrl('/api/auth/recovery/challenge'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: cleanUsername,
          email: emailOk ? cleanEmail : undefined,
          displayName: !emailOk && nameOk ? cleanDisplayName : undefined,
          secondaryValue: rawSecondary || undefined,
          deviceName: getDeviceDetailsString(),
        }),
      });
      data = await response.json().catch(() => ({}));
    } catch {
      response = null;
    }

    if (!shouldUseDirectFirestoreFallback(response ? response.status : 503, data)) {
      if (!response || !response.ok || !data.challengeId || !data.recoverySecret || !data.challengeToken) {
        const msg =
          data.error || 'Аккаунт с таким @никнеймом и указанным именем/почтой не найден или данные не совпадают';
        setAuthError(msg);
        throw new Error(msg);
      }

      const mode = (data.authMode as RecoveryChallengeInfo['authMode']) || 'firebase_custom_token';
      recoverySessionStateRef.current.set(String(data.challengeId), {
        uid: '',
        username: cleanUsername,
        email: cleanEmail || cleanDisplayName,
        recoverySecret: String(data.recoverySecret),
        challengeToken: String(data.challengeToken),
        mode,
      });

      return {
        challengeId: String(data.challengeId),
        recoverySecret: String(data.recoverySecret),
        challengeToken: String(data.challengeToken),
        expiresAt: Number(data.expiresAt || Date.now() + 300_000),
        ttlSeconds: Number(data.ttlSeconds || 300),
        hasTrustedDevices: Boolean(data.hasTrustedDevices),
        trustedDevicesCount: Number(data.trustedDevicesCount || 0),
        hasRecoveryCodes: Boolean(data.hasRecoveryCodes),
        unusedRecoveryCodesCount: Number(data.unusedRecoveryCodesCount || 0),
        authMode: mode,
      };
    }

    // Direct local accounts fallback (requires @username AND matching email or displayName!)
    const localAccounts = readLocalAccountsMap();
    const matchedLocal = Object.values(localAccounts).find(acc => {
      if (String(acc.publicDoc.username || '').trim().toLowerCase() !== cleanUsername) return false;
      if (emailOk) return String(acc.privateDoc.email || '').trim().toLowerCase() === cleanEmail;
      return String(acc.publicDoc.displayName || '').trim().toLowerCase() === cleanDisplayName;
    });

    if (!matchedLocal) {
      const msg = 'Аккаунт с таким @никнеймом и указанным именем/почтой не найден или данные не совпадают';
      setAuthError(msg);
      throw new Error(msg);
    }

    const lockKey = `mender_recovery_lock_${matchedLocal.uid}`;
    const lockUntil = Number(localStorage.getItem(lockKey) || '0');
    if (lockUntil > Date.now()) {
      const retrySec = Math.ceil((lockUntil - Date.now()) / 1000);
      const msg = `Восстановление временно заблокировано от перебора. Повторите через ${retrySec} сек.`;
      setAuthError(msg);
      throw new Error(msg);
    }

    const challengeId = `rec_local_${generateSalt(8)}`;
    const recoverySecret = generateSalt(16);
    const expiresAt = Date.now() + 5 * 60_000;
    const unusedCount = (matchedLocal.privateDoc.recoveryCodes || []).filter(c => !c.used).length;

    recoverySessionStateRef.current.set(challengeId, {
      uid: matchedLocal.uid,
      username: cleanUsername,
      email: matchedLocal.privateDoc.email || cleanEmail,
      recoverySecret,
      challengeToken: 'local',
      mode: 'local',
    });

    return {
      challengeId,
      recoverySecret,
      challengeToken: 'local',
      expiresAt,
      ttlSeconds: 300,
      hasTrustedDevices: false,
      trustedDevicesCount: 0,
      hasRecoveryCodes: unusedCount > 0,
      unusedRecoveryCodesCount: unusedCount,
      authMode: 'local',
    };
  };

  const pollPasswordRecoveryStatus = async (
    challengeId: string,
    recoverySecret: string
  ): Promise<RecoveryStatusResult> => {
    const state = recoverySessionStateRef.current.get(challengeId);
    if (state?.mode === 'local') {
      return { status: 'pending', attemptsLeft: 5 };
    }
    const res = await fetch(resolveApiUrl('/api/auth/recovery/status'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challengeId, recoverySecret }),
    });
    const data = (await res.json().catch(() => ({}))) as RecoveryStatusResult & { error?: string };
    if (!res.ok && res.status !== 410 && res.status !== 404) {
      throw new Error(data.error || 'Ошибка проверки статуса восстановления');
    }
    return data;
  };

  const verifyRecoveryCodeStep = async (params: {
    challengeId: string;
    recoverySecret: string;
    recoveryCode: string;
  }): Promise<{ verifiedMethod: 'recovery_code'; codeHint: string }> => {
    setAuthError(null);
    const normalizedCode = normalizeRecoveryCodeInput(params.recoveryCode);
    if (!isValidRecoveryCodeFormat(normalizedCode)) {
      const msg = 'Введите резервный код формата MND-XXXX-XXXX';
      setAuthError(msg);
      throw new Error(msg);
    }

    const state = recoverySessionStateRef.current.get(params.challengeId);
    if (state?.mode !== 'local') {
      const res = await fetch(resolveApiUrl('/api/auth/recovery/verify-code'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeId: params.challengeId,
          recoverySecret: params.recoverySecret,
          recoveryCode: normalizedCode,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        codeHint?: string;
      };
      if (!res.ok) {
        const msg = data.error || 'Неверный или использованный резервный код';
        setAuthError(msg);
        throw new Error(msg);
      }
      return {
        verifiedMethod: 'recovery_code',
        codeHint: data.codeHint || `MND-****-**${normalizedCode.slice(-2)}`,
      };
    }

    // Local fallback verification
    const localAccounts = readLocalAccountsMap();
    const acc = localAccounts[state.uid];
    if (!acc) throw new Error('Аккаунт не найден');

    const attemptsKey = `mender_recovery_attempts_${state.uid}`;
    const lockKey = `mender_recovery_lock_${state.uid}`;
    const lockUntil = Number(localStorage.getItem(lockKey) || '0');
    if (lockUntil > Date.now()) {
      const sec = Math.ceil((lockUntil - Date.now()) / 1000);
      const msg = `Восстановление заблокировано на ${sec} сек. из-за превышения попыток.`;
      setAuthError(msg);
      throw new Error(msg);
    }

    const matched = await findMatchingRecoveryCodeClient(
      normalizedCode,
      acc.privateDoc.recoveryCodes || []
    );
    if (!matched) {
      const nextAttempts = Number(localStorage.getItem(attemptsKey) || '0') + 1;
      localStorage.setItem(attemptsKey, String(nextAttempts));
      if (nextAttempts >= 5) {
        localStorage.setItem(lockKey, String(Date.now() + 15 * 60_000));
        localStorage.setItem(attemptsKey, '0');
        const lockMsg = 'Превышен лимит 5 попыток подбора кода — восстановление заблокировано на 15 минут.';
        setAuthError(lockMsg);
        throw new Error(lockMsg);
      }
      const msg = `Неверный или уже использованный резервный код! Осталось попыток: ${5 - nextAttempts}`;
      setAuthError(msg);
      throw new Error(msg);
    }

    localStorage.setItem(attemptsKey, '0');
    return { verifiedMethod: 'recovery_code', codeHint: matched.hint };
  };

  /**
   * Финальный шаг восстановления пароля:
   * Устанавливает новый пароль, аннулирует использованный код MND-XXXX-XXXX,
   * отзывает все остальные сеансы кроме нового и отправляет уведомление о безопасности.
   */
  const resetForgottenPassword = async (params: {
    challengeId: string;
    recoverySecret: string;
    username: string;
    email?: string;
    displayName?: string;
    secondaryValue?: string;
    newPassword: string;
    confirmPassword: string;
    recoveryCode?: string;
  }): Promise<{ revokedSessionsCount: number; remainingRecoveryCodesCount: number }> => {
    setAuthError(null);
    const cleanUsername = String(params.username || '').trim().replace(/^@/, '').toLowerCase();
    const rawSecondary = String(params.secondaryValue || '').trim();
    const cleanEmail = String(
      params.email || (rawSecondary.includes('@') ? rawSecondary : '')
    )
      .trim()
      .toLowerCase();
    const cleanDisplayName = String(
      params.displayName || (!rawSecondary.includes('@') ? rawSecondary : '')
    )
      .trim()
      .toLowerCase();
    const state = recoverySessionStateRef.current.get(params.challengeId);

    const strengthError = validateStrongPassword(params.newPassword, cleanUsername);
    if (strengthError) {
      setAuthError(strengthError);
      throw new Error(strengthError);
    }
    if (params.newPassword !== params.confirmPassword) {
      const msg = 'Новый пароль и подтверждение пароля не совпадают!';
      setAuthError(msg);
      throw new Error(msg);
    }

    const newSessionId = `sess_rec_${Date.now()}_${generateSalt(4)}`;
    const nowMs = Date.now();

    if (state?.mode !== 'local') {
      const response = await fetch(resolveApiUrl('/api/auth/recovery/reset'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeId: params.challengeId,
          recoverySecret: params.recoverySecret,
          challengeToken: state?.challengeToken || '',
          username: cleanUsername,
          email: cleanEmail || undefined,
          displayName: !cleanEmail && cleanDisplayName ? cleanDisplayName : undefined,
          secondaryValue: rawSecondary || undefined,
          newPassword: params.newPassword,
          confirmPassword: params.confirmPassword,
          recoveryCode: params.recoveryCode ? normalizeRecoveryCodeInput(params.recoveryCode) : undefined,
          newSessionId,
          deviceName: getDeviceDetailsString(),
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        customToken?: string;
        uid?: string;
        email?: string;
        displayName?: string;
        photoURL?: string;
        sessionId?: string;
        authMode?: 'firebase_custom_token' | 'session_relay';
        revokedSessionsCount?: number;
        remainingRecoveryCodesCount?: number;
      };

      if (!response.ok || !data.uid) {
        const msg = data.error || 'Не удалось сбросить пароль';
        setAuthError(msg);
        throw new Error(msg);
      }

      const finalSessionId = data.sessionId || newSessionId;
      sessionCreatedAtMsRef.current = nowMs;
      try {
        localStorage.setItem('mender_current_session_id', finalSessionId);
        localStorage.setItem('mender_current_session_created_at_ms', String(nowMs));
      } catch {
        // ignore
      }
      setCurrentSessionId(finalSessionId);
      recoverySessionStateRef.current.delete(params.challengeId);
      setFailedPinAttempts(0);
      setIsPinVerified(true);
      sessionStorage.setItem(getPinVerifiedStorageKey(data.uid), 'true');

      if (data.customToken) {
        const cred = await signInWithCustomToken(auth, data.customToken);
        setFirebaseUser(cred.user);
      } else {
        // Relay mode fallback when customToken cannot be minted without service account
        const localAccounts = readLocalAccountsMap();
        const localAcc = localAccounts[data.uid];
        if (localAcc) {
          const passwordSalt = generateSalt(16);
          const passwordHash = await hashPassword(params.newPassword, passwordSalt);
          localAcc.privateDoc.passwordHash = passwordHash;
          localAcc.privateDoc.passwordSalt = passwordSalt;
          localAcc.privateDoc.sessionsRevokedBeforeMs = nowMs;
          localAcc.privateDoc.latestRecoverySessionId = finalSessionId;
          if (params.recoveryCode) {
            const matched = await findMatchingRecoveryCodeClient(
              normalizeRecoveryCodeInput(params.recoveryCode),
              localAcc.privateDoc.recoveryCodes || []
            );
            if (matched) {
              localAcc.privateDoc.recoveryCodes = (localAcc.privateDoc.recoveryCodes || []).map(c =>
                c.id === matched.id ? { ...c, used: true, usedAtMs: nowMs, codeHash: '', tag: '' } : c
              );
            }
          }
          writeLocalAccountsMap(localAccounts);
          persistDirectSessionUser(
            {
              uid: data.uid,
              email: data.email || localAcc.normalizedEmail,
              displayName: data.displayName || localAcc.publicDoc.displayName,
              photoURL: data.photoURL || localAcc.publicDoc.avatarUrl,
              phoneNumber: localAcc.privateDoc.phone || null,
            },
            true,
            localAcc.publicDoc as unknown as UserPublic,
            localAcc.privateDoc as unknown as UserPrivate
          );
        }
      }

      sendSecurityEventNotification(data.uid, {
        type: 'password_recovered',
        methodLabel: params.recoveryCode ? 'Резервный код MND-XXXX-XXXX' : 'Доверенное устройство',
        revokedCount: Number(data.revokedSessionsCount || 0),
      }).catch(() => {});

      return {
        revokedSessionsCount: Number(data.revokedSessionsCount || 0),
        remainingRecoveryCodesCount: Number(data.remainingRecoveryCodesCount || 0),
      };
    }

    // Local-only recovery completion
    const localAccounts = readLocalAccountsMap();
    const acc = localAccounts[state.uid];
    if (!acc) throw new Error('Аккаунт не найден');
    const matchesEmail = cleanEmail && String(acc.privateDoc.email || '').trim().toLowerCase() === cleanEmail;
    const matchesName =
      cleanDisplayName && String(acc.publicDoc.displayName || '').trim().toLowerCase() === cleanDisplayName;
    if (String(acc.publicDoc.username || '').toLowerCase() !== cleanUsername || (!matchesEmail && !matchesName)) {
      throw new Error('Никнейм и имя/почта не совпадают!');
    }
    if (!params.recoveryCode) {
      throw new Error('Введите одноразовый резервный код формата MND-XXXX-XXXX');
    }
    const matched = await findMatchingRecoveryCodeClient(
      normalizeRecoveryCodeInput(params.recoveryCode),
      acc.privateDoc.recoveryCodes || []
    );
    if (!matched) {
      throw new Error('Неверный или уже использованный резервный код!');
    }

    const passwordSalt = generateSalt(16);
    const passwordHash = await hashPassword(params.newPassword, passwordSalt);
    const updatedCodes = (acc.privateDoc.recoveryCodes || []).map(c =>
      c.id === matched.id ? { ...c, used: true, usedAtMs: nowMs, codeHash: '', tag: '' } : c
    );
    acc.privateDoc = {
      ...acc.privateDoc,
      passwordHash,
      passwordSalt,
      recoveryCodes: updatedCodes,
      sessionsRevokedBeforeMs: nowMs,
      latestRecoverySessionId: newSessionId,
      updatedAtMs: nowMs,
    };
    writeLocalAccountsMap(localAccounts);

    sessionCreatedAtMsRef.current = nowMs;
    try {
      localStorage.setItem('mender_current_session_id', newSessionId);
      localStorage.setItem('mender_current_session_created_at_ms', String(nowMs));
    } catch {
      // ignore
    }
    setCurrentSessionId(newSessionId);
    recoverySessionStateRef.current.delete(params.challengeId);
    localStorage.setItem(`mender_recovery_attempts_${state.uid}`, '0');
    localStorage.removeItem(`mender_recovery_lock_${state.uid}`);
    setFailedPinAttempts(0);

    sendSecurityEventNotification(state.uid, {
      type: 'password_recovered',
      methodLabel: `Резервный код (${matched.hint})`,
      revokedCount: 0,
    }).catch(() => {});

    persistDirectSessionUser(
      {
        uid: state.uid,
        email: acc.privateDoc.email,
        displayName: acc.publicDoc.displayName,
        photoURL: acc.publicDoc.avatarUrl,
        phoneNumber: acc.privateDoc.phone || null,
      },
      true,
      acc.publicDoc as unknown as UserPublic,
      acc.privateDoc as unknown as UserPrivate
    );

    return {
      revokedSessionsCount: 0,
      remainingRecoveryCodesCount: updatedCodes.filter(c => !c.used).length,
    };
  };

  /**
   * QR-код привязка устройств (Desktop <-> Mobile):
   * - Одноразовый серверный токен с коротким TTL (120 сек) и HMAC-подписью
   * - В QR не помещаются пароли, PIN-коды или постоянные access/custom токены
   */
  const formatQrApiError = (status: number, data: Record<string, any> | null, fallbackMsg: string): string => {
    const rawErr = typeof data?.error === 'string' ? data.error : '';
    if (status === 503 || rawErr.includes('SERVER_FIREBASE_CREDENTIALS_NOT_CONFIGURED')) {
      return 'Сервер привязки по QR временно недоступен (обновите сервер API или используйте вход по паролю / Google внутри приложения).';
    }
    return rawErr || fallbackMsg;
  };

  const createQrLoginSession = async (): Promise<QrLinkSessionChallenge> => {
    setAuthError(null);
    let response: Response;
    try {
      response = await fetch(resolveApiUrl('/api/auth/qr/create'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceName: getDeviceDetailsString() }),
      });
    } catch {
      const msg = 'Нет соединения с сервером Mender для создания QR-кода';
      setAuthError(msg);
      throw new Error(msg);
    }

    const data = (await response.json().catch(() => null)) as Record<string, any> | null;
    if (!response.ok || !data?.sessionId || !data?.desktopSecret || !data?.qrPayload || !data?.expiresAt) {
      const msg = formatQrApiError(response.status, data, 'Не удалось сгенерировать QR-код для входа');
      setAuthError(msg);
      throw new Error(msg);
    }

    return {
      sessionId: String(data.sessionId),
      desktopSecret: String(data.desktopSecret),
      qrPayload: String(data.qrPayload),
      expiresAt: Number(data.expiresAt),
      ttlSeconds: Number(data.ttlSeconds || 120),
    };
  };

  const completeQrApprovedLogin = async (data: Record<string, any>): Promise<void> => {
    if (data?.customToken && data.uid) {
      const targetUid = String(data.uid);
      localStorage.setItem(getPinAttemptsStorageKey(targetUid), '0');
      localStorage.removeItem(getPinLockoutStorageKey(targetUid));
      setFailedPinAttempts(0);

      if (data.requires2FaPin) {
        setIsPinVerified(false);
        sessionStorage.removeItem(getPinVerifiedStorageKey(targetUid));
      } else {
        setIsPinVerified(true);
        sessionStorage.setItem(getPinVerifiedStorageKey(targetUid), 'true');
      }

      // Prevent brief flash of needsOnboarding before Firestore profile/private snapshots arrive
      setIsAuthReady(false);
      try {
        localStorage.removeItem(RELAY_LOCAL_UID_STORAGE_KEY);
      } catch {
        // ignore
      }
      setRelayLocalUid(null);
      try {
        markSessionCreatedNow();
        const cred = await signInWithCustomToken(auth, String(data.customToken));
        setFirebaseUser(cred.user);
        sendSystemLoginSecurityNotification(targetUid).catch(() => {});
      } catch (err) {
        setIsAuthReady(true);
        throw err;
      }
      return;
    }

    if (data?.authMode === 'session_relay' && data.uid) {
      const targetUid = String(data.uid);
      const nextRelaySyncToken =
        typeof data.relaySyncToken === 'string' && data.relaySyncToken.trim()
          ? data.relaySyncToken.trim()
          : null;
      try {
        localStorage.setItem(RELAY_LOCAL_UID_STORAGE_KEY, targetUid);
        if (nextRelaySyncToken) {
          localStorage.setItem(`${RELAY_SYNC_TOKEN_PREFIX}${targetUid}`, nextRelaySyncToken);
        }
      } catch {
        // ignore
      }
      setRelayLocalUid(targetUid);
      if (nextRelaySyncToken) {
        setRelaySyncToken(nextRelaySyncToken);
      }
      const snap = (data.sessionProfile || {}) as Record<string, any>;
      const resolvedName = String(snap.displayName || data.displayName || 'Пользователь Mender');
      const resolvedUsername = String(snap.username || `user_${targetUid.slice(0, 6)}`);
      const resolvedEmail = String(snap.email || data.email || `${resolvedUsername}@mender.app`);
      const resolvedAvatar = String(
        snap.avatarUrl ||
          data.photoURL ||
          `https://ui-avatars.com/api/?name=${encodeURIComponent(resolvedName)}&background=0077FF&color=fff&bold=true`
      );
      const nowMs = Date.now();

      localStorage.setItem(getPinAttemptsStorageKey(targetUid), '0');
      localStorage.removeItem(getPinLockoutStorageKey(targetUid));
      setFailedPinAttempts(0);

      const sessionUser: SessionUser = {
        uid: targetUid,
        email: resolvedEmail || null,
        displayName: resolvedName,
        photoURL: resolvedAvatar,
        phoneNumber: typeof snap.phone === 'string' && snap.phone ? snap.phone : null,
      };

      const pubProfile: UserPublic = {
        uid: targetUid,
        displayName: resolvedName,
        username: resolvedUsername,
        avatarUrl: resolvedAvatar,
        bio: String(snap.bio || 'Привет! Я на связи в Mender.'),
        status: snap.status === 'busy' || snap.status === 'offline' ? snap.status : 'online',
        privacyLastSeen: 'everyone',
        privacyPhoto: 'everyone',
        privacyCalls: 'everyone',
        privacyFriends: 'everyone',
        followersCount: 0,
        followingCount: 0,
        createdAt: { seconds: Math.floor(nowMs / 1000) },
        updatedAt: { seconds: Math.floor(nowMs / 1000) },
      };

      const privProfile: UserPrivate = {
        uid: targetUid,
        email: resolvedEmail,
        phone: String(snap.phone || ''),
        pinHash: String(snap.pinHash || ''),
        pinSalt: String(snap.pinSalt || ''),
        darkMode: Boolean(snap.darkMode),
        notificationsEnabled: snap.notificationsEnabled !== false,
        soundEnabled: snap.soundEnabled !== false,
        twoFactorEnabled: Boolean((snap.twoFactorEnabled !== false) && snap.pinHash && snap.pinSalt),
        qr6CodeEnabled: Boolean(snap.qr6CodeEnabled),
        createdAt: { seconds: Math.floor(nowMs / 1000) },
        updatedAt: { seconds: Math.floor(nowMs / 1000) },
      };

      const localAccounts = readLocalAccountsMap();
      localAccounts[targetUid] = {
        uid: targetUid,
        normalizedEmail: resolvedEmail.toLowerCase(),
        publicDoc: { ...pubProfile, createdAtMs: nowMs, updatedAtMs: nowMs },
        privateDoc: { ...privProfile, createdAtMs: nowMs, updatedAtMs: nowMs },
      };
      writeLocalAccountsMap(localAccounts);

      persistDirectSessionUser(
        sessionUser,
        Boolean(data.requires2FaPin && privProfile.pinHash),
        pubProfile,
        privProfile
      );
      sendSystemLoginSecurityNotification(targetUid).catch(() => {});
    }
  };

  const pollQrLoginStatus = async (sessionId: string, desktopSecret: string): Promise<QrLinkPollResult> => {
    let response: Response;
    try {
      response = await fetch(resolveApiUrl('/api/auth/qr/status'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, desktopSecret }),
      });
    } catch {
      return { status: 'pending' };
    }

    const data = (await response.json().catch(() => null)) as Record<string, any> | null;
    if (!response.ok) {
      if (data?.status === 'consumed') {
        return { status: 'consumed', error: data.error || 'QR-код уже был использован' };
      }
      if (data?.status === 'expired' || response.status === 404 || response.status === 410) {
        return { status: 'expired', error: data?.error };
      }
      throw new Error(formatQrApiError(response.status, data, 'Ошибка проверки статуса QR-кода'));
    }

    if (data?.status === 'awaiting_code') {
      return {
        status: 'awaiting_code',
        requires6DigitCode: true,
        expiresAt: typeof data?.expiresAt === 'number' ? data.expiresAt : undefined,
        attemptsLeft: typeof data?.attemptsLeft === 'number' ? data.attemptsLeft : 5,
      };
    }

    if (data?.status === 'approved' && (data.customToken || data.authMode === 'session_relay') && data.uid) {
      await completeQrApprovedLogin(data);
      return { status: 'approved' };
    }

    return {
      status: (data?.status || 'pending') as QrLinkPollResult['status'],
      expiresAt: typeof data?.expiresAt === 'number' ? data.expiresAt : undefined,
      scannedAt: typeof data?.scannedAt === 'number' ? data.scannedAt : undefined,
      error: typeof data?.error === 'string' ? data.error : undefined,
    };
  };

  const verifyQrLoginCode = async (
    sessionId: string,
    desktopSecret: string,
    code: string
  ): Promise<{ status: 'approved' }> => {
    let response: Response;
    try {
      response = await fetch(resolveApiUrl('/api/auth/qr/verify-code'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, desktopSecret, code }),
      });
    } catch {
      throw new Error('Нет соединения с сервером Mender для проверки 6-значного кода');
    }

    const data = (await response.json().catch(() => null)) as Record<string, any> | null;
    if (!response.ok) {
      const msg = formatQrApiError(response.status, data, 'Неверный 6-значный код подтверждения');
      const err = new Error(msg) as Error & {
        status?: string;
        attemptsLeft?: number;
        httpStatus?: number;
      };
      err.status = typeof data?.status === 'string' ? data.status : undefined;
      err.attemptsLeft = typeof data?.attemptsLeft === 'number' ? data.attemptsLeft : undefined;
      err.httpStatus = response.status;
      throw err;
    }

    if (data?.status !== 'approved' || !data?.uid) {
      throw new Error('Некорректный ответ сервера при подтверждении 6-значного кода');
    }

    await completeQrApprovedLogin(data);
    return { status: 'approved' };
  };

  const cancelQrLoginSession = async (sessionId: string, desktopSecret: string): Promise<void> => {
    try {
      await fetch(resolveApiUrl('/api/auth/qr/cancel'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, desktopSecret }),
      });
    } catch {
      // ignore network cancellation errors on cleanup
    }
  };

  const requireMobileCloudIdToken = async (): Promise<string> => {
    if (!auth.currentUser) {
      throw new Error(
        'Привязка устройства по QR-коду доступна только в облачном аккаунте. Войдите в облако (через Email/пароль, Google или SMS), чтобы подключать компьютер.'
      );
    }
    return auth.currentUser.getIdToken();
  };

  const inspectQrLinkPayload = async (qrPayload: string): Promise<QrLinkInspectResult> => {
    const idToken = await requireMobileCloudIdToken();
    let response: Response;
    try {
      response = await fetch(resolveApiUrl('/api/auth/qr/inspect'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ qrPayload }),
      });
    } catch {
      throw new Error('Нет подключения к серверу Mender для проверки QR-кода');
    }

    const data = (await response.json().catch(() => null)) as Record<string, any> | null;
    if (!response.ok || !data?.sessionId) {
      throw new Error(formatQrApiError(response.status, data, 'QR-код недействителен или устарел'));
    }

    return {
      sessionId: String(data.sessionId),
      deviceName: String(data.deviceName || 'Mender Desktop'),
      expiresAt: Number(data.expiresAt || Date.now() + 60_000),
      createdAtMs: Number(data.createdAtMs || Date.now()),
    };
  };

  const confirmQrLinkPayload = async (qrPayload: string): Promise<QrLinkConfirmResult> => {
    const idToken = await requireMobileCloudIdToken();
    const require6DigitCode = Boolean(privateData?.qr6CodeEnabled);
    const sessionProfile = {
      displayName: profile?.displayName || auth.currentUser?.displayName || 'Пользователь Mender',
      username: profile?.username || '',
      avatarUrl: profile?.avatarUrl || auth.currentUser?.photoURL || '',
      bio: profile?.bio || '',
      status: profile?.status || 'online',
      email: privateData?.email || auth.currentUser?.email || '',
      phone: privateData?.phone || auth.currentUser?.phoneNumber || '',
      pinHash: privateData?.pinHash || '',
      pinSalt: privateData?.pinSalt || '',
      twoFactorEnabled: Boolean((privateData?.twoFactorEnabled !== false) && privateData?.pinHash),
      qr6CodeEnabled: require6DigitCode,
      darkMode: Boolean(privateData?.darkMode),
      notificationsEnabled: privateData?.notificationsEnabled !== false,
      soundEnabled: privateData?.soundEnabled !== false,
    };

    let response: Response;
    try {
      response = await fetch(resolveApiUrl('/api/auth/qr/confirm'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ qrPayload, sessionProfile, require6DigitCode }),
      });
    } catch {
      throw new Error('Нет подключения к серверу Mender для подтверждения привязки');
    }

    const data = (await response.json().catch(() => null)) as Record<string, any> | null;
    if (!response.ok || !data?.ok) {
      throw new Error(formatQrApiError(response.status, data, 'Не удалось подтвердить привязку устройства'));
    }

    const result: QrLinkConfirmResult = {
      sessionId: String(data.sessionId || ''),
      deviceName: String(data.deviceName || 'Mender Desktop'),
      status: data.status === 'awaiting_code' ? 'awaiting_code' : 'approved',
      authMode:
        data.authMode === 'firebase_custom_token'
          ? 'firebase_custom_token'
          : data.authMode === 'session_relay'
          ? 'session_relay'
          : undefined,
      requires6DigitCode: Boolean(data.requires6DigitCode),
      verificationCode: typeof data.verificationCode === 'string' ? data.verificationCode : undefined,
      codeExpiresAt: typeof data.codeExpiresAt === 'number' ? data.codeExpiresAt : undefined,
    };

    const mobileUid = auth.currentUser?.uid || firebaseUser?.uid;
    if (mobileUid) {
      const serverMsgId =
        typeof data.securityMessageId === 'string' && data.securityMessageId
          ? data.securityMessageId
          : '';
      if (data.authMode === 'firebase_custom_token' && serverMsgId) {
        const nowSec = Math.floor(Date.now() / 1000);
        const content =
          result.requires6DigitCode && result.verificationCode
            ? `🔐 Запрошен вход по QR-коду с подтверждением 6-кодом\n• Устройство: ${result.deviceName}\n• Одноразовый 6-код: ${result.verificationCode}`
            : `📱 Подтверждена привязка устройства по QR-коду\n• Устройство: ${result.deviceName}`;
        const preview =
          result.requires6DigitCode && result.verificationCode
            ? `🔑 Одноразовый 6-код для ${result.deviceName}: ${result.verificationCode}`
            : `📱 Привязано устройство: ${result.deviceName}`;
        appendLocalSecurityMessage(
          mobileUid,
          {
            messageId: serverMsgId,
            chatId: getSecurityChatId(mobileUid),
            senderId: 'mender_security_bot',
            senderName: 'Mender Безопасность',
            senderAvatar: '/icon.svg',
            recipientId: mobileUid,
            chatVisibility: 'private',
            type: 'text',
            content,
            mediaUrl: '',
            duration: 0,
            status: 'delivered',
            likesCount: 0,
            createdAt: { seconds: nowSec },
            updatedAt: { seconds: nowSec },
          },
          preview
        ).catch(() => {});
      } else if (result.requires6DigitCode && result.verificationCode) {
        sendSecurityEventNotification(mobileUid, {
          type: 'qr_6code',
          deviceName: result.deviceName,
          code: result.verificationCode,
        }).catch(() => {});
      } else {
        sendSecurityEventNotification(mobileUid, {
          type: 'qr_linked',
          deviceName: result.deviceName,
        }).catch(() => {});
      }
    }

    return result;
  };

  const cancelQrLinkByMobile = async (qrPayload: string): Promise<void> => {
    try {
      const idToken = await requireMobileCloudIdToken();
      await fetch(resolveApiUrl('/api/auth/qr/cancel'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ qrPayload }),
      });
    } catch {
      // non-fatal
    }
  };

  const persistPinAttemptState = async (
    uid: string,
    attempts: number,
    lockoutUntilMs: number
  ): Promise<void> => {
    setFailedPinAttempts(attempts);
    localStorage.setItem(getPinAttemptsStorageKey(uid), String(attempts));
    if (lockoutUntilMs > Date.now()) {
      localStorage.setItem(getPinLockoutStorageKey(uid), String(lockoutUntilMs));
      setPinLockoutSecondsLeft(Math.ceil((lockoutUntilMs - Date.now()) / 1000));
    } else {
      localStorage.removeItem(getPinLockoutStorageKey(uid));
      setPinLockoutSecondsLeft(0);
    }

    setPrivateData(prev =>
      prev ? { ...prev, pinFailedAttempts: attempts, pinLockoutUntilMs: lockoutUntilMs } : prev
    );

    try {
      const localAccounts = readLocalAccountsMap();
      if (localAccounts[uid]) {
        localAccounts[uid] = {
          ...localAccounts[uid],
          privateDoc: {
            ...localAccounts[uid].privateDoc,
            pinFailedAttempts: attempts,
            pinLockoutUntilMs: lockoutUntilMs,
          },
        };
        writeLocalAccountsMap(localAccounts);
      }
    } catch {
      // ignore
    }

    if (isCloudAuthUser(uid)) {
      await updateDoc(doc(db, 'users_private', uid), {
        pinFailedAttempts: attempts,
        pinLockoutUntilMs: lockoutUntilMs,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  };

  const recordFailedSecurityAttempt = async (): Promise<{
    locked: boolean;
    lockoutSecondsLeft: number;
    attemptsLeft: number;
  }> => {
    const uid = firebaseUser?.uid;
    if (!uid) {
      return { locked: false, lockoutSecondsLeft: 0, attemptsLeft: MAX_PIN_ATTEMPTS };
    }
    const baseAttempts = Math.max(
      failedPinAttempts,
      Number(privateData?.pinFailedAttempts || 0),
      Number(localStorage.getItem(getPinAttemptsStorageKey(uid)) || '0')
    );
    const nextAttempts = baseAttempts + 1;
    const durationMs = computePinLockoutDurationMs(nextAttempts);
    const nextLockoutUntil = durationMs > 0 ? Date.now() + durationMs : 0;
    await persistPinAttemptState(uid, nextAttempts, nextLockoutUntil);
    return {
      locked: nextLockoutUntil > Date.now(),
      lockoutSecondsLeft: durationMs > 0 ? Math.ceil(durationMs / 1000) : 0,
      attemptsLeft: Math.max(0, MAX_PIN_ATTEMPTS - nextAttempts),
    };
  };

  const verifyPinWithLockout = async (
    candidatePin: string
  ): Promise<{
    ok: boolean;
    locked: boolean;
    lockoutSecondsLeft: number;
    attemptsLeft: number;
  }> => {
    if (!privateData || !firebaseUser) {
      return { ok: false, locked: false, lockoutSecondsLeft: 0, attemptsLeft: 0 };
    }
    const uid = firebaseUser.uid;
    const localUntil = Number(localStorage.getItem(getPinLockoutStorageKey(uid)) || '0');
    const cloudUntil = Number(privateData.pinLockoutUntilMs || 0);
    const lockoutUntil = Math.max(
      Number.isFinite(localUntil) ? localUntil : 0,
      Number.isFinite(cloudUntil) ? cloudUntil : 0
    );
    const now = Date.now();
    if (lockoutUntil > now) {
      const secs = Math.ceil((lockoutUntil - now) / 1000);
      setPinLockoutSecondsLeft(secs);
      return { ok: false, locked: true, lockoutSecondsLeft: secs, attemptsLeft: 0 };
    }

    const cleanPin = candidatePin.replace(/\D/g, '');
    const isValid =
      cleanPin.length >= 4 &&
      Boolean(privateData.pinHash && privateData.pinSalt) &&
      (await verifyPinHash(cleanPin, privateData.pinSalt, privateData.pinHash));

    if (isValid) {
      await persistPinAttemptState(uid, 0, 0);
      return { ok: true, locked: false, lockoutSecondsLeft: 0, attemptsLeft: MAX_PIN_ATTEMPTS };
    }

    const failState = await recordFailedSecurityAttempt();
    return {
      ok: false,
      locked: failState.locked,
      lockoutSecondsLeft: failState.lockoutSecondsLeft,
      attemptsLeft: failState.attemptsLeft,
    };
  };

  /**
   * Setup a new 2FA PIN or change an existing 2FA PIN.
   * If a PIN is already set (`privateData.pinHash`), requires verifying `currentPin` with persistent brute-force lockout!
   */
  const setupOrChangePin = async (newPin: string, currentPin?: string) => {
    if (!firebaseUser || !privateData) return;
    const cleanNewPin = newPin.replace(/\D/g, '');
    if (cleanNewPin.length < 4 || cleanNewPin.length > 8) {
      throw new Error('Новый PIN-код должен содержать от 4 до 8 цифр');
    }

    if (isWeakPinPattern(cleanNewPin)) {
      throw new Error(
        'Слабый PIN-код! Не используйте одинаковые цифры (0000), последовательности (1234, 654321) или повторяющиеся пары (121212, 112233).'
      );
    }

    if (privateData.pinHash) {
      if (!currentPin) {
        throw new Error('Для изменения защиты необходимо ввести текущий PIN-код');
      }
      const pinRes = await verifyPinWithLockout(currentPin);
      if (!pinRes.ok) {
        throw new Error(
          pinRes.locked
            ? `Слишком много неверных попыток! Повторите через ${pinRes.lockoutSecondsLeft} сек.`
            : `Неверный текущий PIN-код! Осталось попыток: ${pinRes.attemptsLeft} из ${MAX_PIN_ATTEMPTS}.`
        );
      }
    }

    const salt = generateSalt(16);
    const pinHash = await hashPin(cleanNewPin, salt);
    const uid = firebaseUser.uid;
    const nextPriv: UserPrivate = {
      ...privateData,
      pinHash,
      pinSalt: salt,
      twoFactorEnabled: true,
      pinFailedAttempts: 0,
      pinLockoutUntilMs: 0,
      updatedAt: { seconds: Math.floor(Date.now() / 1000) },
    };
    setPrivateData(nextPriv);
    setIsPinVerified(true);
    sessionStorage.setItem(getPinVerifiedStorageKey(uid), 'true');
    try {
      localStorage.setItem(`mender_offline_private_${uid}`, JSON.stringify(nextPriv));
      const localAccounts = readLocalAccountsMap();
      if (localAccounts[uid]) {
        localAccounts[uid] = {
          ...localAccounts[uid],
          privateDoc: {
            ...localAccounts[uid].privateDoc,
            pinHash,
            pinSalt: salt,
            twoFactorEnabled: true,
            pinFailedAttempts: 0,
            pinLockoutUntilMs: 0,
            updatedAtMs: Date.now(),
          },
        };
        writeLocalAccountsMap(localAccounts);
      }
    } catch {
      // ignore
    }

    sendSecurityEventNotification(uid, { type: 'pin_enabled' }).catch(() => {});

    if (!isCloudAuthUser(uid)) return;

    try {
      await updateDoc(doc(db, 'users_private', uid), {
        pinHash,
        pinSalt: salt,
        twoFactorEnabled: true,
        pinFailedAttempts: 0,
        pinLockoutUntilMs: 0,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users_private/${uid}`);
    }
  };

  /**
   * Verify PIN on Lock Screen with persistent Brute-Force Protection & exponential backoff
   */
  const verifySessionPin = async (pin: string): Promise<boolean> => {
    if (!privateData || !firebaseUser) return false;
    const uid = firebaseUser.uid;
    const result = await verifyPinWithLockout(pin);
    if (!result.ok) {
      return false;
    }

    setIsPinVerified(true);
    sessionStorage.setItem(getPinVerifiedStorageKey(uid), 'true');

    // Transparently upgrade legacy SHA-256 hash to PBKDF2-HMAC-SHA256 (100,000 iterations)
    if (!privateData.pinHash.startsWith('pbkdf2_v3$') && isCloudAuthUser(uid)) {
      try {
        const newSalt = generateSalt(16);
        const upgradedHash = await hashPin(pin.replace(/\D/g, ''), newSalt);
        await updateDoc(doc(db, 'users_private', uid), {
          pinHash: upgradedHash,
          pinSalt: newSalt,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // ignore background hash upgrade failure
      }
    }
    return true;
  };

  const verifySecurityPinAction = async (pin: string) => {
    return verifyPinWithLockout(pin);
  };

  /**
   * Disable PIN protection — verifies `currentPin` OR strong re-authentication (`accountPassword`, single-use `recoveryCode`, or `useGoogleReauth`)
   */
  const resetPinWithReauth = async (
    currentPin?: string,
    ownerVerification?: {
      accountPassword?: string;
      recoveryCode?: string;
      useGoogleReauth?: boolean;
      trustedDeviceChallenge?: {
        challengeId: string;
        recoverySecret: string;
      };
    }
  ) => {
    if (!firebaseUser || !privateData) return;
    const uid = firebaseUser.uid;
    let consumedRecoveryCodeId: string | null = null;
    const nowMs = Date.now();

    if (privateData.pinHash) {
      if (currentPin) {
        const pinRes = await verifyPinWithLockout(currentPin);
        if (!pinRes.ok) {
          throw new Error(
            pinRes.locked
              ? `Слишком много неверных попыток! Повторите через ${pinRes.lockoutSecondsLeft} сек.`
              : `Неверный текущий PIN-код! Осталось попыток: ${pinRes.attemptsLeft} из ${MAX_PIN_ATTEMPTS}.`
          );
        }
      } else if (ownerVerification) {
        const localUntil = Number(localStorage.getItem(getPinLockoutStorageKey(uid)) || '0');
        const cloudUntil = Number(privateData.pinLockoutUntilMs || 0);
        const lockoutUntil = Math.max(localUntil, cloudUntil);
        if (lockoutUntil > nowMs) {
          const secs = Math.ceil((lockoutUntil - nowMs) / 1000);
          setPinLockoutSecondsLeft(secs);
          throw new Error(`Слишком много неверных попыток! Повторите через ${secs} сек.`);
        }

        if (ownerVerification.recoveryCode) {
          const cleanCode = normalizeRecoveryCodeInput(ownerVerification.recoveryCode);
          const matched = await findMatchingRecoveryCodeClient(
            cleanCode,
            privateData.recoveryCodes || []
          );
          if (!matched) {
            const failState = await recordFailedSecurityAttempt();
            throw new Error(
              failState.locked
                ? `Слишком много неверных попыток! Повторите через ${failState.lockoutSecondsLeft} сек.`
                : `Неверный или уже использованный резервный код! Осталось попыток: ${failState.attemptsLeft} из ${MAX_PIN_ATTEMPTS}.`
            );
          }
          consumedRecoveryCodeId = matched.id;
        } else if (
          ownerVerification.accountPassword &&
          privateData.passwordHash &&
          privateData.passwordSalt
        ) {
          const matchesPassword = await verifyPasswordHash(
            ownerVerification.accountPassword,
            privateData.passwordSalt,
            privateData.passwordHash
          );
          if (!matchesPassword) {
            const failState = await recordFailedSecurityAttempt();
            throw new Error(
              failState.locked
                ? `Слишком много неверных попыток! Повторите через ${failState.lockoutSecondsLeft} сек.`
                : `Неверный пароль от аккаунта! Осталось попыток: ${failState.attemptsLeft} из ${MAX_PIN_ATTEMPTS}.`
            );
          }
        } else if (ownerVerification.trustedDeviceChallenge) {
          const { challengeId, recoverySecret } = ownerVerification.trustedDeviceChallenge;
          const statusRes = await pollPasswordRecoveryStatus(challengeId, recoverySecret);
          if (statusRes.status !== 'approved' || statusRes.verifiedMethod !== 'trusted_device') {
            throw new Error(
              statusRes.status === 'rejected'
                ? 'Запрос отклонён на доверенном устройстве!'
                : statusRes.status === 'expired'
                ? 'Срок действия запроса истёк. Запросите подтверждение снова.'
                : 'Подтверждение от доверенного устройства ещё не получено.'
            );
          }
          recoverySessionStateRef.current.delete(challengeId);
        } else if (ownerVerification.useGoogleReauth) {
          const hasGoogleProvider = Boolean(
            isCloudAuthUser(uid) &&
              auth.currentUser?.providerData?.some(p => p.providerId === 'google.com')
          );
          if (!hasGoogleProvider || !auth.currentUser) {
            throw new Error('Повторная проверка через Google недоступна для этого аккаунта.');
          }
          const reauthRes = await reauthenticateWithPopup(auth.currentUser, googleProvider);
          if (reauthRes.user.uid !== uid) {
            throw new Error('Выбран другой Google-аккаунт! Отключение защиты отклонено.');
          }
        } else {
          throw new Error(
            'Для сброса забытого 6-кода подтвердите пароль, одноразовый код MND-XXXX-XXXX или доверенное устройство.'
          );
        }
      } else {
        throw new Error('Для отключения защиты необходимо ввести текущий PIN-код');
      }
    }

    localStorage.setItem(getPinAttemptsStorageKey(uid), '0');
    localStorage.removeItem(getPinLockoutStorageKey(uid));
    setFailedPinAttempts(0);
    setPinLockoutSecondsLeft(0);

    const updatedCodes = consumedRecoveryCodeId
      ? (privateData.recoveryCodes || []).map(c =>
          c.id === consumedRecoveryCodeId
            ? { ...c, used: true, usedAtMs: nowMs, codeHash: '', tag: '' }
            : c
        )
      : privateData.recoveryCodes;

    const nextPriv: UserPrivate = {
      ...privateData,
      pinHash: '',
      pinSalt: '',
      twoFactorEnabled: false,
      pinFailedAttempts: 0,
      pinLockoutUntilMs: 0,
      ...(updatedCodes ? { recoveryCodes: updatedCodes } : {}),
      updatedAt: { seconds: Math.floor(nowMs / 1000) },
    };
    setPrivateData(nextPriv);
    setIsPinVerified(true);
    sessionStorage.setItem(getPinVerifiedStorageKey(uid), 'true');
    try {
      localStorage.setItem(`mender_offline_private_${uid}`, JSON.stringify(nextPriv));
      const localAccounts = readLocalAccountsMap();
      if (localAccounts[uid]) {
        localAccounts[uid] = {
          ...localAccounts[uid],
          privateDoc: {
            ...localAccounts[uid].privateDoc,
            pinHash: '',
            pinSalt: '',
            twoFactorEnabled: false,
            pinFailedAttempts: 0,
            pinLockoutUntilMs: 0,
            ...(updatedCodes ? { recoveryCodes: updatedCodes } : {}),
            updatedAtMs: nowMs,
          },
        };
        writeLocalAccountsMap(localAccounts);
      }
    } catch {
      // ignore
    }

    sendSecurityEventNotification(uid, { type: 'pin_disabled' }).catch(() => {});

    if (!isCloudAuthUser(uid)) return;

    try {
      await updateDoc(doc(db, 'users_private', uid), {
        pinHash: '',
        pinSalt: '',
        twoFactorEnabled: false,
        pinFailedAttempts: 0,
        pinLockoutUntilMs: 0,
        ...(consumedRecoveryCodeId && updatedCodes ? { recoveryCodes: updatedCodes } : {}),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users_private/${uid}`);
    }
  };

  const toggleTwoFactorPin = async (enabled: boolean, currentPin?: string) => {
    if (!firebaseUser || !privateData) return;
    if (!privateData.pinHash) {
      throw new Error('Сначала задайте защитный 6-код (PIN-код от 4 до 8 цифр) ниже');
    }

    if (!enabled) {
      const cleanPin = (currentPin || '').replace(/\D/g, '');
      if (cleanPin.length < 4) {
        throw new Error('Для выключения запроса кода при входе введите ваш текущий защитный код');
      }
      const pinRes = await verifyPinWithLockout(cleanPin);
      if (!pinRes.ok) {
        throw new Error(
          pinRes.locked
            ? `Слишком много неверных попыток! Повторите через ${pinRes.lockoutSecondsLeft} сек.`
            : `Неверный текущий защитный код! Осталось попыток: ${pinRes.attemptsLeft} из ${MAX_PIN_ATTEMPTS}.`
        );
      }
    }

    const uid = firebaseUser.uid;
    const nextPriv: UserPrivate = {
      ...privateData,
      twoFactorEnabled: enabled,
      updatedAt: { seconds: Math.floor(Date.now() / 1000) },
    };
    setPrivateData(nextPriv);
    setIsPinVerified(true);
    sessionStorage.setItem(getPinVerifiedStorageKey(uid), 'true');

    try {
      localStorage.setItem(`mender_offline_private_${uid}`, JSON.stringify(nextPriv));
      const localAccounts = readLocalAccountsMap();
      if (localAccounts[uid]) {
        localAccounts[uid] = {
          ...localAccounts[uid],
          privateDoc: {
            ...localAccounts[uid].privateDoc,
            twoFactorEnabled: enabled,
            updatedAtMs: Date.now(),
          },
        };
        writeLocalAccountsMap(localAccounts);
      }
    } catch {
      // ignore
    }

    sendSecurityEventNotification(
      uid,
      enabled ? { type: 'pin_enabled' } : { type: 'pin_disabled' }
    ).catch(() => {});

    if (!isCloudAuthUser(uid)) return;

    try {
      await updateDoc(doc(db, 'users_private', uid), {
        twoFactorEnabled: enabled,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users_private/${uid}`);
    }
  };

  const toggleQr6CodeProtection = async (enabled: boolean, currentPin?: string) => {
    if (!firebaseUser || !privateData) return;
    if (!enabled && privateData.pinHash && privateData.pinSalt) {
      const cleanPin = (currentPin || '').replace(/\D/g, '');
      if (cleanPin.length < 4) {
        throw new Error('Для отключения 6-кода QR введите ваш текущий защитный 6-код (2FA PIN)');
      }
      const pinRes = await verifyPinWithLockout(cleanPin);
      if (!pinRes.ok) {
        throw new Error(
          pinRes.locked
            ? `Слишком много неверных попыток! Повторите через ${pinRes.lockoutSecondsLeft} сек.`
            : `Неверный защитный код! Осталось попыток: ${pinRes.attemptsLeft} из ${MAX_PIN_ATTEMPTS}.`
        );
      }
    }
    await updatePrivatePreferences({ qr6CodeEnabled: enabled });
  };

  const lockSessionWithPin = () => {
    if (privateData?.pinHash && firebaseUser) {
      setIsPinVerified(false);
      sessionStorage.removeItem(getPinVerifiedStorageKey(firebaseUser.uid));
    }
  };

  const updatePublicProfile = async (updates: {
    displayName?: string;
    username?: string;
    bio?: string;
    bannerUrl?: string;
    bannerFile?: File | null;
    status?: UserStatus;
    privacyLastSeen?: PrivacyLevel;
    privacyPhoto?: PrivacyLevel;
    privacyCalls?: PrivacyLevel;
    privacyFriends?: FriendsPrivacyLevel;
    privacyHighlights?: ContentPrivacyLevel;
    privacyFolders?: ContentPrivacyLevel;
    isPrivateAccount?: boolean;
    relationshipMode?: 'friends' | 'subscribers';
    avatarFile?: File | null;
  }) => {
    if (!firebaseUser || !profile) return;
    const uid = firebaseUser.uid;

    let avatarUrl = profile.avatarUrl;
    if (updates.avatarFile) {
      avatarUrl = await uploadMediaFile(
        updates.avatarFile,
        uid,
        'avatars',
        updates.avatarFile.name
      );
    }

    let bannerUrl = updates.bannerUrl !== undefined ? updates.bannerUrl : (profile.bannerUrl || '');
    if (updates.bannerFile) {
      bannerUrl = await uploadMediaFile(
        updates.bannerFile,
        uid,
        'banners',
        updates.bannerFile.name
      );
    }

    const cleanUsername = updates.username
      ? updates.username.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 40)
      : profile.username;

    const nextRelationshipMode =
      updates.relationshipMode ||
      profile.relationshipMode ||
      (typeof localStorage !== 'undefined' && localStorage.getItem('mender_relationship_mode') === 'subscribers'
        ? 'subscribers'
        : 'friends');

    const nextPrivacyFriends: FriendsPrivacyLevel =
      updates.privacyFriends ?? profile.privacyFriends ?? 'everyone';
    const nextPrivacyHighlights: ContentPrivacyLevel =
      updates.privacyHighlights ?? profile.privacyHighlights ?? 'everyone';
    const nextPrivacyFolders: ContentPrivacyLevel =
      updates.privacyFolders ?? profile.privacyFolders ?? 'everyone';

    const nextProfile: UserPublic = {
      ...profile,
      displayName: (updates.displayName ?? profile.displayName).trim().slice(0, 80),
      username: cleanUsername.length >= 3 ? cleanUsername : profile.username,
      avatarUrl: avatarUrl.slice(0, 150000),
      bannerUrl: bannerUrl ? bannerUrl.slice(0, 800000) : '',
      bio: (updates.bio ?? profile.bio).trim().slice(0, 500),
      status: updates.status ?? profile.status,
      privacyLastSeen: updates.privacyLastSeen ?? profile.privacyLastSeen,
      privacyPhoto: updates.privacyPhoto ?? profile.privacyPhoto,
      privacyCalls: updates.privacyCalls ?? profile.privacyCalls,
      privacyFriends: nextPrivacyFriends,
      privacyHighlights: nextPrivacyHighlights,
      privacyFolders: nextPrivacyFolders,
      isPrivateAccount: updates.isPrivateAccount ?? Boolean(profile.isPrivateAccount),
      relationshipMode: nextRelationshipMode,
      updatedAt: { seconds: Math.floor(Date.now() / 1000) },
    };

    setProfile(nextProfile);
    try {
      if (updates.relationshipMode) {
        localStorage.setItem('mender_relationship_mode', nextRelationshipMode);
        window.dispatchEvent(new CustomEvent('mender:relationship-mode-changed', { detail: nextRelationshipMode }));
      }
      if (nextProfile.bannerUrl) {
        localStorage.setItem(`mender_user_banner_${uid}`, nextProfile.bannerUrl);
      } else {
        localStorage.removeItem(`mender_user_banner_${uid}`);
      }
      localStorage.setItem(`mender_offline_profile_${uid}`, JSON.stringify(nextProfile));
      const localAccounts = readLocalAccountsMap();
      if (localAccounts[uid]) {
        localAccounts[uid] = {
          ...localAccounts[uid],
          publicDoc: {
            ...nextProfile,
            createdAtMs: localAccounts[uid].publicDoc.createdAtMs || Date.now(),
            updatedAtMs: Date.now(),
          },
        };
        writeLocalAccountsMap(localAccounts);
      }
    } catch {
      // ignore
    }

    if (!isCloudAuthUser(uid)) return;

    try {
      await updateDoc(doc(db, 'users', uid), {
        displayName: nextProfile.displayName,
        username: nextProfile.username,
        avatarUrl: nextProfile.avatarUrl,
        bannerUrl: nextProfile.bannerUrl || '',
        bio: nextProfile.bio,
        status: nextProfile.status,
        privacyLastSeen: nextProfile.privacyLastSeen,
        privacyPhoto: nextProfile.privacyPhoto,
        privacyCalls: nextProfile.privacyCalls,
        privacyFriends: nextPrivacyFriends,
        privacyHighlights: nextPrivacyHighlights,
        privacyFolders: nextPrivacyFolders,
        isPrivateAccount: Boolean(nextProfile.isPrivateAccount),
        relationshipMode: nextRelationshipMode,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
    }
  };

  const updatePrivatePreferences = async (updates: {
    phone?: string;
    darkMode?: boolean;
    notificationsEnabled?: boolean;
    soundEnabled?: boolean;
    callRingtoneId?: CallRingtoneId;
    notificationToneId?: NotificationToneId;
    qr6CodeEnabled?: boolean;
    navOrder?: string[];
    navButtonShape?: string;
    navPlusStyle?: string;
    quickReactions?: string[];
  }) => {
    if (!firebaseUser || !privateData) return;
    const uid = firebaseUser.uid;

    const nextCallRingtoneId = normalizeCallRingtoneId(
      updates.callRingtoneId ?? privateData.callRingtoneId
    );
    const nextNotificationToneId = normalizeNotificationToneId(
      updates.notificationToneId ?? privateData.notificationToneId
    );

    const nextQuickReactions = Array.isArray(updates.quickReactions)
      ? Array.from(
          new Set(
            updates.quickReactions
              .filter((item): item is string => typeof item === 'string')
              .map(item => item.trim().slice(0, 16))
              .filter(Boolean)
          )
        ).slice(0, 16)
      : privateData.quickReactions;

    const nextPriv: UserPrivate = {
      ...privateData,
      phone: (updates.phone ?? privateData.phone).trim().slice(0, 32),
      darkMode: updates.darkMode ?? privateData.darkMode,
      notificationsEnabled: updates.notificationsEnabled ?? privateData.notificationsEnabled,
      soundEnabled: updates.soundEnabled ?? privateData.soundEnabled,
      callRingtoneId: nextCallRingtoneId,
      notificationToneId: nextNotificationToneId,
      qr6CodeEnabled: updates.qr6CodeEnabled ?? Boolean(privateData.qr6CodeEnabled),
      navOrder: updates.navOrder ?? privateData.navOrder,
      navButtonShape: updates.navButtonShape ?? privateData.navButtonShape,
      navPlusStyle: updates.navPlusStyle ?? privateData.navPlusStyle,
      quickReactions: nextQuickReactions,
      updatedAt: { seconds: Math.floor(Date.now() / 1000) },
    };
    setPrivateData(nextPriv);
    saveCallRingtone(nextCallRingtoneId, uid);
    saveNotificationTone(nextNotificationToneId, uid);
    try {
      localStorage.setItem(`mender_offline_private_${uid}`, JSON.stringify(nextPriv));
      const localAccounts = readLocalAccountsMap();
      if (localAccounts[uid]) {
        localAccounts[uid] = {
          ...localAccounts[uid],
          privateDoc: {
            ...nextPriv,
            createdAtMs: localAccounts[uid].privateDoc.createdAtMs || Date.now(),
            updatedAtMs: Date.now(),
          },
        };
        writeLocalAccountsMap(localAccounts);
      }
    } catch {
      // ignore
    }

    if (typeof updates.qr6CodeEnabled === 'boolean') {
      sendSecurityEventNotification(uid, {
        type: 'qr6_toggled',
        enabled: updates.qr6CodeEnabled,
      }).catch(() => {});
    }

    if (!isCloudAuthUser(uid)) return;

    try {
      const payload: Record<string, any> = {
        phone: nextPriv.phone,
        darkMode: nextPriv.darkMode,
        notificationsEnabled: nextPriv.notificationsEnabled,
        soundEnabled: nextPriv.soundEnabled,
        callRingtoneId: nextCallRingtoneId,
        notificationToneId: nextNotificationToneId,
        qr6CodeEnabled: Boolean(nextPriv.qr6CodeEnabled),
        updatedAt: serverTimestamp(),
      };
      if (Array.isArray(nextPriv.navOrder)) {
        payload.navOrder = nextPriv.navOrder;
      }
      if (typeof nextPriv.navButtonShape === 'string') {
        payload.navButtonShape = nextPriv.navButtonShape;
      }
      if (typeof nextPriv.navPlusStyle === 'string') {
        payload.navPlusStyle = nextPriv.navPlusStyle;
      }
      if (Array.isArray(nextPriv.quickReactions)) {
        payload.quickReactions = nextPriv.quickReactions;
      }
      await updateDoc(doc(db, 'users_private', uid), payload);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users_private/${uid}`);
    }
  };

  const blockUser = async (targetUid: string, reason = 'Заблокирован пользователем') => {
    if (!firebaseUser || targetUid === firebaseUser.uid) return;
    const uid = firebaseUser.uid;
    const cleanTarget = sanitizeId(targetUid);
    setBlocks(prev => [
      ...prev.filter(b => b.blockedUserId !== cleanTarget),
      { blockerId: uid, blockedUserId: cleanTarget, reason: reason.slice(0, 200) },
    ]);
    if (!isCloudAuthUser(uid)) return;
    try {
      await setDoc(doc(db, 'users_private', uid, 'blocks', cleanTarget), {
        blockerId: uid,
        blockedUserId: cleanTarget,
        reason: reason.slice(0, 200),
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users_private/${uid}/blocks/${cleanTarget}`);
    }
  };

  const unblockUser = async (targetUid: string) => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    const cleanTarget = sanitizeId(targetUid);
    setBlocks(prev => prev.filter(b => b.blockedUserId !== cleanTarget));
    if (!isCloudAuthUser(uid)) return;
    try {
      await deleteDoc(doc(db, 'users_private', uid, 'blocks', cleanTarget));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users_private/${uid}/blocks/${cleanTarget}`);
    }
  };

  const isUserBlocked = useCallback(
    (targetUid: string) => blocks.some(b => b.blockedUserId === targetUid),
    [blocks]
  );

  const isSubscribed = useCallback(
    (targetId: string) => subscriptions.some(s => s.targetId === targetId),
    [subscriptions]
  );

  const syncConnectionDocs = useCallback(
    async (
      peerInfo: {
        uid: string;
        displayName?: string;
        username?: string;
        avatarUrl?: string;
      },
      myRelation: 'friend' | 'follower' | 'following' | null,
      peerRelation: 'friend' | 'follower' | 'following' | null
    ) => {
      if (!firebaseUser || !profile) return;
      const myUid = firebaseUser.uid;
      const peerUid = sanitizeId(peerInfo.uid);
      if (!peerUid || peerUid === myUid) return;

      const peerName = (peerInfo.displayName || peerInfo.username || 'Пользователь').slice(0, 80);
      const peerUsername = (peerInfo.username || 'user').slice(0, 40);
      const peerAvatar = (peerInfo.avatarUrl || '').slice(0, 2000);

      setConnections(prev => {
        const filtered = prev.filter(c => c.peerUid !== peerUid);
        const next = myRelation
          ? [
              ...filtered,
              {
                uid: myUid,
                peerUid,
                relation: myRelation,
                displayName: peerName,
                username: peerUsername,
                avatarUrl: peerAvatar,
                updatedAt: { seconds: Math.floor(Date.now() / 1000) },
              },
            ]
          : filtered;
        try {
          localStorage.setItem(`mender_offline_connections_${myUid}`, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });

      if (!isCloudAuthUser(myUid)) return;

      const myConnPayload = {
        uid: myUid,
        peerUid,
        relation: myRelation,
        displayName: peerName,
        username: peerUsername,
        avatarUrl: peerAvatar,
      };
      const peerConnPayload = {
        uid: peerUid,
        peerUid: myUid,
        relation: peerRelation,
        displayName: (profile.displayName || profile.username || 'Пользователь').slice(0, 80),
        username: (profile.username || 'user').slice(0, 40),
        avatarUrl: (profile.avatarUrl || '').slice(0, 2000),
      };

      const sendConnectionsViaRelay = async () => {
        const ops: Array<{ op: 'set' | 'delete'; path: string; data?: Record<string, any> }> = [
          myRelation
            ? {
                op: 'set',
                path: `users/${myUid}/connections/${peerUid}`,
                data: { ...myConnPayload, updatedAt: '__SERVER_TIMESTAMP__' },
              }
            : { op: 'delete', path: `users/${myUid}/connections/${peerUid}` },
          peerRelation
            ? {
                op: 'set',
                path: `users/${peerUid}/connections/${myUid}`,
                data: { ...peerConnPayload, updatedAt: '__SERVER_TIMESTAMP__' },
              }
            : { op: 'delete', path: `users/${peerUid}/connections/${myUid}` },
        ];
        await relayWriteBatch(ops).catch(() => false);
      };

      if (getBackendMode() === 'server_failover') {
        await sendConnectionsViaRelay();
        return;
      }

      const startTs = Date.now();
      let needRelay = false;

      try {
        const myConnRef = doc(db, 'users', myUid, 'connections', peerUid);
        if (myRelation) {
          await Promise.race([
            setDoc(myConnRef, { ...myConnPayload, updatedAt: serverTimestamp() }),
            new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 2400)),
          ]);
        } else {
          await deleteDoc(myConnRef).catch(() => {});
        }
        markFirebaseLatency(Date.now() - startTs);
      } catch (err) {
        if (isFirebaseDegradedError(err)) {
          markFirebaseFailure('syncConnectionDocs');
          needRelay = true;
        }
      }

      try {
        const peerConnRef = doc(db, 'users', peerUid, 'connections', myUid);
        if (peerRelation) {
          await Promise.race([
            setDoc(peerConnRef, { ...peerConnPayload, updatedAt: serverTimestamp() }),
            new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 2400)),
          ]);
        } else {
          await deleteDoc(peerConnRef).catch(() => {});
        }
      } catch (err) {
        if (isFirebaseDegradedError(err)) {
          markFirebaseFailure('syncConnectionDocsPeer');
          needRelay = true;
        }
      }

      if (needRelay) {
        await sendConnectionsViaRelay();
      }
    },
    [firebaseUser, profile]
  );

  // Backfill own connections subcollection from existing friendRequests on startup
  useEffect(() => {
    const myUid = firebaseUser?.uid;
    if (!myUid) {
      backfilledConnPairsRef.current.clear();
      return;
    }
    if (!profile || !isCloudAuthUser(myUid) || friendRequests.length === 0) return;

    const existingMap = new Map(connections.map(c => [c.peerUid, c.relation]));
    friendRequests.forEach(req => {
      const peerUid = req.fromUid === myUid ? req.toUid : req.fromUid;
      const peerName = req.fromUid === myUid ? req.toName : req.fromName;
      const peerUsername = req.fromUid === myUid ? req.toUsername : req.fromUsername;
      const peerAvatar = req.fromUid === myUid ? req.toAvatar : req.fromAvatar;
      let desired: 'friend' | 'follower' | 'following' | null = null;
      if (req.status === 'accepted') desired = 'friend';
      else if (req.toUid === myUid) desired = 'follower';
      else if (req.fromUid === myUid) desired = 'following';

      const cacheKey = `${myUid}:${peerUid}`;
      if (
        desired &&
        existingMap.get(peerUid) !== desired &&
        backfilledConnPairsRef.current.get(cacheKey) !== desired
      ) {
        backfilledConnPairsRef.current.set(cacheKey, desired);
        void syncConnectionDocs(
          { uid: peerUid, displayName: peerName, username: peerUsername, avatarUrl: peerAvatar },
          desired,
          desired === 'friend' ? 'friend' : desired === 'follower' ? 'following' : 'follower'
        );
      }
    });
  }, [firebaseUser?.uid, profile, friendRequests, connections, syncConnectionDocs]);

  const toggleSubscription = async (targetId: string, targetType: 'user' | 'channel') => {
    if (!firebaseUser || !profile) return;
    const uid = firebaseUser.uid;
    const cleanTarget = sanitizeId(targetId);
    if (targetType === 'user' && cleanTarget === uid) return;

    const existingSub = subscriptions.find(s => s.targetId === cleanTarget);
    if (!isCloudAuthUser(uid)) {
      if (existingSub) {
        setSubscriptions(prev => prev.filter(s => s.targetId !== cleanTarget));
      } else {
        setSubscriptions(prev => [
          ...prev,
          { subscriberId: uid, targetId: cleanTarget, targetType },
        ]);
      }
      if (targetType === 'user') {
        const pair = [uid, cleanTarget].sort();
        const requestId = sanitizeId(`fr_${pair[0].slice(0, 48)}_${pair[1].slice(0, 48)}`);
        const existingReq = friendRequests.find(
          r =>
            r.requestId === requestId ||
            (r.fromUid === uid && r.toUid === cleanTarget) ||
            (r.fromUid === cleanTarget && r.toUid === uid)
        );
        if (!existingSub) {
          if (existingReq && existingReq.toUid === uid && existingReq.status !== 'accepted') {
            setFriendRequests(prev =>
              prev.map(r => (r.requestId === existingReq.requestId ? { ...r, status: 'accepted' } : r))
            );
            void syncConnectionDocs(
              {
                uid: cleanTarget,
                displayName: existingReq.fromName,
                username: existingReq.fromUsername,
                avatarUrl: existingReq.fromAvatar,
              },
              'friend',
              'friend'
            );
          } else if (!existingReq) {
            const nowTs = { seconds: Math.floor(Date.now() / 1000) };
            const newReq: FriendRequest = {
              requestId,
              fromUid: uid,
              toUid: cleanTarget,
              fromName: profile.displayName || profile.username || 'Пользователь',
              fromUsername: profile.username || 'user',
              fromAvatar: profile.avatarUrl || '',
              toName: cleanTarget,
              toUsername: cleanTarget,
              toAvatar: '',
              status: 'pending',
              createdAt: nowTs,
              updatedAt: nowTs,
            };
            setFriendRequests(prev => [...prev, newReq]);
            void syncConnectionDocs({ uid: cleanTarget }, 'following', 'follower');
          }
        } else if (existingReq && existingReq.fromUid === uid && existingReq.status === 'pending') {
          setFriendRequests(prev => prev.filter(r => r.requestId !== existingReq.requestId));
          void syncConnectionDocs({ uid: cleanTarget }, null, null);
        }
      }
      return;
    }

    const subRef = doc(db, 'users', uid, 'subscriptions', cleanTarget);
    const userRef = doc(db, 'users', uid);

    try {
      const batch = writeBatch(db);
      if (existingSub) {
        batch.delete(subRef);
        batch.update(userRef, {
          followingCount: Math.max(0, (profile.followingCount || 1) - 1),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(subRef, {
          subscriberId: uid,
          targetId: cleanTarget,
          targetType,
          createdAt: serverTimestamp(),
        });
        batch.update(userRef, {
          followingCount: (profile.followingCount || 0) + 1,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();

      // Update target user's followersCount, send notification & sync mutual friend/follower relationship
      if (targetType === 'user' && cleanTarget !== uid) {
        let targetData: UserPublic | null = null;
        try {
          const targetRef = doc(db, 'users', cleanTarget);
          const targetSnap = await getDoc(targetRef);
          if (targetSnap.exists()) {
            targetData = targetSnap.data() as UserPublic;
            const currentFollowers = Math.max(0, targetData.followersCount || 0);
            const nextFollowers = existingSub
              ? Math.max(0, currentFollowers - 1)
              : currentFollowers + 1;
            await updateDoc(targetRef, {
              followersCount: nextFollowers,
              updatedAt: serverTimestamp(),
            });

            if (!existingSub) {
              const notifId = sanitizeId(`vnotif_sub_${uid}_${Date.now()}`);
              await setDoc(doc(db, 'users', cleanTarget, 'video_notifications', notifId), {
                notificationId: notifId,
                recipientId: cleanTarget,
                actorId: uid,
                actorName: profile.displayName.slice(0, 80),
                actorUsername: profile.username.slice(0, 40),
                actorAvatar: profile.avatarUrl.slice(0, 2000),
                type: 'new_subscriber',
                videoId: '',
                videoTitle: '',
                commentText: '',
                isRead: false,
                createdAt: serverTimestamp(),
              });
            }
          }
        } catch {
          // non-critical if target doc doesn't exist
        }

        // Sync friend_requests & connections so mutual subscription -> automatic Friends
        try {
          const pair = [uid, cleanTarget].sort();
          const requestId = sanitizeId(`fr_${pair[0].slice(0, 48)}_${pair[1].slice(0, 48)}`);
          const frRef = doc(db, 'friend_requests', requestId);
          let existingReq = friendRequests.find(
            r =>
              r.requestId === requestId ||
              (r.fromUid === uid && r.toUid === cleanTarget) ||
              (r.fromUid === cleanTarget && r.toUid === uid)
          );
          if (!existingReq) {
            const frSnap = await getDoc(frRef).catch(() => null);
            if (frSnap && frSnap.exists()) {
              existingReq = frSnap.data() as FriendRequest;
            }
          }

          const peerMeta = {
            uid: cleanTarget,
            displayName: targetData?.displayName || existingReq?.fromName || existingReq?.toName || 'Пользователь',
            username: targetData?.username || existingReq?.fromUsername || existingReq?.toUsername || 'user',
            avatarUrl: targetData?.avatarUrl || existingReq?.fromAvatar || existingReq?.toAvatar || '',
          };

          if (!existingSub) {
            if (existingReq && existingReq.toUid === uid && existingReq.status !== 'accepted') {
              await updateDoc(doc(db, 'friend_requests', existingReq.requestId), {
                status: 'accepted',
                updatedAt: serverTimestamp(),
              });
              setFriendRequests(prev => {
                const next = prev.map(r =>
                  r.requestId === existingReq!.requestId ? { ...r, status: 'accepted' as const } : r
                );
                try {
                  localStorage.setItem(`mender_offline_friend_requests_${uid}`, JSON.stringify(next));
                } catch {
                  // ignore
                }
                return next;
              });
              await syncConnectionDocs(peerMeta, 'friend', 'friend');
            } else if (existingReq && existingReq.fromUid === uid && existingReq.status === 'declined') {
              await updateDoc(doc(db, 'friend_requests', existingReq.requestId), {
                status: 'pending',
                updatedAt: serverTimestamp(),
              });
              await syncConnectionDocs(peerMeta, 'following', 'follower');
            } else if (!existingReq) {
              const nowTs = { seconds: Math.floor(Date.now() / 1000) };
              const reqDoc: FriendRequest = {
                requestId,
                fromUid: uid,
                toUid: cleanTarget,
                fromName: (profile.displayName || profile.username || 'Пользователь').slice(0, 80),
                fromUsername: (profile.username || 'user').slice(0, 40),
                fromAvatar: (profile.avatarUrl || '').slice(0, 2000),
                toName: peerMeta.displayName.slice(0, 80),
                toUsername: peerMeta.username.slice(0, 40),
                toAvatar: peerMeta.avatarUrl.slice(0, 2000),
                status: 'pending',
                createdAt: nowTs,
                updatedAt: nowTs,
              };
              await setDoc(frRef, {
                ...reqDoc,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              setFriendRequests(prev => [...prev.filter(r => r.requestId !== requestId), reqDoc]);
              await syncConnectionDocs(peerMeta, 'following', 'follower');
            }
          } else if (existingReq && existingReq.fromUid === uid && existingReq.status !== 'accepted') {
            await deleteDoc(doc(db, 'friend_requests', existingReq.requestId)).catch(() => {});
            setFriendRequests(prev => prev.filter(r => r.requestId !== existingReq!.requestId));
            await syncConnectionDocs(peerMeta, null, null);
          }
        } catch {
          // non-critical sync failure
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${uid}/subscriptions/${cleanTarget}`);
    }
  };

  const incomingFriendRequests = useMemo(
    () =>
      firebaseUser?.uid
        ? friendRequests.filter(r => r.toUid === firebaseUser.uid && r.status === 'pending')
        : [],
    [friendRequests, firebaseUser?.uid]
  );

  const incomingFollowers = useMemo(
    () =>
      firebaseUser?.uid
        ? friendRequests
            .filter(
              r =>
                r.toUid === firebaseUser.uid &&
                (r.status === 'pending' || r.status === 'declined')
            )
            .sort((a, b) => (a.status === b.status ? 0 : a.status === 'pending' ? -1 : 1))
        : [],
    [friendRequests, firebaseUser?.uid]
  );

  const outgoingFriendRequests = useMemo(
    () =>
      firebaseUser?.uid
        ? friendRequests.filter(r => r.fromUid === firebaseUser.uid && r.status === 'pending')
        : [],
    [friendRequests, firebaseUser?.uid]
  );

  const friendsUids = useMemo(() => {
    const uid = firebaseUser?.uid;
    if (!uid) return [];
    const set = new Set<string>();
    friendRequests.forEach(r => {
      if (r.status === 'accepted') {
        if (r.fromUid === uid) set.add(r.toUid);
        else if (r.toUid === uid) set.add(r.fromUid);
      }
    });
    return Array.from(set);
  }, [friendRequests, firebaseUser?.uid]);

  const getFriendStatus = useCallback(
    (targetUid: string): 'none' | 'friends' | 'incoming_pending' | 'outgoing_pending' | 'declined' => {
      const uid = firebaseUser?.uid;
      if (!uid || !targetUid || targetUid === uid) return 'none';
      const rel = friendRequests.find(
        r =>
          (r.fromUid === uid && r.toUid === targetUid) ||
          (r.fromUid === targetUid && r.toUid === uid)
      );
      if (!rel) return 'none';
      if (rel.status === 'accepted') return 'friends';
      if (rel.status === 'declined') return 'declined';
      return rel.fromUid === uid ? 'outgoing_pending' : 'incoming_pending';
    },
    [friendRequests, firebaseUser?.uid]
  );

  const findFriendRequestByTarget = (requestOrUid: FriendRequest | string): FriendRequest | undefined => {
    if (typeof requestOrUid !== 'string') return requestOrUid;
    const uid = firebaseUser?.uid;
    return friendRequests.find(
      r =>
        r.requestId === requestOrUid ||
        (uid &&
          ((r.fromUid === uid && r.toUid === requestOrUid) ||
            (r.fromUid === requestOrUid && r.toUid === uid)))
    );
  };

  const sendFriendRequest = async (targetUser: UserPublic) => {
    if (!firebaseUser || !profile || targetUser.uid === firebaseUser.uid) return;
    const myUid = firebaseUser.uid;
    const pair = [myUid, targetUser.uid].sort();
    const requestId = sanitizeId(`fr_${pair[0].slice(0, 48)}_${pair[1].slice(0, 48)}`);

    const existing = friendRequests.find(
      r =>
        r.requestId === requestId ||
        (r.fromUid === myUid && r.toUid === targetUser.uid) ||
        (r.fromUid === targetUser.uid && r.toUid === myUid)
    );
    if (existing?.status === 'accepted') return;
    if (existing?.status === 'pending' && existing.fromUid === myUid) return;
    if (existing && existing.toUid === myUid && (existing.status === 'pending' || existing.status === 'declined')) {
      await acceptFriendRequest(existing);
      return;
    }

    const nowTs = { seconds: Math.floor(Date.now() / 1000) };
    const reqDoc: FriendRequest = {
      requestId,
      fromUid: myUid,
      toUid: sanitizeId(targetUser.uid),
      fromName: (profile.displayName || profile.username || 'Пользователь').slice(0, 80),
      fromUsername: (profile.username || 'user').slice(0, 40),
      fromAvatar: (profile.avatarUrl || '').slice(0, 2000),
      toName: (targetUser.displayName || targetUser.username || 'Пользователь').slice(0, 80),
      toUsername: (targetUser.username || 'user').slice(0, 40),
      toAvatar: (targetUser.avatarUrl || '').slice(0, 2000),
      status: 'pending',
      createdAt: nowTs,
      updatedAt: nowTs,
    };

    setFriendRequests(prev => {
      const next = [...prev.filter(r => r.requestId !== requestId), reqDoc];
      try {
        localStorage.setItem(`mender_offline_friend_requests_${myUid}`, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    void syncConnectionDocs(targetUser, 'following', 'follower');

    if (!isCloudAuthUser(myUid)) return;
    try {
      if (existing) {
        await deleteDoc(doc(db, 'friend_requests', existing.requestId)).catch(() => {});
      }
      await setDoc(doc(db, 'friend_requests', requestId), {
        ...reqDoc,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `friend_requests/${requestId}`);
    }
  };

  const acceptFriendRequest = async (requestOrUid: FriendRequest | string) => {
    if (!firebaseUser || !profile) return;
    const req = findFriendRequestByTarget(requestOrUid);
    if (!req) return;
    const myUid = firebaseUser.uid;
    const peerUid = req.fromUid === myUid ? req.toUid : req.fromUid;
    const peerName = req.fromUid === myUid ? req.toName : req.fromName;
    const peerUsername = req.fromUid === myUid ? req.toUsername : req.fromUsername;
    const peerAvatar = req.fromUid === myUid ? req.toAvatar : req.fromAvatar;

    setFriendRequests(prev => {
      const next = prev.map(r => (r.requestId === req.requestId ? { ...r, status: 'accepted' as const } : r));
      try {
        localStorage.setItem(`mender_offline_friend_requests_${myUid}`, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    void syncConnectionDocs(
      { uid: peerUid, displayName: peerName, username: peerUsername, avatarUrl: peerAvatar },
      'friend',
      'friend'
    );

    if (!isCloudAuthUser(myUid)) {
      if (!subscriptions.some(s => s.targetId === peerUid)) {
        setSubscriptions(prev => [
          ...prev,
          { subscriberId: myUid, targetId: peerUid, targetType: 'user' },
        ]);
      }
      return;
    }

    try {
      await updateDoc(doc(db, 'friend_requests', req.requestId), {
        status: 'accepted',
        updatedAt: serverTimestamp(),
      });

      // Ensure mutual subscription record exists when becoming friends
      if (!subscriptions.some(s => s.targetId === peerUid)) {
        try {
          const batch = writeBatch(db);
          batch.set(doc(db, 'users', myUid, 'subscriptions', peerUid), {
            subscriberId: myUid,
            targetId: peerUid,
            targetType: 'user',
            createdAt: serverTimestamp(),
          });
          batch.update(doc(db, 'users', myUid), {
            followingCount: (profile.followingCount || 0) + 1,
            updatedAt: serverTimestamp(),
          });
          await batch.commit();

          const targetSnap = await getDoc(doc(db, 'users', peerUid)).catch(() => null);
          if (targetSnap && targetSnap.exists()) {
            const targetData = targetSnap.data() as UserPublic;
            await updateDoc(doc(db, 'users', peerUid), {
              followersCount: Math.max(0, targetData.followersCount || 0) + 1,
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }
        } catch {
          // non-fatal
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `friend_requests/${req.requestId}`);
    }
  };

  const subscribeBackAndBefriend = async (targetOrRequest: FriendRequest | UserPublic | string) => {
    if (!firebaseUser || !profile) return;
    if (typeof targetOrRequest === 'string') {
      const req = findFriendRequestByTarget(targetOrRequest);
      if (req && req.toUid === firebaseUser.uid) {
        await acceptFriendRequest(req);
      } else {
        await toggleSubscription(targetOrRequest, 'user');
      }
      return;
    }
    if ('requestId' in targetOrRequest) {
      await acceptFriendRequest(targetOrRequest);
      return;
    }
    const existing = findFriendRequestByTarget(targetOrRequest.uid);
    if (existing && existing.toUid === firebaseUser.uid && existing.status !== 'accepted') {
      await acceptFriendRequest(existing);
    } else if (!subscriptions.some(s => s.targetId === targetOrRequest.uid)) {
      await toggleSubscription(targetOrRequest.uid, 'user');
    } else {
      await sendFriendRequest(targetOrRequest);
    }
  };

  const declineFriendRequest = async (
    requestOrUid: FriendRequest | string,
    removeCompletely = false
  ) => {
    if (!firebaseUser) return;
    const req = findFriendRequestByTarget(requestOrUid);
    if (!req) return;
    const myUid = firebaseUser.uid;
    const peerUid = req.fromUid === myUid ? req.toUid : req.fromUid;
    const peerName = req.fromUid === myUid ? req.toName : req.fromName;
    const peerUsername = req.fromUid === myUid ? req.toUsername : req.fromUsername;
    const peerAvatar = req.fromUid === myUid ? req.toAvatar : req.fromAvatar;
    const keepAsFollower = !removeCompletely && req.toUid === myUid && req.status === 'pending';

    setFriendRequests(prev => {
      const next = keepAsFollower
        ? prev.map(r => (r.requestId === req.requestId ? { ...r, status: 'declined' as const } : r))
        : prev.filter(r => r.requestId !== req.requestId);
      try {
        localStorage.setItem(`mender_offline_friend_requests_${myUid}`, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    void syncConnectionDocs(
      { uid: peerUid, displayName: peerName, username: peerUsername, avatarUrl: peerAvatar },
      keepAsFollower ? 'follower' : null,
      keepAsFollower ? 'following' : null
    );

    if (!isCloudAuthUser(myUid)) return;
    try {
      if (keepAsFollower) {
        await updateDoc(doc(db, 'friend_requests', req.requestId), {
          status: 'declined',
          updatedAt: serverTimestamp(),
        });
      } else {
        await deleteDoc(doc(db, 'friend_requests', req.requestId));
      }
    } catch (err) {
      handleFirestoreError(
        err,
        keepAsFollower ? OperationType.UPDATE : OperationType.DELETE,
        `friend_requests/${req.requestId}`
      );
    }
  };

  const cancelFriendRequest = async (requestOrUid: FriendRequest | string) => {
    if (firebaseUser) {
      const uidTarget =
        typeof requestOrUid === 'string'
          ? requestOrUid
          : requestOrUid.fromUid === firebaseUser.uid
          ? requestOrUid.toUid
          : requestOrUid.fromUid;
      if (subscriptions.some(s => s.targetId === uidTarget)) {
        await toggleSubscription(uidTarget, 'user').catch(() => {});
      }
    }
    await declineFriendRequest(requestOrUid, true);
  };

  const removeFriend = async (friendUid: string) => {
    await declineFriendRequest(friendUid, true);
    if (firebaseUser) {
      const myUid = firebaseUser.uid;
      const cleanPeer = sanitizeId(friendUid);
      if (subscriptions.some(s => s.targetId === cleanPeer)) {
        if (!isCloudAuthUser(myUid)) {
          setSubscriptions(prev => prev.filter(s => s.targetId !== cleanPeer));
        } else {
          try {
            await deleteDoc(doc(db, 'users', myUid, 'subscriptions', cleanPeer));
            if (profile && (profile.followingCount || 0) > 0) {
              await updateDoc(doc(db, 'users', myUid), {
                followingCount: Math.max(0, (profile.followingCount || 1) - 1),
                updatedAt: serverTimestamp(),
              }).catch(() => {});
            }
          } catch {
            // non-fatal cleanup
          }
        }
      }
    }
  };

  const fetchUserConnections = useCallback(
    async (
      targetUser: UserPublic
    ): Promise<{
      friends: UserConnection[];
      followers: UserConnection[];
      hiddenByPrivacy: boolean;
      privacy: FriendsPrivacyLevel;
      viewerIsFriend: boolean;
      viewerIsFollower: boolean;
    }> => {
      const viewerUid = firebaseUser?.uid;
      const privacy: FriendsPrivacyLevel = targetUser.privacyFriends || 'everyone';
      const isOwner = Boolean(viewerUid && viewerUid === targetUser.uid);

      if (isOwner) {
        const friendsMap = new Map<string, UserConnection>();
        const followersMap = new Map<string, UserConnection>();
        connections.forEach(c => {
          if (c.relation === 'friend') friendsMap.set(c.peerUid, c);
          else if (c.relation === 'follower') followersMap.set(c.peerUid, c);
        });
        friendRequests.forEach(r => {
          const peerUid = r.fromUid === targetUser.uid ? r.toUid : r.fromUid;
          const peerName = r.fromUid === targetUser.uid ? r.toName : r.fromName;
          const peerUsername = r.fromUid === targetUser.uid ? r.toUsername : r.fromUsername;
          const peerAvatar = r.fromUid === targetUser.uid ? r.toAvatar : r.fromAvatar;
          if (r.status === 'accepted' && !friendsMap.has(peerUid)) {
            friendsMap.set(peerUid, {
              uid: targetUser.uid,
              peerUid,
              relation: 'friend',
              displayName: peerName,
              username: peerUsername,
              avatarUrl: peerAvatar,
            });
          } else if (
            r.toUid === targetUser.uid &&
            (r.status === 'pending' || r.status === 'declined') &&
            !followersMap.has(peerUid)
          ) {
            followersMap.set(peerUid, {
              uid: targetUser.uid,
              peerUid,
              relation: 'follower',
              displayName: peerName,
              username: peerUsername,
              avatarUrl: peerAvatar,
            });
          }
        });
        return {
          friends: Array.from(friendsMap.values()),
          followers: Array.from(followersMap.values()),
          hiddenByPrivacy: false,
          privacy,
          viewerIsFriend: false,
          viewerIsFollower: false,
        };
      }

      const fStatus = getFriendStatus(targetUser.uid);
      const viewerIsFriend = fStatus === 'friends';
      const viewerIsFollower =
        viewerIsFriend ||
        subscriptions.some(s => s.targetId === targetUser.uid) ||
        fStatus === 'outgoing_pending' ||
        fStatus === 'declined';

      const canView =
        privacy === 'everyone' ||
        (privacy === 'friends' && viewerIsFriend) ||
        (privacy === 'friends_and_followers' && (viewerIsFriend || viewerIsFollower));

      if (!canView || !viewerUid || !isCloudAuthUser(viewerUid)) {
        return {
          friends: [],
          followers: [],
          hiddenByPrivacy: !canView,
          privacy,
          viewerIsFriend,
          viewerIsFollower,
        };
      }

      if (getBackendMode() === 'server_failover') {
        const relayDocs = await relayReadCollection<UserConnection>(
          `users/${targetUser.uid}/connections`,
          250
        );
        return {
          friends: relayDocs.filter(c => c.relation === 'friend'),
          followers: relayDocs.filter(c => c.relation === 'follower'),
          hiddenByPrivacy: false,
          privacy,
          viewerIsFriend,
          viewerIsFollower,
        };
      }

      const startTs = Date.now();
      try {
        const snap = await Promise.race([
          getDocs(
            query(
              collection(db, 'users', targetUser.uid, 'connections'),
              where('uid', '==', targetUser.uid),
              limit(250)
            )
          ),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 2400)),
        ]);
        markFirebaseLatency(Date.now() - startTs);
        const all = snap.docs.map(d => d.data() as UserConnection);
        return {
          friends: all.filter(c => c.relation === 'friend'),
          followers: all.filter(c => c.relation === 'follower'),
          hiddenByPrivacy: false,
          privacy,
          viewerIsFriend,
          viewerIsFollower,
        };
      } catch (err) {
        if (isFirebaseDegradedError(err)) {
          markFirebaseFailure('fetchUserConnections');
          const relayDocs = await relayReadCollection<UserConnection>(
            `users/${targetUser.uid}/connections`,
            250
          );
          return {
            friends: relayDocs.filter(c => c.relation === 'friend'),
            followers: relayDocs.filter(c => c.relation === 'follower'),
            hiddenByPrivacy: false,
            privacy,
            viewerIsFriend,
            viewerIsFollower,
          };
        }
        return {
          friends: [],
          followers: [],
          hiddenByPrivacy: true,
          privacy,
          viewerIsFriend,
          viewerIsFollower,
        };
      }
    },
    [firebaseUser?.uid, connections, friendRequests, getFriendStatus, subscriptions]
  );

  const resendVerificationEmail = async () => {
    if (!auth.currentUser) return;
    await sendEmailVerification(auth.currentUser);
  };

  const refreshEmailVerification = async (): Promise<boolean> => {
    const user = auth.currentUser;
    if (!user) return false;
    await user.reload();
    const refreshed = auth.currentUser;
    if (!refreshed) return false;
    setFirebaseUser({ ...refreshed } as FirebaseUser);
    if (refreshed.emailVerified && profile && privateData) {
      // Flush cached profile to Firestore once email is verified
      try {
        const [pubSnap, privSnap] = await Promise.all([
          getDoc(doc(db, 'users', refreshed.uid)),
          getDoc(doc(db, 'users_private', refreshed.uid)),
        ]);
        const batch = writeBatch(db);
        let dirty = false;
        if (!pubSnap.exists()) {
          batch.set(doc(db, 'users', refreshed.uid), {
            ...profile,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          dirty = true;
        }
        if (!privSnap.exists()) {
          batch.set(doc(db, 'users_private', refreshed.uid), {
            ...privateData,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          dirty = true;
        }
        if (dirty) await batch.commit();
      } catch {
        // ignore
      }
    }
    return Boolean(refreshed.emailVerified);
  };

  useEffect(() => {
    const pending = Boolean(
      auth.currentUser &&
        firebaseUser?.uid === auth.currentUser.uid &&
        !auth.currentUser.emailVerified &&
        !(auth.currentUser.email || '').endsWith('@mender.app') &&
        auth.currentUser.providerData?.some(p => p.providerId === 'password')
    );
    if (!pending) return;

    const timer = window.setInterval(() => {
      refreshEmailVerification().catch(() => {});
    }, 6000);
    const onFocus = () => {
      refreshEmailVerification().catch(() => {});
    };
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [firebaseUser?.uid, firebaseUser]);

  const submitReport = async (
    targetId: string,
    targetType:
      | 'user'
      | 'chat'
      | 'post'
      | 'message'
      | 'video'
      | 'video_comment'
      | 'community'
      | 'community_post',
    reason: string
  ) => {
    if (!firebaseUser || !isCloudAuthUser(firebaseUser.uid)) return;
    const reportId = sanitizeId(`rep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
    try {
      await setDoc(doc(db, 'reports', reportId), {
        reportId,
        reporterId: firebaseUser.uid,
        targetId: sanitizeId(targetId),
        targetType,
        reason: reason.trim().slice(0, 1000),
        status: 'open',
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `reports/${reportId}`);
    }
  };

  const terminateSession = async (targetSessionId: string) => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    if (!isCloudAuthUser(uid)) {
      setUserSessions(prev => prev.filter(s => s.sessionId !== targetSessionId));
      return;
    }
    try {
      await updateDoc(doc(db, 'users', uid, 'activeSessions', targetSessionId), {
        status: 'terminated',
        updatedAt: serverTimestamp(),
      });
    } catch {
      await deleteDoc(doc(db, 'users', uid, 'activeSessions', targetSessionId));
    }
  };

  const terminateAllOtherSessions = async () => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    if (!isCloudAuthUser(uid)) {
      setUserSessions(prev => prev.filter(s => s.sessionId === currentSessionId));
      sendSecurityEventNotification(uid, { type: 'sessions_terminated' }).catch(() => {});
      return;
    }
    const batch = writeBatch(db);
    userSessions.forEach(s => {
      if (s.sessionId !== currentSessionId) {
        batch.update(doc(db, 'users', uid, 'activeSessions', s.sessionId), {
          status: 'terminated',
          updatedAt: serverTimestamp(),
        });
      }
    });
    await batch.commit();
    sendSecurityEventNotification(uid, { type: 'sessions_terminated' }).catch(() => {});
  };

  const logout = async () => {
    const uid = firebaseUser?.uid;
    const oldSessionId = currentSessionId;
    const nextSessionId = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const nowMs = Date.now();
    sessionCreatedAtMsRef.current = nowMs;
    try {
      localStorage.setItem('mender_current_session_id', nextSessionId);
      localStorage.setItem('mender_current_session_created_at_ms', String(nowMs));
    } catch {
      // ignore
    }
    setCurrentSessionId(nextSessionId);
    setPendingRecoveryRequests([]);
    setNewlyIssuedRecoveryCodes([]);

    if (firebaseUser && profile && isCloudAuthUser(firebaseUser.uid)) {
      try {
        await Promise.allSettled([
          updateDoc(doc(db, 'users', firebaseUser.uid), {
            status: 'offline',
            updatedAt: serverTimestamp(),
          }),
          deleteDoc(doc(db, 'users', firebaseUser.uid, 'activeSessions', oldSessionId)),
        ]);
      } catch {
        // ignore offline status update error during logout
      }
    }
    localStorage.removeItem(EMAIL_SESSION_STORAGE_KEY);
    localStorage.removeItem(RELAY_LOCAL_UID_STORAGE_KEY);
    if (uid) {
      sessionStorage.removeItem(getPinVerifiedStorageKey(uid));
      try {
        localStorage.removeItem(`${RELAY_SYNC_TOKEN_PREFIX}${uid}`);
      } catch {
        // ignore
      }
    }
    sessionStorage.removeItem('mender_pin_verified');
    setRelayLocalUid(null);
    setRelaySyncToken(null);
    setFirebaseUser(null);
    setProfile(null);
    setPrivateData(null);
    setBlocks([]);
    setSubscriptions([]);
    setFriendRequests([]);
    setUserSessions([]);
    setIsPinVerified(false);
    try {
      await signOut(auth);
    } catch {
      // ignore
    }
  };

  const deleteAccount = async (params?: { password?: string; pin?: string }) => {
    if (!firebaseUser) {
      throw new Error('Вы не авторизованы.');
    }
    const uid = firebaseUser.uid;
    const savedEmail = privateData?.email || firebaseUser.email || '';

    // 1. If 2FA PIN is enabled on this account, verify PIN first with lockout protection
    if (privateData?.pinHash && privateData?.pinSalt) {
      const enteredPin = (params?.pin || '').trim();
      if (!enteredPin) {
        throw new Error('Введите ваш 2FA PIN-код для подтверждения удаления аккаунта.');
      }
      const pinRes = await verifyPinWithLockout(enteredPin);
      if (!pinRes.ok) {
        throw new Error(
          pinRes.locked
            ? `Слишком много неверных попыток! Повторите через ${pinRes.lockoutSecondsLeft} сек.`
            : `Неверный 2FA PIN-код безопасности! Осталось попыток: ${pinRes.attemptsLeft} из ${MAX_PIN_ATTEMPTS}.`
        );
      }
    }

    // 2. If stored password hash exists and user entered password, verify it before deleting anything
    if (privateData?.passwordHash && privateData?.passwordSalt && params?.password) {
      const pwdValid = await verifyPasswordHash(
        params.password,
        privateData.passwordSalt,
        privateData.passwordHash
      );
      if (!pwdValid) {
        throw new Error('Неверный пароль от аккаунта.');
      }
    }

    isDeletingAccountRef.current = true;
    try {
      // 3. Re-authenticate BEFORE wiping Firestore data so Firebase Auth deleteUser() never leaves a half-deleted account
      let reauthenticatedOk = false;
      if (isCloudAuthUser(uid) && auth.currentUser) {
        let currentUser = auth.currentUser;
        const isPasswordProvider = currentUser.providerData.some(p => p.providerId === 'password');
        const isGoogleProvider = currentUser.providerData.some(p => p.providerId === 'google.com');
        const lastSignInMs = currentUser.metadata?.lastSignInTime
          ? Date.parse(currentUser.metadata.lastSignInTime)
          : 0;
        const isSessionStale = !lastSignInMs || Date.now() - lastSignInMs > 120_000;

        if (isPasswordProvider && currentUser.email) {
          if (params?.password) {
            try {
              const cred = EmailAuthProvider.credential(currentUser.email, params.password);
              await reauthenticateWithCredential(currentUser, cred);
              currentUser = auth.currentUser || currentUser;
              reauthenticatedOk = true;
            } catch (reauthErr: any) {
              const code = String(reauthErr?.code || '');
              if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
                throw new Error('Неверный текущий пароль от аккаунта.');
              }
              if (code === 'auth/too-many-requests') {
                throw new Error('Слишком много попыток. Подождите минуту и повторите.');
              }
              throw new Error(reauthErr?.message || 'Не удалось подтвердить пароль для удаления.');
            }
          } else if (isSessionStale) {
            throw new Error(
              'Для безопасности введите ваш пароль от аккаунта, чтобы подтвердить удаление.'
            );
          }
        } else if (isGoogleProvider && isSessionStale) {
          const desktop = getMenderDesktop();
          if (desktop?.loginWithGooglePopup) {
            const oauthRes = await desktop.loginWithGooglePopup();
            if (oauthRes?.idToken || oauthRes?.accessToken) {
              const googleCred = GoogleAuthProvider.credential(
                oauthRes.idToken || null,
                oauthRes.accessToken || null
              );
              await reauthenticateWithCredential(currentUser, googleCred);
              currentUser = auth.currentUser || currentUser;
              reauthenticatedOk = true;
            } else {
              throw new Error('Подтверждение через Google было отменено.');
            }
          } else {
            await reauthenticateWithPopup(currentUser, googleProvider);
            currentUser = auth.currentUser || currentUser;
            reauthenticatedOk = true;
          }
        } else if (!isGoogleProvider && !isPasswordProvider && isSessionStale) {
          if (params?.password) {
            const identifier = (savedEmail || profile?.username || '').trim();
            if (identifier) {
              try {
                const resp = await fetch(resolveApiUrl('/api/auth/login'), {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ identifier, password: params.password }),
                });
                if (resp.ok) {
                  const loginData = (await resp.json()) as { customToken?: string };
                  if (loginData?.customToken) {
                    const refreshedCred = await signInWithCustomToken(auth, loginData.customToken);
                    currentUser = refreshedCred.user;
                    reauthenticatedOk = true;
                  }
                } else if (resp.status === 401) {
                  throw new Error('Неверный текущий пароль от аккаунта.');
                }
              } catch (loginRefreshErr: any) {
                if (String(loginRefreshErr?.message || '').includes('Неверный')) {
                  throw loginRefreshErr;
                }
              }
            }
          }
          if (!reauthenticatedOk && Date.now() - lastSignInMs > 240_000 && !backendHealth.customAuthConfigured) {
            throw new Error(
              'Сессия входа устарела (прошло более 4 минут). Пожалуйста, перезайдите в аккаунт и сразу повторите удаление.'
            );
          }
        }
      }

      const cleanupFirestoreAccountData = async () => {
        if (!isCloudAuthUser(uid)) return;

        // A. Delete reciprocal connections on peers & own connections
        try {
          const connsSnap = await getDocs(collection(db, 'users', uid, 'connections'));
          await Promise.all(
            connsSnap.docs.flatMap(d => {
              const peerUid = String((d.data() as UserConnection)?.peerUid || d.id);
              return [
                deleteDoc(doc(db, 'users', peerUid, 'connections', uid)).catch(() => {}),
                deleteDoc(d.ref).catch(() => {}),
              ];
            })
          );
        } catch {
          // ignore
        }

        // A2. Decrement followersCount on peers we were subscribed to (best-effort within rule bounds)
        try {
          const subsSnap = await getDocs(collection(db, 'users', uid, 'subscriptions'));
          await Promise.all(
            subsSnap.docs.map(async d => {
              const sub = d.data() as Subscription;
              if (sub?.targetType === 'user' && sub?.targetId && sub.targetId !== uid) {
                try {
                  const targetSnap = await getDoc(doc(db, 'users', sub.targetId));
                  const curCount = Number(targetSnap.data()?.followersCount || 0);
                  if (targetSnap.exists() && curCount > 0) {
                    await updateDoc(doc(db, 'users', sub.targetId), {
                      followersCount: curCount - 1,
                      updatedAt: serverTimestamp(),
                    }).catch(() => {});
                  }
                } catch {
                  // ignore
                }
              }
              await deleteDoc(d.ref).catch(() => {});
            })
          );
        } catch {
          // ignore
        }

        const deleteDirectChatWithSubcollections = async (chatId: string) => {
          const chatSubCols = ['messages', 'call_messages', 'members', 'typing'];
          await Promise.all(
            chatSubCols.map(async sub => {
              try {
                const subSnap = await getDocs(query(collection(db, 'chats', chatId, sub), limit(300)));
                await Promise.all(subSnap.docs.map(sd => deleteDoc(sd.ref).catch(() => {})));
              } catch {
                // ignore
              }
            })
          );
          await deleteDoc(doc(db, 'chats', chatId)).catch(() => {});
        };

        // B. Clean up chats & memberships
        const handledChatIds = new Set<string>();
        try {
          const memSnap = await getDocs(collection(db, 'users', uid, 'memberships'));
          for (const d of memSnap.docs) {
            const chatId = String((d.data() as { chatId?: string })?.chatId || d.id);
            handledChatIds.add(chatId);
            try {
              const chatSnap = await getDoc(doc(db, 'chats', chatId)).catch(() => null);
              if (chatSnap?.exists()) {
                const chatData = chatSnap.data() as any;
                if (
                  chatData?.type === 'direct' &&
                  (chatData?.ownerId === uid || chatData?.peerUserId === uid)
                ) {
                  await deleteDirectChatWithSubcollections(chatId);
                } else if (chatData?.ownerId === uid && Number(chatData?.membersCount || 1) <= 1) {
                  await deleteDirectChatWithSubcollections(chatId);
                } else if (chatData?.ownerId !== uid) {
                  await deleteDoc(doc(db, 'chats', chatId, 'members', uid)).catch(() => {});
                }
              }
            } catch {
              // ignore
            }
            await deleteDoc(d.ref).catch(() => {});
          }
        } catch {
          // ignore
        }

        try {
          const [ownedChatsSnap, peerChatsSnap] = await Promise.all([
            getDocs(query(collection(db, 'chats'), where('ownerId', '==', uid))).catch(() => null),
            getDocs(query(collection(db, 'chats'), where('peerUserId', '==', uid))).catch(() => null),
          ]);
          const directOrSoloChats = [...(ownedChatsSnap?.docs || []), ...(peerChatsSnap?.docs || [])];
          await Promise.all(
            directOrSoloChats.map(d => {
              if (handledChatIds.has(d.id)) return Promise.resolve();
              handledChatIds.add(d.id);
              const c = d.data() as any;
              if (c?.type === 'direct' || (c?.ownerId === uid && Number(c?.membersCount || 1) <= 1)) {
                return deleteDirectChatWithSubcollections(d.id);
              }
              return Promise.resolve();
            })
          );
        } catch {
          // ignore
        }

        // C. Delete remaining user subcollections under users/{uid}
        const userSubcollections = [
          'activeSessions',
          'subscriptions',
          'memberships',
          'wallpaper_configs',
          'custom_wallpapers',
          'custom_stickers',
          'profile_folders',
          'chat_folders',
          'recoveryRequests',
          'video_notifications',
          'liked_posts',
        ];
        for (const subName of userSubcollections) {
          try {
            const snap = await getDocs(collection(db, 'users', uid, subName));
            await Promise.all(snap.docs.map(d => deleteDoc(d.ref).catch(() => {})));
          } catch {
            // ignore if subcollection is empty or unverified
          }
        }

        // D. Delete blocks under users_private/{uid}/blocks
        try {
          const blocksSnap = await getDocs(collection(db, 'users_private', uid, 'blocks'));
          await Promise.all(blocksSnap.docs.map(d => deleteDoc(d.ref).catch(() => {})));
        } catch {
          // ignore
        }

        // E. Delete outgoing & incoming friend requests, chat join requests, and QR link sessions
        try {
          const [outSnap, inSnap, joinReqSnap, qrSnap] = await Promise.all([
            getDocs(query(collection(db, 'friend_requests'), where('fromUid', '==', uid))),
            getDocs(query(collection(db, 'friend_requests'), where('toUid', '==', uid))),
            getDocs(query(collection(db, 'chat_join_requests'), where('userId', '==', uid))).catch(() => null),
            getDocs(query(collection(db, 'qr_link_sessions'), where('ownerId', '==', uid))).catch(() => null),
          ]);
          await Promise.all(
            [
              ...outSnap.docs,
              ...inSnap.docs,
              ...(joinReqSnap?.docs || []),
              ...(qrSnap?.docs || []),
            ].map(d => deleteDoc(d.ref).catch(() => {}))
          );
        } catch {
          // ignore
        }

        // F. Delete user's own posts, videos, playlists, and music
        const authoredQueries = [
          query(collection(db, 'posts'), where('authorId', '==', uid)),
          query(collection(db, 'mender_videos'), where('authorId', '==', uid)),
          query(collection(db, 'video_playlists'), where('ownerId', '==', uid)),
          query(collection(db, 'mender_music_tracks'), where('uploaderId', '==', uid)),
          query(collection(db, 'mender_music_playlists'), where('ownerId', '==', uid)),
        ];
        await Promise.all(
          authoredQueries.map(async q => {
            try {
              const snap = await getDocs(q);
              await Promise.all(snap.docs.map(d => deleteDoc(d.ref).catch(() => {})));
            } catch {
              // ignore
            }
          })
        );

        // G. Delete users_private/{uid} and users/{uid} LAST so rules referencing users/{uid} pass above
        try {
          await deleteDoc(doc(db, 'users_private', uid));
        } catch {
          // ignore if doc doesn't exist
        }
        await deleteDoc(doc(db, 'users', uid));
      };

      // 4. Clean Firestore and delete Firebase Auth account
      if (isCloudAuthUser(uid) && auth.currentUser) {
        const currentUser = auth.currentUser;
        const isPasswordProvider = currentUser.providerData.some(p => p.providerId === 'password');
        const isGoogleProvider = currentUser.providerData.some(p => p.providerId === 'google.com');

        // Grab an ID token while currentUser is still signed in for server cleanup / fallback
        const idToken = await currentUser.getIdToken().catch(() => '');

        await cleanupFirestoreAccountData();

        const callServerDeleteAccount = async (deleteAuthUser = false): Promise<boolean> => {
          if (!idToken) return false;
          try {
            const resp = await fetch(resolveApiUrl('/api/auth/delete-account'), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${idToken}`,
              },
              body: JSON.stringify({ uid, deleteAuthUser }),
            });
            if (!resp.ok) return false;
            const json = (await resp.json().catch(() => ({}))) as { authDeletedOnServer?: boolean };
            return Boolean(json.authDeletedOnServer);
          } catch {
            return false;
          }
        };

        const authDeletedEarly = await callServerDeleteAccount(true);

        if (!authDeletedEarly) {
          try {
            await deleteUser(currentUser);
          } catch (err: any) {
            const code = String(err?.code || '');
            if (code === 'auth/user-not-found' || code === 'auth/user-token-expired') {
              // Already deleted
            } else if (code === 'auth/requires-recent-login') {
              if (isGoogleProvider) {
                await reauthenticateWithPopup(currentUser, googleProvider);
                await cleanupFirestoreAccountData();
                await deleteUser(currentUser);
              } else if (isPasswordProvider && currentUser.email) {
                if (!params?.password) {
                  throw new Error(
                    'Для безопасности введите ваш пароль от аккаунта, чтобы подтвердить удаление.'
                  );
                }
                const cred = EmailAuthProvider.credential(currentUser.email, params.password);
                await reauthenticateWithCredential(currentUser, cred);
                await cleanupFirestoreAccountData();
                await deleteUser(currentUser);
              } else {
                const deletedOnServer = await callServerDeleteAccount(true);
                if (!deletedOnServer) {
                  throw new Error(
                    'Сессия устарела. Пожалуйста, перезайдите в аккаунт и повторите удаление.'
                  );
                }
              }
            } else {
              throw new Error(err?.message || 'Не удалось удалить учётную запись Firebase.');
            }
          }
        }
      }

      // 5. Remove from local accounts registry, IndexedDB snapshots, and all localStorage/sessionStorage keys for this UID
      await purgeLocalAccountStorage(uid, savedEmail);

      // 6. Reset React state and sign out cleanly
      seenCloudPublicDocRef.current = null;
      setRelayLocalUid(null);
      setFirebaseUser(null);
      setProfile(null);
      setPrivateData(null);
      setBlocks([]);
      setSubscriptions([]);
      setConnections([]);
      setFriendRequests([]);
      setUserSessions([]);
      setIsPinVerified(false);
      try {
        await signOut(auth);
      } catch {
        // ignore
      }
    } finally {
      isDeletingAccountRef.current = false;
    }
  };

  const isEmailVerificationPending = Boolean(
    auth.currentUser &&
      firebaseUser?.uid === auth.currentUser.uid &&
      !auth.currentUser.emailVerified &&
      !(auth.currentUser.email || '').endsWith('@mender.app') &&
      auth.currentUser.providerData?.some(p => p.providerId === 'password')
  );
  const needsOnboarding = Boolean(firebaseUser && isAuthReady && (!profile || !privateData));
  const needsPinSetup = false;
  const isCloudSession = Boolean(!localMode && firebaseUser && isCloudAuthUser(firebaseUser.uid));
  const isRelayLocalSession = Boolean(
    !localMode && firebaseUser && !isCloudSession && relayLocalUid === firebaseUser.uid
  );

  const getSyncAuthHeader = useCallback(async (): Promise<Record<string, string>> => {
    if (isLocalModeEnabled()) return {};
    const uid = firebaseUser?.uid;
    if (!uid) return {};
    if (auth.currentUser && auth.currentUser.uid === uid) {
      try {
        const idToken = await auth.currentUser.getIdToken();
        if (idToken) return { Authorization: `Bearer ${idToken}` };
      } catch {
        // fallback below
      }
    }
    let tok = relaySyncToken;
    if (!tok) {
      try {
        tok = localStorage.getItem(`${RELAY_SYNC_TOKEN_PREFIX}${uid}`);
      } catch {
        tok = null;
      }
    }
    if (tok) {
      return { Authorization: `Bearer relay.${tok}` };
    }
    return {};
  }, [firebaseUser?.uid, relaySyncToken]);

  const requiresPinGate = Boolean(
    privateData?.pinHash && privateData?.twoFactorEnabled !== false
  );
  const effectiveIsPinVerified = !requiresPinGate || isPinVerified;

  useEffect(() => {
    const timer = setInterval(() => setMenderPlusTickMs(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const applyServerStatusToProfile = useCallback(
    (st: MenderPlusStatusPayload) => {
      setMenderPlusServerStatus(st);
      setProfile(prev =>
        prev && prev.uid === st.uid
          ? {
              ...prev,
              menderPlusStatus: st.status,
              menderPlusExpiresAtMs: st.expiresAtMs,
              menderPlusTrialUsed: st.trialUsed,
              menderPlusSource: st.source,
              menderPlusBadgeStyle: st.badgeStyle,
              menderPlusShowBadge: st.showBadge,
            }
          : prev
      );
      setPrivateData(prev =>
        prev && prev.uid === st.uid
          ? {
              ...prev,
              menderPlusTrialUsed: st.trialUsed,
              menderPlusExpiresAtMs: st.expiresAtMs,
              menderPlusSource: st.source,
            }
          : prev
      );
    },
    []
  );

  const refreshMenderPlusStatus = useCallback(async (): Promise<MenderPlusStatusPayload | null> => {
    if (!firebaseUser?.uid) return null;
    try {
      const headers = await getSyncAuthHeader();
      if (!headers.Authorization) return null;
      const res = await fetch(resolveApiUrl('/api/mender-plus/status'), {
        method: 'GET',
        headers,
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { status?: MenderPlusStatusPayload };
      if (data.status) {
        applyServerStatusToProfile(data.status);
        return data.status;
      }
      return null;
    } catch {
      return null;
    }
  }, [firebaseUser?.uid, getSyncAuthHeader, applyServerStatusToProfile]);

  useEffect(() => {
    if (!firebaseUser?.uid || !profile?.uid) {
      setMenderPlusServerStatus(null);
      return;
    }
    void refreshMenderPlusStatus();
  }, [firebaseUser?.uid, profile?.uid, refreshMenderPlusStatus]);

  const claimMenderPlusTrial = useCallback(
    async (trialDays: 90 | 180 | 365 = 90): Promise<MenderPlusStatusPayload> => {
      const headers = await getSyncAuthHeader();
      if (!headers.Authorization) {
        throw new Error('Требуется авторизация для активации пробного периода');
      }
      const res = await fetch(resolveApiUrl('/api/mender-plus/trial/claim'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({ trialDays }),
      });
      const data = (await res.json()) as { error?: string; status?: MenderPlusStatusPayload };
      if (!res.ok || !data.status) {
        throw new Error(data.error || 'Не удалось активировать пробный период');
      }
      applyServerStatusToProfile(data.status);
      return data.status;
    },
    [getSyncAuthHeader, applyServerStatusToProfile]
  );

  const updateMenderPlusBadge = useCallback(
    async (params: { badgeStyle?: MenderPlusBadgeStyle; showBadge?: boolean }) => {
      const headers = await getSyncAuthHeader();
      if (!headers.Authorization) {
        throw new Error('Требуется авторизация');
      }
      const res = await fetch(resolveApiUrl('/api/mender-plus/badge'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify(params),
      });
      const data = (await res.json()) as { error?: string; status?: MenderPlusStatusPayload };
      if (!res.ok || !data.status) {
        throw new Error(data.error || 'Не удалось обновить оформление звёздочки');
      }
      applyServerStatusToProfile(data.status);
    },
    [getSyncAuthHeader, applyServerStatusToProfile]
  );

  const menderPlus = useMemo(() => {
    const mergedPub: Partial<UserPublic> | null = profile
      ? {
          ...profile,
          ...(menderPlusServerStatus && menderPlusServerStatus.uid === profile.uid
            ? {
                menderPlusStatus: menderPlusServerStatus.status,
                menderPlusExpiresAtMs: menderPlusServerStatus.expiresAtMs,
                menderPlusTrialUsed: menderPlusServerStatus.trialUsed,
                menderPlusSource: menderPlusServerStatus.source,
                menderPlusBadgeStyle: menderPlusServerStatus.badgeStyle,
                menderPlusShowBadge: menderPlusServerStatus.showBadge,
              }
            : {}),
        }
      : null;
    return getMenderPlusState(mergedPub, privateData, menderPlusTickMs);
  }, [profile, privateData, menderPlusServerStatus, menderPlusTickMs]);

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        privateData,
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
        subscriptions,
        connections,
        friendRequests,
        incomingFriendRequests,
        incomingFollowers,
        outgoingFriendRequests,
        friendsUids,
        getFriendStatus,
        sendFriendRequest,
        acceptFriendRequest,
        subscribeBackAndBefriend,
        declineFriendRequest,
        cancelFriendRequest,
        removeFriend,
        fetchUserConnections,
        isAuthReady,
        isCloudSession,
        localMode,
        setLocalMode,
        pendingCloudSyncOffer,
        dismissCloudSyncOffer,
        isRelayLocalSession,
        relaySyncToken,
        getSyncAuthHeader,
        backendHealth,
        refreshBackendHealth,
        isEmailVerificationPending,
        resendVerificationEmail,
        refreshEmailVerification,
        isPinVerified: effectiveIsPinVerified,
        needsOnboarding,
        needsPinSetup,
        failedPinAttempts,
        maxPinAttempts: MAX_PIN_ATTEMPTS,
        pinLockoutSecondsLeft,
        authError,
        clearAuthError,
        loginWithEmailAccount,
        registerWithEmailAccount,
        loginWithQuickEmail,
        loginInstantDemo,
        loginWithGoogle,
        sendPhoneOtp,
        confirmPhoneOtp,
        completeOnboardingProfile,
        changeAccountPassword,
        newlyIssuedRecoveryCodes,
        dismissNewlyIssuedRecoveryCodes,
        regenerateRecoveryCodes,
        pendingRecoveryRequests,
        respondToRecoveryRequest,
        requestPasswordRecoveryChallenge,
        pollPasswordRecoveryStatus,
        verifyRecoveryCodeStep,
        resetForgottenPassword,
        setupOrChangePin,
        verifySessionPin,
        verifySecurityPinAction,
        resetPinWithReauth,
        toggleTwoFactorPin,
        toggleQr6CodeProtection,
        lockSessionWithPin,
        updatePublicProfile,
        updatePrivatePreferences,
        blockUser,
        unblockUser,
        isUserBlocked,
        toggleSubscription,
        isSubscribed,
        submitReport,
        userSessions,
        currentSessionId,
        terminateSession,
        terminateAllOtherSessions,
        createQrLoginSession,
        pollQrLoginStatus,
        verifyQrLoginCode,
        cancelQrLoginSession,
        inspectQrLinkPayload,
        confirmQrLinkPayload,
        cancelQrLinkByMobile,
        menderPlus,
        menderPlusServerStatus,
        refreshMenderPlusStatus,
        claimMenderPlusTrial,
        updateMenderPlusBadge,
        logout,
        deleteAccount,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
};
