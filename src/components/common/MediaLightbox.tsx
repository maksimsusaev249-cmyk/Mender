import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react';

export interface MediaLightboxItem {
  url: string;
  alt?: string;
}

interface MediaLightboxProps {
  items: MediaLightboxItem[];
  currentIndex: number;
  onChangeIndex?: (nextIndex: number) => void;
  onClose: () => void;
}

export const MediaLightbox: React.FC<MediaLightboxProps> = ({
  items,
  currentIndex,
  onChangeIndex,
  onClose,
}) => {
  const safeIndex = Math.max(0, Math.min(currentIndex, Math.max(0, items.length - 1)));
  const current = items[safeIndex];
  const hasMultiple = items.length > 1 && typeof onChangeIndex === 'function';

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (hasMultiple && e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        onChangeIndex?.(safeIndex <= 0 ? items.length - 1 : safeIndex - 1);
      } else if (hasMultiple && e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        onChangeIndex?.(safeIndex >= items.length - 1 ? 0 : safeIndex + 1);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [hasMultiple, items.length, onChangeIndex, onClose, safeIndex]);

  if (!current || !current.url || typeof document === 'undefined') {
    return null;
  }

  const handlePrev = (e: React.MouseEvent) => {
    e.stopPropagation();
    onChangeIndex?.(safeIndex <= 0 ? items.length - 1 : safeIndex - 1);
  };

  const handleNext = (e: React.MouseEvent) => {
    e.stopPropagation();
    onChangeIndex?.(safeIndex >= items.length - 1 ? 0 : safeIndex + 1);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[10050] bg-black/92 backdrop-blur-sm flex flex-col items-center justify-between p-3 sm:p-5 select-none"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Просмотр изображения"
    >
      {/* Top Bar with prominent Close X */}
      <div
        className="w-full max-w-6xl flex items-center justify-between gap-3 pt-[env(safe-area-inset-top)] z-10 shrink-0"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 min-w-0">
          {items.length > 1 ? (
            <span className="px-3 py-1 rounded-full bg-white/15 border border-white/20 text-white text-xs font-semibold tabular-nums">
              {safeIndex + 1} / {items.length}
            </span>
          ) : (
            <span className="px-3 py-1 rounded-full bg-white/10 text-white/85 text-xs font-medium truncate">
              Просмотр фото
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <a
            href={current.url}
            download={`mender_photo_${safeIndex + 1}.jpg`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={e => e.stopPropagation()}
            className="w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 border border-white/25 text-white flex items-center justify-center transition-colors cursor-pointer"
            title="Скачать изображение"
          >
            <Download className="w-4.5 h-4.5" />
          </a>
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-3 sm:px-3.5 rounded-full bg-white/20 hover:bg-white/35 border border-white/30 text-white flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer shadow-lg"
            title="Закрыть (Esc)"
            aria-label="Закрыть изображение"
          >
            <X className="w-5 h-5 shrink-0" />
            <span className="hidden sm:inline">Закрыть</span>
          </button>
        </div>
      </div>

      {/* Main full-size image area */}
      <div className="relative flex-1 w-full max-w-6xl flex items-center justify-center min-h-0 my-2">
        {hasMultiple && (
          <button
            type="button"
            onClick={handlePrev}
            className="absolute left-1 sm:left-3 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-black/60 hover:bg-black/80 border border-white/25 text-white flex items-center justify-center transition-colors cursor-pointer"
            title="Предыдущее фото"
            aria-label="Предыдущее фото"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
        )}

        <img
          src={current.url}
          alt={current.alt || 'Изображение'}
          onClick={e => e.stopPropagation()}
          className="max-w-full max-h-[82dvh] w-auto h-auto object-contain rounded-xl shadow-2xl"
        />

        {hasMultiple && (
          <button
            type="button"
            onClick={handleNext}
            className="absolute right-1 sm:right-3 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-black/60 hover:bg-black/80 border border-white/25 text-white flex items-center justify-center transition-colors cursor-pointer"
            title="Следующее фото"
            aria-label="Следующее фото"
          >
            <ChevronRight className="w-6 h-6" />
          </button>
        )}
      </div>

      <div className="text-[11px] text-white/60 pb-[env(safe-area-inset-bottom)] shrink-0">
        Нажмите крестик или фон, чтобы закрыть (Esc)
      </div>
    </div>,
    document.body
  );
};
