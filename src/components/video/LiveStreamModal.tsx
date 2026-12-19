import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  X,
  Radio,
  Camera,
  Server,
  Globe,
  Copy,
  Check,
  Eye,
  EyeOff,
  RefreshCw,
  Loader2,
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Shield,
  Star,
  MessageSquare,
  ExternalLink,
  ChevronRight,
} from 'lucide-react';
import { auth, db, formatFirestoreErrorForUser } from '../../firebase';
import { LiveChatMode, LiveStream, LiveStreamMode, VisibilityType } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { useChat } from '../../context/ChatContext';
import { sanitizeId } from '../../utils/crypto';
import {
  buildLiveChatOverlayUrl,
  generateStreamKey,
  isValidHlsUrl,
  isValidIngestUrl,
  parseExternalLiveUrl,
  probeHlsStream,
} from '../../utils/liveStream';
import { VIDEO_CATEGORIES } from './VideoUploadStudio';
import { LiveRolesModal, LiveRoleTab } from './LiveRolesModal';

interface LiveStreamModalProps {
  existingStream?: LiveStream | null;
  onClose: () => void;
  onSaved: (stream: LiveStream) => void;
}

export const LiveStreamModal: React.FC<LiveStreamModalProps> = ({
  existingStream,
  onClose,
  onSaved,
}) => {
  const { firebaseUser, profile, isCloudSession } = useAuth();
  const { usersDirectory } = useChat();
  const hasCloudAuth = Boolean(
    isCloudSession && firebaseUser && auth.currentUser && auth.currentUser.uid === firebaseUser.uid
  );

  const [draftStreamId] = useState(
    () =>
      existingStream?.streamId ||
      sanitizeId(`live_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`)
  );

  const [mode, setMode] = useState<LiveStreamMode>(existingStream?.mode || 'webrtc');
  const [title, setTitle] = useState(existingStream?.title || '');
  const [description, setDescription] = useState(existingStream?.description || '');
  const [category, setCategory] = useState(existingStream?.category || VIDEO_CATEGORIES[0]);
  const [visibility, setVisibility] = useState<VisibilityType>(
    existingStream?.visibility || 'public'
  );
  const [showAdvanced, setShowAdvanced] = useState(Boolean(existingStream));
  const [showChatSettings, setShowChatSettings] = useState(Boolean(existingStream));

  // Chat, output & roles settings
  const initialChatMode: LiveChatMode =
    existingStream?.chatMode || (existingStream?.chatEnabled === false ? 'off' : 'all');
  const [chatMode, setChatMode] = useState<LiveChatMode>(initialChatMode);
  const [chatSlowModeSec, setChatSlowModeSec] = useState<number>(
    existingStream?.chatSlowModeSec || 0
  );
  const [chatVisible, setChatVisible] = useState<boolean>(existingStream?.chatVisible !== false);
  const [chatOverlayOnVideo, setChatOverlayOnVideo] = useState<boolean>(
    Boolean(existingStream?.chatOverlayOnVideo)
  );
  const [moderatorIds, setModeratorIds] = useState<string[]>(
    existingStream?.moderatorIds || []
  );
  const [vipUserIds, setVipUserIds] = useState<string[]>(existingStream?.vipUserIds || []);
  const [rolesModalTab, setRolesModalTab] = useState<LiveRoleTab | null>(null);

  // HLS / OBS RTMP real fields (no fake server URLs)
  const [ingestUrl, setIngestUrl] = useState('');
  const [streamKey, setStreamKey] = useState(() => generateStreamKey());
  const [showKey, setShowKey] = useState(false);
  const [hlsUrl, setHlsUrl] = useState(existingStream?.hlsUrl || '');
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<{ ok: boolean; message: string } | null>(null);

  // External URL
  const [externalUrl, setExternalUrl] = useState(existingStream?.externalUrl || '');

  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const obsChatUrl = useMemo(
    () => buildLiveChatOverlayUrl(draftStreamId, { bg: 'transparent' }),
    [draftStreamId]
  );

  const userByUid = useMemo(() => {
    const map = new Map<string, { displayName: string; username: string }>();
    usersDirectory.forEach(u => map.set(u.uid, { displayName: u.displayName, username: u.username }));
    return map;
  }, [usersDirectory]);

  useEffect(() => {
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === 'Escape' && !rolesModalTab) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, rolesModalTab]);

  useEffect(() => {
    if (!existingStream || !firebaseUser?.uid) return;
    if (!hasCloudAuth) {
      try {
        const raw = localStorage.getItem(`mender_local_live_key_${existingStream.streamId}`);
        if (raw) {
          const parsed = JSON.parse(raw) as { ingestUrl?: string; streamKey?: string };
          if (parsed.ingestUrl) setIngestUrl(parsed.ingestUrl);
          if (parsed.streamKey) setStreamKey(parsed.streamKey);
        }
      } catch {
        // ignore storage errors
      }
      return;
    }

    getDoc(doc(db, 'users', firebaseUser.uid, 'private_live_keys', existingStream.streamId))
      .then(snap => {
        if (snap.exists()) {
          const data = snap.data() as { ingestUrl?: string; streamKey?: string };
          if (data.ingestUrl) setIngestUrl(data.ingestUrl);
          if (data.streamKey) setStreamKey(data.streamKey);
        }
      })
      .catch(() => {});
  }, [existingStream, firebaseUser?.uid, hasCloudAuth]);

  const copyText = (val: string, field: string) => {
    navigator.clipboard?.writeText(val).catch(() => {});
    setCopiedField(field);
    window.setTimeout(() => setCopiedField(null), 1600);
  };

  const handleProbeHls = async () => {
    setProbing(true);
    setProbeResult(null);
    const res = await probeHlsStream(hlsUrl);
    setProbeResult({ ok: res.ok, message: res.message });
    setProbing(false);
  };

  const toggleModerator = (uid: string) => {
    setModeratorIds(prev => (prev.includes(uid) ? prev.filter(id => id !== uid) : [...prev, uid].slice(0, 50)));
  };

  const toggleVip = (uid: string) => {
    setVipUserIds(prev => (prev.includes(uid) ? prev.filter(id => id !== uid) : [...prev, uid].slice(0, 100)));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !profile) {
      setErrorMsg('Войдите в аккаунт, чтобы создать эфир.');
      return;
    }
    const cleanTitle = title.trim().slice(0, 140);
    if (!cleanTitle) {
      setErrorMsg('Введите название эфира.');
      return;
    }

    let parsedExternal: ReturnType<typeof parseExternalLiveUrl> = null;
    if (mode === 'external') {
      parsedExternal = parseExternalLiveUrl(externalUrl);
      if (!parsedExternal) {
        setErrorMsg('Укажите корректную ссылку на прямой эфир YouTube Live, Twitch, Rutube или VK Видео Live.');
        return;
      }
    }

    if (mode === 'hls') {
      if (!isValidHlsUrl(hlsUrl)) {
        setErrorMsg(
          'Укажите реальную https:// ссылку на HLS-поток (.m3u8) с вашего медиасервера (или http://localhost для локального MediaMTX).'
        );
        return;
      }
      if (ingestUrl.trim() && !isValidIngestUrl(ingestUrl)) {
        setErrorMsg('Некорректный адрес ingest-сервера (поддерживаются rtmp://, rtmps://, srt://, http(s)://).');
        return;
      }
    }

    setSaving(true);
    setErrorMsg(null);
    const streamId = draftStreamId;
    const chatEnabled = chatMode !== 'off';

    const streamDoc: LiveStream = {
      ...(existingStream || {}),
      streamId,
      authorId: firebaseUser.uid,
      authorName: profile.displayName.slice(0, 80),
      authorUsername: profile.username.slice(0, 40),
      authorAvatar: profile.avatarUrl.slice(0, 2000),
      title: cleanTitle,
      description: description.trim().slice(0, 2000),
      category,
      mode,
      status: existingStream?.status || (mode === 'webrtc' ? 'scheduled' : 'live'),
      visibility,
      chatEnabled,
      chatMode,
      chatSlowModeSec,
      chatVisible,
      chatOverlayOnVideo,
      moderatorIds,
      vipUserIds,
      ...(mode === 'hls' ? { hlsUrl: hlsUrl.trim() } : {}),
      ...(mode === 'external' && parsedExternal
        ? { externalUrl: parsedExternal.originalUrl, externalPlatform: parsedExternal.platform }
        : {}),
      createdAt: existingStream?.createdAt || (hasCloudAuth ? serverTimestamp() : Date.now()),
      updatedAt: hasCloudAuth ? serverTimestamp() : Date.now(),
      ...(mode !== 'webrtc' && !existingStream ? { startedAtMs: Date.now() } : {}),
    };

    if (!hasCloudAuth) {
      if (mode === 'hls') {
        try {
          localStorage.setItem(
            `mender_local_live_key_${streamId}`,
            JSON.stringify({
              ingestUrl: ingestUrl.trim().slice(0, 300),
              streamKey: streamKey.trim().slice(0, 160),
            })
          );
        } catch {
          // ignore storage errors
        }
      }
      setSaving(false);
      onSaved(streamDoc);
      return;
    }

    try {
      await auth.currentUser?.getIdToken().catch(() => {});

      if (existingStream) {
        await updateDoc(doc(db, 'live_streams', streamId), {
          title: streamDoc.title,
          description: streamDoc.description,
          category: streamDoc.category,
          visibility: streamDoc.visibility,
          mode: streamDoc.mode,
          chatEnabled,
          chatMode,
          chatSlowModeSec,
          chatVisible,
          chatOverlayOnVideo,
          moderatorIds,
          vipUserIds,
          ...(mode === 'hls' ? { hlsUrl: hlsUrl.trim() } : {}),
          ...(mode === 'external' && parsedExternal
            ? { externalUrl: parsedExternal.originalUrl, externalPlatform: parsedExternal.platform }
            : {}),
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(doc(db, 'live_streams', streamId), streamDoc);
      }

      if (mode === 'hls') {
        await setDoc(doc(db, 'users', firebaseUser.uid, 'private_live_keys', streamId), {
          streamId,
          ownerId: firebaseUser.uid,
          ingestUrl: ingestUrl.trim().slice(0, 300),
          streamKey: streamKey.trim().slice(0, 160),
          updatedAt: serverTimestamp(),
        });
      }

      onSaved(streamDoc);
    } catch (err: any) {
      setErrorMsg(
        formatFirestoreErrorForUser(
          err,
          'Не удалось сохранить настройки эфира. Убедитесь, что у вас есть права владельца на создание эфиров.'
        )
      );
    } finally {
      setSaving(false);
    }
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-[220] bg-black/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fadeIn"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg bg-white border border-[#E1E3E6] rounded-t-2xl sm:rounded-2xl shadow-2xl max-h-[92dvh] flex flex-col animate-sheetUp overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="shrink-0 px-4 sm:px-5 py-3.5 border-b border-[#E1E3E6] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Radio className="w-4 h-4 text-[#E64646] shrink-0" />
            <h2 className="text-base font-bold text-[#19191A] truncate">
              {existingStream ? 'Настройки эфира' : 'Новый эфир'}
            </h2>
            {!hasCloudAuth && (
              <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-300 text-[10px] font-semibold shrink-0">
                Локально
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 -mr-1 rounded-lg hover:bg-[#F0F2F5] text-[#818C99] cursor-pointer shrink-0"
            aria-label="Закрыть"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-3.5">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-500 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Simple 3-source selector */}
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => setMode('webrtc')}
              className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all space-y-0.5 ${
                mode === 'webrtc'
                  ? 'bg-[#0077FF]/12 border-[#0077FF] text-[#0077FF]'
                  : 'bg-[#F7F8FA] border-[#E1E3E6] text-[#19191A]'
              }`}
            >
              <Camera className="w-4 h-4" />
              <div className="text-[11px] sm:text-xs font-bold leading-tight">Камера / OBS</div>
              <div className="text-[10px] opacity-75 leading-tight">Без сервера</div>
            </button>

            <button
              type="button"
              onClick={() => setMode('hls')}
              className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all space-y-0.5 ${
                mode === 'hls'
                  ? 'bg-[#0077FF]/12 border-[#0077FF] text-[#0077FF]'
                  : 'bg-[#F7F8FA] border-[#E1E3E6] text-[#19191A]'
              }`}
            >
              <Server className="w-4 h-4" />
              <div className="text-[11px] sm:text-xs font-bold leading-tight">Поток .m3u8</div>
              <div className="text-[10px] opacity-75 leading-tight">Свой OBS</div>
            </button>

            <button
              type="button"
              onClick={() => setMode('external')}
              className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all space-y-0.5 ${
                mode === 'external'
                  ? 'bg-[#0077FF]/12 border-[#0077FF] text-[#0077FF]'
                  : 'bg-[#F7F8FA] border-[#E1E3E6] text-[#19191A]'
              }`}
            >
              <Globe className="w-4 h-4" />
              <div className="text-[11px] sm:text-xs font-bold leading-tight">Ссылка</div>
              <div className="text-[10px] opacity-75 leading-tight">YT / VK / Twitch</div>
            </button>
          </div>

          <input
            type="text"
            value={title}
            onChange={e => setTitle(e.target.value)}
            maxLength={140}
            placeholder="Название эфира *"
            className="v7-input text-sm"
          />

          {mode === 'webrtc' && (
            <div className="px-3 py-2 rounded-xl bg-[#0077FF]/10 border border-[#0077FF]/25 text-[11px] leading-relaxed text-[#19191A]">
              Подойдёт камера телефона, веб-камера или <strong>OBS Virtual Camera</strong>. Выбрать камеру можно сразу на следующем экране.
            </div>
          )}

          {mode === 'hls' && (
            <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-2.5">
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-[#19191A]">
                  Ссылка на поток HLS (.m3u8) *
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="url"
                    value={hlsUrl}
                    onChange={e => {
                      setHlsUrl(e.target.value);
                      setProbeResult(null);
                    }}
                    placeholder="https://your-server.com/live/stream.m3u8"
                    className="v7-input text-xs font-mono flex-1 min-w-0"
                  />
                  <button
                    type="button"
                    disabled={probing || !hlsUrl.trim()}
                    onClick={() => void handleProbeHls()}
                    className="px-3 rounded-xl bg-[#0077FF]/12 hover:bg-[#0077FF]/20 disabled:opacity-50 text-[#0077FF] text-[11px] font-bold shrink-0 cursor-pointer flex items-center gap-1"
                  >
                    {probing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                    <span>Проверить</span>
                  </button>
                </div>
                {probeResult && (
                  <div
                    className={`p-2 rounded-lg text-[11px] flex items-start gap-1.5 ${
                      probeResult.ok
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 border border-emerald-500/25'
                        : 'bg-amber-500/10 text-amber-600 dark:text-amber-300 border border-amber-500/25'
                    }`}
                  >
                    {probeResult.ok ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    )}
                    <span>{probeResult.message}</span>
                  </div>
                )}
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold text-[#19191A]">
                  Ingest-сервер OBS (необязательно)
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={ingestUrl}
                    onChange={e => setIngestUrl(e.target.value)}
                    placeholder="rtmp://stream.your-domain.com/live"
                    className="v7-input text-xs font-mono flex-1 min-w-0"
                  />
                  {ingestUrl && (
                    <button
                      type="button"
                      onClick={() => copyText(ingestUrl, 'ingest')}
                      className="px-2.5 rounded-xl bg-white border border-[#E1E3E6] text-[#19191A] cursor-pointer shrink-0"
                      title="Скопировать"
                    >
                      {copiedField === 'ingest' ? <Check className="w-4 h-4 text-[#16A34A]" /> : <Copy className="w-4 h-4" />}
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold text-[#19191A]">
                  Ключ трансляции (только для вас)
                </label>
                <div className="flex gap-1.5">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={streamKey}
                    onChange={e => setStreamKey(e.target.value)}
                    className="v7-input text-xs font-mono flex-1 min-w-0"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey(v => !v)}
                    className="px-2.5 rounded-xl bg-white border border-[#E1E3E6] text-[#656565] cursor-pointer shrink-0"
                    title={showKey ? 'Скрыть' : 'Показать'}
                  >
                    {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => setStreamKey(generateStreamKey())}
                    className="px-2.5 rounded-xl bg-white border border-[#E1E3E6] text-[#656565] cursor-pointer shrink-0"
                    title="Сгенерировать новый ключ"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => copyText(streamKey, 'key')}
                    className="px-2.5 rounded-xl bg-white border border-[#E1E3E6] text-[#19191A] cursor-pointer shrink-0"
                    title="Скопировать ключ"
                  >
                    {copiedField === 'key' ? <Check className="w-4 h-4 text-[#16A34A]" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>
          )}

          {mode === 'external' && (
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold text-[#19191A]">
                Ссылка на эфир (YouTube Live, Twitch, Rutube, VK Видео Live)
              </label>
              <input
                type="url"
                value={externalUrl}
                onChange={e => setExternalUrl(e.target.value)}
                placeholder="https://www.youtube.com/watch?v=... или https://www.twitch.tv/..."
                className="v7-input text-xs"
              />
            </div>
          )}

          {/* Collapsible Chat, Output & Roles (Модераторы + VIP) Settings */}
          <div className="border border-[#E1E3E6] rounded-xl overflow-hidden">
            <button
              type="button"
              onClick={() => setShowChatSettings(v => !v)}
              className="w-full px-3 py-2.5 bg-[#F7F8FA] text-xs font-semibold text-[#19191A] flex items-center justify-between gap-2 cursor-pointer"
            >
              <span className="flex items-center gap-1.5 truncate">
                <MessageSquare className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />
                <span className="truncate">
                  Чат, вывод (OBS), Модераторы ({moderatorIds.length}) и VIP ({vipUserIds.length})
                </span>
              </span>
              {showChatSettings ? <ChevronUp className="w-4 h-4 shrink-0" /> : <ChevronDown className="w-4 h-4 shrink-0" />}
            </button>

            {showChatSettings && (
              <div className="p-3 space-y-3 border-t border-[#E1E3E6] text-xs">
                {/* Chat Mode */}
                <div className="space-y-1">
                  <div className="text-[11px] font-semibold text-[#818C99]">Кто может писать в чат</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        ['all', 'Все'],
                        ['vip_only', 'VIP и Мод'],
                        ['off', 'Отключён'],
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setChatMode(val)}
                        className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold cursor-pointer ${
                          chatMode === val
                            ? 'bg-[#0077FF] text-white'
                            : 'bg-[#F7F8FA] border border-[#E1E3E6] text-[#19191A]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Slow mode */}
                <div className="space-y-1">
                  <div className="text-[11px] font-semibold text-[#818C99]">Медленный режим (VIP не ограничивает)</div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[0, 5, 15, 30].map(sec => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => setChatSlowModeSec(sec)}
                        className={`py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                          chatSlowModeSec === sec
                            ? 'bg-[#0077FF] text-white'
                            : 'bg-[#F7F8FA] border border-[#E1E3E6] text-[#19191A]'
                        }`}
                      >
                        {sec === 0 ? 'Выкл' : `${sec} с`}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Output toggles & OBS link */}
                <div className="space-y-2 pt-2 border-t border-[#E1E3E6]">
                  <div className="text-[11px] font-semibold text-[#818C99]">Вывод чата</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setChatVisible(v => !v)}
                      className={`px-2.5 py-2 rounded-lg border text-left text-[11px] font-semibold cursor-pointer flex items-center justify-between ${
                        chatVisible
                          ? 'bg-[#0077FF]/10 border-[#0077FF]/35 text-[#0077FF]'
                          : 'bg-[#F7F8FA] border-[#E1E3E6] text-[#818C99]'
                      }`}
                    >
                      <span>Панель чата</span>
                      <span>{chatVisible ? 'Показана' : 'Скрыта'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setChatOverlayOnVideo(v => !v)}
                      className={`px-2.5 py-2 rounded-lg border text-left text-[11px] font-semibold cursor-pointer flex items-center justify-between ${
                        chatOverlayOnVideo
                          ? 'bg-[#0077FF]/10 border-[#0077FF]/35 text-[#0077FF]'
                          : 'bg-[#F7F8FA] border-[#E1E3E6] text-[#818C99]'
                      }`}
                    >
                      <span>Чат поверх видео</span>
                      <span>{chatOverlayOnVideo ? 'Вкл' : 'Выкл'}</span>
                    </button>
                  </div>

                  <div className="p-2.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-1.5">
                    <div className="text-[11px] font-bold text-[#19191A]">
                      Ссылка вывода чата для OBS (Источник «Браузер»)
                    </div>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        readOnly
                        value={obsChatUrl}
                        className="v7-input text-[11px] font-mono flex-1 min-w-0"
                      />
                      <button
                        type="button"
                        onClick={() => copyText(obsChatUrl, 'obsChat')}
                        className="px-2.5 rounded-xl bg-white border border-[#E1E3E6] text-[#19191A] cursor-pointer shrink-0"
                        title="Скопировать ссылку"
                      >
                        {copiedField === 'obsChat' ? <Check className="w-4 h-4 text-[#16A34A]" /> : <Copy className="w-4 h-4" />}
                      </button>
                      <a
                        href={obsChatUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 rounded-xl bg-[#0077FF] text-white inline-flex items-center justify-center shrink-0"
                        title="Открыть виджет чата в новой вкладке"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </div>
                </div>

                {/* Moderators & VIP Buttons (opens new window with subscribers list) */}
                <div className="space-y-2 pt-2 border-t border-[#E1E3E6]">
                  <div className="text-[11px] font-semibold text-[#818C99]">
                    Модераторы и VIP (подписчики)
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setRolesModalTab('mods')}
                      className="px-3 py-2.5 rounded-xl bg-[#F7F8FA] hover:bg-[#F0F2F5] border border-[#E1E3E6] flex items-center justify-between gap-2 cursor-pointer transition-colors"
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        <Shield className="w-4 h-4 text-emerald-500 shrink-0" />
                        <span className="text-xs font-bold text-[#19191A] truncate">
                          Модеры ({moderatorIds.length})
                        </span>
                      </span>
                      <ChevronRight className="w-4 h-4 text-[#818C99] shrink-0" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setRolesModalTab('vip')}
                      className="px-3 py-2.5 rounded-xl bg-[#F7F8FA] hover:bg-[#F0F2F5] border border-[#E1E3E6] flex items-center justify-between gap-2 cursor-pointer transition-colors"
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        <Star className="w-4 h-4 text-amber-500 fill-current shrink-0" />
                        <span className="text-xs font-bold text-[#19191A] truncate">
                          VIP ({vipUserIds.length})
                        </span>
                      </span>
                      <ChevronRight className="w-4 h-4 text-[#818C99] shrink-0" />
                    </button>
                  </div>

                  <p className="text-[11px] text-[#818C99]">
                    Нажмите «Модеры» или «VIP», чтобы открыть окно со списком ваших подписчиков.
                  </p>

                  {(moderatorIds.length > 0 || vipUserIds.length > 0) && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {moderatorIds.map(uid => (
                        <button
                          key={`mod_${uid}`}
                          type="button"
                          onClick={() => toggleModerator(uid)}
                          className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Shield className="w-2.5 h-2.5" />
                          <span>{userByUid.get(uid)?.displayName || uid.slice(0, 8)}</span>
                          <X className="w-2.5 h-2.5" />
                        </button>
                      ))}
                      {vipUserIds.map(uid => (
                        <button
                          key={`vip_${uid}`}
                          type="button"
                          onClick={() => toggleVip(uid)}
                          className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Star className="w-2.5 h-2.5 fill-current" />
                          <span>{userByUid.get(uid)?.displayName || uid.slice(0, 8)}</span>
                          <X className="w-2.5 h-2.5" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Collapsible extra settings */}
          <div className="border border-[#E1E3E6] rounded-xl overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAdvanced(v => !v)}
              className="w-full px-3 py-2.5 bg-[#F7F8FA] text-xs font-semibold text-[#818C99] hover:text-[#19191A] flex items-center justify-between gap-2 cursor-pointer"
            >
              <span className="truncate">
                Дополнительно: {category} · {visibility === 'public' ? 'Открытый' : 'Приватный'}
              </span>
              {showAdvanced ? <ChevronUp className="w-4 h-4 shrink-0" /> : <ChevronDown className="w-4 h-4 shrink-0" />}
            </button>
            {showAdvanced && (
              <div className="p-3 space-y-2.5 border-t border-[#E1E3E6]">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <select
                    value={category}
                    onChange={e => setCategory(e.target.value)}
                    className="v7-input text-xs"
                  >
                    {VIDEO_CATEGORIES.map(c => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <select
                    value={visibility}
                    onChange={e => setVisibility(e.target.value as VisibilityType)}
                    className="v7-input text-xs"
                  >
                    <option value="public">Открытый (видят все)</option>
                    <option value="private">Приватный (только я)</option>
                  </select>
                </div>
                <textarea
                  rows={2}
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  maxLength={2000}
                  placeholder="Описание трансляции (необязательно)"
                  className="v7-input text-xs resize-none"
                />
              </div>
            )}
          </div>
        </div>

        {/* Sticky Footer — always visible above mobile bottom nav */}
        <div className="shrink-0 px-4 sm:px-5 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] border-t border-[#E1E3E6] bg-white flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 rounded-xl bg-[#F0F2F5] text-xs font-semibold text-[#19191A] cursor-pointer text-center"
          >
            Отмена
          </button>
          <button
            type="submit"
            disabled={saving}
            className="flex-[2] sm:flex-initial sm:ml-auto px-5 py-2.5 sm:py-2 rounded-xl bg-[#E64646] hover:bg-[#D33636] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{existingStream ? 'Сохранить' : 'Создать эфир'}</span>
          </button>
        </div>
      </form>
    </div>
  );

  const rolesModal = rolesModalTab ? (
    <LiveRolesModal
      initialTab={rolesModalTab}
      moderatorIds={moderatorIds}
      vipUserIds={vipUserIds}
      onToggleModerator={toggleModerator}
      onToggleVip={toggleVip}
      onClose={() => setRolesModalTab(null)}
    />
  ) : null;

  return typeof document !== 'undefined' ? (
    <>
      {createPortal(modalContent, document.body)}
      {rolesModal}
    </>
  ) : (
    <>
      {modalContent}
      {rolesModal}
    </>
  );
};
