import type { CommunityCategory } from '../types.ts';

export const OFFICIAL_MENDER_COMMUNITY_ID = 'community_mender_official';
export const OFFICIAL_MENDER_COMMUNITY_HANDLE = 'mender_official';

export const COMMUNITY_CATEGORIES: CommunityCategory[] = [
  {
    id: 'cat_tech',
    slug: 'technologies',
    name: 'Технологии',
    description: 'Гаджеты, ИИ, тренды и цифровая среда',
    icon: 'Cpu',
    order: 1,
  },
  {
    id: 'cat_games',
    slug: 'games',
    name: 'Игры',
    description: 'ПК, консоли, киберспорт и инди-проекты',
    icon: 'Gamepad2',
    order: 2,
  },
  {
    id: 'cat_education',
    slug: 'education',
    name: 'Образование',
    description: 'Курсы, языки, карьера и саморазвитие',
    icon: 'GraduationCap',
    order: 3,
  },
  {
    id: 'cat_sport',
    slug: 'sport',
    name: 'Спорт',
    description: 'Футбол, фитнес, бег и активный образ жизни',
    icon: 'Trophy',
    order: 4,
  },
  {
    id: 'cat_music',
    slug: 'music',
    name: 'Музыка',
    description: 'Релизы, плейлисты, концерты и продюсирование',
    icon: 'Music',
    order: 5,
  },
  {
    id: 'cat_cinema',
    slug: 'cinema',
    name: 'Кино и сериалы',
    description: 'Премьеры, обзоры, подборки и обсуждения',
    icon: 'Clapperboard',
    order: 6,
  },
  {
    id: 'cat_science',
    slug: 'science',
    name: 'Наука',
    description: 'Космос, физика, биология и открытия',
    icon: 'Atom',
    order: 7,
  },
  {
    id: 'cat_business',
    slug: 'business',
    name: 'Бизнес',
    description: 'Стартапы, менеджмент, финансы и маркетинг',
    icon: 'Briefcase',
    order: 8,
  },
  {
    id: 'cat_art',
    slug: 'art',
    name: 'Искусство',
    description: 'Дизайн, иллюстрация, фото и архитектура',
    icon: 'Palette',
    order: 9,
  },
  {
    id: 'cat_books',
    slug: 'books',
    name: 'Книги',
    description: 'Литература, рецензии и книжные клубы',
    icon: 'BookOpen',
    order: 10,
  },
  {
    id: 'cat_news',
    slug: 'news',
    name: 'Новости',
    description: 'Актуальные события, обзоры и аналитика',
    icon: 'Newspaper',
    order: 11,
  },
  {
    id: 'cat_travel',
    slug: 'travel',
    name: 'Путешествия',
    description: 'Маршруты, страны, гайды и фотоотчёты',
    icon: 'Compass',
    order: 12,
  },
  {
    id: 'cat_city',
    slug: 'city',
    name: 'Городские сообщества',
    description: 'События городов, локальные чаты и афиши',
    icon: 'Building2',
    order: 13,
  },
  {
    id: 'cat_social',
    slug: 'social',
    name: 'Общение',
    description: 'Клубы по интересам, знакомства и дискуссии',
    icon: 'MessagesSquare',
    order: 14,
  },
  {
    id: 'cat_dev',
    slug: 'development',
    name: 'Разработка',
    description: 'Frontend, backend, мобильная разработка и DevOps',
    icon: 'Code2',
    order: 15,
  },
  {
    id: 'cat_other',
    slug: 'other',
    name: 'Другое',
    description: 'Хобби, локальные проекты и редкие тематики',
    icon: 'Sparkles',
    order: 16,
  },
];

export const COMMUNITY_CATEGORY_IDS = COMMUNITY_CATEGORIES.map((c) => c.id);

export const OFFICIAL_IMPERSONATION_WORDS = [
  'mender',
  'official',
  'admin',
  'administration',
  'support',
  'moderator',
  'mod',
  'staff',
  'security',
  'system',
  'verified',
  'мендер',
  'официаль',
  'админ',
  'администрац',
  'поддержк',
  'модератор',
  'систем',
  'безопасност',
  'верифиц',
];

export function normalizeCommunityHandle(raw: string): string {
  return raw
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
}

export interface CommunityValidationResult {
  ok: boolean;
  error?: string;
  normalizedHandle: string;
  cleanName: string;
}

export function validateCommunityHandleAndName(
  rawName: string,
  rawHandle: string,
  options?: { allowOfficialBypass?: boolean }
): CommunityValidationResult {
  const cleanName = rawName.trim().replace(/\s+/g, ' ');
  const normalizedHandle = normalizeCommunityHandle(rawHandle);

  if (cleanName.length < 3 || cleanName.length > 80) {
    return {
      ok: false,
      error: 'Название сообщества должно быть от 3 до 80 символов.',
      normalizedHandle,
      cleanName,
    };
  }

  if (!/^[a-z0-9_]{3,32}$/.test(normalizedHandle)) {
    return {
      ok: false,
      error: 'Адрес сообщества может содержать только латинские буквы, цифры и «_» (от 3 до 32 символов).',
      normalizedHandle,
      cleanName,
    };
  }

  if (/^_+$/i.test(normalizedHandle) || normalizedHandle.startsWith('_') || normalizedHandle.endsWith('_')) {
    return {
      ok: false,
      error: 'Адрес сообщества не должен начинаться или заканчиваться подчёркиванием.',
      normalizedHandle,
      cleanName,
    };
  }

  if (!options?.allowOfficialBypass) {
    const combined = `${cleanName.toLowerCase()} ${normalizedHandle}`;
    const matched = OFFICIAL_IMPERSONATION_WORDS.find((word) => combined.includes(word));
    if (matched) {
      return {
        ok: false,
        error: `Название или @адрес содержит зарезервированное служебное слово («${matched}»). Официальный статус присваивается только администрацией Mender.`,
        normalizedHandle,
        cleanName,
      };
    }
  }

  return {
    ok: true,
    normalizedHandle,
    cleanName,
  };
}
