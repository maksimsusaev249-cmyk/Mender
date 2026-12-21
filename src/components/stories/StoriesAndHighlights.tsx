import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Plus,
  X,
  Film,
  Image as ImageIcon,
  Bookmark,
  Trash2,
  Edit3,
  Lock,
  Loader2,
  ChevronLeft,
  ChevronRight,
  Star,
  Search,
  Shield,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { resolveApiUrl } from '../../utils/api';
import type {
  StoryHighlight,
  StoryHighlightItem,
  StoryItem,
  StoryOwnerType,
} from '../../types';
import { MenderPlusBadge } from '../common/MenderPlusBadge';

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Не удалось прочитать файл'));
    reader.readAsDataURL(file);
  });
}

async function compressImageDataUrl(file: File, maxBytes = 600_000): Promise<string> {
  const raw = await readFileAsDataUrl(file);
  if (raw.length <= maxBytes) return raw;
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1080;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const ratio = Math.min(maxDim / width, maxDim / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(raw.slice(0, maxBytes));
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', 0.78));
    };
    img.onerror = () => resolve(raw);
    img.src = raw;
  });
}

interface StoriesStripProps {
  ownerType?: StoryOwnerType;
  ownerId?: string;
  ownerName?: string;
  canPublish?: boolean;
  publishBlockedReason?: string;
  title?: string;
  className?: string;
}

export const StoriesStrip: React.FC<StoriesStripProps> = ({
  ownerType = 'user',
  ownerId,
  ownerName,
  canPublish = true,
  publishBlockedReason,
  title = 'Истории',
  className = '',
}) => {
  const { profile, menderPlus, getSyncAuthHeader, refreshMenderPlusStatus } = useAuth();
  const effectiveOwnerId = ownerId || profile?.uid || '';

  const [stories, setStories] = useState<StoryItem[]>([]);
  const [quota, setQuota] = useState<{
    usedVideoStoriesToday: number;
    dailyVideoStoryLimit: number;
    remainingVideoStoriesToday: number;
    isMenderPlus: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(false);

  const [showComposer, setShowComposer] = useState(false);
  const [mediaType, setMediaType] = useState<'video' | 'image'>('video');
  const [mediaUrl, setMediaUrl] = useState('');
  const [caption, setCaption] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [viewerGroupIdx, setViewerGroupIdx] = useState<number | null>(null);
  const [viewerStoryIdx, setViewerStoryIdx] = useState(0);

  const loadStories = useCallback(async () => {
    if (!profile?.uid) return;
    setLoading(true);
    try {
      const headers = await getSyncAuthHeader();
      if (!headers.Authorization) return;
      const params = new URLSearchParams();
      if (ownerId) {
        params.set('ownerType', ownerType);
        params.set('ownerId', ownerId);
      }
      const qs = params.toString() ? `?${params.toString()}` : '';
      const res = await fetch(resolveApiUrl(`/api/mender-plus/stories/list${qs}`), {
        headers,
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        stories?: StoryItem[];
        quota?: typeof quota;
      };
      if (Array.isArray(data.stories)) setStories(data.stories);
      if (data.quota) setQuota(data.quota);
    } catch {
      // ignore offline
    } finally {
      setLoading(false);
    }
  }, [profile?.uid, ownerId, ownerType, getSyncAuthHeader]);

  useEffect(() => {
    void loadStories();
  }, [loadStories]);

  const groupedStories = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        ownerType: StoryOwnerType;
        ownerId: string;
        targetName: string;
        targetAvatar: string;
        hasBadge: boolean;
        badgeStyle?: string;
        items: StoryItem[];
      }
    >();
    for (const s of stories) {
      const key = `${s.ownerType}:${s.ownerId}`;
      const existing = map.get(key);
      if (existing) {
        existing.items.push(s);
      } else {
        map.set(key, {
          key,
          ownerType: s.ownerType,
          ownerId: s.ownerId,
          targetName: s.targetName || s.authorName || 'История',
          targetAvatar: s.targetAvatar || s.authorAvatar || '',
          hasBadge: Boolean(s.authorHasMenderPlus),
          badgeStyle: s.authorBadgeStyle,
          items: [s],
        });
      }
    }
    return Array.from(map.values());
  }, [stories]);

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    const isVideo = file.type.startsWith('video/');
    if (isVideo) {
      if (file.size > 580_000) {
        setErrorMsg(
          'Размер видеоролика не должен превышать ~580 КБ (или вставьте короткую ссылку на видео).'
        );
        return;
      }
      const dataUrl = await readFileAsDataUrl(file);
      setMediaType('video');
      setMediaUrl(dataUrl);
    } else {
      const dataUrl = await compressImageDataUrl(file, 580_000);
      setMediaType('image');
      setMediaUrl(dataUrl);
    }
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mediaUrl.trim()) {
      setErrorMsg('Выберите видео/фото или вставьте ссылку на медиа.');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const headers = await getSyncAuthHeader();
      const res = await fetch(resolveApiUrl('/api/mender-plus/stories/publish'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({
          ownerType,
          ownerId: effectiveOwnerId,
          authorName: profile?.displayName,
          authorAvatar: profile?.avatarUrl,
          mediaType,
          mediaUrl: mediaUrl.trim(),
          caption: caption.trim(),
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        story?: StoryItem;
        quota?: typeof quota;
      };
      if (!res.ok || !data.story) {
        setErrorMsg(data.error || 'Не удалось опубликовать историю');
        return;
      }
      setStories(prev => [data.story!, ...prev]);
      if (data.quota) setQuota(data.quota);
      setMediaUrl('');
      setCaption('');
      setShowComposer(false);
      void refreshMenderPlusStatus();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Ошибка публикации истории');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteStory = async (storyId: string) => {
    try {
      const headers = await getSyncAuthHeader();
      const res = await fetch(resolveApiUrl('/api/mender-plus/stories/delete'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({ storyId }),
      });
      if (res.ok) {
        setStories(prev => prev.filter(s => s.storyId !== storyId));
        setViewerGroupIdx(null);
      }
    } catch {
      // ignore
    }
  };

  const activeGroup = viewerGroupIdx !== null ? groupedStories[viewerGroupIdx] || null : null;
  const activeStory = activeGroup ? activeGroup.items[viewerStoryIdx] || null : null;

  const usedVideos = quota?.usedVideoStoriesToday ?? 0;
  const limitVideos = quota?.dailyVideoStoryLimit ?? menderPlus.dailyVideoStoryLimit;

  return (
    <div className={`bg-white border border-[#E1E3E6] rounded-2xl p-4 shadow-xs space-y-3 ${className}`.trim()}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <Film className="w-4 h-4 text-[#0077FF]" />
          <h3 className="text-sm font-bold text-[#19191A]">{title}</h3>
        </div>
        {!canPublish && publishBlockedReason && (
          <span className="text-[11px] text-amber-700 font-semibold flex items-center gap-1">
            <Lock className="w-3 h-3" />
            <span>{publishBlockedReason}</span>
          </span>
        )}
      </div>

      <div className="flex items-center gap-3 overflow-x-auto pb-1 no-scrollbar">
        {canPublish && (
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setShowComposer(true);
            }}
            className="flex flex-col items-center gap-1.5 shrink-0 group cursor-pointer"
          >
            <div className="w-14 h-14 rounded-full border-2 border-dashed border-[#0077FF] bg-[#EBF3FF]/60 group-hover:bg-[#EBF3FF] flex items-center justify-center text-[#0077FF] transition-colors">
              <Plus className="w-5 h-5" />
            </div>
            <span className="text-[11px] font-semibold text-[#0077FF] max-w-[70px] truncate">
              Добавить
            </span>
          </button>
        )}

        {loading && groupedStories.length === 0 && (
          <div className="text-xs text-[#818C99] flex items-center gap-1.5 px-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>Загрузка историй...</span>
          </div>
        )}

        {!loading && groupedStories.length === 0 && (
          <div className="text-xs text-[#818C99] px-1">
            Пока нет активных историй за последние 24 часа.
          </div>
        )}

        {groupedStories.map((grp, gIdx) => (
          <button
            key={grp.key}
            type="button"
            onClick={() => {
              setViewerGroupIdx(gIdx);
              setViewerStoryIdx(0);
            }}
            className="flex flex-col items-center gap-1.5 shrink-0 cursor-pointer group"
          >
            <div className="p-[2px] rounded-full bg-gradient-to-tr from-amber-400 via-fuchsia-500 to-[#0077FF]">
              <div className="w-14 h-14 rounded-full bg-white p-[2px] overflow-hidden">
                {grp.targetAvatar ? (
                  <img
                    src={grp.targetAvatar}
                    alt={grp.targetName}
                    className="w-full h-full rounded-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full rounded-full bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center text-sm font-bold">
                    {grp.targetName.slice(0, 1).toUpperCase()}
                  </div>
                )}
              </div>
            </div>
            <span className="text-[11px] font-medium text-[#19191A] max-w-[72px] truncate flex items-center gap-0.5">
              <span className="truncate">{grp.targetName}</span>
              {grp.hasBadge && (
                <MenderPlusBadge active badgeStyle={grp.badgeStyle} size="xs" />
              )}
            </span>
          </button>
        ))}
      </div>

      {/* Модальное окно создания истории */}
      {showComposer && (
        <div
          className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowComposer(false)}
        >
          <form
            onSubmit={handlePublish}
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl border border-[#E1E3E6] shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-extrabold text-[#19191A]">
                  Новая история{ownerName ? ` · ${ownerName}` : ''}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setShowComposer(false)}
                className="w-8 h-8 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center text-[#656565] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setMediaType('video')}
                className={`flex-1 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                  mediaType === 'video'
                    ? 'bg-[#0077FF] text-white'
                    : 'bg-[#F0F2F5] text-[#656565]'
                }`}
              >
                <Film className="w-3.5 h-3.5" />
                <span>Видеоролик</span>
              </button>
              <button
                type="button"
                onClick={() => setMediaType('image')}
                className={`flex-1 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                  mediaType === 'image'
                    ? 'bg-[#0077FF] text-white'
                    : 'bg-[#F0F2F5] text-[#656565]'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>Фото</span>
              </button>
            </div>

            <label className="block border-2 border-dashed border-[#D3D7DF] hover:border-[#0077FF] rounded-xl p-4 text-center cursor-pointer transition-colors">
              <input
                type="file"
                accept={mediaType === 'video' ? 'video/*' : 'image/*'}
                onChange={handleFilePick}
                className="hidden"
              />
              <span className="text-xs font-semibold text-[#0077FF]">
                Выбрать {mediaType === 'video' ? 'видеофайл' : 'изображение'} с устройства
              </span>
            </label>

            <input
              type="url"
              value={mediaUrl.startsWith('data:') ? '' : mediaUrl}
              onChange={e => setMediaUrl(e.target.value)}
              placeholder="Или вставьте прямую ссылку https://..."
              className="w-full px-3 py-2 rounded-xl border border-[#DCE1E8] text-xs outline-none focus:border-[#0077FF]"
            />

            {mediaUrl && (
              <div className="rounded-xl overflow-hidden bg-black/90 max-h-48 flex items-center justify-center">
                {mediaType === 'video' ? (
                  <video src={mediaUrl} controls className="max-h-48 w-full object-contain" />
                ) : (
                  <img src={mediaUrl} alt="Preview" className="max-h-48 object-contain" />
                )}
              </div>
            )}

            <input
              type="text"
              maxLength={400}
              value={caption}
              onChange={e => setCaption(e.target.value)}
              placeholder="Подпись к истории (необязательно)"
              className="w-full px-3 py-2 rounded-xl border border-[#DCE1E8] text-xs outline-none focus:border-[#0077FF]"
            />

            {errorMsg && (
              <div className="px-3 py-2 rounded-xl bg-[#FFF1F0] border border-[#FECACA] text-xs font-semibold text-[#C62828]">
                {errorMsg}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowComposer(false)}
                className="px-4 py-2 rounded-xl bg-[#F0F2F5] text-xs font-semibold text-[#19191A] cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066DB] text-white text-xs font-bold cursor-pointer disabled:opacity-60 flex items-center gap-1.5"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Опубликовать</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Просмотрщик историй */}
      {activeGroup && activeStory && (
        <div
          className="fixed inset-0 z-[90] bg-black/92 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setViewerGroupIdx(null)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md bg-[#111318] rounded-3xl overflow-hidden shadow-2xl border border-white/10 flex flex-col max-h-[88vh]"
          >
            <div className="p-3.5 flex items-center justify-between gap-2 text-white border-b border-white/10">
              <div className="flex items-center gap-2.5 min-w-0">
                {activeGroup.targetAvatar ? (
                  <img
                    src={activeGroup.targetAvatar}
                    alt={activeGroup.targetName}
                    className="w-8 h-8 rounded-full object-cover"
                  />
                ) : (
                  <div className="w-8 h-8 rounded-full bg-white/15 flex items-center justify-center text-xs font-bold">
                    {activeGroup.targetName.slice(0, 1)}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-xs font-bold flex items-center gap-1 truncate">
                    <span className="truncate">{activeGroup.targetName}</span>
                    {activeStory.authorHasMenderPlus && (
                      <MenderPlusBadge
                        active
                        badgeStyle={activeStory.authorBadgeStyle}
                        size="xs"
                      />
                    )}
                  </div>
                  <div className="text-[10px] text-white/60">
                    {viewerStoryIdx + 1} / {activeGroup.items.length}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {profile?.uid === activeStory.authorId && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteStory(activeStory.storyId)}
                    className="w-8 h-8 rounded-full bg-white/10 hover:bg-rose-500/80 flex items-center justify-center cursor-pointer"
                    title="Удалить историю"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setViewerGroupIdx(null)}
                  className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="relative flex-1 bg-black flex items-center justify-center min-h-[320px]">
              {activeStory.mediaType === 'video' ? (
                <video
                  key={activeStory.storyId}
                  src={activeStory.mediaUrl}
                  controls
                  autoPlay
                  className="max-h-[64vh] w-full object-contain"
                />
              ) : (
                <img
                  src={activeStory.mediaUrl}
                  alt={activeStory.caption || 'Story'}
                  className="max-h-[64vh] w-full object-contain"
                />
              )}
              {viewerStoryIdx > 0 && (
                <button
                  type="button"
                  onClick={() => setViewerStoryIdx(i => Math.max(0, i - 1))}
                  className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/50 text-white flex items-center justify-center cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              )}
              {viewerStoryIdx < activeGroup.items.length - 1 && (
                <button
                  type="button"
                  onClick={() => setViewerStoryIdx(i => i + 1)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/50 text-white flex items-center justify-center cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              )}
            </div>

            {activeStory.caption && (
              <div className="p-3.5 text-xs text-white/90 bg-black/60">{activeStory.caption}</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

interface HighlightsStripProps {
  ownerType: StoryOwnerType;
  ownerId: string;
  ownerName?: string;
  canEdit: boolean;
  className?: string;
  privacyLabel?: string;
  onOpenPrivacy?: () => void;
}

export const HighlightsStrip: React.FC<HighlightsStripProps> = ({
  ownerType,
  ownerId,
  ownerName,
  canEdit,
  className = '',
  privacyLabel,
  onOpenPrivacy,
}) => {
  const { profile, menderPlus, getSyncAuthHeader } = useAuth();
  const [highlights, setHighlights] = useState<StoryHighlight[]>([]);
  const [loading, setLoading] = useState(false);
  const [showAllModal, setShowAllModal] = useState(false);
  const [highlightQuery, setHighlightQuery] = useState('');

  const [editingHighlight, setEditingHighlight] = useState<StoryHighlight | null>(null);
  const [showEditor, setShowEditor] = useState(false);
  const [titleInput, setTitleInput] = useState('');
  const [coverUrlInput, setCoverUrlInput] = useState('');
  const [itemsInput, setItemsInput] = useState<StoryHighlightItem[]>([]);
  const [newItemUrl, setNewItemUrl] = useState('');
  const [newItemType, setNewItemType] = useState<'image' | 'video'>('image');
  const [newItemCaption, setNewItemCaption] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const [viewingHighlight, setViewingHighlight] = useState<StoryHighlight | null>(null);
  const [viewingItemIdx, setViewingItemIdx] = useState(0);

  const loadHighlights = useCallback(async () => {
    if (!ownerId || !profile?.uid) return;
    setLoading(true);
    try {
      const headers = await getSyncAuthHeader();
      if (!headers.Authorization) return;
      const res = await fetch(
        resolveApiUrl(
          `/api/mender-plus/highlights/list?ownerType=${encodeURIComponent(
            ownerType
          )}&ownerId=${encodeURIComponent(ownerId)}`
        ),
        { headers }
      );
      if (!res.ok) return;
      const data = (await res.json()) as { highlights?: StoryHighlight[] };
      if (Array.isArray(data.highlights)) {
        setHighlights(data.highlights);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [ownerType, ownerId, profile?.uid, getSyncAuthHeader]);

  useEffect(() => {
    void loadHighlights();
  }, [loadHighlights]);

  const openCreateModal = () => {
    setErr(null);
    setEditingHighlight(null);
    setTitleInput('');
    setCoverUrlInput('');
    setItemsInput([]);
    setShowEditor(true);
  };

  const openEditModal = (hl: StoryHighlight) => {
    setErr(null);
    setEditingHighlight(hl);
    setTitleInput(hl.title);
    setCoverUrlInput(hl.coverUrl);
    setItemsInput(hl.items || []);
    setShowEditor(true);
  };

  const handleCoverPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const url = await compressImageDataUrl(file, 400_000);
    setCoverUrlInput(url);
  };

  const handleAddStoryItemFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErr(null);
    const isVideo = file.type.startsWith('video/');
    if (isVideo && file.size > 580_000) {
      setErr('Видео для подборки должно быть до ~580 КБ или указано по ссылке.');
      return;
    }
    const url = isVideo
      ? await readFileAsDataUrl(file)
      : await compressImageDataUrl(file, 500_000);
    setItemsInput(prev => [
      ...prev,
      {
        storyId: `hl_item_${Date.now().toString(36)}`,
        mediaType: isVideo ? 'video' : 'image',
        mediaUrl: url,
        caption: newItemCaption.trim(),
        createdAtMs: Date.now(),
      },
    ]);
    setNewItemCaption('');
  };

  const handleAddItemByUrl = () => {
    if (!newItemUrl.trim()) return;
    setItemsInput(prev => [
      ...prev,
      {
        storyId: `hl_item_${Date.now().toString(36)}`,
        mediaType: newItemType,
        mediaUrl: newItemUrl.trim(),
        caption: newItemCaption.trim(),
        createdAtMs: Date.now(),
      },
    ]);
    setNewItemUrl('');
    setNewItemCaption('');
  };

  const handleSaveHighlight = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!titleInput.trim()) {
      setErr('Укажите название подборки');
      return;
    }
    setSaving(true);
    setErr(null);
    try {
      const headers = await getSyncAuthHeader();
      const res = await fetch(resolveApiUrl('/api/mender-plus/highlights/save'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({
          highlightId: editingHighlight?.highlightId,
          ownerType,
          ownerId,
          title: titleInput.trim(),
          coverUrl: coverUrlInput.trim(),
          items: itemsInput,
        }),
      });
      const data = (await res.json()) as { error?: string; highlight?: StoryHighlight };
      if (!res.ok || !data.highlight) {
        setErr(data.error || 'Не удалось сохранить подборку');
        return;
      }
      setHighlights(prev => {
        const filtered = prev.filter(h => h.highlightId !== data.highlight!.highlightId);
        return [data.highlight!, ...filtered];
      });
      setShowEditor(false);
    } catch (error: any) {
      setErr(error?.message || 'Ошибка сохранения подборки');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteHighlight = async (highlightId: string) => {
    setErr(null);
    try {
      const headers = await getSyncAuthHeader();
      const res = await fetch(resolveApiUrl('/api/mender-plus/highlights/delete'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({ highlightId }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErr(data.error || 'Не удалось удалить подборку');
        return;
      }
      setHighlights(prev => prev.filter(h => h.highlightId !== highlightId));
      setShowEditor(false);
      setViewingHighlight(null);
    } catch {
      // ignore
    }
  };

  const filteredHighlights = useMemo(() => {
    const q = highlightQuery.trim().toLowerCase();
    if (!q) return highlights;
    return highlights.filter(h => h.title.toLowerCase().includes(q));
  }, [highlights, highlightQuery]);

  return (
    <div className={`space-y-2.5 ${className}`.trim()}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 min-w-0">
          <Bookmark className="w-4 h-4 text-amber-500 shrink-0" />
          <h4 className="text-xs font-bold text-[#19191A] truncate">
            Актуальное ({highlights.length})
          </h4>
          {canEdit && privacyLabel && (
            <button
              type="button"
              onClick={onOpenPrivacy}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F0F2F5] hover:bg-[#E5E7EB] text-[10px] font-semibold text-[#656565] cursor-pointer shrink-0"
              title="Кто может смотреть Актуальное"
            >
              <Shield className="w-3 h-3 text-[#0077FF]" />
              <span>{privacyLabel}</span>
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            setHighlightQuery('');
            setShowAllModal(true);
          }}
          className="px-2.5 py-1 rounded-lg bg-[#F0F2F5] hover:bg-[#E5E7EB] text-[#19191A] text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors shrink-0"
        >
          <span>Подробнее</span>
          <ChevronRight className="w-3.5 h-3.5 text-[#0077FF]" />
        </button>
      </div>

      <div className="flex items-center gap-3 overflow-x-auto pb-1 no-scrollbar">
        {canEdit && (
          <button
            type="button"
            onClick={openCreateModal}
            className="flex flex-col items-center gap-1.5 shrink-0 cursor-pointer group"
          >
            <div className="w-14 h-14 rounded-full border-2 border-dashed border-amber-400 bg-amber-50/70 group-hover:bg-amber-100/70 flex items-center justify-center text-amber-600 transition-colors">
              <Plus className="w-5 h-5" />
            </div>
            <span className="text-[11px] font-semibold text-amber-700 max-w-[70px] truncate">
              Создать
            </span>
          </button>
        )}

        {loading && highlights.length === 0 && (
          <span className="text-xs text-[#818C99]">Загрузка...</span>
        )}

        {!loading && highlights.length === 0 && (
          <span className="text-xs text-[#818C99]">
            {canEdit
              ? 'Создайте первую подборку «Актуальное» с обложкой и историями.'
              : 'Подборки «Актуальное» пока отсутствуют.'}
          </span>
        )}

        {highlights.map(hl => (
          <div key={hl.highlightId} className="flex flex-col items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                setViewingHighlight(hl);
                setViewingItemIdx(0);
              }}
              className="w-14 h-14 rounded-full p-[2px] border-2 border-amber-400 bg-white overflow-hidden cursor-pointer hover:scale-105 transition-transform"
              title={hl.title}
            >
              {hl.coverUrl ? (
                <img
                  src={hl.coverUrl}
                  alt={hl.title}
                  className="w-full h-full rounded-full object-cover"
                />
              ) : (
                <div className="w-full h-full rounded-full bg-amber-50 text-amber-600 flex items-center justify-center">
                  <Star className="w-5 h-5" />
                </div>
              )}
            </button>
            <div className="flex items-center gap-1 max-w-[78px]">
              <span className="text-[11px] font-medium text-[#19191A] truncate">{hl.title}</span>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => openEditModal(hl)}
                  className="text-[#818C99] hover:text-[#0077FF] cursor-pointer shrink-0"
                  title="Редактировать"
                >
                  <Edit3 className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Полноэкранное окно «Подробнее» — все подборки Актуального */}
      {showAllModal &&
        createPortal(
          <div
            className="fixed inset-0 z-[240] bg-black/55 backdrop-blur-xs flex items-stretch sm:items-center justify-center p-0 sm:p-6"
            onClick={e => {
              e.stopPropagation();
              setShowAllModal(false);
            }}
          >
            <div
              onClick={e => e.stopPropagation()}
              className="w-full h-full sm:max-w-2xl sm:h-[calc(100dvh-3rem)] bg-white sm:border sm:border-[#E1E3E6] rounded-none sm:rounded-2xl shadow-2xl text-[#19191A] flex flex-col overflow-hidden"
            >
              <div className="px-4 sm:px-5 py-3.5 border-b border-[#E1E3E6] bg-[#F7F8FA] flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-500 flex items-center justify-center shrink-0">
                    <Bookmark className="w-4.5 h-4.5" />
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-[#19191A] truncate">
                      Актуальное ({highlights.length})
                    </h4>
                    <p className="text-[11px] text-[#818C99] truncate">
                      {ownerName || 'Подборки историй'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => openCreateModal()}
                      className="px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-700 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Создать</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowAllModal(false)}
                    className="p-2 rounded-xl text-[#818C99] hover:text-[#19191A] hover:bg-[#EDEFEF] cursor-pointer"
                    title="Закрыть"
                  >
                    <X className="w-4.5 h-4.5" />
                  </button>
                </div>
              </div>

              {canEdit && privacyLabel && (
                <div className="px-4 sm:px-5 py-2 border-b border-[#E1E3E6] bg-[#F7F8FA] flex items-center justify-between gap-2 text-[11px] shrink-0">
                  <div className="flex items-center gap-1.5 text-[#818C99] min-w-0">
                    <Shield className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />
                    <span className="truncate">
                      Кто видит «Актуальное»: <strong className="text-[#19191A]">{privacyLabel}</strong>
                    </span>
                  </div>
                  {onOpenPrivacy && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowAllModal(false);
                        onOpenPrivacy();
                      }}
                      className="text-[#0077FF] font-semibold hover:underline cursor-pointer shrink-0"
                    >
                      Изменить
                    </button>
                  )}
                </div>
              )}

              <div className="px-4 sm:px-5 pt-3 pb-2 shrink-0">
                <div className="relative flex items-center">
                  <Search className="w-4 h-4 text-[#818C99] absolute left-3 pointer-events-none" />
                  <input
                    type="text"
                    value={highlightQuery}
                    onChange={e => setHighlightQuery(e.target.value)}
                    placeholder="Найти подборку по названию..."
                    className="w-full pl-9 pr-8 py-2 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] focus:border-[#0077FF] text-xs text-[#19191A] placeholder-[#818C99] outline-none"
                  />
                  {highlightQuery && (
                    <button
                      type="button"
                      onClick={() => setHighlightQuery('')}
                      className="p-1 rounded-md text-[#818C99] hover:text-[#19191A] absolute right-2 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-5 pb-5 pt-1">
                {loading && highlights.length === 0 ? (
                  <div className="py-12 flex items-center justify-center gap-2 text-xs text-[#818C99]">
                    <Loader2 className="w-4 h-4 animate-spin text-[#0077FF]" />
                    <span>Загрузка...</span>
                  </div>
                ) : filteredHighlights.length === 0 ? (
                  <div className="py-12 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] text-center space-y-2 px-4">
                    <Bookmark className="w-8 h-8 text-amber-500 mx-auto opacity-80" />
                    <div className="text-xs font-bold text-[#19191A]">
                      {highlightQuery.trim()
                        ? 'Подборки не найдены'
                        : 'Подборок «Актуальное» пока нет'}
                    </div>
                    {!highlightQuery.trim() && (
                      <p className="text-[11px] text-[#818C99] max-w-xs mx-auto">
                        {canEdit
                          ? 'Создайте первую подборку с обложкой и сохраняйте туда лучшие истории.'
                          : 'Здесь появятся сохранённые подборки историй.'}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {filteredHighlights.map(hl => {
                      const cover = hl.coverUrl || hl.items?.[0]?.mediaUrl || '';
                      return (
                        <div
                          key={hl.highlightId}
                          className="rounded-2xl border border-[#E1E3E6] bg-[#F7F8FA] overflow-hidden flex flex-col"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setViewingHighlight(hl);
                              setViewingItemIdx(0);
                            }}
                            className="relative aspect-[3/4] bg-[#19191A] overflow-hidden cursor-pointer group"
                          >
                            {cover ? (
                              <img
                                src={cover}
                                alt={hl.title}
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center bg-amber-50 text-amber-500">
                                <Star className="w-8 h-8" />
                              </div>
                            )}
                            <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/80 to-transparent text-left text-white">
                              <div className="text-xs font-bold truncate">{hl.title}</div>
                              <div className="text-[10px] text-white/80">
                                {hl.items?.length || 0} историй
                              </div>
                            </div>
                          </button>
                          {canEdit && (
                            <div className="px-2 py-1.5 flex items-center justify-between gap-1 border-t border-[#E1E3E6]">
                              <button
                                type="button"
                                onClick={() => openEditModal(hl)}
                                className="flex-1 py-1 rounded-lg text-[11px] font-semibold text-[#0077FF] hover:bg-[#EBF3FF] flex items-center justify-center gap-1 cursor-pointer"
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>Изменить</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteHighlight(hl.highlightId)}
                                className="p-1.5 rounded-lg text-[#818C99] hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                title="Удалить подборку"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Модальное окно создания/редактирования Актуального */}
      {showEditor &&
        createPortal(
        <div
          className="fixed inset-0 z-[250] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowEditor(false)}
        >
          <form
            onSubmit={handleSaveHighlight}
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl border border-[#E1E3E6] shadow-2xl p-5 space-y-3.5 max-h-[88vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-extrabold text-[#19191A]">
                {editingHighlight ? 'Редактировать «Актуальное»' : 'Новое «Актуальное»'}
              </h4>
              <button
                type="button"
                onClick={() => setShowEditor(false)}
                className="w-8 h-8 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center text-[#656565] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-[#656565]">Название подборки</label>
              <input
                type="text"
                maxLength={60}
                value={titleInput}
                onChange={e => setTitleInput(e.target.value)}
                placeholder="Например: Путешествия"
                className="w-full px-3 py-2 rounded-xl border border-[#DCE1E8] text-xs outline-none focus:border-[#0077FF]"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-[#656565]">Обложка</label>
              <div className="flex items-center gap-2">
                <label className="px-3 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E5E7EB] text-xs font-semibold text-[#19191A] cursor-pointer shrink-0">
                  <input type="file" accept="image/*" onChange={handleCoverPick} className="hidden" />
                  <span>Загрузить</span>
                </label>
                <input
                  type="url"
                  value={coverUrlInput.startsWith('data:') ? '' : coverUrlInput}
                  onChange={e => setCoverUrlInput(e.target.value)}
                  placeholder="Или ссылка на обложку"
                  className="flex-1 px-3 py-2 rounded-xl border border-[#DCE1E8] text-xs outline-none focus:border-[#0077FF]"
                />
              </div>
            </div>

            <div className="space-y-2 border-t border-[#ECEEF2] pt-3">
              <div className="text-[11px] font-bold text-[#656565]">
                Истории в подборке ({itemsInput.length})
              </div>
              <div className="flex gap-1.5">
                <select
                  value={newItemType}
                  onChange={e => setNewItemType(e.target.value as 'image' | 'video')}
                  className="px-2 py-1.5 rounded-lg border border-[#DCE1E8] text-xs"
                >
                  <option value="image">Фото</option>
                  <option value="video">Видео</option>
                </select>
                <input
                  type="url"
                  value={newItemUrl}
                  onChange={e => setNewItemUrl(e.target.value)}
                  placeholder="Ссылка на фото/видео"
                  className="flex-1 px-2.5 py-1.5 rounded-lg border border-[#DCE1E8] text-xs outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddItemByUrl}
                  className="px-2.5 py-1.5 rounded-lg bg-[#EBF3FF] text-[#0077FF] text-xs font-bold cursor-pointer"
                >
                  +
                </button>
              </div>

              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F0F2F5] hover:bg-[#E5E7EB] text-xs font-semibold cursor-pointer">
                <input
                  type="file"
                  accept="image/*,video/*"
                  onChange={handleAddStoryItemFile}
                  className="hidden"
                />
                <Plus className="w-3.5 h-3.5" />
                <span>Добавить файл с устройства</span>
              </label>

              {itemsInput.length > 0 && (
                <div className="grid grid-cols-3 gap-2 pt-1">
                  {itemsInput.map((it, idx) => (
                    <div
                      key={`${it.storyId}_${idx}`}
                      className="relative rounded-lg overflow-hidden border border-[#E1E3E6] h-16 bg-[#111]"
                    >
                      {it.mediaType === 'video' ? (
                        <video src={it.mediaUrl} className="w-full h-full object-cover" />
                      ) : (
                        <img src={it.mediaUrl} alt="" className="w-full h-full object-cover" />
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setItemsInput(prev => prev.filter((_, i) => i !== idx))
                        }
                        className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {err && (
              <div className="px-3 py-2 rounded-xl bg-[#FFF1F0] border border-[#FECACA] text-xs font-semibold text-[#C62828]">
                {err}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-1">
              {editingHighlight ? (
                <button
                  type="button"
                  onClick={() => void handleDeleteHighlight(editingHighlight.highlightId)}
                  className="px-3 py-2 rounded-xl bg-[#FFEAEA] hover:bg-[#FFD6D6] text-xs font-semibold text-[#E64646] cursor-pointer"
                >
                  Удалить
                </button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowEditor(false)}
                  className="px-3 py-2 rounded-xl bg-[#F0F2F5] text-xs font-semibold text-[#19191A] cursor-pointer"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066DB] text-white text-xs font-bold cursor-pointer disabled:opacity-60 flex items-center gap-1.5"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Сохранить</span>
                </button>
              </div>
            </div>
          </form>
        </div>,
        document.body
      )}

      {/* Просмотрщик подборки Актуального */}
      {viewingHighlight &&
        createPortal(
        <div
          className="fixed inset-0 z-[260] bg-black/92 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setViewingHighlight(null)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md bg-[#111318] rounded-3xl overflow-hidden shadow-2xl border border-white/10 flex flex-col max-h-[88vh]"
          >
            <div className="p-3.5 flex items-center justify-between gap-2 text-white border-b border-white/10">
              <div className="min-w-0">
                <div className="text-xs font-bold truncate">{viewingHighlight.title}</div>
                <div className="text-[10px] text-white/60">
                  {viewingHighlight.items.length > 0
                    ? `${viewingItemIdx + 1} / ${viewingHighlight.items.length}`
                    : 'Пустая подборка'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewingHighlight(null)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="relative flex-1 bg-black flex items-center justify-center min-h-[300px]">
              {viewingHighlight.items.length === 0 ? (
                <div className="text-xs text-white/60 p-6 text-center">
                  В этой подборке пока нет историй.
                </div>
              ) : viewingHighlight.items[viewingItemIdx]?.mediaType === 'video' ? (
                <video
                  src={viewingHighlight.items[viewingItemIdx].mediaUrl}
                  controls
                  autoPlay
                  className="max-h-[64vh] w-full object-contain"
                />
              ) : (
                <img
                  src={viewingHighlight.items[viewingItemIdx]?.mediaUrl}
                  alt={viewingHighlight.title}
                  className="max-h-[64vh] w-full object-contain"
                />
              )}

              {viewingItemIdx > 0 && (
                <button
                  type="button"
                  onClick={() => setViewingItemIdx(i => Math.max(0, i - 1))}
                  className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/50 text-white flex items-center justify-center cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              )}
              {viewingItemIdx < viewingHighlight.items.length - 1 && (
                <button
                  type="button"
                  onClick={() => setViewingItemIdx(i => i + 1)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/50 text-white flex items-center justify-center cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
