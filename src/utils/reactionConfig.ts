import { Chat, Message } from '../types';

export type ChatReactionsMode = 'all' | 'selected' | 'off';

export const DEFAULT_QUICK_REACTIONS: string[] = ['❤️', '👍', '🔥', '😂', '😮', '😢', '🎉'];
export const MAX_QUICK_REACTIONS = 16;
export const MAX_ALLOWED_CHAT_REACTIONS = 16;
export const MIN_CHAT_MAX_REACTIONS = 1;
export const MAX_CHAT_MAX_REACTIONS = 10;
export const DEFAULT_CHAT_MAX_REACTIONS = 5;

export const REACTION_EMOJI_CATALOG: string[] = [
  '❤️',
  '👍',
  '🔥',
  '😂',
  '😮',
  '😢',
  '🎉',
  '👎',
  '😍',
  '🤩',
  '🤔',
  '👏',
  '🙏',
  '💯',
  '✨',
  '🚀',
  '🥰',
  '😎',
  '🤯',
  '😡',
  '💔',
  '🤝',
  '⚡',
  '💎',
  '🏆',
  '🎯',
  '🥳',
  '😭',
  '😴',
  '🤡',
  '👀',
  '🫡',
];

const QUICK_REACTIONS_STORAGE_PREFIX = 'mender_quick_reactions_v1';
export const QUICK_REACTIONS_UPDATED_EVENT = 'mender:quick-reactions-updated';

function normalizeEmojiToken(raw: string): string {
  return String(raw || '').trim().slice(0, 16);
}

/**
 * Extracts first clean emoji / short token from user input.
 */
export function extractSingleEmojiToken(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  try {
    const Seg = (Intl as unknown as { Segmenter?: any })?.Segmenter;
    if (typeof Seg === 'function') {
      const seg = new Seg('ru', { granularity: 'grapheme' });
      for (const item of seg.segment(trimmed)) {
        const token = String(item?.segment || '').trim();
        if (token) return token.slice(0, 16);
      }
    }
  } catch {
    // fallback below
  }
  const chars = Array.from(trimmed);
  return chars.slice(0, 4).join('').slice(0, 16);
}

export function sanitizeReactionsList(
  list: unknown,
  maxItems = MAX_QUICK_REACTIONS,
  fallbackToDefault = false
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  if (Array.isArray(list)) {
    for (const item of list) {
      if (typeof item !== 'string') continue;
      const clean = normalizeEmojiToken(item);
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      result.push(clean);
      if (result.length >= maxItems) break;
    }
  }
  if (result.length === 0 && fallbackToDefault) {
    return DEFAULT_QUICK_REACTIONS.slice(0, maxItems);
  }
  return result;
}

export function normalizeChatReactionsMode(mode: unknown): ChatReactionsMode {
  if (mode === 'selected' || mode === 'off' || mode === 'all') {
    return mode;
  }
  return 'all';
}

export function clampMaxReactionsPerMessage(value: unknown, fallback = DEFAULT_CHAT_MAX_REACTIONS): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(MIN_CHAT_MAX_REACTIONS, Math.min(MAX_CHAT_MAX_REACTIONS, Math.round(num)));
}

function getStorageKey(uid?: string | null): string {
  const clean = String(uid || '').trim();
  return clean ? `${QUICK_REACTIONS_STORAGE_PREFIX}_${clean}` : QUICK_REACTIONS_STORAGE_PREFIX;
}

export function loadQuickReactions(uid?: string | null, cloudList?: string[]): string[] {
  if (Array.isArray(cloudList) && cloudList.length > 0) {
    return sanitizeReactionsList(cloudList, MAX_QUICK_REACTIONS, true);
  }
  if (typeof window !== 'undefined') {
    try {
      const raw =
        localStorage.getItem(getStorageKey(uid)) ||
        (uid ? localStorage.getItem(QUICK_REACTIONS_STORAGE_PREFIX) : null);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return sanitizeReactionsList(parsed, MAX_QUICK_REACTIONS, true);
        }
      }
    } catch {
      // ignore
    }
  }
  return [...DEFAULT_QUICK_REACTIONS];
}

export function saveQuickReactions(uid: string | null | undefined, emojis: string[]): string[] {
  const sanitized = sanitizeReactionsList(emojis, MAX_QUICK_REACTIONS, true);
  if (typeof window !== 'undefined') {
    try {
      const serialized = JSON.stringify(sanitized);
      localStorage.setItem(getStorageKey(uid), serialized);
      localStorage.setItem(QUICK_REACTIONS_STORAGE_PREFIX, serialized);
    } catch {
      // ignore
    }
    window.dispatchEvent(
      new CustomEvent(QUICK_REACTIONS_UPDATED_EVENT, {
        detail: { uid: uid || '', quickReactions: sanitized },
      })
    );
  }
  return sanitized;
}

export interface ChatReactionPolicy {
  enabled: boolean;
  mode: ChatReactionsMode;
  emojis: string[];
  maxPerMessage: number;
}

export function resolveAvailableReactionsForChat(
  userQuickReactions: string[],
  chat?: Pick<Chat, 'type' | 'reactionsMode' | 'allowedReactions' | 'maxReactionsPerMessage'> | null
): ChatReactionPolicy {
  const safeUser = sanitizeReactionsList(userQuickReactions, MAX_QUICK_REACTIONS, true);
  if (!chat || (chat.type !== 'group' && chat.type !== 'channel')) {
    return {
      enabled: true,
      mode: 'all',
      emojis: safeUser,
      maxPerMessage: MAX_CHAT_MAX_REACTIONS,
    };
  }

  const mode = normalizeChatReactionsMode(chat.reactionsMode);
  const maxPerMessage = clampMaxReactionsPerMessage(
    chat.maxReactionsPerMessage,
    DEFAULT_CHAT_MAX_REACTIONS
  );

  if (mode === 'off') {
    return {
      enabled: false,
      mode: 'off',
      emojis: [],
      maxPerMessage,
    };
  }

  if (mode === 'selected') {
    const allowed = sanitizeReactionsList(
      chat.allowedReactions,
      MAX_ALLOWED_CHAT_REACTIONS,
      false
    );
    const effective = allowed.length > 0 ? allowed : DEFAULT_QUICK_REACTIONS.slice(0, MAX_ALLOWED_CHAT_REACTIONS);
    // Prioritize user quick reactions order if included in allowed, then remaining allowed emojis
    const allowedSet = new Set(effective);
    const prioritized = safeUser.filter(e => allowedSet.has(e));
    const remaining = effective.filter(e => !prioritized.includes(e));
    return {
      enabled: true,
      mode: 'selected',
      emojis: [...prioritized, ...remaining].slice(0, MAX_ALLOWED_CHAT_REACTIONS),
      maxPerMessage,
    };
  }

  return {
    enabled: true,
    mode: 'all',
    emojis: safeUser,
    maxPerMessage,
  };
}

export interface MessageReactionSummaryItem {
  emoji: string;
  count: number;
  userIds: string[];
  reactedByMe: boolean;
}

export function normalizeMessageReactionsMap(
  rawMap: unknown,
  legacyEmoji?: string,
  legacyLikesCount?: number,
  fallbackActorUid?: string
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (rawMap && typeof rawMap === 'object' && !Array.isArray(rawMap)) {
    for (const [k, v] of Object.entries(rawMap as Record<string, unknown>)) {
      const emoji = normalizeEmojiToken(k);
      if (!emoji || !Array.isArray(v)) continue;
      const uids = Array.from(
        new Set(v.filter((u): u is string => typeof u === 'string' && u.trim().length > 0))
      ).slice(0, 200);
      if (uids.length > 0) {
        out[emoji] = uids;
      }
    }
  }
  if (Object.keys(out).length === 0 && (legacyLikesCount || 0) > 0) {
    const emoji = normalizeEmojiToken(legacyEmoji || '❤️') || '❤️';
    const actor = fallbackActorUid || '__legacy__';
    out[emoji] = [actor];
  }
  return out;
}

export function getMessageReactionSummary(
  msg: Pick<Message, 'reactions' | 'reactionEmoji' | 'likesCount' | 'messageId'>,
  myUid?: string | null,
  legacyLikesByMe?: boolean,
  legacyEmoji?: string
): MessageReactionSummaryItem[] {
  const hasStructuredMap =
    Boolean(msg.reactions) &&
    typeof msg.reactions === 'object' &&
    Object.keys(msg.reactions || {}).length > 0;

  if (hasStructuredMap) {
    return Object.entries(msg.reactions || {})
      .map(([emoji, userIds]) => {
        const cleanUids = Array.isArray(userIds) ? userIds.filter(Boolean) : [];
        if (cleanUids.length === 0) return null;
        return {
          emoji,
          count: cleanUids.length,
          userIds: cleanUids,
          reactedByMe: Boolean(myUid && cleanUids.includes(myUid)),
        };
      })
      .filter((x): x is MessageReactionSummaryItem => Boolean(x));
  }

  const effectiveLikes =
    legacyLikesByMe !== undefined ? (legacyLikesByMe ? Math.max(1, msg.likesCount || 1) : 0) : msg.likesCount || 0;
  if (effectiveLikes <= 0) return [];
  const emoji = normalizeEmojiToken(msg.reactionEmoji || legacyEmoji || '❤️') || '❤️';
  return [
    {
      emoji,
      count: effectiveLikes,
      userIds: myUid && legacyLikesByMe ? [myUid] : ['__legacy__'],
      reactedByMe: Boolean(legacyLikesByMe),
    },
  ];
}
