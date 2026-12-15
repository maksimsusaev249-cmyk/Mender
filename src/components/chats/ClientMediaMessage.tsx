import React, { useEffect, useRef, useState } from 'react';
import { Download, FileText, Pause, Play } from 'lucide-react';
import { CommunityClientMessage } from '../../types';
import { OfflineMediaImage, OfflineMediaVideo } from '../common/OfflineMedia';
import { resolvePlayableMediaUrl } from '../../utils/media';
import { renderRichText } from '../../utils/richText';
import { saveBlobOnDesktopOrBrowser } from '../../utils/electron';

interface ClientMediaMessageProps {
  message: CommunityClientMessage;
  isMine: boolean;
  onOpenLightbox?: (urls: string[], index: number) => void;
}

const formatFileSize = (bytes?: number): string => {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
};

export const ClientMediaMessage: React.FC<ClientMediaMessageProps> = ({
  message,
  isMine,
  onOpenLightbox,
}) => {
  const [playingVoice, setPlayingVoice] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  const msgType = message.type || 'text';
  const hasAlbum = Array.isArray(message.mediaItems) && message.mediaItems.length > 0;

  const isGif =
    Boolean(message.mediaName?.toLowerCase().endsWith('.gif')) ||
    Boolean(message.mediaUrl?.startsWith('data:image/gif')) ||
    Boolean(message.mediaUrl?.startsWith('data:image/svg+xml'));

  const handleToggleVoice = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!message.mediaUrl) return;
    if (playingVoice && audioRef.current) {
      audioRef.current.pause();
      setPlayingVoice(false);
      return;
    }
    const resolved = await resolvePlayableMediaUrl(message.mediaUrl, message.messageId);
    if (!resolved) return;
    const audio = new Audio(resolved);
    audioRef.current = audio;
    audio.onended = () => setPlayingVoice(false);
    audio.play().catch(() => setPlayingVoice(false));
    setPlayingVoice(true);
  };

  const handleDownloadFile = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!message.mediaUrl) return;
    const fileName = message.mediaName || message.content || 'document';
    const resolved = await resolvePlayableMediaUrl(message.mediaUrl, message.messageId);
    if (!resolved) return;
    try {
      const res = await fetch(resolved);
      const blob = await res.blob();
      await saveBlobOnDesktopOrBrowser(blob, fileName);
    } catch {
      const a = document.createElement('a');
      a.href = resolved;
      a.download = fileName;
      a.click();
    }
  };

  if (hasAlbum && message.mediaItems) {
    const items = message.mediaItems;
    const imageUrls = items
      .filter((i) => i.type === 'image' && i.url)
      .map((i) => i.url);

    return (
      <div className="space-y-1.5">
        <div
          className={`grid gap-1 overflow-hidden rounded-xl ${
            items.length === 1
              ? 'grid-cols-1'
              : items.length === 2
              ? 'grid-cols-2'
              : 'grid-cols-2 sm:grid-cols-3'
          }`}
        >
          {items.map((item, idx) => (
            <div
              key={idx}
              className="relative bg-black/85 aspect-square overflow-hidden group cursor-pointer rounded-lg"
            >
              {item.type === 'video' ? (
                <OfflineMediaVideo
                  src={item.url}
                  mediaId={`${message.messageId}_${idx}`}
                  controls
                  className="w-full h-full object-cover"
                />
              ) : (
                <OfflineMediaImage
                  src={item.url}
                  mediaId={`${message.messageId}_${idx}`}
                  alt={item.name || `Фото ${idx + 1}`}
                  onClick={async (e, resolvedUrl) => {
                    e.stopPropagation();
                    if (!onOpenLightbox) return;
                    const imageItems = items
                      .map((entry, entryIdx) => ({ entry, entryIdx }))
                      .filter((x) => x.entry.type === 'image' && x.entry.url);
                    const targetPos = Math.max(
                      0,
                      imageItems.findIndex((x) => x.entryIdx === idx)
                    );
                    const resolvedPool = await Promise.all(
                      imageItems.map(async (x) => {
                        if (x.entryIdx === idx && resolvedUrl) return resolvedUrl;
                        const resolved = await resolvePlayableMediaUrl(
                          x.entry.url,
                          `${message.messageId}_${x.entryIdx}`
                        );
                        return resolved || x.entry.url;
                      })
                    );
                    const pool =
                      resolvedPool.length > 0
                        ? resolvedPool
                        : [resolvedUrl || item.url];
                    onOpenLightbox(pool, targetPos);
                  }}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                />
              )}
            </div>
          ))}
        </div>
        {message.content &&
          !message.content.startsWith('Медиаальбом') &&
          message.content !== 'Фотография' &&
          message.content !== 'Видеозапись' && (
            <div className="text-[13.5px] sm:text-[13px] whitespace-pre-wrap break-words leading-relaxed">
              {renderRichText(message.content)}
            </div>
          )}
      </div>
    );
  }

  if (msgType === 'image' && message.mediaUrl) {
    return (
      <div className="space-y-1.5 relative">
        <OfflineMediaImage
          src={message.mediaUrl}
          mediaId={message.messageId}
          alt={message.mediaName || message.content || 'Фото'}
          onClick={(e, resolvedUrl) => {
            e.stopPropagation();
            if (resolvedUrl && onOpenLightbox) {
              onOpenLightbox([resolvedUrl], 0);
            }
          }}
          className="rounded-xl min-h-[140px] max-h-72 object-cover w-full bg-black/5 cursor-zoom-in hover:opacity-95 transition-opacity"
        />
        {isGif && (
          <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/60 text-white text-[10px] font-bold tracking-wide pointer-events-none">
            GIF
          </span>
        )}
        {message.content &&
          message.content !== 'Фотография' &&
          message.content !== 'GIF' && (
            <div className="text-[13.5px] sm:text-[13px] whitespace-pre-wrap break-words leading-relaxed">
              {renderRichText(message.content)}
            </div>
          )}
      </div>
    );
  }

  if (msgType === 'sticker' && message.mediaUrl) {
    return (
      <div className="py-0.5">
        <OfflineMediaImage
          src={message.mediaUrl}
          mediaId={message.messageId}
          alt={message.content || 'Стикер'}
          onClick={(e, resolvedUrl) => {
            e.stopPropagation();
            if (resolvedUrl && onOpenLightbox) {
              onOpenLightbox([resolvedUrl], 0);
            }
          }}
          className="w-32 h-32 sm:w-36 sm:h-36 object-contain drop-shadow-sm cursor-pointer hover:scale-105 transition-transform select-none"
        />
      </div>
    );
  }

  if (msgType === 'video' && message.mediaUrl) {
    return (
      <div className="space-y-1.5">
        <OfflineMediaVideo
          src={message.mediaUrl}
          mediaId={message.messageId}
          controls
          className="rounded-xl aspect-video max-h-72 w-full bg-black"
        />
        {message.content && message.content !== 'Видеозапись' && (
          <div className="text-[13.5px] sm:text-[13px] whitespace-pre-wrap break-words leading-relaxed">
            {renderRichText(message.content)}
          </div>
        )}
      </div>
    );
  }

  if (msgType === 'voice' && message.mediaUrl) {
    return (
      <div className="flex items-center gap-3 py-1 min-w-[190px]">
        <button
          type="button"
          onClick={handleToggleVoice}
          className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
            isMine
              ? 'bg-white text-[#0077FF] hover:bg-white/90'
              : 'bg-[#0077FF] text-white hover:bg-[#0066EA]'
          }`}
          aria-label={playingVoice ? 'Пауза' : 'Воспроизвести'}
        >
          {playingVoice ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
        </button>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1 h-4">
            {[45, 75, 35, 95, 60, 85, 100, 65, 40, 80, 50, 70].map((h, i) => (
              <div
                key={i}
                className={`w-1 rounded-full transition-colors ${
                  isMine
                    ? playingVoice
                      ? 'bg-white'
                      : 'bg-white/60'
                    : playingVoice
                    ? 'bg-[#0077FF]'
                    : 'bg-[#818C99]/60'
                }`}
                style={{ height: `${h}%` }}
              />
            ))}
          </div>
          <span
            className={`text-[10px] font-mono tabular-nums ${
              isMine ? 'text-white/85' : 'text-[#717B8C]'
            }`}
          >
            Голосовое · 0:{(message.duration || 1).toString().padStart(2, '0')}
          </span>
        </div>
      </div>
    );
  }

  if (msgType === 'video_circle' && message.mediaUrl) {
    return (
      <div className="relative w-44 h-44 sm:w-48 sm:h-48">
        <div className="w-full h-full rounded-full overflow-hidden border-[3px] border-white shadow-md bg-black relative">
          <OfflineMediaVideo
            src={message.mediaUrl}
            mediaId={message.messageId}
            controls
            loop
            playsInline
            className="w-full h-full object-cover"
          />
          <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 bg-black/60 backdrop-blur-sm text-white text-[11px] font-mono tabular-nums px-2.5 py-0.5 rounded-full pointer-events-none">
            0:{(message.duration || 1).toString().padStart(2, '0')}
          </div>
        </div>
      </div>
    );
  }

  if (msgType === 'file') {
    return (
      <div
        className={`flex items-center gap-2.5 p-2 rounded-xl border min-w-[200px] max-w-[290px] ${
          isMine
            ? 'bg-white/15 border-white/25 text-white'
            : 'bg-[#F7F9FC] border-[#ECEFF4] text-[#18191C]'
        }`}
      >
        <div
          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
            isMine ? 'bg-white/20 text-white' : 'bg-[#EBF3FF] text-[#0077FF]'
          }`}
        >
          <FileText className="w-4.5 h-4.5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold truncate">
            {message.mediaName || message.content || 'Документ'}
          </div>
          <div
            className={`text-[10.5px] tabular-nums ${
              isMine ? 'text-white/80' : 'text-[#717B8C]'
            }`}
          >
            {formatFileSize(message.mediaSize) || 'Документ'}
          </div>
        </div>
        {message.mediaUrl && (
          <button
            type="button"
            onClick={handleDownloadFile}
            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
              isMine
                ? 'bg-white/20 hover:bg-white/30 text-white'
                : 'bg-white hover:bg-[#ECEFF4] border border-[#ECEFF4] text-[#0077FF]'
            }`}
            title="Скачать файл"
          >
            <Download className="w-4 h-4" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="text-[13.5px] sm:text-[13px] whitespace-pre-wrap break-words leading-relaxed">
      {renderRichText(message.content)}
    </div>
  );
};
