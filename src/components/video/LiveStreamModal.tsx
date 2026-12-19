import React, { useState, useEffect } from 'react';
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
} from 'lucide-react';
import { auth, db, formatFirestoreErrorForUser } from '../../firebase';
import { LiveStream, LiveStreamMode, VisibilityType } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { sanitizeId } from '../../utils/crypto';
import {
  generateStreamKey,
  isValidHlsUrl,
  isValidIngestUrl,
  parseExternalLiveUrl,
  probeHlsStream,
} from '../../utils/liveStream';
import { VIDEO_CATEGORIES } from './VideoUploadStudio';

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
  const hasCloudAuth = Boolean(
    isCloudSession && firebaseUser && auth.currentUser && auth.currentUser.uid === firebaseUser.uid
  );

  const [mode, setMode] = useState<LiveStreamMode>(existingStream?.mode || 'webrtc');
  const [title, setTitle] = useState(existingStream?.title || '');
  const [description, setDescription] = useState(existingStream?.description || '');
  const [category, setCategory] = useState(existingStream?.category || VIDEO_CATEGORIES[0]);
  const [visibility, setVisibility] = useState<VisibilityType>(
    existingStream?.visibility || 'public'
  );
  const [showAdvanced, setShowAdvanced] = useState(Boolean(existingStream));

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
    const streamId =
      existingStream?.streamId ||
      sanitizeId(`live_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);

    const streamDoc: LiveStream = {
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
        formatFirestoreErrorForUser(err, 'Не удалось сохранить настройки эфира. Попробуйте ещё раз.')
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[130] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fadeIn"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white border border-[#E1E3E6] rounded-t-2xl sm:rounded-2xl shadow-2xl max-h-[90vh] flex flex-col animate-sheetUp"
        onClick={e => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-[#E1E3E6] flex items-center justify-between">
          <h2 className="text-base font-bold text-[#19191A] flex items-center gap-2">
            <Radio className="w-4 h-4 text-[#E64646]" />
            <span>{existingStream ? 'Настройки эфира и OBS' : 'Новый эфир'}</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-[#F0F2F5] text-[#818C99] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3.5">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-500 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {!hasCloudAuth && (
            <div className="px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-600 dark:text-amber-300">
              Локальный режим: эфир откроется для проверки на этом устройстве. Для показа другим зрителям подключите облачный аккаунт.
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
              <div className="text-xs font-bold leading-tight">Камера / OBS</div>
              <div className="text-[10px] opacity-75">Сразу без сервера</div>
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
              <div className="text-xs font-bold leading-tight">OBS (.m3u8)</div>
              <div className="text-[10px] opacity-75">Свой RTMP/HLS</div>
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
              <div className="text-xs font-bold leading-tight">Ссылка</div>
              <div className="text-[10px] opacity-75">YouTube / VK / Twitch</div>
            </button>
          </div>

          <input
            type="text"
            autoFocus
            value={title}
            onChange={e => setTitle(e.target.value)}
            maxLength={140}
            placeholder="Название эфира *"
            className="v7-input text-sm"
          />

          {mode === 'webrtc' && (
            <div className="px-3 py-2.5 rounded-xl bg-[#0077FF]/10 border border-[#0077FF]/25 text-[11px] leading-relaxed text-[#19191A]">
              В <strong>OBS Studio</strong> нажмите <strong>«Запустить виртуальную камеру»</strong>, затем откройте эфир, выберите её (или обычную камеру / экран) и нажмите <strong>«Начать эфир»</strong>.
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
                    className="v7-input text-xs font-mono flex-1"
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
                  Ingest-сервер OBS (необязательно, rtmp:// / srt://)
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={ingestUrl}
                    onChange={e => setIngestUrl(e.target.value)}
                    placeholder="rtmp://stream.your-domain.com/live"
                    className="v7-input text-xs font-mono flex-1"
                  />
                  {ingestUrl && (
                    <button
                      type="button"
                      onClick={() => copyText(ingestUrl, 'ingest')}
                      className="px-2.5 rounded-xl bg-white border border-[#E1E3E6] text-[#19191A] cursor-pointer"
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
                    className="v7-input text-xs font-mono flex-1"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey(v => !v)}
                    className="px-2.5 rounded-xl bg-white border border-[#E1E3E6] text-[#656565] cursor-pointer"
                    title={showKey ? 'Скрыть' : 'Показать'}
                  >
                    {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => setStreamKey(generateStreamKey())}
                    className="px-2.5 rounded-xl bg-white border border-[#E1E3E6] text-[#656565] cursor-pointer"
                    title="Сгенерировать новый ключ"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => copyText(streamKey, 'key')}
                    className="px-2.5 rounded-xl bg-white border border-[#E1E3E6] text-[#19191A] cursor-pointer"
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

          {/* Collapsible extra settings to keep creating simple */}
          <div className="border border-[#E1E3E6] rounded-xl overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAdvanced(v => !v)}
              className="w-full px-3 py-2 bg-[#F7F8FA] text-xs font-semibold text-[#818C99] hover:text-[#19191A] flex items-center justify-between cursor-pointer"
            >
              <span>Дополнительно: {category} · {visibility === 'public' ? 'Открытый' : 'Приватный'}</span>
              {showAdvanced ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
            {showAdvanced && (
              <div className="p-3 space-y-2.5 border-t border-[#E1E3E6]">
                <div className="grid grid-cols-2 gap-2.5">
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

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E1E3E6]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-[#F0F2F5] text-xs font-semibold text-[#19191A] cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-[#E64646] hover:bg-[#D33636] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{existingStream ? 'Сохранить' : 'Создать эфир'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
