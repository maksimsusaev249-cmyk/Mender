import React from 'react';
import {
  MenderDeepLink,
  dispatchMenderDeepLink,
  extractMenderDeepLink,
} from './deepLinks';

export interface RichTextOptions {
  highlightQuery?: string;
  onMentionClick?: (username: string) => void;
  onPostLinkClick?: (postId: string, commentId?: string) => void;
  onDeepLinkClick?: (link: MenderDeepLink) => void;
  linkClassName?: string;
  mentionClassName?: string;
  isOwnBubble?: boolean;
}

const TOKEN_REGEX =
  /(https?:\/\/[^\s<>"'`]+|www\.[^\s<>"'`]+|\/?\?(?:post|reel|video)=[a-zA-Z0-9_-]+(?:&comment=[a-zA-Z0-9_-]+)?|@[a-zA-Z0-9_]{3,40})/g;

function splitTrailingPunctuation(raw: string): { core: string; trailing: string } {
  let core = raw;
  let trailing = '';
  while (core.length > 1 && /[.,!?;:'")\]}>»]+$/.test(core)) {
    const lastChar = core.slice(-1);
    if (lastChar === ')' && (core.match(/\(/g)?.length || 0) >= (core.match(/\)/g)?.length || 0)) {
      break;
    }
    trailing = lastChar + trailing;
    core = core.slice(0, -1);
  }
  return { core, trailing };
}

function renderWithHighlight(text: string, query?: string, keyPrefix = 'hl'): React.ReactNode {
  const q = (query || '').trim();
  if (!q || !text) return text;
  const lowerText = text.toLowerCase();
  const lowerQ = q.toLowerCase();
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  let idx = lowerText.indexOf(lowerQ, cursor);
  let partIdx = 0;

  while (idx !== -1) {
    if (idx > cursor) {
      parts.push(text.slice(cursor, idx));
    }
    parts.push(
      <mark key={`${keyPrefix}_${partIdx++}`} className="bg-amber-300/80 text-[#19191A] rounded px-0.5">
        {text.slice(idx, idx + q.length)}
      </mark>
    );
    cursor = idx + q.length;
    idx = lowerText.indexOf(lowerQ, cursor);
  }

  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return parts.length > 0 ? parts : text;
}

export function renderRichText(text: string, options: RichTextOptions = {}): React.ReactNode {
  if (!text) return text;
  const {
    highlightQuery,
    onMentionClick,
    onPostLinkClick,
    onDeepLinkClick,
    isOwnBubble = false,
    linkClassName,
    mentionClassName,
  } = options;

  const defaultLinkClass =
    linkClassName ||
    (isOwnBubble
      ? 'underline decoration-white/75 text-white hover:text-white/90 font-medium break-all'
      : 'underline decoration-[#0077FF]/45 text-[#0077FF] hover:text-[#0059C9] font-medium break-all');

  const defaultMentionClass =
    mentionClassName ||
    (isOwnBubble
      ? 'font-semibold text-white bg-white/15 hover:bg-white/25 rounded px-1 py-0.2 transition-colors cursor-pointer'
      : 'font-semibold text-[#0077FF] bg-[#0077FF]/10 hover:bg-[#0077FF]/20 rounded px-1 py-0.2 transition-colors cursor-pointer');

  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let matchIdx = 0;
  TOKEN_REGEX.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = TOKEN_REGEX.exec(text)) !== null) {
    const rawToken = match[0];
    const start = match.index;
    const end = start + rawToken.length;

    // Ensure @mention is not part of an email address (e.g. user@example.com)
    if (rawToken.startsWith('@') && start > 0 && /[a-zA-Z0-9._-]/.test(text[start - 1])) {
      continue;
    }

    if (start > lastIndex) {
      nodes.push(
        <React.Fragment key={`txt_${matchIdx++}`}>
          {renderWithHighlight(text.slice(lastIndex, start), highlightQuery, `h_${matchIdx}`)}
        </React.Fragment>
      );
    }

    if (rawToken.startsWith('@')) {
      const username = rawToken.slice(1);
      nodes.push(
        <button
          key={`mention_${matchIdx++}`}
          type="button"
          onClick={e => {
            e.stopPropagation();
            if (onMentionClick) {
              onMentionClick(username);
            } else {
              window.dispatchEvent(
                new CustomEvent('mender:open-user-profile', { detail: { username } })
              );
            }
          }}
          className={defaultMentionClass}
        >
          {renderWithHighlight(rawToken, highlightQuery, `hm_${matchIdx}`)}
        </button>
      );
      lastIndex = end;
      continue;
    }

    const { core, trailing } = splitTrailingPunctuation(rawToken);
    const deepLink = extractMenderDeepLink(core);

    if (deepLink) {
      nodes.push(
        <button
          key={`deeplink_${matchIdx++}`}
          type="button"
          onClick={e => {
            e.stopPropagation();
            if (onDeepLinkClick) {
              onDeepLinkClick(deepLink);
            } else if (deepLink.kind === 'post' && onPostLinkClick) {
              onPostLinkClick(deepLink.id, deepLink.commentId);
            } else {
              dispatchMenderDeepLink(deepLink);
            }
          }}
          className={`${defaultLinkClass} text-left cursor-pointer`}
        >
          {renderWithHighlight(core, highlightQuery, `hp_${matchIdx}`)}
        </button>
      );
    } else {
      const href = core.startsWith('http://') || core.startsWith('https://')
        ? core
        : `https://${core}`;
      const safeHref = /^https?:\/\//i.test(href) ? href : '#';
      nodes.push(
        <a
          key={`url_${matchIdx++}`}
          href={safeHref}
          target="_blank"
          rel="noopener noreferrer"
          onClick={e => e.stopPropagation()}
          className={defaultLinkClass}
        >
          {renderWithHighlight(core, highlightQuery, `hu_${matchIdx}`)}
        </a>
      );
    }

    if (trailing) {
      nodes.push(
        <React.Fragment key={`tr_${matchIdx++}`}>
          {renderWithHighlight(trailing, highlightQuery, `ht_${matchIdx}`)}
        </React.Fragment>
      );
    }
    lastIndex = end;
  }

  if (lastIndex < text.length) {
    nodes.push(
      <React.Fragment key={`tail_${matchIdx++}`}>
        {renderWithHighlight(text.slice(lastIndex), highlightQuery, `hl_tail`)}
      </React.Fragment>
    );
  }

  return nodes.length > 0 ? nodes : renderWithHighlight(text, highlightQuery, 'hl_all');
}
