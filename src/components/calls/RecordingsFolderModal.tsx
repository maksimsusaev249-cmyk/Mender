import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Disc,
  Download,
  Eye,
  EyeOff,
  FolderLock,
  KeyRound,
  Lock,
  Mic,
  Monitor,
  Pencil,
  Phone,
  Play,
  Search,
  Shield,
  ShieldCheck,
  Square,
  Trash2,
  Unlock,
  Video,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { saveBlobOnDesktopOrBrowser } from '../../utils/electron';
import {
  configureRecordingsLock,
  deleteRecording,
  finalizeRecording,
  formatRecordingBytes,
  formatRecordingDuration,
  getRecordingsLockConfig,
  getRecordingsLockLabel,
  listRecordings,
  RecordingMediaKind,
  RecordingsLockConfig,
  RecordingsLockMode,
  renameRecording,
  SavedRecording,
  upsertRecording,
  verifyRecordingsUnlock,
} from '../../utils/recordingsVault';

interface RecordingsFolderModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: 'list' | 'security';
  initialSearchQuery?: string;
  onOpenAccountPasswordSettings?: () => void;
}

export const RecordingsFolderModal: React.FC<RecordingsFolderModalProps> = ({
  open,
  onClose,
  initialTab = 'list',
  initialSearchQuery = '',
  onOpenAccountPasswordSettings,
}) => {
  const { profile, privateData } = useAuth();
  const uid = profile?.uid || '';

  const [lockConfig, setLockConfig] = useState<RecordingsLockConfig>(() =>
    getRecordingsLockConfig(uid)
  );
  const [unlocked, setUnlocked] = useState(false);
  const [activeTab, setActiveTab] = useState<'list' | 'security'>(initialTab);

  // Unlock gate state
  const [unlockInput, setUnlockInput] = useState('');
  const [showUnlockPwd, setShowUnlockPwd] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [cooldownLeftSec, setCooldownLeftSec] = useState(0);

  // Recordings list & playback state
  const [recordings, setRecordings] = useState<SavedRecording[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'call' | 'manual'>('all');
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [listNotice, setListNotice] = useState<string | null>(null);
  const objectUrlsRef = useRef<Map<string, string>>(new Map());

  // Built-in standalone recorder state
  const [isRecordingManual, setIsRecordingManual] = useState(false);
  const [manualRecordKind, setManualRecordKind] = useState<RecordingMediaKind>('audio');
  const [manualRecordSeconds, setManualRecordSeconds] = useState(0);
  const [recorderMenuOpen, setRecorderMenuOpen] = useState(false);
  const [recorderError, setRecorderError] = useState<string | null>(null);
  const manualRecorderRef = useRef<MediaRecorder | null>(null);
  const manualStreamRef = useRef<MediaStream | null>(null);
  const manualChunksRef = useRef<BlobPart[]>([]);
  const manualTimerRef = useRef<number | null>(null);
  const manualSecondsRef = useRef(0);
  const manualRecordIdRef = useRef<string | null>(null);
  const manualLastCheckpointAtRef = useRef(0);

  // Security settings state
  const [selectedLockMode, setSelectedLockMode] = useState<RecordingsLockMode>(lockConfig.mode);
  const [currentUnlockPwd, setCurrentUnlockPwd] = useState('');
  const [newSeparatePwd, setNewSeparatePwd] = useState('');
  const [confirmSeparatePwd, setConfirmSeparatePwd] = useState('');
  const [showSecurityPwds, setShowSecurityPwds] = useState(false);
  const [securityBusy, setSecurityBusy] = useState(false);
  const [securityError, setSecurityError] = useState<string | null>(null);
  const [securitySuccess, setSecuritySuccess] = useState<string | null>(null);

  const hasAccountPassword = Boolean(privateData?.passwordHash && privateData?.passwordSalt);

  const revokeAllObjectUrls = useCallback(() => {
    objectUrlsRef.current.forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    });
    objectUrlsRef.current.clear();
  }, []);

  const getPlaybackUrl = useCallback((rec: SavedRecording): string => {
    const existing = objectUrlsRef.current.get(rec.id);
    if (existing) return existing;
    const url = URL.createObjectURL(rec.blob);
    objectUrlsRef.current.set(rec.id, url);
    return url;
  }, []);

  const refreshLockState = useCallback(() => {
    const cfg = getRecordingsLockConfig(uid);
    setLockConfig(cfg);
    return cfg;
  }, [uid]);

  const loadList = useCallback(async () => {
    if (!uid) {
      setRecordings([]);
      return;
    }
    setLoadingList(true);
    try {
      const items = await listRecordings(uid);
      // Drop stale object URLs for deleted or updated blobs
      revokeAllObjectUrls();
      setRecordings(items);
    } catch {
      setRecordings([]);
    } finally {
      setLoadingList(false);
    }
  }, [uid, revokeAllObjectUrls]);

  const stopManualRecording = useCallback(async () => {
    if (manualTimerRef.current !== null) {
      window.clearInterval(manualTimerRef.current);
      manualTimerRef.current = null;
    }
    const recorder = manualRecorderRef.current;
    manualRecorderRef.current = null;

    if (recorder && recorder.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        const prevStop = recorder.onstop;
        recorder.onstop = (ev) => {
          if (typeof prevStop === 'function') prevStop.call(recorder, ev);
          resolve();
        };
        try {
          recorder.stop();
        } catch {
          resolve();
        }
      });
    }

    if (manualStreamRef.current) {
      manualStreamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      manualStreamRef.current = null;
    }
    setIsRecordingManual(false);
    setManualRecordSeconds(0);
  }, []);

  // Initialize state whenever modal opens
  useEffect(() => {
    if (!open) {
      setPlayingId(null);
      setRenamingId(null);
      setConfirmDeleteId(null);
      setRecorderMenuOpen(false);
      void stopManualRecording().then(() => revokeAllObjectUrls());
      return;
    }
    const cfg = refreshLockState();
    setUnlocked(cfg.mode === 'none');
    setActiveTab(initialTab);
    setSearchQuery(initialSearchQuery || '');
    setSelectedLockMode(cfg.mode);
    setUnlockInput('');
    setUnlockError(null);
    setCurrentUnlockPwd('');
    setNewSeparatePwd('');
    setConfirmSeparatePwd('');
    setSecurityError(null);
    setSecuritySuccess(null);
    setListNotice(null);
    setRecorderError(null);
  }, [open, initialTab, initialSearchQuery, refreshLockState, stopManualRecording, revokeAllObjectUrls]);

  // Load recordings once unlocked
  useEffect(() => {
    if (open && unlocked && uid) {
      void loadList();
    }
  }, [open, unlocked, uid, loadList]);

  // Listen to vault/lock events while open
  useEffect(() => {
    if (!open || !uid) return;
    const onRecordingsChanged = (e: Event) => {
      const detail = (e as CustomEvent<{ uid?: string }>).detail;
      if (!detail?.uid || detail.uid === uid) {
        if (unlocked) void loadList();
      }
    };
    const onLockChanged = () => {
      refreshLockState();
    };
    window.addEventListener('mender:recordings-changed', onRecordingsChanged);
    window.addEventListener('mender:recordings-lock-changed', onLockChanged);
    return () => {
      window.removeEventListener('mender:recordings-changed', onRecordingsChanged);
      window.removeEventListener('mender:recordings-lock-changed', onLockChanged);
    };
  }, [open, uid, unlocked, loadList, refreshLockState]);

  // Cooldown timer for failed attempts
  useEffect(() => {
    if (!open) return;
    const updateCooldown = () => {
      const left = Math.max(0, Math.ceil((lockConfig.lockoutUntilMs - Date.now()) / 1000));
      setCooldownLeftSec(left);
    };
    updateCooldown();
    if (lockConfig.lockoutUntilMs <= Date.now()) return;
    const timer = window.setInterval(updateCooldown, 500);
    return () => window.clearInterval(timer);
  }, [open, lockConfig.lockoutUntilMs]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      void stopManualRecording().then(() => revokeAllObjectUrls());
    };
  }, [stopManualRecording, revokeAllObjectUrls]);

  // Escape handler
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const startManualRecording = async (kind: RecordingMediaKind) => {
    if (!uid || isRecordingManual) return;
    setRecorderMenuOpen(false);
    setRecorderError(null);

    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices) {
      setRecorderError('Запись медиа не поддерживается вашим браузером.');
      return;
    }

    try {
      let stream: MediaStream;
      if (kind === 'audio') {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } else if (kind === 'video') {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      } else {
        const screenStream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true,
        });
        try {
          const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
          micStream.getAudioTracks().forEach((t) => screenStream.addTrack(t));
        } catch {
          // Microphone is optional when capturing screen
        }
        stream = screenStream;
      }

      manualStreamRef.current = stream;
      const hasVideo = stream.getVideoTracks().length > 0;
      const candidateMimes = hasVideo
        ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
        : ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
      const chosenMime =
        typeof MediaRecorder.isTypeSupported === 'function'
          ? candidateMimes.find((m) => MediaRecorder.isTypeSupported(m))
          : undefined;
      const fallbackMime = hasVideo ? 'video/webm' : 'audio/webm';
      const mimeType = chosenMime || fallbackMime;

      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);

      const now = Date.now();
      const recordId = `rec_${now}_${Math.random().toString(36).slice(2, 8)}`;
      const dateStr = new Date(now).toLocaleString('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
      const kindTitle =
        kind === 'screen'
          ? 'Запись экрана'
          : kind === 'video'
          ? 'Видеозапись'
          : 'Аудиозапись';

      manualRecordIdRef.current = recordId;
      setManualRecordKind(kind);
      manualChunksRef.current = [];
      manualSecondsRef.current = 0;
      manualLastCheckpointAtRef.current = now;
      manualRecorderRef.current = recorder;

      // Immediately persist started recording into the folder
      await upsertRecording({
        id: recordId,
        uid,
        title: `${kindTitle} · ${dateStr}`,
        source: 'manual',
        mediaKind: kind,
        mimeType: recorder.mimeType || mimeType,
        durationSeconds: 0,
        sizeBytes: 0,
        createdAtMs: now,
        updatedAtMs: now,
        status: 'recording',
        blob: new Blob([], { type: recorder.mimeType || mimeType }),
      });

      recorder.ondataavailable = (ev) => {
        if (!ev.data || ev.data.size === 0) return;
        manualChunksRef.current.push(ev.data);
        const curMs = Date.now();
        // Checkpoint chunks every ~3 seconds so nothing is lost if closed unexpectedly
        if (curMs - manualLastCheckpointAtRef.current >= 3000 && manualRecordIdRef.current) {
          manualLastCheckpointAtRef.current = curMs;
          const partialBlob = new Blob(manualChunksRef.current, {
            type: recorder.mimeType || mimeType,
          });
          void upsertRecording({
            id: manualRecordIdRef.current,
            uid,
            title: `${kindTitle} · ${dateStr}`,
            source: 'manual',
            mediaKind: kind,
            mimeType: recorder.mimeType || mimeType,
            durationSeconds: manualSecondsRef.current,
            sizeBytes: partialBlob.size,
            createdAtMs: now,
            updatedAtMs: curMs,
            status: 'recording',
            blob: partialBlob,
          });
        }
      };

      recorder.onstop = () => {
        const chunks = manualChunksRef.current;
        const targetId = manualRecordIdRef.current;
        const dur = manualSecondsRef.current;
        manualChunksRef.current = [];
        manualRecordIdRef.current = null;
        if (targetId && chunks.length > 0) {
          const finalBlob = new Blob(chunks, { type: recorder.mimeType || mimeType });
          void finalizeRecording(targetId, finalBlob, dur).then(() => {
            setListNotice(`Запись «${kindTitle}» сохранена в папку`);
            window.setTimeout(() => setListNotice(null), 3500);
          });
        }
      };

      stream.getVideoTracks().forEach((track) => {
        track.onended = () => {
          void stopManualRecording();
        };
      });

      recorder.start(1000);
      setManualRecordKind(kind);
      setIsRecordingManual(true);
      setManualRecordSeconds(0);
      manualTimerRef.current = window.setInterval(() => {
        manualSecondsRef.current += 1;
        setManualRecordSeconds(manualSecondsRef.current);
      }, 1000);
    } catch {
      setRecorderError('Не удалось начать запись. Проверьте доступ к микрофону/камере/экрану.');
      await stopManualRecording();
    }
  };

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uid || unlockBusy || cooldownLeftSec > 0) return;
    setUnlockBusy(true);
    setUnlockError(null);
    try {
      const res = await verifyRecordingsUnlock(uid, unlockInput, {
        passwordHash: privateData?.passwordHash,
        passwordSalt: privateData?.passwordSalt,
      });
      refreshLockState();
      if (res.ok) {
        setUnlocked(true);
        setUnlockInput('');
        setUnlockError(null);
      } else {
        setUnlockError(res.error || 'Неверный пароль.');
      }
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleSaveSecurity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uid || securityBusy) return;
    setSecurityError(null);
    setSecuritySuccess(null);

    if (selectedLockMode === 'separate') {
      if (newSeparatePwd.length < 4) {
        setSecurityError('Отдельный пароль должен содержать минимум 4 символа.');
        return;
      }
      if (newSeparatePwd !== confirmSeparatePwd) {
        setSecurityError('Отдельный пароль и подтверждение не совпадают.');
        return;
      }
    }

    setSecurityBusy(true);
    try {
      const res = await configureRecordingsLock({
        uid,
        nextMode: selectedLockMode,
        newSeparatePassword: newSeparatePwd,
        currentUnlockPassword: currentUnlockPwd,
        accountCredentials: {
          passwordHash: privateData?.passwordHash,
          passwordSalt: privateData?.passwordSalt,
        },
      });
      refreshLockState();
      if (!res.ok) {
        setSecurityError(res.error || 'Не удалось обновить защиту папки.');
        return;
      }
      setCurrentUnlockPwd('');
      setNewSeparatePwd('');
      setConfirmSeparatePwd('');
      setSecuritySuccess(
        selectedLockMode === 'none'
          ? 'Защита паролем снята. Папка открывается без пароля.'
          : selectedLockMode === 'account'
          ? 'Включена защита паролем от вашего аккаунта Mender.'
          : 'Отдельный пароль для «Папки записей» сохранён.'
      );
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleDownloadRecording = async (rec: SavedRecording) => {
    const ext = rec.mimeType?.includes('mp4') ? 'mp4' : 'webm';
    const safeTitle = (rec.title || 'recording')
      .replace(/[\\/:*?"<>|]+/g, '_')
      .slice(0, 60);
    await saveBlobOnDesktopOrBrowser(rec.blob, `${safeTitle}.${ext}`);
  };

  const filteredRecordings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return recordings.filter((r) => {
      if (sourceFilter !== 'all' && r.source !== sourceFilter) return false;
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        (r.peerName && r.peerName.toLowerCase().includes(q))
      );
    });
  }, [recordings, searchQuery, sourceFilter]);

  if (!open) return null;

  const modalContent = (
    <div
      className="fixed inset-0 z-[250] bg-black/55 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[92vh] bg-white border border-[#E1E3E6] rounded-2xl shadow-2xl flex flex-col overflow-hidden text-[#19191A]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#E1E3E6] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#0077FF]/10 text-[#0077FF] flex items-center justify-center shrink-0">
              {lockConfig.mode === 'none' ? (
                <Disc className="w-5 h-5" />
              ) : unlocked ? (
                <Unlock className="w-5 h-5" />
              ) : (
                <FolderLock className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base font-bold text-[#19191A] truncate">
                  Папка записей
                </h2>
                <span className="px-2 py-0.5 rounded-md bg-[#F3F5F8] border border-[#E1E3E6] text-[11px] font-semibold text-[#5C6672]">
                  {getRecordingsLockLabel(lockConfig.mode)}
                </span>
              </div>
              <p className="text-[11px] text-[#818C99] truncate">
                Начатые записи звонков и диктофона сохраняются автоматически
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {unlocked && (
              <>
                {lockConfig.mode !== 'none' && (
                  <button
                    type="button"
                    onClick={() => {
                      setUnlocked(false);
                      setUnlockInput('');
                      setUnlockError(null);
                      setPlayingId(null);
                    }}
                    className="px-2.5 py-1.5 rounded-xl bg-[#F3F5F8] hover:bg-[#EDEFEF] border border-[#E1E3E6] text-xs font-semibold text-[#19191A] flex items-center gap-1.5 cursor-pointer"
                    title="Заблокировать папку"
                  >
                    <Lock className="w-3.5 h-3.5 text-[#0077FF]" />
                    <span className="hidden sm:inline">Заблокировать</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setActiveTab((prev) => (prev === 'security' ? 'list' : 'security'))}
                  className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                    activeTab === 'security'
                      ? 'bg-[#0077FF] border-[#0077FF] text-white'
                      : 'bg-[#F3F5F8] hover:bg-[#EDEFEF] border-[#E1E3E6] text-[#19191A]'
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Пароль</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-[#F3F5F8] hover:bg-[#EDEFEF] flex items-center justify-center text-[#818C99] hover:text-[#19191A] cursor-pointer"
              aria-label="Закрыть папку записей"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        {!unlocked ? (
          /* LOCK GATE VIEW */
          <div className="p-6 sm:p-8 flex-1 overflow-y-auto flex items-center justify-center">
            <form
              onSubmit={handleUnlockSubmit}
              className="w-full max-w-md bg-[#F7F8FA] border border-[#E1E3E6] rounded-2xl p-5 sm:p-6 space-y-4"
            >
              <div className="flex flex-col items-center text-center gap-2">
                <div className="w-12 h-12 rounded-2xl bg-[#0077FF]/12 text-[#0077FF] flex items-center justify-center">
                  <FolderLock className="w-6 h-6" />
                </div>
                <h3 className="text-base font-bold text-[#19191A]">Папка записей защищена</h3>
                <p className="text-xs text-[#818C99] leading-relaxed">
                  {lockConfig.mode === 'account'
                    ? 'Выбран вариант 1: введите пароль от вашего аккаунта Mender, чтобы открыть сохранённые записи.'
                    : 'Выбран вариант 2: введите отдельный пароль папки записей.'}
                </p>
              </div>

              <div className="space-y-2">
                <div className="relative">
                  <input
                    type={showUnlockPwd ? 'text' : 'password'}
                    value={unlockInput}
                    onChange={(e) => setUnlockInput(e.target.value)}
                    placeholder={
                      lockConfig.mode === 'account'
                        ? 'Пароль от аккаунта'
                        : 'Отдельный пароль папки'
                    }
                    autoFocus
                    disabled={unlockBusy || cooldownLeftSec > 0}
                    className="v7-input pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowUnlockPwd((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#818C99] hover:text-[#19191A] cursor-pointer p-1"
                    tabIndex={-1}
                  >
                    {showUnlockPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {cooldownLeftSec > 0 && (
                  <div className="px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-500/35 text-xs text-amber-700 font-medium">
                    Ввод временно заблокирован. Повторите через {cooldownLeftSec} сек.
                  </div>
                )}

                {unlockError && (
                  <div className="px-3 py-2 rounded-xl bg-rose-50 border border-[#E64646]/30 text-xs text-[#E64646]">
                    {unlockError}
                  </div>
                )}

                {lockConfig.mode === 'account' && !hasAccountPassword && onOpenAccountPasswordSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenAccountPasswordSettings();
                    }}
                    className="w-full py-2 px-3 rounded-xl bg-[#F3F5F8] hover:bg-[#EDEFEF] border border-[#E1E3E6] text-xs font-semibold text-[#0077FF] cursor-pointer"
                  >
                    Перейти в «Настройки → Пароль и 2FA» для задания пароля
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={unlockBusy || !unlockInput || cooldownLeftSec > 0}
                className="w-full py-2.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                <Unlock className="w-4 h-4" />
                <span>{unlockBusy ? 'Проверка...' : 'Открыть папку записей'}</span>
              </button>
            </form>
          </div>
        ) : activeTab === 'security' ? (
          /* DUAL PASSWORD SETTINGS VIEW */
          <div className="p-4 sm:p-6 flex-1 overflow-y-auto space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-[#19191A]">
                  Защита «Папки записей» паролем
                </h3>
                <p className="text-xs text-[#818C99]">
                  Выберите удобный способ защиты: пароль от аккаунта или отдельный пароль только для записей
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('list')}
                className="px-3 py-1.5 rounded-xl bg-[#F3F5F8] hover:bg-[#EDEFEF] border border-[#E1E3E6] text-xs font-semibold text-[#19191A] cursor-pointer shrink-0"
              >
                К записям ({recordings.length})
              </button>
            </div>

            <form onSubmit={handleSaveSecurity} className="space-y-3">
              {/* Option 0: No password */}
              <label
                className={`block p-3.5 rounded-xl border cursor-pointer transition-colors ${
                  selectedLockMode === 'none'
                    ? 'bg-[#EBF3FF] border-[#0077FF]'
                    : 'bg-[#F7F8FA] border-[#E1E3E6] hover:bg-[#EDEFEF]'
                }`}
              >
                <div className="flex items-start gap-3">
                  <input
                    type="radio"
                    name="recLockMode"
                    checked={selectedLockMode === 'none'}
                    onChange={() => setSelectedLockMode('none')}
                    className="mt-1 accent-[#0077FF]"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <Unlock className="w-4 h-4 text-[#818C99]" />
                      <span className="text-sm font-bold text-[#19191A]">Без пароля</span>
                    </div>
                    <p className="text-xs text-[#818C99] mt-0.5">
                      Папка с записями открывается сразу без ввода пароля.
                    </p>
                  </div>
                </div>
              </label>

              {/* Option 1: Account password */}
              <label
                className={`block p-3.5 rounded-xl border cursor-pointer transition-colors ${
                  selectedLockMode === 'account'
                    ? 'bg-[#EBF3FF] border-[#0077FF]'
                    : 'bg-[#F7F8FA] border-[#E1E3E6] hover:bg-[#EDEFEF]'
                }`}
              >
                <div className="flex items-start gap-3">
                  <input
                    type="radio"
                    name="recLockMode"
                    checked={selectedLockMode === 'account'}
                    onChange={() => setSelectedLockMode('account')}
                    className="mt-1 accent-[#0077FF]"
                  />
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-[#0077FF]" />
                        <span className="text-sm font-bold text-[#19191A]">
                          Вариант 1: Пароль от аккаунта
                        </span>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                          hasAccountPassword
                            ? 'bg-emerald-500/15 text-emerald-700'
                            : 'bg-amber-500/15 text-amber-700'
                        }`}
                      >
                        {hasAccountPassword ? 'Пароль аккаунта задан' : 'Пароль аккаунта не задан'}
                      </span>
                    </div>
                    <p className="text-xs text-[#818C99]">
                      Для входа в папку используется ваш основной пароль от аккаунта Mender.
                    </p>
                    {!hasAccountPassword && onOpenAccountPasswordSettings && (
                      <button
                        type="button"
                        onClick={(ev) => {
                          ev.preventDefault();
                          onClose();
                          onOpenAccountPasswordSettings();
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-[#E1E3E6] hover:border-[#0077FF] text-xs font-semibold text-[#0077FF] cursor-pointer"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>Задать пароль аккаунта в настройках</span>
                      </button>
                    )}
                  </div>
                </div>
              </label>

              {/* Option 2: Separate password */}
              <div
                onClick={() => setSelectedLockMode('separate')}
                className={`p-3.5 rounded-xl border cursor-pointer transition-colors space-y-3 ${
                  selectedLockMode === 'separate'
                    ? 'bg-[#EBF3FF] border-[#0077FF]'
                    : 'bg-[#F7F8FA] border-[#E1E3E6] hover:bg-[#EDEFEF]'
                }`}
              >
                <div className="flex items-start gap-3">
                  <input
                    type="radio"
                    name="recLockMode"
                    checked={selectedLockMode === 'separate'}
                    onChange={() => setSelectedLockMode('separate')}
                    className="mt-1 accent-[#0077FF]"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <Shield className="w-4 h-4 text-[#0077FF]" />
                      <span className="text-sm font-bold text-[#19191A]">
                        Вариант 2: Отдельный пароль для папки
                      </span>
                    </div>
                    <p className="text-xs text-[#818C99] mt-0.5">
                      Установите собственный пароль только для папки записей (от 4 символов, хранится в хешированном виде PBKDF2).
                    </p>
                  </div>
                </div>

                {selectedLockMode === 'separate' && (
                  <div
                    className="pl-6 space-y-2.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="relative">
                      <input
                        type={showSecurityPwds ? 'text' : 'password'}
                        value={newSeparatePwd}
                        onChange={(e) => setNewSeparatePwd(e.target.value)}
                        placeholder="Новый отдельный пароль (от 4 символов)"
                        className="v7-input pr-10"
                      />
                      <button
                        type="button"
                        onClick={() => setShowSecurityPwds((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#818C99] hover:text-[#19191A] cursor-pointer p-1"
                        tabIndex={-1}
                      >
                        {showSecurityPwds ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    <input
                      type={showSecurityPwds ? 'text' : 'password'}
                      value={confirmSeparatePwd}
                      onChange={(e) => setConfirmSeparatePwd(e.target.value)}
                      placeholder="Повторите отдельный пароль"
                      className="v7-input"
                    />
                  </div>
                )}
              </div>

              {/* Require current folder password when changing existing protection */}
              {lockConfig.mode !== 'none' && (
                <div className="p-3.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-1.5">
                  <label className="block text-xs font-semibold text-[#19191A]">
                    Подтвердите текущий пароль папки *
                  </label>
                  <input
                    type={showSecurityPwds ? 'text' : 'password'}
                    value={currentUnlockPwd}
                    onChange={(e) => setCurrentUnlockPwd(e.target.value)}
                    placeholder={
                      lockConfig.mode === 'account'
                        ? 'Введите текущий пароль от аккаунта'
                        : 'Введите текущий отдельный пароль папки'
                    }
                    className="v7-input"
                  />
                </div>
              )}

              {securityError && (
                <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-[#E64646]/30 text-xs text-[#E64646]">
                  {securityError}
                </div>
              )}
              {securitySuccess && (
                <div className="px-3.5 py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-xs text-emerald-700 font-medium">
                  {securitySuccess}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="submit"
                  disabled={
                    securityBusy ||
                    (selectedLockMode === 'account' && !hasAccountPassword) ||
                    (lockConfig.mode !== 'none' && !currentUnlockPwd)
                  }
                  className="px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>{securityBusy ? 'Сохранение...' : 'Сохранить настройки защиты'}</span>
                </button>
              </div>
            </form>
          </div>
        ) : (
          /* RECORDINGS LIST VIEW */
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3.5">
            {/* Top Toolbar: Search + Quick Recorder */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#818C99] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Поиск записей по названию или собеседнику..."
                  className="v7-input pl-9"
                />
              </div>

              <div className="relative shrink-0">
                {isRecordingManual ? (
                  <button
                    type="button"
                    onClick={() => void stopManualRecording()}
                    className="w-full sm:w-auto px-3.5 py-2 rounded-xl bg-[#E64646] hover:bg-[#D33A3A] text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer tabular-nums"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>
                      Стоп ({formatRecordingDuration(manualRecordSeconds)})
                    </span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setRecorderMenuOpen((v) => !v)}
                      className="w-full sm:w-auto px-3.5 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Disc className="w-4 h-4" />
                      <span>Начать запись</span>
                    </button>

                    {recorderMenuOpen && (
                      <div className="absolute right-0 mt-1.5 w-56 rounded-xl bg-white border border-[#E1E3E6] shadow-xl p-1.5 z-20 space-y-1">
                        <button
                          type="button"
                          onClick={() => void startManualRecording('audio')}
                          className="w-full px-3 py-2 rounded-lg text-left text-xs font-semibold text-[#19191A] hover:bg-[#EDEFEF] flex items-center gap-2 cursor-pointer"
                        >
                          <Mic className="w-4 h-4 text-[#0077FF]" />
                          <span>Аудио с микрофона</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void startManualRecording('video')}
                          className="w-full px-3 py-2 rounded-lg text-left text-xs font-semibold text-[#19191A] hover:bg-[#EDEFEF] flex items-center gap-2 cursor-pointer"
                        >
                          <Video className="w-4 h-4 text-[#0077FF]" />
                          <span>Видео с камеры</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void startManualRecording('screen')}
                          className="w-full px-3 py-2 rounded-lg text-left text-xs font-semibold text-[#19191A] hover:bg-[#EDEFEF] flex items-center gap-2 cursor-pointer"
                        >
                          <Monitor className="w-4 h-4 text-[#0077FF]" />
                          <span>Запись экрана</span>
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Active Manual Recording Banner */}
            {isRecordingManual && (
              <div className="p-3 rounded-xl bg-rose-50 border border-[#E64646]/35 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#E64646] animate-pulse shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#19191A]">
                      Идёт{' '}
                      {manualRecordKind === 'screen'
                        ? 'запись экрана'
                        : manualRecordKind === 'video'
                        ? 'видеозапись'
                        : 'аудиозапись'}{' '}
                      · {formatRecordingDuration(manualRecordSeconds)}
                    </div>
                    <div className="text-[11px] text-[#818C99] truncate">
                      Запись автоматически сохраняется в «Папку записей» каждые несколько секунд
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void stopManualRecording()}
                  className="px-3 py-1.5 rounded-lg bg-[#E64646] hover:bg-[#D33A3A] text-white text-xs font-semibold shrink-0 cursor-pointer"
                >
                  Сохранить
                </button>
              </div>
            )}

            {/* Source Filter Bar */}
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="inline-flex p-1 rounded-xl bg-[#F3F5F8] border border-[#E1E3E6] gap-1">
                {(
                  [
                    { id: 'all', label: `Все (${recordings.length})` },
                    {
                      id: 'call',
                      label: `Звонки (${recordings.filter((r) => r.source === 'call').length})`,
                    },
                    {
                      id: 'manual',
                      label: `Диктофон (${recordings.filter((r) => r.source === 'manual').length})`,
                    },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSourceFilter(tab.id)}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                      sourceFilter === tab.id
                        ? 'bg-white text-[#19191A] shadow-xs'
                        : 'text-[#818C99] hover:text-[#19191A]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {lockConfig.mode === 'none' && (
                <button
                  type="button"
                  onClick={() => setActiveTab('security')}
                  className="text-xs font-semibold text-[#0077FF] hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Установить пароль на папку</span>
                </button>
              )}
            </div>

            {recorderError && (
              <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-[#E64646]/30 text-xs text-[#E64646]">
                {recorderError}
              </div>
            )}

            {listNotice && (
              <div className="px-3.5 py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-xs text-emerald-700 font-medium">
                {listNotice}
              </div>
            )}

            {/* Recordings List */}
            {loadingList ? (
              <div className="py-12 text-center text-xs text-[#818C99]">
                Загрузка сохранённых записей...
              </div>
            ) : filteredRecordings.length === 0 ? (
              <div className="py-12 px-4 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] text-center space-y-2">
                <Disc className="w-9 h-9 text-[#818C99] mx-auto opacity-70" />
                <div className="text-sm font-bold text-[#19191A]">
                  {recordings.length === 0
                    ? 'В папке записей пока пусто'
                    : 'Ничего не найдено по фильтру'}
                </div>
                <p className="text-xs text-[#818C99] max-w-sm mx-auto leading-relaxed">
                  Когда вы запустите «Запись звонка» во время разговора или нажмёте «Начать запись» выше, файл сразу начнёт сохраняться здесь.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredRecordings.map((rec) => {
                  const isPlaying = playingId === rec.id;
                  const isVideo =
                    rec.mediaKind === 'video' ||
                    rec.mediaKind === 'screen' ||
                    rec.mimeType?.startsWith('video/');
                  const playbackUrl = isPlaying ? getPlaybackUrl(rec) : '';

                  return (
                    <div
                      key={rec.id}
                      className="p-3.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <div className="w-9 h-9 rounded-xl bg-[#0077FF]/12 text-[#0077FF] flex items-center justify-center shrink-0 mt-0.5">
                            {rec.source === 'call' ? (
                              <Phone className="w-4 h-4" />
                            ) : rec.mediaKind === 'screen' ? (
                              <Monitor className="w-4 h-4" />
                            ) : rec.mediaKind === 'video' ? (
                              <Video className="w-4 h-4" />
                            ) : (
                              <Mic className="w-4 h-4" />
                            )}
                          </div>

                          <div className="min-w-0 flex-1">
                            {renamingId === rec.id ? (
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="text"
                                  value={renameValue}
                                  onChange={(e) => setRenameValue(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      void renameRecording(rec.id, renameValue).then(() => {
                                        setRenamingId(null);
                                        void loadList();
                                      });
                                    } else if (e.key === 'Escape') {
                                      setRenamingId(null);
                                    }
                                  }}
                                  autoFocus
                                  className="v7-input py-1 text-xs"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    void renameRecording(rec.id, renameValue).then(() => {
                                      setRenamingId(null);
                                      void loadList();
                                    })
                                  }
                                  className="p-1.5 rounded-lg bg-[#0077FF] text-white cursor-pointer shrink-0"
                                  title="Сохранить название"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-sm font-bold text-[#19191A] truncate max-w-full">
                                  {rec.title}
                                </span>
                                {rec.status === 'recording' && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-700 text-[10px] font-bold">
                                    Автосохранено
                                  </span>
                                )}
                              </div>
                            )}

                            <div className="flex items-center gap-2 text-[11px] text-[#818C99] mt-0.5 flex-wrap">
                              <span>{rec.source === 'call' ? 'Звонок' : 'Диктофон'}</span>
                              {rec.peerName && <span>· {rec.peerName}</span>}
                              <span>· {formatRecordingDuration(rec.durationSeconds)}</span>
                              <span>· {formatRecordingBytes(rec.sizeBytes)}</span>
                              <span>
                                ·{' '}
                                {new Date(rec.createdAtMs).toLocaleString('ru-RU', {
                                  day: '2-digit',
                                  month: 'short',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => setPlayingId((prev) => (prev === rec.id ? null : rec.id))}
                            disabled={!rec.blob || rec.blob.size === 0}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-40 ${
                              isPlaying
                                ? 'bg-[#0077FF] text-white'
                                : 'bg-white hover:bg-[#EDEFEF] border border-[#E1E3E6] text-[#19191A]'
                            }`}
                            title={isPlaying ? 'Свернуть плеер' : 'Воспроизвести'}
                          >
                            <Play className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">
                              {isPlaying ? 'Скрыть' : 'Открыть'}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setRenamingId(rec.id);
                              setRenameValue(rec.title);
                            }}
                            className="p-1.5 rounded-lg bg-white hover:bg-[#EDEFEF] border border-[#E1E3E6] text-[#818C99] hover:text-[#19191A] cursor-pointer"
                            title="Переименовать"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleDownloadRecording(rec)}
                            disabled={!rec.blob || rec.blob.size === 0}
                            className="p-1.5 rounded-lg bg-white hover:bg-[#EDEFEF] border border-[#E1E3E6] text-[#818C99] hover:text-[#0077FF] cursor-pointer disabled:opacity-40"
                            title="Скачать на устройство"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>

                          {confirmDeleteId === rec.id ? (
                            <button
                              type="button"
                              onClick={() => {
                                if (playingId === rec.id) setPlayingId(null);
                                void deleteRecording(rec.id, uid).then(() => {
                                  setConfirmDeleteId(null);
                                  void loadList();
                                });
                              }}
                              className="px-2 py-1.5 rounded-lg bg-[#E64646] text-white text-[11px] font-bold cursor-pointer"
                            >
                              Удалить
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(rec.id)}
                              className="p-1.5 rounded-lg bg-white hover:bg-[#FFEAEA] border border-[#E1E3E6] text-[#818C99] hover:text-[#E64646] cursor-pointer"
                              title="Удалить запись"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {isPlaying && playbackUrl && (
                        <div className="pt-1">
                          {isVideo ? (
                            <video
                              src={playbackUrl}
                              controls
                              autoPlay
                              playsInline
                              className="w-full max-h-72 rounded-xl bg-black"
                            />
                          ) : (
                            <audio src={playbackUrl} controls autoPlay className="w-full" />
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
