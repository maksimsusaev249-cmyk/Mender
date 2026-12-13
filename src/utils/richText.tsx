import React from 'react';

export interface RichTextOptions {
  highlightQuery?: string;
  onMentionClick?: (username: string) => void;
  onPostLinkClick?: (postId: string, commentId?: string) => void;
  linkClassName?: string;
  mentionClassName?: string;
  isOwnBubble?: boolean;
}

const TOKEN_REGEX =
  /(https?:\/\/[^\s<>"'`]+|www\.[^\s<>"'`]+|\/?\?post=[a-zA-Z0-9_-]+(?:&comment=[a-zA-Z0-9_-]+)?|@[a-zA-Z0-9_]{3,40})/g;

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

function extractMenderPostParams(rawUrl: string): { postId: string; commentId?: string } | null {
  try {
    const normalized = rawUrl.startsWith('http://') || rawUrl.startsWith('https://')
      ? rawUrl
      : rawUrl.startsWith('www.')
      ? `https://${rawUrl}`
      : rawUrl.startsWith('/?') || rawUrl.startsWith('?')
      ? `${typeof window !== 'undefined' ? window.location.origin : 'https://mender.app'}${rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`}`
      : '';
    if (!normalized) return null;
    const parsed = new URL(normalized);
    const isSameOrigin =
      typeof window === 'undefined' ||
      parsed.origin === window.location.origin ||
      parsed.hostname.includes('mender');
    const postId = parsed.searchParams.get('post')?.trim();
    if (isSameOrigin && postId && /^[a-zA-Z0-9_-]{3,128}$/.test(postId)) {
      const commentId = parsed.searchParams.get('comment')?.trim();
      return {
        postId,
        commentId: commentId && /^[a-zA-Z0-9_-]{3,128}$/.test(commentId) ? commentId : undefined,
      };
    }
  } catch {
    // ignore malformed URL
  }
  return null;
}

export function renderRichText(text: string, options: RichTextOptions = {}): React.ReactNode {
  if (!text) return text;
  const {
    highlightQuery,
    onMentionClick,
    onPostLinkClick,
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
    const postParams = extractMenderPostParams(core);

    if (postParams) {
      nodes.push(
        <button
          key={`postlink_${matchIdx++}`}
          type="button"
          onClick={e => {
            e.stopPropagation();
            if (onPostLinkClick) {
              onPostLinkClick(postParams.postId, postParams.commentId);
            } else {
              window.dispatchEvent(
                new CustomEvent('mender:open-post-link', {
                  detail: { postId: postParams.postId, commentId: postParams.commentId },
                })
              );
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
