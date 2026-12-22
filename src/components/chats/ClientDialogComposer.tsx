import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Mic,
  Paperclip,
  Plus,
  Send,
  Smile,
  Sparkles,
  Square,
  Sticker,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useChat } from '../../context/ChatContext';
import { MessageType } from '../../types';
import { ChatEmojiPicker } from './ChatEmojiPicker';
import { StickerStudioModal } from './StickerStudioModal';
import { isVideoFileOrBlob } from '../../utils/media';

export interface ClientDialogSendPayload {
  content: string;
  type?: MessageType;
  mediaBlobOrFile?: Blob | File | null;
  mediaItems?: { file: File; type: 'image' | 'video' }[];
  mediaUrl?: string;
  mediaName?: string;
  mediaSize?: number;
  duration?: number;
}

interface PendingMediaItem {
  id: string;
  file: File;
  type: 'image' | 'video';
  previewUrl: string;
}

interface ClientDialogComposerProps {
  draft: string;
  onChangeDraft: (val: string) => void;
  placeholder: string;
  sending: boolean;
  disabled?: boolean;
  disabledBanner?: React.ReactNode;
  onSend: (payload: ClientDialogSendPayload) => Promise<void>;
  onError?: (message: string) => void;
  textareaRef?: React.RefObject<HTMLTextAreaElement | null>;
}

export const ClientDialogComposer: React.FC<ClientDialogComposerProps> = ({
  draft,
  onChangeDraft,
  placeholder,
  sending,
  disabled = false,
  disabledBanner,
  onSend,
  onError,
  textareaRef,
}) => {
  const { profile } = useAuth();
  const { customStickers, deleteCustomSticker } = useChat();

  const [pendingMedia, setPendingMedia] = useState<PendingMediaItem[]>([]);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [emojiInitialTab, setEmojiInitialTab] = useState<'emoji' | 'stickers' | 'gif'>('emoji');
  const [showStickerStudio, setShowStickerStudio] = useState(false);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [isRecordingCircle, setIsRecordingCircle] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [isDragOver, setIsDragOver] = useState(false);

  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);
  const localTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const activeTextareaRef = textareaRef || localTextareaRef;

  const pendingMediaRef = useRef<PendingMediaItem[]>([]);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);
  const liveVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    pendingMediaRef.current = pendingMedia;
  }, [pendingMedia]);

  useEffect(() => {
    if (!showAttachMenu && !showEmojiPicker) return;
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        e.preventDefault();
        setShowAttachMenu(false);
        setShowEmojiPicker(false);
      }
    };
    window.addEventListener('keydown', handleEscape, true);
    return () => window.removeEventListener('keydown', handleEscape, true);
  }, [showAttachMenu, showEmojiPicker]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.onstop = null;
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      pendingMediaRef.current.forEach((item) => {
        try {
          URL.revokeObjectURL(item.previewUrl);
        } catch {
          // ignore
        }
      });
    };
  }, []);

  const stageMediaFiles = (filesList: FileList | File[]) => {
    if (!filesList || filesList.length === 0 || disabled) return;
    const remaining = 10 - pendingMedia.length;
    if (remaining <= 0) {
      onError?.('Можно прикрепить не более 10 фото или видео к одному сообщению.');
      return;
    }

    const incomingArr = Array.from(filesList).slice(0, remaining);
    const nextMedia: PendingMediaItem[] = [];
    const docFiles: File[] = [];

    for (const f of incomingArr) {
      const isVideo = isVideoFileOrBlob(f);
      const isImage =
        !isVideo &&
        (f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|heic|heif|svg)$/i.test(f.name));
      if (isVideo || isImage) {
        nextMedia.push({
          id: `pm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          file: f,
          type: isVideo ? 'video' : 'image',
          previewUrl: URL.createObjectURL(f),
        });
      } else {
        docFiles.push(f);
      }
    }

    if (nextMedia.length > 0) {
      setPendingMedia((prev) => [...prev, ...nextMedia].slice(0, 10));
    }

    if (docFiles.length > 0) {
      void (async () => {
        for (const docFile of docFiles) {
          await sendDocumentFile(docFile);
        }
      })();
    }

    setShowAttachMenu(false);
  };

  const removePendingItem = (id: string) => {
    setPendingMedia((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) {
        try {
          URL.revokeObjectURL(target.previewUrl);
        } catch {
          // ignore
        }
      }
      return prev.filter((p) => p.id !== id);
    });
  };

  const sendDocumentFile = async (file: File) => {
    if (sending || disabled) return;
    setShowAttachMenu(false);
    try {
      await onSend({
        content: file.name || 'Документ',
        type: 'file',
        mediaBlobOrFile: file,
        mediaName: file.name || 'document',
        mediaSize: file.size || 0,
      });
    } catch (err: any) {
      onError?.(err?.message || 'Не удалось отправить файл.');
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (sending || disabled) return;
    const cleanText = draft.trim();
    if (!cleanText && pendingMedia.length === 0) return;

    const staged = [...pendingMedia];
    setPendingMedia([]);
    setShowEmojiPicker(false);
    setShowAttachMenu(false);

    try {
      await onSend({
        content: cleanText,
        type:
          staged.length > 0
            ? staged.some((m) => m.type === 'image')
              ? 'image'
              : 'video'
            : 'text',
        mediaItems: staged.map((m) => ({ file: m.file, type: m.type })),
      });
      onChangeDraft('');
      staged.forEach((m) => {
        try {
          URL.revokeObjectURL(m.previewUrl);
        } catch {
          // ignore
        }
      });
    } catch (err: any) {
      setPendingMedia(staged);
      onError?.(err?.message || 'Не удалось отправить сообщение.');
    }
  };

  const handleSendSticker = async (sticker: {
    imageUrl: string;
    name: string;
    emojiTag?: string;
  }) => {
    if (sending || disabled) return;
    setShowEmojiPicker(false);
    const label = `${sticker.emojiTag ? `${sticker.emojiTag} ` : ''}${sticker.name}`.trim() || 'Стикер';
    try {
      await onSend({
        content: label,
        type: 'sticker',
        mediaUrl: sticker.imageUrl,
      });
    } catch (err: any) {
      onError?.(err?.message || 'Не удалось отправить стикер.');
    }
  };

  const handleSendGif = async (gif: { url: string; name: string; file?: File }) => {
    if (sending || disabled) return;
    setShowEmojiPicker(false);
    const cleanName = gif.name?.trim() || 'animation.gif';
    try {
      await onSend({
        content: 'GIF',
        type: 'image',
        mediaBlobOrFile: gif.file || null,
        mediaUrl: gif.file ? undefined : gif.url,
        mediaName: cleanName.toLowerCase().endsWith('.gif') ? cleanName : `${cleanName}.gif`,
        mediaSize: gif.file?.size,
      });
    } catch (err: any) {
      onError?.(err?.message || 'Не удалось отправить GIF.');
    }
  };

  const startVoiceRecording = async () => {
    if (disabled) return;
    setShowAttachMenu(false);
    setShowEmojiPicker(false);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.start();
      setIsRecordingVoice(true);
      setRecordingSeconds(0);
      timerRef.current = window.setInterval(() => setRecordingSeconds((s) => s + 1), 1000);
    } catch {
      onError?.('Доступ к микрофону отклонён браузером или устройство не найдено.');
    }
  };

  const startVideoCircleRecording = async () => {
    if (disabled) return;
    setShowAttachMenu(false);
    setShowEmojiPicker(false);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 480, height: 480, facingMode: 'user' },
        audio: true,
      });
      streamRef.current = stream;
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.start();
      setIsRecordingCircle(true);
      setRecordingSeconds(0);
      window.setTimeout(() => {
        if (liveVideoRef.current) liveVideoRef.current.srcObject = stream;
      }, 50);
      timerRef.current = window.setInterval(() => setRecordingSeconds((s) => s + 1), 1000);
    } catch {
      onError?.('Доступ к камере или микрофону отклонён браузером.');
    }
  };

  const stopRecording = async (cancel = false) => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    const recorder = recorderRef.current;
    const isCircle = isRecordingCircle;
    const duration = Math.max(1, recordingSeconds);
    setIsRecordingVoice(false);
    setIsRecordingCircle(false);
    setRecordingSeconds(0);

    if (!recorder) return;
    await new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
      if (recorder.state !== 'inactive') recorder.stop();
      else resolve();
    });
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;

    if (cancel || chunksRef.current.length === 0) return;

    const blob = new Blob(chunksRef.current, { type: isCircle ? 'video/webm' : 'audio/webm' });
    try {
      await onSend({
        content: isCircle ? 'Видеокружочек' : 'Голосовое сообщение',
        type: isCircle ? 'video_circle' : 'voice',
        mediaBlobOrFile: blob,
        duration,
      });
    } catch (err: any) {
      onError?.(err?.message || 'Не удалось отправить запись.');
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files: File[] = [];
    for (let i = 0; i < items.length; i += 1) {
      if (items[i].kind === 'file') {
        const f = items[i].getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      stageMediaFiles(files);
    }
  };

  if (disabled && disabledBanner) {
    return (
      <div className="relative z-20 bg-white/95 backdrop-blur-md border-t border-[#ECEFF4] px-3 sm:px-4 py-3 shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {disabledBanner}
      </div>
    );
  }

  return (
    <div
      className={`relative z-20 bg-white/95 backdrop-blur-md border-t border-[#ECEFF4] shrink-0 pb-[max(0.625rem,env(safe-area-inset-bottom))] ${
        isDragOver ? 'ring-2 ring-[#0077FF] bg-[#EBF3FF]/50' : ''
      }`}
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        if (!disabled && e.dataTransfer?.files?.length) {
          stageMediaFiles(e.dataTransfer.files);
        }
      }}
    >
      <input
        ref={mediaInputRef}
        type="file"
        multiple
        accept="image/*,video/*"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) stageMediaFiles(e.target.files);
          if (mediaInputRef.current) mediaInputRef.current.value = '';
        }}
      />
      <input
        ref={docInputRef}
        type="file"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void sendDocumentFile(f);
          if (docInputRef.current) docInputRef.current.value = '';
        }}
      />

      {/* Video circle live preview */}
      {isRecordingCircle && (
        <div className="px-4 py-3 border-b border-[#ECEFF4] bg-[#F7F9FC] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-16 h-16 rounded-full overflow-hidden border-2 border-[#0077FF] bg-black shrink-0">
              <video
                ref={liveVideoRef}
                autoPlay
                muted
                playsInline
                className="w-full h-full object-cover"
              />
            </div>
            <div>
              <div className="text-xs font-bold text-[#18191C] flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                Запись видеокружочка
              </div>
              <div className="text-[11px] font-mono text-[#717B8C] tabular-nums">
                0:{recordingSeconds.toString().padStart(2, '0')}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void stopRecording(true)}
              className="px-3 py-1.5 rounded-xl bg-[#F3F5F8] hover:bg-[#E2E8F0] text-xs font-semibold text-[#626D7A] cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={() => void stopRecording(false)}
              className="px-3.5 py-1.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>Отправить</span>
            </button>
          </div>
        </div>
      )}

      {/* Voice recording banner */}
      {isRecordingVoice && (
        <div className="px-4 py-2.5 border-b border-[#ECEFF4] bg-[#FFF5F5] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-red-600">
            <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse" />
            <span>Запись голосового · 0:{recordingSeconds.toString().padStart(2, '0')}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void stopRecording(true)}
              className="p-1.5 rounded-xl bg-white border border-red-200 text-red-600 hover:bg-red-50 cursor-pointer"
              title="Удалить запись"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => void stopRecording(false)}
              className="px-3 py-1.5 rounded-xl bg-[#0077FF] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Отправить</span>
            </button>
          </div>
        </div>
      )}

      {/* Staged media album bar (up to 10 photos/videos) */}
      {pendingMedia.length > 0 && (
        <div className="px-3 pt-2.5 pb-1.5 border-b border-[#ECEFF4] bg-[#F7F9FC]">
          <div className="flex items-center justify-between mb-1.5 text-[11px] font-semibold text-[#626D7A]">
            <span>Прикреплено медиа: {pendingMedia.length} / 10</span>
            <button
              type="button"
              onClick={() => {
                pendingMedia.forEach((m) => {
                  try {
                    URL.revokeObjectURL(m.previewUrl);
                  } catch {
                    // ignore
                  }
                });
                setPendingMedia([]);
              }}
              className="text-red-600 hover:underline cursor-pointer"
            >
              Очистить всё
            </button>
          </div>
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {pendingMedia.map((item) => (
              <div
                key={item.id}
                className="relative w-14 h-14 rounded-xl overflow-hidden border border-[#ECEFF4] bg-black shrink-0"
              >
                {item.type === 'video' ? (
                  <video src={item.previewUrl} className="w-full h-full object-cover" />
                ) : (
                  <img src={item.previewUrl} alt="" className="w-full h-full object-cover" />
                )}
                <button
                  type="button"
                  onClick={() => removePendingItem(item.id)}
                  className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                  aria-label="Убрать вложение"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
            {pendingMedia.length < 10 && (
              <button
                type="button"
                onClick={() => mediaInputRef.current?.click()}
                className="w-14 h-14 rounded-xl border border-dashed border-[#0077FF]/45 bg-[#EBF3FF]/60 hover:bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center shrink-0 cursor-pointer"
                title="Добавить ещё фото или видео"
              >
                <Plus className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Attachments dropdown */}
      {showAttachMenu && (
        <div className="absolute bottom-full left-3 mb-2 w-64 bg-white border border-[#ECEFF4] rounded-2xl shadow-xl p-1.5 space-y-0.5 z-30">
          <button
            type="button"
            onClick={() => mediaInputRef.current?.click()}
            className="w-full px-3 py-2 rounded-xl hover:bg-[#F3F5F8] text-xs font-semibold text-[#18191C] flex items-center gap-2.5 cursor-pointer text-left"
          >
            <ImageIcon className="w-4 h-4 text-[#0077FF]" />
            <span>Фото или видео (до 10 шт.)</span>
          </button>
          <button
            type="button"
            onClick={() => docInputRef.current?.click()}
            className="w-full px-3 py-2 rounded-xl hover:bg-[#F3F5F8] text-xs font-semibold text-[#18191C] flex items-center gap-2.5 cursor-pointer text-left"
          >
            <FileText className="w-4 h-4 text-[#10B981]" />
            <span>Файл или документ</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setShowAttachMenu(false);
              setEmojiInitialTab('stickers');
              setShowEmojiPicker(true);
            }}
            className="w-full px-3 py-2 rounded-xl hover:bg-[#F3F5F8] text-xs font-semibold text-[#18191C] flex items-center gap-2.5 cursor-pointer text-left"
          >
            <Sticker className="w-4 h-4 text-amber-500" />
            <span>Стикеры</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setShowAttachMenu(false);
              setEmojiInitialTab('gif');
              setShowEmojiPicker(true);
            }}
            className="w-full px-3 py-2 rounded-xl hover:bg-[#F3F5F8] text-xs font-semibold text-[#18191C] flex items-center gap-2.5 cursor-pointer text-left"
          >
            <Film className="w-4 h-4 text-purple-500" />
            <span>GIF-анимация</span>
          </button>
          <button
            type="button"
            onClick={() => void startVoiceRecording()}
            className="w-full px-3 py-2 rounded-xl hover:bg-[#F3F5F8] text-xs font-semibold text-[#18191C] flex items-center gap-2.5 cursor-pointer text-left"
          >
            <Mic className="w-4 h-4 text-[#0077FF]" />
            <span>Голосовое сообщение</span>
          </button>
          <button
            type="button"
            onClick={() => void startVideoCircleRecording()}
            className="w-full px-3 py-2 rounded-xl hover:bg-[#F3F5F8] text-xs font-semibold text-[#18191C] flex items-center gap-2.5 cursor-pointer text-left"
          >
            <Camera className="w-4 h-4 text-rose-500" />
            <span>Видеокружочек</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setShowAttachMenu(false);
              setShowStickerStudio(true);
            }}
            className="w-full px-3 py-2 rounded-xl hover:bg-[#EBF3FF] text-xs font-semibold text-[#0077FF] flex items-center gap-2.5 cursor-pointer text-left border-t border-[#ECEFF4] mt-1 pt-2"
          >
            <Sparkles className="w-4 h-4" />
            <span>Создать свой стикер</span>
          </button>
        </div>
      )}

      {/* Emoji / Stickers / GIF Picker */}
      {showEmojiPicker && (
        <div className="absolute bottom-full right-3 mb-2 z-30">
          <ChatEmojiPicker
            userId={profile?.uid}
            initialTab={emojiInitialTab}
            customStickers={customStickers}
            onSelect={(emoji) => onChangeDraft(`${draft}${emoji}`)}
            onSelectSticker={handleSendSticker}
            onSelectGif={handleSendGif}
            onOpenStickerStudio={() => {
              setShowEmojiPicker(false);
              setShowStickerStudio(true);
            }}
            onDeleteCustomSticker={deleteCustomSticker}
            onClose={() => setShowEmojiPicker(false)}
          />
        </div>
      )}

      {/* Composer Row */}
      <form
        onSubmit={handleSubmit}
        className="px-3 sm:px-4 py-2.5 flex items-end gap-1.5 sm:gap-2"
      >
        <button
          type="button"
          disabled={sending || disabled}
          onClick={() => {
            setShowEmojiPicker(false);
            setShowAttachMenu((v) => !v);
          }}
          aria-label="Прикрепить фото, видео, файл или стикер"
          title="Прикрепить фото/видео (до 10), файл, стикер, GIF"
          className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
            showAttachMenu
              ? 'bg-[#EBF3FF] text-[#0077FF]'
              : 'bg-[#F3F5F8] hover:bg-[#E9EDF3] text-[#626D7A] hover:text-[#18191C]'
          }`}
        >
          <Paperclip className="w-4.5 h-4.5" />
        </button>

        <textarea
          ref={activeTextareaRef}
          rows={1}
          value={draft}
          disabled={disabled}
          onChange={(e) => onChangeDraft(e.target.value)}
          onPaste={handlePaste}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void handleSubmit();
            }
          }}
          placeholder={placeholder}
          className="flex-1 min-h-[40px] max-h-[120px] resize-none rounded-2xl bg-[#F3F5F8] focus:bg-white border border-transparent focus:border-[#0077FF]/45 px-3.5 py-2.5 text-[16px] md:text-xs text-[#18191C] placeholder-[#818C99] focus:outline-none focus:ring-2 focus:ring-[#0077FF]/12 transition-all"
        />

        <button
          type="button"
          disabled={sending || disabled}
          onClick={() => {
            setShowAttachMenu(false);
            setEmojiInitialTab('emoji');
            setShowEmojiPicker((v) => !v);
          }}
          aria-label="Эмодзи, стикеры и GIF"
          title="Эмодзи, стикеры и GIF"
          className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
            showEmojiPicker
              ? 'bg-[#EBF3FF] text-[#0077FF]'
              : 'bg-[#F3F5F8] hover:bg-[#E9EDF3] text-[#626D7A] hover:text-[#18191C]'
          }`}
        >
          <Smile className="w-4.5 h-4.5" />
        </button>

        <button
          type="submit"
          disabled={sending || disabled || (!draft.trim() && pendingMedia.length === 0)}
          aria-label="Отправить сообщение"
          className="w-10 h-10 rounded-2xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-45 text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
        >
          {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
        </button>
      </form>

      {showStickerStudio && (
        <StickerStudioModal
          onClose={() => setShowStickerStudio(false)}
          onStickerCreatedAndSend={(sticker) => {
            void handleSendSticker({
              imageUrl: sticker.imageUrl,
              name: sticker.name,
              emojiTag: sticker.emojiTag,
            });
          }}
        />
      )}
    </div>
  );
};
