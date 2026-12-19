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
} from 'lucide-react';
import { db } from '../../firebase';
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
  const { firebaseUser, profile } = useAuth();

  const [mode, setMode] = useState<LiveStreamMode>(existingStream?.mode || 'webrtc');
  const [title, setTitle] = useState(existingStream?.title || '');
  const [description, setDescription] = useState(existingStream?.description || '');
  const [category, setCategory] = useState(existingStream?.category || VIDEO_CATEGORIES[0]);
  const [visibility, setVisibility] = useState<VisibilityType>(
    existingStream?.visibility || 'public'
  );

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
    getDoc(doc(db, 'users', firebaseUser.uid, 'private_live_keys', existingStream.streamId))
      .then(snap => {
        if (snap.exists()) {
          const data = snap.data() as { ingestUrl?: string; streamKey?: string };
          if (data.ingestUrl) setIngestUrl(data.ingestUrl);
          if (data.streamKey) setStreamKey(data.streamKey);
        }
      })
      .catch(() => {});
  }, [existingStream, firebaseUser?.uid]);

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
      setErrorMsg('Войдите в облачный аккаунт, чтобы создать эфир.');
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
    const streamId = existingStream?.streamId || sanitizeId(`live_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);

    try {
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
        createdAt: existingStream?.createdAt || serverTimestamp(),
        updatedAt: serverTimestamp(),
        ...(mode !== 'webrtc' && !existingStream ? { startedAtMs: Date.now() } : {}),
      };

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
      setErrorMsg(err?.message || 'Не удалось сохранить настройки эфира.');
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
        className="w-full max-w-xl bg-white border border-[#E1E3E6] rounded-t-2xl sm:rounded-2xl shadow-2xl max-h-[90vh] flex flex-col animate-sheetUp"
        onClick={e => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#E1E3E6] flex items-center justify-between">
          <h2 className="text-base font-bold text-[#19191A] flex items-center gap-2">
            <Radio className="w-4 h-4 text-[#E64646]" />
            <span>{existingStream ? 'Настройки эфира и OBS' : 'Создать прямой эфир'}</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-[#F0F2F5] text-[#818C99] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Mode selector */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-[#19191A]">Способ подключения эфира</label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setMode('webrtc')}
                className={`p-3 rounded-xl border text-left cursor-pointer transition-all space-y-1 ${
                  mode === 'webrtc'
                    ? 'bg-[#EBF3FF] border-[#0077FF] text-[#0077FF]'
                    : 'bg-[#F7F8FA] border-[#E1E3E6] text-[#19191A]'
                }`}
              >
                <Camera className="w-4 h-4" />
                <div className="text-xs font-bold">OBS Virtual Cam</div>
                <div className="text-[10px] opacity-80">Прямой WebRTC без сервера</div>
              </button>

              <button
                type="button"
                onClick={() => setMode('hls')}
                className={`p-3 rounded-xl border text-left cursor-pointer transition-all space-y-1 ${
                  mode === 'hls'
                    ? 'bg-[#EBF3FF] border-[#0077FF] text-[#0077FF]'
                    : 'bg-[#F7F8FA] border-[#E1E3E6] text-[#19191A]'
                }`}
              >
                <Server className="w-4 h-4" />
                <div className="text-xs font-bold">OBS → RTMP/HLS</div>
                <div className="text-[10px] opacity-80">Свой сервер / .m3u8</div>
              </button>

              <button
                type="button"
                onClick={() => setMode('external')}
                className={`p-3 rounded-xl border text-left cursor-pointer transition-all space-y-1 ${
                  mode === 'external'
                    ? 'bg-[#EBF3FF] border-[#0077FF] text-[#0077FF]'
                    : 'bg-[#F7F8FA] border-[#E1E3E6] text-[#19191A]'
                }`}
              >
                <Globe className="w-4 h-4" />
                <div className="text-xs font-bold">Внешний эфир</div>
                <div className="text-[10px] opacity-80">YouTube / Twitch / VK</div>
              </button>
            </div>
          </div>

          <div className="space-y-2.5">
            <input
              type="text"
              value={title}
              onChange={e => setTitle(e.target.value)}
              maxLength={140}
              placeholder="Название эфира *"
              className="v7-input text-xs"
            />
            <textarea
              rows={2}
              value={description}
              onChange={e => setDescription(e.target.value)}
              maxLength={2000}
              placeholder="Описание трансляции (необязательно)"
              className="v7-input text-xs resize-none"
            />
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
          </div>

          {/* Mode-specific honest setup */}
          {mode === 'webrtc' && (
            <div className="p-3.5 rounded-xl bg-[#F0F6FF] border border-[#0077FF]/25 space-y-1.5 text-xs text-[#2C3E50]">
              <div className="font-bold text-[#0077FF]">Как подключить OBS прямо сейчас:</div>
              <ol className="list-decimal list-inside space-y-1 text-[11px] leading-relaxed">
                <li>Откройте <strong>OBS Studio</strong> и настройте сцену.</li>
                <li>Нажмите справа <strong>«Запустить виртуальную камеру»</strong>.</li>
                <li>После создания эфира выберите устройство <em>OBS Virtual Camera</em> и нажмите <strong>«Начать эфир»</strong>.</li>
              </ol>
              <p className="text-[11px] text-[#626D7A]">
                Трансляция идёт напрямую по WebRTC без стороннего RTMP-сервера.
              </p>
            </div>
          )}

          {mode === 'hls' && (
            <div className="p-3.5 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-3">
              <div className="text-[11px] text-[#626D7A] leading-relaxed">
                <strong>Честно:</strong> у браузерного хостинга нет встроенного RTMP-приёмника (порт 1935). Подключите ваш реальный медиасервер (например, <strong>MediaMTX</strong>, <strong>Nginx-RTMP</strong>, <strong>Cloudflare Stream</strong> или <strong>Mux</strong>), вставьте данные ниже — плеер Mender проиграет настоящий поток <code>.m3u8</code> через <code>hls.js</code>.
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold text-[#19191A]">
                  Ingest-сервер для OBS (rtmp:// / srt://)
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={ingestUrl}
                    onChange={e => setIngestUrl(e.target.value)}
                    placeholder="Например: rtmp://stream.your-domain.com/live"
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
                  Ключ трансляции (хранится только у вас)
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

              <div className="space-y-1.5">
                <label className="text-[11px] font-bold text-[#19191A]">
                  Публичная ссылка воспроизведения HLS (.m3u8) *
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
                    className="px-3 rounded-xl bg-[#EBF3FF] hover:bg-[#DCEBFF] disabled:opacity-50 text-[#0077FF] text-[11px] font-bold shrink-0 cursor-pointer flex items-center gap-1"
                  >
                    {probing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                    <span>Проверить</span>
                  </button>
                </div>
                {probeResult && (
                  <div
                    className={`p-2 rounded-lg text-[11px] flex items-start gap-1.5 ${
                      probeResult.ok
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border border-amber-200'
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
            </div>
          )}

          {mode === 'external' && (
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold text-[#19191A]">
                Ссылка на реальный прямой эфир (YouTube Live, Twitch, Rutube, VK Видео Live)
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
