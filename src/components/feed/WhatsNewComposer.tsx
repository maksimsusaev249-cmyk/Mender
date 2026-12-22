import React, { useState, useRef, useEffect } from 'react';
import {
  Plus,
  X,
  Folder,
  FolderPlus,
  Film,
  Send,
  Loader2,
  ChevronLeft,
  ChevronRight,
  GalleryHorizontal,
  LayoutGrid,
  Smile,
} from 'lucide-react';
import { useChat } from '../../context/ChatContext';
import { useAuth } from '../../context/AuthContext';
import { ChatEmojiPicker } from '../chats/ChatEmojiPicker';
import { StickerStudioModal } from '../chats/StickerStudioModal';
import { isVideoFileOrBlob } from '../../utils/media';
import { PostMediaItem } from '../../types';

interface WhatsNewComposerProps {
  defaultFolderId?: string;
  onPublished?: () => void;
}

interface PreviewMedia {
  file?: File;
  url: string;
  type: 'image' | 'video';
  isSticker?: boolean;
  isGif?: boolean;
}

export const WhatsNewComposer: React.FC<WhatsNewComposerProps> = ({
  defaultFolderId = '',
  onPublished,
}) => {
  const { profile } = useAuth();
  const {
    myProfileFolders,
    createProfileFolder,
    createPost,
    customStickers,
    deleteCustomSticker,
  } = useChat();

  const [isOpen, setIsOpen] = useState(false);
  const [content, setContent] = useState('');
  const [selectedFolderId, setSelectedFolderId] = useState<string>(defaultFolderId);
  const [showNewFolderInput, setShowNewFolderInput] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [mediaList, setMediaList] = useState<PreviewMedia[]>([]);
  const [mediaLayout, setMediaLayout] = useState<'carousel' | 'grid'>('carousel');
  const [previewSlideIndex, setPreviewSlideIndex] = useState(0);
  const [isPublishing, setIsPublishing] = useState(false);
  const [showPicker, setShowPicker] = useState(false);
  const [showStickerStudio, setShowStickerStudio] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setSelectedFolderId(defaultFolderId);
  }, [defaultFolderId]);

  useEffect(() => {
    if (selectedFolderId && !myProfileFolders.some(f => f.folderId === selectedFolderId)) {
      setSelectedFolderId('');
    }
  }, [selectedFolderId, myProfileFolders]);

  useEffect(() => {
    const triggerComposer = (mode: string) => {
      setIsOpen(true);
      if (mode === 'photo') {
        setTimeout(() => {
          fileInputRef.current?.click();
        }, 120);
      }
    };

    try {
      const pendingMode = sessionStorage.getItem('mender_open_composer');
      if (pendingMode) {
        sessionStorage.removeItem('mender_open_composer');
        triggerComposer(pendingMode);
      }
    } catch {
      // ignore
    }

    const handleOpenComposer = (e: Event) => {
      const custom = e as CustomEvent<{ mode?: string }>;
      triggerComposer(custom.detail?.mode || 'post');
    };

    window.addEventListener('mender:open-composer', handleOpenComposer);
    return () => {
      window.removeEventListener('mender:open-composer', handleOpenComposer);
    };
  }, []);

  const handleFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    setMediaList(prev => {
      const remainingSlots = Math.max(0, 9 - prev.length);
      const sliced = files.slice(0, remainingSlots);
      const added: PreviewMedia[] = sliced.map(file => ({
        file,
        url: URL.createObjectURL(file),
        type: isVideoFileOrBlob(file) ? 'video' : 'image',
      }));
      return [...prev, ...added].slice(0, 9);
    });

    if (e.target) {
      e.target.value = '';
    }
  };

  const handleRemoveMedia = (index: number) => {
    setMediaList(prev => {
      const next = prev.filter((_, i) => i !== index);
      if (previewSlideIndex >= next.length) {
        setPreviewSlideIndex(Math.max(0, next.length - 1));
      }
      return next;
    });
  };

  const handleQuickCreateFolder = async () => {
    const clean = newFolderName.trim();
    if (!clean || creatingFolder) return;
    setCreatingFolder(true);
    setFolderError(null);
    try {
      const id = await createProfileFolder(clean);
      setSelectedFolderId(id);
      setNewFolderName('');
      setShowNewFolderInput(false);
    } catch (err: any) {
      setFolderError(err?.message || 'Не удалось создать папку');
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!content.trim() && mediaList.length === 0) || isPublishing) return;

    setIsPublishing(true);
    try {
      const files = mediaList.filter(m => m.file).map(m => m.file as File);
      const preUploaded: PostMediaItem[] = mediaList
        .filter(m => !m.file && m.url)
        .map(m => ({ url: m.url, type: m.type }));
      await createPost({
        content: content.trim(),
        visibility: 'public',
        mediaFiles: files,
        preUploadedMedia: preUploaded,
        mediaLayout,
        folderId: selectedFolderId || null,
      });
      setContent('');
      setMediaList([]);
      setPreviewSlideIndex(0);
      setShowPicker(false);
      setIsOpen(false);
      if (onPublished) onPublished();
    } finally {
      setIsPublishing(false);
    }
  };

  const safeSlide = Math.min(previewSlideIndex, Math.max(0, mediaList.length - 1));

  if (!isOpen) {
    return (
      <div
        onClick={() => setIsOpen(true)}
        className="bg-white/95 hover:bg-white border border-[#ECEFF4] rounded-2xl p-3 flex items-center justify-between gap-3 cursor-pointer transition-all shadow-[0_2px_10px_rgba(15,23,42,0.025)] group"
      >
        <div className="flex items-center gap-3 min-w-0">
          {profile?.avatarUrl && (
            <img
              src={profile.avatarUrl}
              alt={profile.displayName}
              className="w-9 h-9 rounded-full object-cover shrink-0"
            />
          )}
          <div className="min-w-0">
            <div className="text-sm text-[#717B8C] group-hover:text-[#19191A] transition-colors">
              Что у вас нового?
            </div>
          </div>
        </div>

        <button
          type="button"
          className="px-3.5 py-1.5 rounded-xl bg-[#EBF3FF]/85 hover:bg-[#EBF3FF] text-[#0077FF] text-xs font-semibold flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4 text-[#0077FF]" />
          <span>Запись</span>
        </button>
      </div>
    );
  }

  return (
    <div className="bg-white/95 border border-[#ECEFF4] rounded-2xl p-4 space-y-3.5 shadow-[0_2px_12px_rgba(15,23,42,0.03)] text-[#19191A]">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="w-6 h-6 rounded-lg bg-[#0077FF]/10 text-[#0077FF] flex items-center justify-center font-bold">
            <Plus className="w-3.5 h-3.5" />
          </span>
          <span className="text-sm font-bold text-[#19191A]">Новая запись</span>
        </div>
        <button
          type="button"
          onClick={() => setIsOpen(false)}
          className="p-1.5 rounded-xl bg-transparent hover:bg-[#F3F5F8] text-[#717B8C] hover:text-[#19191A] transition-colors cursor-pointer"
          title="Свернуть"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3">
        {/* 1. Текст публикации */}
        <textarea
          value={content}
          onChange={e => setContent(e.target.value)}
          placeholder="Что у вас нового? (текст необязателен, если прикрепили фото или видео)"
          rows={3}
          className="v7-input resize-none"
          autoFocus
        />

        {/* 2. Выбор папки профиля (или создание новой папки) */}
        <div className="bg-[#F7F9FC] border border-[#ECEFF4] rounded-xl p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#656565] flex items-center gap-1.5">
              <Folder className="w-3.5 h-3.5 text-[#0077FF]" />
              <span>Папка профиля:</span>
            </span>

            <div className="flex items-center gap-2">
              <select
                value={selectedFolderId}
                onChange={e => setSelectedFolderId(e.target.value)}
                className="bg-white border border-[#ECEFF4] rounded-xl text-xs text-[#19191A] px-2.5 py-1.5 focus:outline-none focus:border-[#0077FF]"
              >
                <option value="">Без папки</option>
                {myProfileFolders.map(f => (
                  <option key={f.folderId} value={f.folderId}>
                    📁 {f.name}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setShowNewFolderInput(!showNewFolderInput)}
                className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-[#EBF3FF]/70 border border-[#ECEFF4] text-xs font-semibold text-[#0077FF] flex items-center gap-1 transition-colors cursor-pointer"
                title="Создать новую папку"
              >
                <FolderPlus className="w-3.5 h-3.5 text-[#0077FF]" />
                <span>+ Папка</span>
              </button>
            </div>
          </div>

          {showNewFolderInput && (
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={newFolderName}
                  onChange={e => {
                    setNewFolderName(e.target.value);
                    if (folderError) setFolderError(null);
                  }}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      e.stopPropagation();
                      void handleQuickCreateFolder();
                    }
                  }}
                  placeholder="Название папки..."
                  className="v7-input text-xs py-1.5"
                />
                <button
                  type="button"
                  disabled={creatingFolder || !newFolderName.trim()}
                  onClick={() => void handleQuickCreateFolder()}
                  className="px-3 py-1.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer shrink-0"
                >
                  {creatingFolder ? 'Создаём...' : 'Создать'}
                </button>
              </div>
              {folderError && (
                <div className="text-[11px] font-medium text-[#E64646]">{folderError}</div>
              )}
            </div>
          )}
        </div>

        {/* 3. Выбор режима отображения: Карусель или Сетка */}
        <div className="bg-[#F7F9FC] border border-[#ECEFF4] rounded-xl p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-[#717B8C]">
              Вложения: <strong className="text-[#19191A]">{mediaList.length} / 9</strong>
            </span>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setMediaLayout('carousel')}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer border transition-colors ${
                  mediaLayout === 'carousel'
                    ? 'bg-[#0077FF] border-[#0077FF] text-white'
                    : 'bg-white border-[#ECEFF4] text-[#656565] hover:text-[#19191A]'
                }`}
              >
                <GalleryHorizontal className="w-3.5 h-3.5" />
                <span>Карусель</span>
              </button>

              <button
                type="button"
                onClick={() => setMediaLayout('grid')}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer border transition-colors ${
                  mediaLayout === 'grid'
                    ? 'bg-[#0077FF] border-[#0077FF] text-white'
                    : 'bg-white border-[#ECEFF4] text-[#656565] hover:text-[#19191A]'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>Сетка</span>
              </button>
            </div>
          </div>

          {/* Предпросмотр загруженных файлов: Карусель или Сетка */}
          {mediaList.length > 0 && (
            <div>
              {mediaLayout === 'carousel' ? (
                <div className="relative w-full h-64 rounded-xl overflow-hidden bg-[#EDEFEF] border border-[#E1E3E6]">
                  {mediaList[safeSlide]?.type === 'video' ? (
                    <video
                      key={mediaList[safeSlide].url}
                      src={mediaList[safeSlide].url}
                      controls
                      className="w-full h-full object-contain bg-black"
                    />
                  ) : (
                    <img
                      src={mediaList[safeSlide]?.url}
                      alt="preview"
                      className="w-full h-full object-cover"
                    />
                  )}

                  <div className="absolute top-2 left-2 px-2.5 py-0.5 rounded-full bg-black/65 text-[11px] font-medium text-white">
                    {safeSlide + 1} / {mediaList.length}
                  </div>

                  <button
                    type="button"
                    onClick={() => handleRemoveMedia(safeSlide)}
                    className="absolute top-2 right-2 p-1.5 rounded-full bg-[#E64646] hover:bg-red-600 text-white cursor-pointer"
                    title="Удалить"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>

                  {mediaList.length > 1 && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewSlideIndex(prev =>
                            prev <= 0 ? mediaList.length - 1 : prev - 1
                          )
                        }
                        className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white/90 hover:bg-white text-[#19191A] flex items-center justify-center shadow-sm cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewSlideIndex(prev =>
                            prev >= mediaList.length - 1 ? 0 : prev + 1
                          )
                        }
                        className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white/90 hover:bg-white text-[#19191A] flex items-center justify-center shadow-sm cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {mediaList.map((item, idx) => (
                    <div
                      key={idx}
                      className="relative aspect-square rounded-lg overflow-hidden bg-[#EDEFEF] border border-[#E1E3E6]"
                    >
                      {item.type === 'video' ? (
                        <video src={item.url} className="w-full h-full object-cover" muted />
                      ) : (
                        <img src={item.url} alt="" className="w-full h-full object-cover" />
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemoveMedia(idx)}
                        className="absolute top-1 right-1 p-1 rounded-full bg-black/70 text-white hover:bg-[#E64646] cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                      <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/60 text-[10px] font-medium text-white">
                        {idx + 1}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,video/*"
            onChange={handleFilesSelected}
            className="hidden"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 relative">
            <div className="flex flex-wrap items-center gap-1.5">
              {mediaList.length < 9 && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3 py-2 rounded-xl bg-white hover:bg-[#EBF3FF]/70 border border-[#ECEFF4] text-xs font-semibold text-[#2C3138] flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Film className="w-4 h-4 text-[#0077FF] shrink-0" />
                  <span>Фото / видео</span>
                </button>
              )}
              {mediaList.length < 9 && (
                <button
                  type="button"
                  onClick={() => setShowPicker(prev => !prev)}
                  className="px-3 py-2 rounded-xl bg-white hover:bg-[#EBF3FF]/70 border border-[#ECEFF4] text-xs font-semibold text-[#2C3138] flex items-center gap-1.5 cursor-pointer transition-colors"
                  title="Добавить эмодзи, стикер или GIF"
                >
                  <Smile className="w-4 h-4 text-[#0077FF] shrink-0" />
                  <span>Стикер / GIF</span>
                </button>
              )}
            </div>

            {showPicker && (
              <div className="absolute left-0 bottom-full mb-2 z-30">
                <ChatEmojiPicker
                  userId={profile?.uid || 'default'}
                  onSelect={emoji => setContent(prev => `${prev}${emoji}`)}
                  onClose={() => setShowPicker(false)}
                  customStickers={customStickers}
                  onSelectSticker={st => {
                    setMediaList(prev =>
                      [...prev, { url: st.imageUrl, type: 'image' as const, isSticker: true }].slice(0, 9)
                    );
                    setShowPicker(false);
                  }}
                  onSelectGif={gif => {
                    setMediaList(prev =>
                      [
                        ...prev,
                        {
                          file: gif.file,
                          url: gif.file ? URL.createObjectURL(gif.file) : gif.url,
                          type: 'image' as const,
                          isGif: true,
                        },
                      ].slice(0, 9)
                    );
                    setShowPicker(false);
                  }}
                  onOpenStickerStudio={() => {
                    setShowPicker(false);
                    setShowStickerStudio(true);
                  }}
                  onDeleteCustomSticker={deleteCustomSticker}
                />
              </div>
            )}

            <button
              type="submit"
              disabled={isPublishing || (!content.trim() && mediaList.length === 0)}
              className="px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow-xs transition-colors"
            >
              {isPublishing ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <Send className="w-4 h-4 shrink-0" />
              )}
              <span>Опубликовать</span>
            </button>
          </div>
        </div>
      </form>

      {showStickerStudio && (
        <StickerStudioModal
          onClose={() => setShowStickerStudio(false)}
          onStickerCreatedAndSend={st => {
            setMediaList(prev =>
              [...prev, { url: st.imageUrl, type: 'image' as const, isSticker: true }].slice(0, 9)
            );
            setShowStickerStudio(false);
          }}
        />
      )}
    </div>
  );
};
