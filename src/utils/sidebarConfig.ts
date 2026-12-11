export type SidebarItemId =
  | 'chats'
  | 'people'
  | 'calls'
  | 'feed'
  | 'channels'
  | 'video'
  | 'music'
  | 'menu';

export type SidebarButtonShape = 'rounded' | 'pill' | 'squircle' | 'square' | 'soft';
export type SidebarAccentColor = 'blue' | 'violet' | 'emerald' | 'rose' | 'amber';

export interface SidebarButtonConfig {
  order: SidebarItemId[];
  hiddenIds: SidebarItemId[];
  showGroupLabels: boolean;
  showCreateButton: boolean;
  shape: SidebarButtonShape;
  accent: SidebarAccentColor;
}

export interface SidebarItemMeta {
  id: SidebarItemId;
  label: string;
  description: string;
  group: 'communication' | 'media' | 'ecosystem';
}

export const SIDEBAR_ITEM_CATALOG: SidebarItemMeta[] = [
  {
    id: 'chats',
    label: 'Чаты',
    description: 'Личные диалоги и папки переписок',
    group: 'communication',
  },
  {
    id: 'people',
    label: 'Люди',
    description: 'Друзья, заявки и контакты',
    group: 'communication',
  },
  {
    id: 'calls',
    label: 'Звонки',
    description: 'Голосовые и видеозвонки WebRTC',
    group: 'communication',
  },
  {
    id: 'feed',
    label: 'Новости',
    description: 'Лента публикаций и обновлений',
    group: 'media',
  },
  {
    id: 'channels',
    label: 'Сообщества',
    description: 'Публичные и приватные каналы и группы',
    group: 'media',
  },
  {
    id: 'video',
    label: 'Видео',
    description: 'Mender Видео и видеостудия',
    group: 'media',
  },
  {
    id: 'music',
    label: 'Музыка',
    description: 'Треки и плейлисты Mender',
    group: 'media',
  },
  {
    id: 'menu',
    label: 'Все разделы',
    description: 'Общий хаб экосистемы и поиска',
    group: 'ecosystem',
  },
];

export const DEFAULT_SIDEBAR_ORDER: SidebarItemId[] = [
  'chats',
  'people',
  'calls',
  'feed',
  'channels',
  'video',
  'music',
  'menu',
];

export const DEFAULT_SIDEBAR_CONFIG: SidebarButtonConfig = {
  order: [...DEFAULT_SIDEBAR_ORDER],
  hiddenIds: [],
  showGroupLabels: true,
  showCreateButton: true,
  shape: 'rounded',
  accent: 'blue',
};

const VALID_IDS = new Set<string>(DEFAULT_SIDEBAR_ORDER);
const VALID_SHAPES = new Set<SidebarButtonShape>(['rounded', 'pill', 'squircle', 'square', 'soft']);
const VALID_ACCENTS = new Set<SidebarAccentColor>(['blue', 'violet', 'emerald', 'rose', 'amber']);

export const SIDEBAR_ACCENT_STYLES: Record<
  SidebarAccentColor,
  {
    label: string;
    hex: string;
    activeLight: string;
    activeDark: string;
    activeIcon: string;
    createLight: string;
    createDark: string;
    badgeBg: string;
  }
> = {
  blue: {
    label: 'Синий',
    hex: '#0077FF',
    activeLight: 'bg-[#EBF3FF] text-[#0077FF]',
    activeDark: 'bg-[#0077FF]/18 text-[#60A5FA]',
    activeIcon: 'text-[#0077FF]',
    createLight: 'bg-[#EBF3FF]/85 hover:bg-[#EBF3FF] text-[#0077FF]',
    createDark: 'bg-[#0077FF]/18 hover:bg-[#0077FF]/28 text-[#60A5FA]',
    badgeBg: 'bg-[#0077FF] text-white',
  },
  violet: {
    label: 'Фиолетовый',
    hex: '#8B5CF6',
    activeLight: 'bg-[#F3EEFF] text-[#7C3AED]',
    activeDark: 'bg-[#8B5CF6]/20 text-[#C4B5FD]',
    activeIcon: 'text-[#8B5CF6]',
    createLight: 'bg-[#F3EEFF] hover:bg-[#EAE0FF] text-[#7C3AED]',
    createDark: 'bg-[#8B5CF6]/20 hover:bg-[#8B5CF6]/30 text-[#C4B5FD]',
    badgeBg: 'bg-[#8B5CF6] text-white',
  },
  emerald: {
    label: 'Изумрудный',
    hex: '#10B981',
    activeLight: 'bg-[#E6FAF3] text-[#059669]',
    activeDark: 'bg-[#10B981]/20 text-[#6EE7B7]',
    activeIcon: 'text-[#10B981]',
    createLight: 'bg-[#E6FAF3] hover:bg-[#D4F5E9] text-[#059669]',
    createDark: 'bg-[#10B981]/20 hover:bg-[#10B981]/30 text-[#6EE7B7]',
    badgeBg: 'bg-[#10B981] text-white',
  },
  rose: {
    label: 'Розовый',
    hex: '#EC4899',
    activeLight: 'bg-[#FDF0F6] text-[#DB2777]',
    activeDark: 'bg-[#EC4899]/20 text-[#F9A8D4]',
    activeIcon: 'text-[#EC4899]',
    createLight: 'bg-[#FDF0F6] hover:bg-[#FCE2EE] text-[#DB2777]',
    createDark: 'bg-[#EC4899]/20 hover:bg-[#EC4899]/30 text-[#F9A8D4]',
    badgeBg: 'bg-[#EC4899] text-white',
  },
  amber: {
    label: 'Янтарный',
    hex: '#F59E0B',
    activeLight: 'bg-[#FEF6E6] text-[#D97706]',
    activeDark: 'bg-[#F59E0B]/20 text-[#FCD34D]',
    activeIcon: 'text-[#D97706]',
    createLight: 'bg-[#FEF6E6] hover:bg-[#FDECC8] text-[#D97706]',
    createDark: 'bg-[#F59E0B]/20 hover:bg-[#F59E0B]/30 text-[#FCD34D]',
    badgeBg: 'bg-[#F59E0B] text-white',
  },
};

export function getSidebarShapeClass(shape: SidebarButtonShape): string {
  switch (shape) {
    case 'pill':
      return 'rounded-full';
    case 'squircle':
      return 'rounded-2xl';
    case 'square':
      return 'rounded-md';
    case 'soft':
      return 'rounded-xl border border-black/5 dark:border-white/5';
    case 'rounded':
    default:
      return 'rounded-xl';
  }
}

export function sanitizeSidebarConfig(raw: unknown): SidebarButtonConfig {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_SIDEBAR_CONFIG,
      order: [...DEFAULT_SIDEBAR_ORDER],
      hiddenIds: [],
    };
  }
  const obj = raw as Partial<SidebarButtonConfig>;

  const order: SidebarItemId[] = [];
  if (Array.isArray(obj.order)) {
    obj.order.forEach(item => {
      if (typeof item === 'string' && VALID_IDS.has(item) && !order.includes(item as SidebarItemId)) {
        order.push(item as SidebarItemId);
      }
    });
  }
  DEFAULT_SIDEBAR_ORDER.forEach(id => {
    if (!order.includes(id)) order.push(id);
  });

  const hiddenIds: SidebarItemId[] = [];
  if (Array.isArray(obj.hiddenIds)) {
    obj.hiddenIds.forEach(item => {
      // Keep 'chats' always visible so user cannot lock themselves out of main messenger view
      if (
        typeof item === 'string' &&
        item !== 'chats' &&
        VALID_IDS.has(item) &&
        !hiddenIds.includes(item as SidebarItemId)
      ) {
        hiddenIds.push(item as SidebarItemId);
      }
    });
  }

  return {
    order,
    hiddenIds,
    showGroupLabels: typeof obj.showGroupLabels === 'boolean' ? obj.showGroupLabels : true,
    showCreateButton: typeof obj.showCreateButton === 'boolean' ? obj.showCreateButton : true,
    shape: VALID_SHAPES.has(obj.shape as SidebarButtonShape)
      ? (obj.shape as SidebarButtonShape)
      : 'rounded',
    accent: VALID_ACCENTS.has(obj.accent as SidebarAccentColor)
      ? (obj.accent as SidebarAccentColor)
      : 'blue',
  };
}

function getStorageKey(uid?: string): string {
  return uid ? `mender_sidebar_config_${uid}` : 'mender_sidebar_config_guest';
}

export function loadSidebarConfig(uid?: string): SidebarButtonConfig {
  try {
    const raw = localStorage.getItem(getStorageKey(uid));
    if (!raw) {
      return {
        ...DEFAULT_SIDEBAR_CONFIG,
        order: [...DEFAULT_SIDEBAR_ORDER],
        hiddenIds: [],
      };
    }
    return sanitizeSidebarConfig(JSON.parse(raw));
  } catch {
    return {
      ...DEFAULT_SIDEBAR_CONFIG,
      order: [...DEFAULT_SIDEBAR_ORDER],
      hiddenIds: [],
    };
  }
}

export function saveSidebarConfig(uid: string | undefined, config: SidebarButtonConfig): SidebarButtonConfig {
  const sanitized = sanitizeSidebarConfig(config);
  try {
    localStorage.setItem(getStorageKey(uid), JSON.stringify(sanitized));
    window.dispatchEvent(new CustomEvent('mender:sidebar-config-updated', { detail: sanitized }));
  } catch {
    // ignore storage errors
  }
  return sanitized;
}

export function resetSidebarConfig(uid: string | undefined): SidebarButtonConfig {
  const defaults: SidebarButtonConfig = {
    ...DEFAULT_SIDEBAR_CONFIG,
    order: [...DEFAULT_SIDEBAR_ORDER],
    hiddenIds: [],
  };
  return saveSidebarConfig(uid, defaults);
}
