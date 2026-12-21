import type { ContentPrivacyLevel } from '../types';

export interface ContentPrivacyOption {
  id: ContentPrivacyLevel;
  label: string;
  description: string;
}

export const CONTENT_PRIVACY_OPTIONS: ContentPrivacyOption[] = [
  {
    id: 'everyone',
    label: 'Все',
    description: 'Доступно любому пользователю в вашем профиле',
  },
  {
    id: 'followers',
    label: 'Подписчики',
    description: 'Видят ваши подписчики и друзья',
  },
  {
    id: 'friends',
    label: 'Друзья',
    description: 'Видят только взаимные друзья',
  },
  {
    id: 'only_me',
    label: 'Только я',
    description: 'Видно только вам в вашем профиле',
  },
  {
    id: 'nobody',
    label: 'Никто',
    description: 'Скрыто от всех пользователей',
  },
];

export function getContentPrivacyLabel(level?: ContentPrivacyLevel | null): string {
  switch (level) {
    case 'followers':
      return 'Подписчики';
    case 'friends':
      return 'Друзья';
    case 'only_me':
      return 'Только я';
    case 'nobody':
      return 'Никто';
    case 'everyone':
    default:
      return 'Все';
  }
}

export function canViewContentByPrivacy(
  level: ContentPrivacyLevel | undefined | null,
  viewer: {
    isOwner: boolean;
    isFriend: boolean;
    isFollower: boolean;
  }
): boolean {
  if (viewer.isOwner) return true;
  switch (level) {
    case 'followers':
      return viewer.isFriend || viewer.isFollower;
    case 'friends':
      return viewer.isFriend;
    case 'only_me':
    case 'nobody':
      return false;
    case 'everyone':
    default:
      return true;
  }
}
