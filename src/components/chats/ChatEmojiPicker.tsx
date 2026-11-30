import React, { useState } from 'react';
import { Plus, Smile, Sparkles, Sticker, Trash2, X } from 'lucide-react';
import { CustomSticker } from '../../types';

interface ChatEmojiPickerProps {
  onSelect: (emoji: string) => void;
  onClose: () => void;
  customStickers?: CustomSticker[];
  onSelectSticker?: (sticker: { imageUrl: string; name: string; emojiTag?: string }) => void;
  onOpenStickerStudio?: () => void;
  onDeleteCustomSticker?: (stickerId: string) => void;
}

const makeSvgStickerUrl = (
  bgFrom: string,
  bgTo: string,
  emoji: string,
  label: string
): string => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${bgFrom}"/>
        <stop offset="100%" stop-color="${bgTo}"/>
      </linearGradient>
    </defs>
    <rect x="14" y="14" width="228" height="228" rx="64" fill="url(#g)" stroke="#FFFFFF" stroke-width="10"/>
    <text x="128" y="132" text-anchor="middle" font-size="92">${emoji}</text>
    <rect x="38" y="176" width="180" height="44" rx="22" fill="#FFFFFF"/>
    <text x="128" y="205" text-anchor="middle" font-family="Arial, sans-serif" font-weight="800" font-size="24" fill="#18191C">${label}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};

const BUILTIN_STICKERS = [
  {
    id: 'builtin_hi',
    name: 'Привет!',
    emojiTag: '👋',
    imageUrl: makeSvgStickerUrl('#0077FF', '#38BDF8', '👋', 'ПРИВЕТ!'),
  },
  {
    id: 'builtin_super',
    name: 'Супер!',
    emojiTag: '🤩',
    imageUrl: makeSvgStickerUrl('#8B5CF6', '#EC4899', '🤩', 'СУПЕР!'),
  },
  {
    id: 'builtin_fire',
    name: 'Огонь!',
    emojiTag: '🔥',
    imageUrl: makeSvgStickerUrl('#F97316', '#EF4444', '🔥', 'ОГОНЬ!'),
  },
  {
    id: 'builtin_like',
    name: 'Лайк!',
    emojiTag: '👍',
    imageUrl: makeSvgStickerUrl('#10B981', '#06B6D4', '👍', 'ЛАЙК!'),
  },
  {
    id: 'builtin_haha',
    name: 'Хаха!',
    emojiTag: '😂',
    imageUrl: makeSvgStickerUrl('#F59E0B', '#F97316', '😂', 'ХАХА!'),
  },
  {
    id: 'builtin_ok',
    name: 'Ок!',
    emojiTag: '👌',
    imageUrl: makeSvgStickerUrl('#1E293B', '#334155', '👌', 'ОК!'),
  },
];

const EMOJI_CATEGORIES = [
  {
    id: 'popular',
    label: 'Частые',
    emojis: [
      '😀', '😂', '🥰', '😍', '😎', '🤔', '😅', '😭',
      '👍', '👎', '❤️', '🔥', '🎉', '👏', '🙏', '✨',
      '👌', '🤝', '💪', '🤩', '🥳', '😴', '🤯', '💯',
    ],
  },
  {
    id: 'faces',
    label: 'Эмоции',
    emojis: [
      '😊', '😇', '🙂', '😉', '😌', '😋', '😜', '🤪',
      '🤨', '🧐', '🤓', '😏', '😒', '😞', '😔', '😟',
      '😕', '🙁', '😣', '😖', '😫', '😩', '🥺', '😤',
      '😠', '😡', '🤬', '😳', '🥵', '🥶', '😱', '🤗',
    ],
  },
  {
    id: 'gestures',
    label: 'Жесты',
    emojis: [
      '👋', '🤚', '🖐️', '✋', '🖖', '👌', '🤏', '✌️',
      '🤞', '🤟', '🤘', '🤙', '👈', '👉', '👆', '👇',
      '☝️', '👍', '👎', '✊', '👊', '🤛', '🤜', '👏',
      '🙌', '👐', '🤲', '🤝', '🙏', '✍️', '💪', '👀',
    ],
  },
  {
    id: 'objects',
    label: 'Символы',
    emojis: [
      '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍',
      '💔', '❣️', '💕', '💞', '💓', '💗', '💖', '💘',
      '⭐', '🌟', '⚡', '🔥', '💥', '❄️', '🌈', '☕',
      '🎵', '🎧', '🎬', '📸', '🚀', '💎', '✅', '⚡',
    ],
  },
];

export const ChatEmojiPicker: React.FC<ChatEmojiPickerProps> = ({
  onSelect,
  onClose,
  customStickers = [],
  onSelectSticker,
  onOpenStickerStudio,
  onDeleteCustomSticker,
}) => {
  const [activeTab, setActiveTab] = useState<'emoji' | 'stickers'>('emoji');
  const [activeCategory, setActiveCategory] = useState(EMOJI_CATEGORIES[0].id);

  const currentList =
    EMOJI_CATEGORIES.find(c => c.id === activeCategory)?.emojis || EMOJI_CATEGORIES[0].emojis;

  return (
    <div
      onClick={e => e.stopPropagation()}
      className="w-[304px] sm:w-[336px] bg-white border border-[#E1E3E6] rounded-2xl shadow-xl overflow-hidden text-[#19191A]"
    >
      {/* Top Mode Switch: Emoji / Stickers */}
      <div className="px-2.5 py-2 border-b border-[#E1E3E6] bg-[#F7F8FA] flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 bg-[#ECEFF4] p-0.5 rounded-xl flex-1">
          <button
            type="button"
            onClick={() => setActiveTab('emoji')}
            className={`flex-1 py-1 px-2 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === 'emoji'
                ? 'bg-white text-[#19191A] shadow-2xs'
                : 'text-[#626D7A] hover:text-[#19191A]'
            }`}
          >
            <Smile className="w-3.5 h-3.5" />
            <span>Эмодзи</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('stickers')}
            className={`flex-1 py-1 px-2 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === 'stickers'
                ? 'bg-white text-[#0077FF] shadow-2xs'
                : 'text-[#626D7A] hover:text-[#19191A]'
            }`}
          >
            <Sticker className="w-3.5 h-3.5" />
            <span>Стикеры</span>
            {customStickers.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-[#EBF3FF] text-[#0077FF] text-[10px] font-bold tabular-nums">
                {customStickers.length}
              </span>
            )}
          </button>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-lg text-[#818C99] hover:text-[#19191A] hover:bg-[#EDEFEF] cursor-pointer shrink-0"
          title="Закрыть"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {activeTab === 'emoji' ? (
        <>
          <div className="px-3 py-1.5 border-b border-[#ECEFF4] bg-white flex items-center gap-1 overflow-x-auto no-scrollbar">
            {EMOJI_CATEGORIES.map(cat => {
              const isActive = cat.id === activeCategory;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setActiveCategory(cat.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#0077FF] text-white'
                      : 'text-[#626D7A] hover:bg-[#EDEFEF] hover:text-[#19191A]'
                  }`}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>

          <div className="p-2.5 grid grid-cols-8 gap-1 max-h-56 overflow-y-auto">
            {currentList.map((emoji, idx) => (
              <button
                key={`${emoji}-${idx}`}
                type="button"
                onClick={() => onSelect(emoji)}
                className="h-9 w-9 flex items-center justify-center rounded-lg text-lg hover:bg-[#F2F3F5] active:scale-90 transition-transform cursor-pointer"
              >
                {emoji}
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="p-2.5 max-h-72 overflow-y-auto space-y-3">
          {onOpenStickerStudio && (
            <button
              type="button"
              onClick={onOpenStickerStudio}
              className="w-full py-2 px-3 rounded-xl bg-[#EBF3FF] hover:bg-[#DCEBFF] text-[#0077FF] text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Создать свой стикер</span>
            </button>
          )}

          {/* Custom User Stickers */}
          <div>
            <div className="flex items-center justify-between px-1 mb-1.5">
              <span className="text-[11px] font-bold text-[#626D7A] uppercase tracking-wider flex items-center gap-1">
                <Sparkles className="w-3 h-3 text-[#0077FF]" />
                <span>Мои стикеры</span>
              </span>
              <span className="text-[10px] text-[#818C99] tabular-nums">
                {customStickers.length}
              </span>
            </div>

            {customStickers.length === 0 ? (
              <div className="p-3 rounded-xl bg-[#F7F8FA] border border-dashed border-[#D3D8E0] text-center space-y-1">
                <p className="text-xs font-medium text-[#626D7A]">
                  Своих стикеров пока нет
                </p>
                <p className="text-[11px] text-[#818C99]">
                  Создайте стикер из фото с вырезкой фона или нарисуйте свой!
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {customStickers.map(st => (
                  <div
                    key={st.stickerId}
                    className="group relative rounded-xl bg-[#F7F8FA] hover:bg-[#EBF3FF]/70 border border-[#ECEFF4] p-1.5 flex flex-col items-center transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        onSelectSticker?.({
                          imageUrl: st.imageUrl,
                          name: st.name,
                          emojiTag: st.emojiTag,
                        })
                      }
                      className="w-full flex flex-col items-center cursor-pointer"
                      title={st.name}
                    >
                      <img
                        src={st.imageUrl}
                        alt={st.name}
                        className="w-16 h-16 object-contain group-hover:scale-105 transition-transform"
                      />
                      <span className="mt-1 text-[10px] font-medium text-[#626D7A] truncate w-full text-center">
                        {st.name}
                      </span>
                    </button>
                    {onDeleteCustomSticker && (
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          onDeleteCustomSticker(st.stickerId);
                        }}
                        className="absolute top-1 right-1 w-5 h-5 rounded-full bg-white/95 border border-[#E1E3E6] text-[#818C99] hover:text-red-600 hover:border-red-200 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center cursor-pointer shadow-2xs"
                        title="Удалить стикер"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Built-in Mender Stickers */}
          <div>
            <div className="px-1 mb-1.5 text-[11px] font-bold text-[#626D7A] uppercase tracking-wider">
              Стикеры Mender
            </div>
            <div className="grid grid-cols-3 gap-2">
              {BUILTIN_STICKERS.map(st => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() =>
                    onSelectSticker?.({
                      imageUrl: st.imageUrl,
                      name: st.name,
                      emojiTag: st.emojiTag,
                    })
                  }
                  className="group rounded-xl bg-[#F7F8FA] hover:bg-[#EBF3FF]/70 border border-[#ECEFF4] p-1.5 flex flex-col items-center transition-colors cursor-pointer"
                  title={st.name}
                >
                  <img
                    src={st.imageUrl}
                    alt={st.name}
                    className="w-16 h-16 object-contain group-hover:scale-105 transition-transform"
                  />
                  <span className="mt-1 text-[10px] font-medium text-[#626D7A] truncate w-full text-center">
                    {st.name}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

