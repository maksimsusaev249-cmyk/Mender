import React, { useState } from 'react';
import { useChat } from '../../context/ChatContext';
import { useAuth } from '../../context/AuthContext';
import { useCommunities } from '../../context/CommunityContext';
import {
  MessageSquare,
  Plus,
  Newspaper,
  UserCheck,
  LayoutGrid,
  PhoneCall,
  Users,
  Film,
  Music,
  Search,
  User,
} from 'lucide-react';
import { CreateGroupModal } from '../chats/CreateGroupModal';
import { CreateActionSheet } from './CreateActionSheet';

export type NavItemKey =
  | 'chats'
  | 'people'
  | 'create'
  | 'feed'
  | 'menu'
  | 'calls'
  | 'channels'
  | 'video'
  | 'music'
  | 'search'
  | 'settings';

export const DEFAULT_NAV_ORDER: NavItemKey[] = ['chats', 'people', 'create', 'feed', 'menu'];
export const MIN_NAV_ITEMS = 3;
export const MAX_NAV_ITEMS = 6;

export type NavButtonShape = 'rounded' | 'pill' | 'squircle' | 'square' | 'soft';
export type NavBarStyle = 'glass' | 'solid' | 'float' | 'liquid';
export type NavAccentColor = 'blue' | 'violet' | 'emerald' | 'rose' | 'amber';
export type NavPlusStyle =
  | 'circle'
  | 'squircle'
  | 'pill'
  | 'gradient'
  | 'neon'
  | 'square'
  | 'diamond';

export interface NavAppearanceConfig {
  shape: NavButtonShape;
  showLabels: boolean;
  barStyle: NavBarStyle;
  accent: NavAccentColor;
}

export interface NavCatalogItem {
  id: NavItemKey;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const NAV_BUTTON_CATALOG: NavCatalogItem[] = [
  {
    id: 'chats',
    label: 'Чаты',
    description: 'Личные диалоги и переписка',
    icon: MessageSquare,
  },
  {
    id: 'people',
    label: 'Люди',
    description: 'Контакты, друзья и заявки',
    icon: UserCheck,
  },
  {
    id: 'create',
    label: 'Кнопка «+»',
    description: 'Быстрое создание поста, чата или канала',
    icon: Plus,
  },
  {
    id: 'feed',
    label: 'Новости',
    description: 'Лента публикаций и обновлений',
    icon: Newspaper,
  },
  {
    id: 'menu',
    label: 'Меню',
    description: 'Все разделы и инструменты Mender 8.0',
    icon: LayoutGrid,
  },
  {
    id: 'calls',
    label: 'Звонки',
    description: 'Голосовые и видеозвонки',
    icon: PhoneCall,
  },
  {
    id: 'channels',
    label: 'Сообщества',
    description: 'Каналы, группы и сообщества',
    icon: Users,
  },
  {
    id: 'video',
    label: 'Видео',
    description: 'Просмотр и загрузка роликов',
    icon: Film,
  },
  {
    id: 'music',
    label: 'Музыка',
    description: 'Аудиоплеер и плейлисты Mender',
    icon: Music,
  },
  {
    id: 'search',
    label: 'Поиск',
    description: 'Глобальный поиск по всему Mender',
    icon: Search,
  },
  {
    id: 'settings',
    label: 'Профиль',
    description: 'Моя страница и настройки аккаунта',
    icon: User,
  },
];

export const NAV_ITEM_META: Record<NavItemKey, NavCatalogItem> = NAV_BUTTON_CATALOG.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<NavItemKey, NavCatalogItem>
);

const VALID_NAV_KEYS = new Set<string>(NAV_BUTTON_CATALOG.map(i => i.id));
const VALID_SHAPES = new Set<NavButtonShape>(['rounded', 'pill', 'squircle', 'square', 'soft']);
const VALID_BAR_STYLES = new Set<NavBarStyle>(['glass', 'solid', 'float', 'liquid']);
const VALID_ACCENTS = new Set<NavAccentColor>(['blue', 'violet', 'emerald', 'rose', 'amber']);

export const NAV_GRID_COLS_CLASS: Record<number, string> = {
  3: 'grid-cols-3',
  4: 'grid-cols-4',
  5: 'grid-cols-5',
  6: 'grid-cols-6',
};

export const NAV_ACCENT_CLASSES: Record<
  NavAccentColor,
  {
    name: string;
    hex: string;
    text: string;
    bgSoft: string;
    bgPill: string;
    borderSoft: string;
    plusSoftLight: string;
    plusSoftDark: string;
    plusSolid: string;
    plusRing: string;
    badgeBg: string;
  }
> = {
  blue: {
    name: 'Синий',
    hex: '#0077FF',
    text: 'text-[#0077FF]',
    bgSoft: 'bg-[#0077FF]/12',
    bgPill: 'bg-[#0077FF]/15',
    borderSoft: 'border-[#0077FF]/30',
    plusSoftLight: 'bg-[#EBF3FF] text-[#0077FF]',
    plusSoftDark: 'bg-[#0077FF]/22 text-[#4DA3FF]',
    plusSolid: 'bg-[#0077FF] text-white',
    plusRing: 'ring-2 ring-[#0077FF]/45 shadow-lg shadow-blue-500/35',
    badgeBg: 'bg-[#0077FF]',
  },
  violet: {
    name: 'Фиолетовый',
    hex: '#8B5CF6',
    text: 'text-[#8B5CF6]',
    bgSoft: 'bg-[#8B5CF6]/12',
    bgPill: 'bg-[#8B5CF6]/15',
    borderSoft: 'border-[#8B5CF6]/30',
    plusSoftLight: 'bg-[#F3EEFF] text-[#7C3AED]',
    plusSoftDark: 'bg-[#8B5CF6]/25 text-[#C4B5FD]',
    plusSolid: 'bg-[#8B5CF6] text-white',
    plusRing: 'ring-2 ring-[#8B5CF6]/45 shadow-lg shadow-violet-500/35',
    badgeBg: 'bg-[#8B5CF6]',
  },
  emerald: {
    name: 'Изумрудный',
    hex: '#10B981',
    text: 'text-[#10B981]',
    bgSoft: 'bg-[#10B981]/12',
    bgPill: 'bg-[#10B981]/15',
    borderSoft: 'border-[#10B981]/30',
    plusSoftLight: 'bg-[#E6FAF3] text-[#059669]',
    plusSoftDark: 'bg-[#10B981]/22 text-[#6EE7B7]',
    plusSolid: 'bg-[#10B981] text-white',
    plusRing: 'ring-2 ring-[#10B981]/45 shadow-lg shadow-emerald-500/35',
    badgeBg: 'bg-[#10B981]',
  },
  rose: {
    name: 'Розовый',
    hex: '#EC4899',
    text: 'text-[#EC4899]',
    bgSoft: 'bg-[#EC4899]/12',
    bgPill: 'bg-[#EC4899]/15',
    borderSoft: 'border-[#EC4899]/30',
    plusSoftLight: 'bg-[#FDF0F6] text-[#DB2777]',
    plusSoftDark: 'bg-[#EC4899]/22 text-[#F9A8D4]',
    plusSolid: 'bg-[#EC4899] text-white',
    plusRing: 'ring-2 ring-[#EC4899]/45 shadow-lg shadow-pink-500/35',
    badgeBg: 'bg-[#EC4899]',
  },
  amber: {
    name: 'Янтарный',
    hex: '#F59E0B',
    text: 'text-[#D97706]',
    bgSoft: 'bg-[#F59E0B]/14',
    bgPill: 'bg-[#F59E0B]/18',
    borderSoft: 'border-[#F59E0B]/35',
    plusSoftLight: 'bg-[#FEF6E6] text-[#D97706]',
    plusSoftDark: 'bg-[#F59E0B]/22 text-[#FCD34D]',
    plusSolid: 'bg-[#F59E0B] text-white',
    plusRing: 'ring-2 ring-[#F59E0B]/45 shadow-lg shadow-amber-500/35',
    badgeBg: 'bg-[#F59E0B]',
  },
};

export function parseNavAppearance(raw?: string | null): NavAppearanceConfig {
  const defaults: NavAppearanceConfig = {
    shape: 'rounded',
    showLabels: true,
    barStyle: 'glass',
    accent: 'blue',
  };
  if (!raw || typeof raw !== 'string') return defaults;

  if (!raw.includes('|')) {
    if (VALID_SHAPES.has(raw as NavButtonShape)) {
      return { ...defaults, shape: raw as NavButtonShape };
    }
    return defaults;
  }

  const [rawShape, rawLabels, rawBar, rawAccent] = raw.split('|');
  return {
    shape: VALID_SHAPES.has(rawShape as NavButtonShape)
      ? (rawShape as NavButtonShape)
      : defaults.shape,
    showLabels: rawLabels === '0' ? false : true,
    barStyle: VALID_BAR_STYLES.has(rawBar as NavBarStyle)
      ? (rawBar as NavBarStyle)
      : defaults.barStyle,
    accent: VALID_ACCENTS.has(rawAccent as NavAccentColor)
      ? (rawAccent as NavAccentColor)
      : defaults.accent,
  };
}

export function serializeNavAppearance(cfg: NavAppearanceConfig): string {
  return `${cfg.shape}|${cfg.showLabels ? '1' : '0'}|${cfg.barStyle}|${cfg.accent}`;
}

export function sanitizeNavOrder(rawOrder?: unknown): NavItemKey[] {
  if (!Array.isArray(rawOrder) || rawOrder.length === 0) {
    return [...DEFAULT_NAV_ORDER];
  }
  const unique: NavItemKey[] = [];
  rawOrder.forEach(item => {
    if (
      typeof item === 'string' &&
      VALID_NAV_KEYS.has(item) &&
      !unique.includes(item as NavItemKey) &&
      unique.length < MAX_NAV_ITEMS
    ) {
      unique.push(item as NavItemKey);
    }
  });

  if (unique.length === 0) {
    return [...DEFAULT_NAV_ORDER];
  }
  if (unique.length < MIN_NAV_ITEMS) {
    for (const fallbackKey of DEFAULT_NAV_ORDER) {
      if (!unique.includes(fallbackKey)) {
        unique.push(fallbackKey);
      }
      if (unique.length >= MIN_NAV_ITEMS) break;
    }
  }
  return unique;
}

export function getNavButtonShapeClass(
  shape: NavButtonShape,
  isActive: boolean,
  accent: NavAccentColor,
  compact = false
): string {
  const acc = NAV_ACCENT_CLASSES[accent];
  const pad = compact ? 'p-1' : 'p-1';
  switch (shape) {
    case 'pill':
      return isActive
        ? `rounded-full ${acc.bgPill} px-2.5 py-1`
        : 'rounded-full hover:bg-black/5 dark:hover:bg-white/5 px-2 py-1';
    case 'squircle':
      return isActive
        ? `rounded-2xl ${acc.bgPill} px-2 py-1`
        : 'rounded-2xl hover:bg-black/5 dark:hover:bg-white/5 px-2 py-1';
    case 'square':
      return isActive
        ? `rounded-md ${acc.bgPill} ${pad}`
        : `rounded-md hover:bg-black/5 dark:hover:bg-white/5 ${pad}`;
    case 'soft':
      return isActive
        ? `rounded-xl ${acc.bgPill} border ${acc.borderSoft} ${pad} shadow-xs`
        : `rounded-xl border border-transparent hover:bg-black/5 dark:hover:bg-white/5 ${pad}`;
    case 'rounded':
    default:
      return isActive
        ? `rounded-xl ${acc.bgSoft} ${pad}`
        : `rounded-xl hover:bg-black/5 dark:hover:bg-white/5 ${pad}`;
  }
}

export function getNavPlusStyles(
  plusStyle: string | undefined,
  isDarkMode: boolean,
  accent: NavAccentColor,
  compact = false
): { containerClass: string; iconClass: string } {
  const acc = NAV_ACCENT_CLASSES[accent];
  const baseSize = compact ? 'w-8 h-8' : 'w-9 h-9';
  const pillSize = compact ? 'w-11 h-7' : 'w-12 h-8';
  const diamondSize = compact ? 'w-7 h-7' : 'w-8.5 h-8.5';

  let containerClass = 'flex items-center justify-center transition-transform active:scale-90';
  let iconClass = compact ? 'w-4 h-4 stroke-[2.25]' : 'w-4.5 h-4.5 stroke-[2.25]';

  switch (plusStyle) {
    case 'squircle':
      containerClass += ` ${baseSize} rounded-2xl ${
        isDarkMode ? acc.plusSoftDark : acc.plusSoftLight
      } shadow-xs`;
      break;
    case 'pill':
      containerClass += ` ${pillSize} rounded-full ${
        isDarkMode ? acc.plusSoftDark : acc.plusSoftLight
      } shadow-xs`;
      break;
    case 'gradient':
      containerClass += ` ${baseSize} rounded-2xl bg-gradient-to-tr from-[#0077FF] to-[#8B5CF6] text-white shadow-md shadow-blue-500/30`;
      break;
    case 'neon':
      containerClass += ` ${baseSize} rounded-full ${acc.plusSolid} ${acc.plusRing}`;
      break;
    case 'square':
      containerClass += ` ${baseSize} rounded-lg ${
        isDarkMode ? acc.plusSoftDark : acc.plusSoftLight
      } border ${acc.borderSoft}`;
      break;
    case 'diamond':
      containerClass += ` ${diamondSize} rotate-45 rounded-lg ${acc.plusSolid} shadow-sm`;
      iconClass += ' -rotate-45';
      break;
    case 'circle':
    default:
      containerClass += ` ${baseSize} rounded-full ${
        isDarkMode ? acc.plusSoftDark : acc.plusSoftLight
      }`;
      break;
  }

  return { containerClass, iconClass };
}

export const MobileNav: React.FC = () => {
  const { activeTab, setActiveTab, activeChatId, activeChat, unreadChatsCount } = useChat();
  const { activeClientDialog, totalClientUnreadCount } = useCommunities();
  const { themeMode, privateData } = useAuth();
  const [showCreateSheet, setShowCreateSheet] = useState(false);
  const [createChatModalType, setCreateChatModalType] = useState<
    'direct' | 'group' | 'channel' | null
  >(null);

  const isDarkMode = themeMode === 'dark' || Boolean(privateData?.darkMode);
  const combinedUnreadChatsCount = unreadChatsCount + totalClientUnreadCount;

  // Hide bottom bar when an individual chat or client dialog is open on mobile so composer gets full screen
  if (activeTab === 'chats' && ((activeChatId && activeChat) || activeClientDialog)) {
    return null;
  }

  const sanitizedOrder = sanitizeNavOrder(privateData?.navOrder);
  const appearance = parseNavAppearance(privateData?.navButtonShape);
  const plusStyle = privateData?.navPlusStyle || 'circle';
  const acc = NAV_ACCENT_CLASSES[appearance.accent];

  const isMenuSectionActive =
    activeTab === 'menu' ||
    (!sanitizedOrder.includes(activeTab as NavItemKey) &&
      (activeTab === 'video' ||
        activeTab === 'music' ||
        activeTab === 'calls' ||
        activeTab === 'channels' ||
        activeTab === 'settings'));

  const handleNavButtonClick = (key: NavItemKey) => {
    if (key === 'create') {
      setShowCreateSheet(true);
      return;
    }
    if (key === 'search') {
      window.dispatchEvent(new CustomEvent('mender:open-search'));
      return;
    }
    if (key === 'settings') {
      setActiveTab('settings');
      window.dispatchEvent(new CustomEvent('mender:profile-section', { detail: 'profile' }));
      return;
    }
    setActiveTab(key);
  };

  const renderPlusButton = () => {
    const { containerClass, iconClass } = getNavPlusStyles(
      plusStyle,
      isDarkMode,
      appearance.accent,
      false
    );

    return (
      <button
        key="create"
        type="button"
        onClick={() => setShowCreateSheet(true)}
        aria-label="Создать"
        title="Создать"
        className={`flex flex-col items-center justify-center min-h-[48px] ${acc.text} font-semibold cursor-pointer`}
      >
        <div className={containerClass}>
          <Plus className={iconClass} />
        </div>
      </button>
    );
  };

  const renderNavItem = (key: NavItemKey) => {
    if (key === 'create') {
      return renderPlusButton();
    }

    const meta = NAV_ITEM_META[key];
    if (!meta) return null;
    const Icon = meta.icon;

    const isActive =
      key === 'menu'
        ? isMenuSectionActive
        : key === 'search'
        ? false
        : activeTab === key;

    const isDense = sanitizedOrder.length >= 6;

    return (
      <button
        key={key}
        type="button"
        onClick={() => handleNavButtonClick(key)}
        aria-label={meta.label}
        title={meta.label}
        className={`relative flex flex-col items-center justify-center min-h-[48px] transition-colors cursor-pointer ${
          isActive
            ? `${acc.text} font-semibold`
            : isDarkMode
            ? 'text-[#8C95A6] hover:text-white'
            : 'text-[#717B8C] hover:text-[#18191C]'
        }`}
      >
        <div
          className={`flex flex-col items-center transition-all ${getNavButtonShapeClass(
            appearance.shape,
            isActive,
            appearance.accent
          )}`}
        >
          <div className="relative flex items-center justify-center">
            <Icon className={`${appearance.showLabels ? 'w-5 h-5 mb-0.5' : 'w-5.5 h-5.5'} shrink-0`} />
            {key === 'menu' && appearance.showLabels && (
              <span
                className={`absolute -top-1 -right-3 px-1 rounded-full ${acc.badgeBg} text-white text-[8px] font-bold leading-[12px]`}
              >
                8.0
              </span>
            )}
            {key === 'chats' && combinedUnreadChatsCount > 0 && (!appearance.showLabels || isDense) && (
              <span
                className={`absolute -top-1.5 -right-2.5 min-w-[15px] h-[15px] px-1 rounded-full ${acc.badgeBg} text-white text-[9px] font-bold leading-[15px] text-center tabular-nums`}
              >
                {combinedUnreadChatsCount > 99 ? '99+' : combinedUnreadChatsCount}
              </span>
            )}
          </div>
          {appearance.showLabels && (
            <span
              className={`${
                isDense ? 'text-[10px]' : 'text-[11px]'
              } leading-tight whitespace-nowrap tabular-nums`}
            >
              {key === 'chats' && !isDense && combinedUnreadChatsCount > 0
                ? `Чаты · ${combinedUnreadChatsCount}`
                : meta.label}
            </span>
          )}
        </div>
      </button>
    );
  };

  const gridColsClass = NAV_GRID_COLS_CLASS[sanitizedOrder.length] || 'grid-cols-5';

  const navPositionAndSkinClass =
    appearance.barStyle === 'liquid'
      ? `bottom-2.5 left-2.5 right-2.5 rounded-[26px] border backdrop-blur-2xl backdrop-saturate-150 ${
          isDarkMode
            ? 'bg-[#191D26]/65 border-white/15 text-[#F2F4F8] shadow-[0_12px_34px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.16)]'
            : 'bg-white/62 border-white/80 text-[#18191C] shadow-[0_10px_32px_rgba(15,23,42,0.12),inset_0_1px_1px_rgba(255,255,255,0.95)]'
        }`
      : appearance.barStyle === 'float'
      ? `bottom-2 left-2.5 right-2.5 rounded-2xl border shadow-lg backdrop-blur-lg ${
          isDarkMode
            ? 'bg-[#191B1F]/95 border-[#323640] text-[#F2F4F8]'
            : 'bg-white/95 border-[#DCE2EC] text-[#18191C]'
        }`
      : appearance.barStyle === 'solid'
      ? `bottom-0 left-0 right-0 pb-safe border-t ${
          isDarkMode
            ? 'bg-[#191B1F] border-[#262930] text-[#F2F4F8]'
            : 'bg-white border-[#E1E3E6] text-[#18191C]'
        }`
      : `bottom-0 left-0 right-0 pb-safe border-t backdrop-blur-lg ${
          isDarkMode
            ? 'bg-[#191B1F]/90 border-[#262930] text-[#F2F4F8]'
            : 'bg-white/90 border-[#ECEFF4] text-[#18191C]'
        }`;

  return (
    <>
      <nav
        aria-label="Основная нижняя панель навигации"
        className={`md:hidden fixed min-h-[56px] grid ${gridColsClass} items-center px-1 z-40 select-none transition-colors ${navPositionAndSkinClass}`}
      >
        {sanitizedOrder.map(key => renderNavItem(key))}
      </nav>

      <CreateActionSheet
        isOpen={showCreateSheet}
        onClose={() => setShowCreateSheet(false)}
        onOpenCreateChatModal={type => setCreateChatModalType(type)}
      />

      {createChatModalType && (
        <CreateGroupModal
          defaultType={createChatModalType}
          onClose={() => setCreateChatModalType(null)}
        />
      )}
    </>
  );
};
