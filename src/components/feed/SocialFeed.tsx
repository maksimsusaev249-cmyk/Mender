import React, { useState, useRef, useEffect } from 'react';
import { useChat } from '../../context/ChatContext';
import { useAuth } from '../../context/AuthContext';
import {
  Heart,
  MessageSquare,
  Image as ImageIcon,
  Send,
  Trash2,
  UserPlus,
  Check,
  Loader2,
  X,
  Search,
  CheckCircle2,
  Pencil,
  ExternalLink,
  Sparkles,
  Repeat2,
  Link2,
  Reply,
  Smile,
} from 'lucide-react';
import { Post, PostComment } from '../../types';
import { MENDER_WALLPAPERS } from '../../data/menderWallpapers';
import { WhatsNewComposer } from './WhatsNewComposer';
import { PostMediaViewer } from './PostMediaViewer';
import { MediaLightbox } from '../common/MediaLightbox';
import { ChatEmojiPicker } from '../chats/ChatEmojiPicker';
import { StickerStudioModal } from '../chats/StickerStudioModal';
import { renderRichText } from '../../utils/richText';
import {
  buildMenderDeepLinkUrl,
  clearDeepLinkQueryParams,
  clearPendingDeepLink,
  parseMenderDeepLinkFromSearch,
  peekPendingDeepLink,
} from '../../utils/deepLinks';
import { usePullToRefresh } from '../../utils/usePullToRefresh';
import { PullToRefreshBanner } from '../common/PullToRefreshBanner';
import { MenderPlusBadge } from '../common/MenderPlusBadge';
import { StoriesStrip } from '../stories/StoriesAndHighlights';
import { useCommunities } from '../../context/CommunityContext';
import {
  OFFICIAL_MENDER_COMMUNITY_ID,
  OFFICIAL_MENDER_NEWS_POSTS,
  APP_VERSION_FULL,
  APP_BUILD_NUMBER,
} from '../../version';

export const SocialFeed: React.FC = () => {
  const {
    posts,
    postLikesByMe,
    postComments,
    commentLikesByMe,
    commentLikesCount,
    toggleLikePost,
    loadCommentsForPost,
    addCommentToPost,
    editComment,
    deleteComment,
    toggleLikeComment,
    createPost,
    editPost,
    deletePost,
    openUserProfile,
    startDirectChatWithUser,
    usersDirectory,
    customStickers,
    deleteCustomSticker,
    setActiveTab,
    refreshPageDataNow,
  } = useChat();
  const { profile, toggleSubscription, isSubscribed, isUserBlocked, friendsUids } = useAuth();
  const { officialCommunity, communities, setSelectedCommunityId } = useCommunities();

  const [feedTab, setFeedTab] = useState<'recommended' | 'subscriptions' | 'liked'>('recommended');
  const [searchQuery, setSearchQuery] = useState('');
  const [showSearch, setShowSearch] = useState(false);

  const isSubscribedToOfficial = isSubscribed(OFFICIAL_MENDER_COMMUNITY_ID);

  const openOfficialMenderCommunity = () => {
    if (officialCommunity) {
      setSelectedCommunityId(officialCommunity.communityId);
    }
    try {
      sessionStorage.setItem('mender_open_official_community', '1');
    } catch {
      // ignore
    }
    setActiveTab('channels');
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('mender:open-official-community'));
    }, 30);
  };

  const [postContent, setPostContent] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isPublishing, setIsPublishing] = useState(false);
  const [commentInputs, setCommentInputs] = useState<Record<string, string>>({});
  const [replyTargetByPost, setReplyTargetByPost] = useState<
    Record<string, { commentId: string; authorName: string } | null>
  >({});
  const [commentPickerPostId, setCommentPickerPostId] = useState<string | null>(null);
  const [commentStudioPostId, setCommentStudioPostId] = useState<string | null>(null);
  const [repostTarget, setRepostTarget] = useState<Post | null>(null);
  const [repostNote, setRepostNote] = useState('');
  const [repostBusy, setRepostBusy] = useState(false);
  const [copiedLinkId, setCopiedLinkId] = useState<string | null>(null);
  const [highlightedPostId, setHighlightedPostId] = useState<string | null>(null);
  const [highlightedCommentId, setHighlightedCommentId] = useState<string | null>(null);

  // Editing own post state
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [editingPostText, setEditingPostText] = useState('');

  // Editing own comment state
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentText, setEditingCommentText] = useState('');
  const [openCommentsPostIds, setOpenCommentsPostIds] = useState<Record<string, boolean>>({});

  const toggleCommentsSection = (post: Post) => {
    const nextState = !openCommentsPostIds[post.postId];
    setOpenCommentsPostIds(prev => ({ ...prev, [post.postId]: nextState }));
    if (nextState && !postComments[post.postId]) {
      loadCommentsForPost(post.postId, post.visibility);
    }
  };

  const jumpToPostOrComment = (postId: string, commentId?: string) => {
    setFeedTab('recommended');
    setSearchQuery('');
    const targetPost = posts.find(p => p.postId === postId);
    if (commentId || targetPost) {
      setOpenCommentsPostIds(prev => ({ ...prev, [postId]: true }));
      if (targetPost && !postComments[postId]) {
        loadCommentsForPost(postId, targetPost.visibility);
      }
    }
    setHighlightedPostId(postId);
    if (commentId) setHighlightedCommentId(commentId);

    let attempts = 0;
    const maxAttempts = 12;
    const tryScroll = () => {
      attempts += 1;
      const commentEl = commentId ? document.getElementById(`comment-${commentId}`) : null;
      const postEl = document.getElementById(`post-${postId}`);
      const targetEl = commentEl || (!commentId ? postEl : null);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        clearPendingDeepLink('post', postId);
        clearDeepLinkQueryParams();
        return;
      }
      if (attempts < maxAttempts) {
        window.setTimeout(tryScroll, 220);
      } else if (postEl) {
        postEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        clearPendingDeepLink('post', postId);
        clearDeepLinkQueryParams();
      }
    };
    window.setTimeout(tryScroll, 120);

    window.setTimeout(() => {
      setHighlightedPostId(prev => (prev === postId ? null : prev));
      if (commentId) {
        setHighlightedCommentId(prev => (prev === commentId ? null : prev));
      }
    }, 4500);
  };

  const handleCopyDeepLink = async (postId: string, commentId?: string) => {
    const url = buildMenderDeepLinkUrl('post', postId, commentId);
    const badgeId = commentId || postId;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLinkId(badgeId);
      setTimeout(() => setCopiedLinkId(prev => (prev === badgeId ? null : prev)), 1800);
    } catch {
      setCopiedLinkId(badgeId);
      setTimeout(() => setCopiedLinkId(prev => (prev === badgeId ? null : prev)), 1800);
    }
  };

  const handlePublishRepost = async () => {
    if (!repostTarget || repostBusy) return;
    setRepostBusy(true);
    try {
      await createPost({
        content: repostNote.trim(),
        visibility: 'public',
        repostOf: repostTarget,
      });
      setRepostTarget(null);
      setRepostNote('');
    } finally {
      setRepostBusy(false);
    }
  };

  const openMentionProfile = (username: string) => {
    const lower = username.toLowerCase();
    const found = usersDirectory.find(
      u => u.username.toLowerCase() === lower || u.uid === username
    );
    if (found) {
      openUserProfile(found);
    }
  };

  useEffect(() => {
    const handlePostLinkEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ postId?: string; commentId?: string }>).detail;
      if (detail?.postId) {
        jumpToPostOrComment(detail.postId, detail.commentId);
      }
    };
    window.addEventListener('mender:open-post-link', handlePostLinkEvent);

    const pending = peekPendingDeepLink('post');
    if (pending) {
      jumpToPostOrComment(pending.id, pending.commentId);
    } else {
      const fromUrl = parseMenderDeepLinkFromSearch(window.location.search);
      if (fromUrl?.kind === 'post') {
        jumpToPostOrComment(fromUrl.id, fromUrl.commentId);
      }
    }

    return () => {
      window.removeEventListener('mender:open-post-link', handlePostLinkEvent);
    };
  }, [posts.length]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const {
    pullDistance,
    isPullRefreshing,
    pullJustUpdated,
    bindPullToRefresh,
  } = usePullToRefresh(refreshPageDataNow);

  const cosmicBanner = MENDER_WALLPAPERS[0]?.svgDataUrl || '';
  const latestReleasePost = OFFICIAL_MENDER_NEWS_POSTS[0];

  const friendsSet = new Set(friendsUids);
  const userById = new Map(usersDirectory.map(u => [u.uid, u]));

  const visiblePosts = posts.filter(p => {
    if (isUserBlocked(p.authorId)) return false;
    const postAuthor = userById.get(p.authorId);
    if (
      postAuthor?.isPrivateAccount &&
      p.authorId !== profile?.uid &&
      !friendsSet.has(p.authorId)
    ) {
      return false;
    }
    if (feedTab === 'subscriptions' && !isSubscribed(p.authorId) && p.authorId !== profile?.uid) {
      return false;
    }
    if (feedTab === 'liked' && !postLikesByMe[p.postId]) {
      return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        p.content?.toLowerCase().includes(q) ||
        p.authorName?.toLowerCase().includes(q) ||
        p.authorUsername?.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const visiblePostIdsKey = visiblePosts.map(p => p.postId).join(',');

  useEffect(() => {
    visiblePosts.forEach(p => {
      loadCommentsForPost(p.postId, p.visibility);
    });
  }, [visiblePostIdsKey, loadCommentsForPost]);

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
  };

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!postContent.trim() && !selectedFile) || isPublishing) return;
    setIsPublishing(true);
    try {
      await createPost({
        content: postContent.trim(),
        visibility: 'public',
        mediaFile: selectedFile,
      });
      setPostContent('');
      setSelectedFile(null);
      setPreviewUrl(null);
    } finally {
      setIsPublishing(false);
    }
  };

  const handleSavePostEdit = async (postId: string) => {
    if (!editingPostText.trim()) return;
    await editPost(postId, editingPostText.trim());
    setEditingPostId(null);
    setEditingPostText('');
  };

  const handleAddComment = async (post: Post, e: React.FormEvent) => {
    e.preventDefault();
    const text = commentInputs[post.postId];
    if (!text || !text.trim()) return;
    const reply = replyTargetByPost[post.postId];
    setCommentInputs(prev => ({ ...prev, [post.postId]: '' }));
    setReplyTargetByPost(prev => ({ ...prev, [post.postId]: null }));
    await addCommentToPost(post, text, {
      parentCommentId: reply?.commentId,
      replyToAuthorName: reply?.authorName,
    });
  };

  const handleSaveCommentEdit = async (post: Post, comment: PostComment) => {
    if (!editingCommentText.trim()) return;
    await editComment(post, comment, editingCommentText.trim());
    setEditingCommentId(null);
    setEditingCommentText('');
  };

  const formatTime = (ts?: any) => {
    if (!ts) return '';
    try {
      const date = ts.seconds ? new Date(ts.seconds * 1000) : new Date(ts);
      return date.toLocaleString('ru-RU', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  };

  useEffect(() => {
    void refreshPageDataNow();
  }, [refreshPageDataNow]);

  return (
    <div
      {...bindPullToRefresh}
      className="flex-1 bg-[#F7F9FC] dark:bg-[#111215] overflow-y-auto px-3 py-3.5 sm:p-5 space-y-3.5 select-none text-[#18191C] dark:text-[#F2F4F8] transition-colors duration-200"
    >
      <div className="max-w-[680px] mx-auto">
        <PullToRefreshBanner
          pullDistance={pullDistance}
          isPullRefreshing={isPullRefreshing}
          pullJustUpdated={pullJustUpdated}
          label="Обновляем ленту…"
        />
      </div>
      <div className="max-w-[680px] mx-auto">
        {/* Top Header */}
        <div className="flex items-center justify-between px-0.5 mb-2.5">
          <h1 className="text-xl font-bold tracking-tight text-[#18191C] dark:text-[#F2F4F8]">
            Новости
          </h1>
          <button
            type="button"
            onClick={() => setShowSearch(prev => !prev)}
            className={`min-w-[38px] min-h-[38px] md:min-w-[36px] md:min-h-[36px] rounded-xl transition-colors cursor-pointer flex items-center justify-center ${
              showSearch
                ? 'bg-[#EBF3FF] dark:bg-[#0077FF]/18 text-[#0077FF] dark:text-[#4DA3FF]'
                : 'text-[#717B8C] dark:text-[#8E96A4] hover:text-[#18191C] dark:hover:text-[#F2F4F8] hover:bg-[#EBEEF3] dark:hover:bg-[#22252A]'
            }`}
            title="Поиск по новостям"
            aria-label="Поиск по новостям"
          >
            <Search className="w-[18px] h-[18px]" />
          </button>
        </div>

        {showSearch && (
          <div className="relative flex items-center mb-3">
            <Search className="w-4 h-4 text-[#8E96A4] absolute left-3.5 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Поиск записей или людей…"
              className="v7-input v7-input-search rounded-xl bg-white dark:bg-[#191B1F] border border-[#ECEFF4] dark:border-[#262930]"
              autoFocus
            />
          </div>
        )}

        {/* Flat Underline Tabs: Интересное | Подписки | Понравилось */}
        <div className="flex items-center gap-6 border-b border-[#ECEFF4] dark:border-[#262930] mb-3.5 px-0.5 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setFeedTab('recommended')}
            className={`min-h-[40px] pb-2.5 pt-1 text-[13px] font-semibold transition-colors relative cursor-pointer whitespace-nowrap shrink-0 ${
              feedTab === 'recommended'
                ? 'text-[#0077FF] dark:text-[#4DA3FF]'
                : 'text-[#717B8C] dark:text-[#8E96A4] hover:text-[#18191C] dark:hover:text-[#F2F4F8]'
            }`}
          >
            Интересное
            {feedTab === 'recommended' && (
              <span className="absolute bottom-0 left-0 right-0 h-[2px] rounded-full bg-[#0077FF] dark:bg-[#4DA3FF]" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setFeedTab('subscriptions')}
            className={`min-h-[40px] pb-2.5 pt-1 text-[13px] font-semibold transition-colors relative cursor-pointer whitespace-nowrap shrink-0 ${
              feedTab === 'subscriptions'
                ? 'text-[#0077FF] dark:text-[#4DA3FF]'
                : 'text-[#717B8C] dark:text-[#8E96A4] hover:text-[#18191C] dark:hover:text-[#F2F4F8]'
            }`}
          >
            Подписки
            {feedTab === 'subscriptions' && (
              <span className="absolute bottom-0 left-0 right-0 h-[2px] rounded-full bg-[#0077FF] dark:bg-[#4DA3FF]" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setFeedTab('liked')}
            className={`min-h-[40px] pb-2.5 pt-1 text-[13px] font-semibold transition-colors relative cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              feedTab === 'liked'
                ? 'text-[#E64646] dark:text-[#FB7185]'
                : 'text-[#717B8C] dark:text-[#8E96A4] hover:text-[#18191C] dark:hover:text-[#F2F4F8]'
            }`}
          >
            <Heart className="w-3.5 h-3.5 fill-current shrink-0" />
            <span>Понравилось</span>
            {feedTab === 'liked' && (
              <span className="absolute bottom-0 left-0 right-0 h-[2px] rounded-full bg-[#E64646] dark:bg-[#FB7185]" />
            )}
          </button>
        </div>

        {/* Истории пользователей, каналов и сообществ */}
        <StoriesStrip title="Истории" className="mb-3" />

        {/* Объединённый блок «Что нового (+)»: текст + папка + фото/видео */}
        <div className="mb-3">
          <WhatsNewComposer />
        </div>

        {/* Posts Stream */}
        <div className="space-y-3">
          {visiblePosts.length === 0 && !(feedTab === 'subscriptions' && isSubscribedToOfficial) ? (
            <div className="bg-white dark:bg-[#191B1F] border border-[#ECEFF4] dark:border-[#262930] rounded-2xl px-6 py-9 text-center space-y-2.5">
              <div className="w-11 h-11 rounded-2xl bg-[#F3F5F8] dark:bg-[#22252A] text-[#717B8C] dark:text-[#8E96A4] flex items-center justify-center mx-auto">
                {feedTab === 'liked' ? (
                  <Heart className="w-5 h-5" />
                ) : (
                  <MessageSquare className="w-5 h-5" />
                )}
              </div>
              <h3 className="text-sm font-semibold text-[#18191C] dark:text-[#F2F4F8]">
                {feedTab === 'subscriptions'
                  ? 'Нет записей от ваших подписок'
                  : feedTab === 'liked'
                  ? 'Вы ещё не лайкнули ни одной записи'
                  : 'Записей в ленте пока нет'}
              </h3>
              <p className="text-xs text-[#717B8C] dark:text-[#8E96A4] max-w-xs mx-auto leading-relaxed">
                {feedTab === 'subscriptions'
                  ? 'Подпишитесь на Официальное сообщество Mender, чтобы следить за новостями и новыми версиями!'
                  : 'Опубликуйте первую запись с фото или видео — она сразу появится в новостях.'}
              </p>
              {feedTab === 'subscriptions' && !isSubscribedToOfficial && (
                <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => toggleSubscription(OFFICIAL_MENDER_COMMUNITY_ID, 'channel')}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-semibold cursor-pointer transition-colors"
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>Подписаться на сообщество Mender</span>
                  </button>
                  <button
                    type="button"
                    onClick={openOfficialMenderCommunity}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl bg-[#EBF3FF] dark:bg-[#0077FF]/18 hover:bg-[#DCEBFF] text-[#0077FF] dark:text-[#4DA3FF] text-xs font-semibold cursor-pointer transition-colors"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>Открыть сообщество Mender</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            visiblePosts.map((post: Post) => {
              const isAuthor = Boolean(profile?.uid && post.authorId === profile.uid);
              const subscribed = isSubscribed(post.authorId);
              const isLiked = Boolean(postLikesByMe[post.postId]);
              const comments = postComments[post.postId] || [];

              return (
                <div
                  key={post.postId}
                  id={`post-${post.postId}`}
                  className={`bg-white dark:bg-[#191B1F] border rounded-2xl p-4 space-y-3 transition-all ${
                    highlightedPostId === post.postId
                      ? 'border-[#0077FF] ring-2 ring-[#0077FF]/25'
                      : 'border-[#ECEFF4] dark:border-[#262930]'
                  }`}
                >
                  {/* Author header */}
                  <div className="flex items-center justify-between gap-2">
                    <div
                      onClick={() => openUserProfile(post.authorId)}
                      className="flex items-center gap-3 min-w-0 cursor-pointer group"
                      title={`Открыть профиль ${post.authorName}`}
                    >
                      <img
                        src={post.authorAvatar}
                        alt={post.authorName}
                        loading="lazy"
                        className="w-10 h-10 rounded-full object-cover shrink-0"
                      />
                      <div className="min-w-0">
                        <h4 className="text-sm font-semibold text-[#2A5885] hover:underline flex items-center gap-1 min-w-0">
                          <span className="truncate">{post.authorName}</span>
                          <MenderPlusBadge
                            user={userById.get(post.authorId) || (post.authorId === profile?.uid ? profile : undefined)}
                            size="xs"
                          />
                        </h4>
                        <p className="text-xs text-[#818C99] truncate">
                          {formatTime(post.createdAt)}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {!isAuthor && (
                        <button
                          type="button"
                          onClick={() => toggleSubscription(post.authorId, 'user')}
                          className="v7-btn-secondary text-xs py-1.5 px-3 w-auto"
                        >
                          {subscribed ? (
                            <Check className="w-3.5 h-3.5 text-[#0077FF]" />
                          ) : (
                            <UserPlus className="w-3.5 h-3.5 text-[#0077FF]" />
                          )}
                          <span>{subscribed ? 'Вы подписаны' : 'Подписаться'}</span>
                        </button>
                      )}

                      {/* Редактировать и удалять пост может ТОЛЬКО его автор */}
                      {isAuthor && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingPostId(post.postId);
                              setEditingPostText(post.content);
                            }}
                            className="p-1.5 rounded-lg text-[#818C99] hover:text-[#19191A] hover:bg-[#F2F3F5] cursor-pointer"
                            title="Редактировать запись"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deletePost(post.postId)}
                            className="p-1.5 rounded-lg text-[#818C99] hover:text-red-600 hover:bg-red-50 cursor-pointer"
                            title="Удалить запись"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Content text or Edit Post Box */}
                  {editingPostId === post.postId ? (
                    <div className="space-y-2 bg-[#F7F8FA] p-3 rounded-xl border border-[#E1E3E6]">
                      <textarea
                        value={editingPostText}
                        onChange={e => setEditingPostText(e.target.value)}
                        rows={3}
                        className="v7-input text-xs resize-none"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingPostId(null)}
                          className="px-3 py-1.5 rounded-lg bg-[#EDEFEF] text-xs text-[#2C3138] cursor-pointer hover:bg-[#E5E7E8]"
                        >
                          Отмена
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSavePostEdit(post.postId)}
                          className="px-3 py-1.5 rounded-lg bg-[#0077FF] text-xs font-semibold text-white hover:bg-[#0066EA] cursor-pointer"
                        >
                          Сохранить
                        </button>
                      </div>
                    </div>
                  ) : (
                    post.content && (
                      <p className="text-sm text-[#19191A] leading-relaxed whitespace-pre-wrap break-words">
                        {renderRichText(post.content, {
                          onMentionClick: openMentionProfile,
                          onPostLinkClick: jumpToPostOrComment,
                        })}
                      </p>
                    )
                  )}

                  {/* Repost quoted block */}
                  {post.repostOfPostId && (
                    <div
                      onClick={() => jumpToPostOrComment(post.repostOfPostId!)}
                      className="rounded-xl border border-[#DCE4EE] dark:border-[#2A2F39] bg-[#F7F9FC] dark:bg-[#22252A] hover:bg-[#EFF4FA] dark:hover:bg-[#282C34] p-3 space-y-2 cursor-pointer transition-colors"
                    >
                      <div className="flex items-center gap-2 text-xs">
                        <Repeat2 className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />
                        {post.repostAuthorAvatar && (
                          <img
                            src={post.repostAuthorAvatar}
                            alt={post.repostAuthorName || ''}
                            className="w-5 h-5 rounded-full object-cover shrink-0"
                          />
                        )}
                        <span className="font-semibold text-[#2A5885] truncate">
                          {post.repostAuthorName || 'Публикация'}
                        </span>
                        {post.repostAuthorUsername && (
                          <span className="text-[#818C99] truncate">
                            @{post.repostAuthorUsername}
                          </span>
                        )}
                      </div>
                      {post.repostContent && (
                        <p className="text-xs text-[#19191A] leading-relaxed whitespace-pre-wrap break-words">
                          {renderRichText(post.repostContent, {
                            onMentionClick: openMentionProfile,
                            onPostLinkClick: jumpToPostOrComment,
                          })}
                        </p>
                      )}
                      {post.repostMediaUrl && post.repostMediaType === 'image' && (
                        <img
                          src={post.repostMediaUrl}
                          alt="repost media"
                          onClick={e => {
                            e.stopPropagation();
                            setLightboxImageUrl(post.repostMediaUrl || null);
                          }}
                          className="rounded-lg max-h-64 w-full object-contain bg-[#F5F6F8] border border-[#E1E3E6] cursor-zoom-in"
                        />
                      )}
                    </div>
                  )}

                  {/* Media if present */}
                  <PostMediaViewer post={post} />

                  {/* Actions Bar (Soft Reaction Chips) */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => toggleLikePost(post)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                        isLiked
                          ? 'bg-[#FFEAEA] text-[#E64646]'
                          : 'bg-[#F3F5F8] hover:bg-[#EBF0F6] text-[#717B8C]'
                      }`}
                    >
                      <Heart className={`w-4 h-4 ${isLiked ? 'fill-current' : ''}`} />
                      <span>{post.likesCount}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleCommentsSection(post)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                        openCommentsPostIds[post.postId]
                          ? 'bg-[#EBF3FF] text-[#0077FF]'
                          : 'bg-[#F3F5F8] hover:bg-[#EBF0F6] text-[#717B8C]'
                      }`}
                      title={
                        openCommentsPostIds[post.postId]
                          ? 'Скрыть комментарии'
                          : 'Открыть комментарии'
                      }
                    >
                      <MessageSquare className="w-4 h-4" />
                      <span>{post.commentsCount}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setRepostTarget(post);
                        setRepostNote('');
                      }}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-[#F3F5F8] hover:bg-[#EBF3FF] text-[#717B8C] hover:text-[#0077FF] transition-colors cursor-pointer"
                      title="Сделать репост к себе в ленту"
                    >
                      <Repeat2 className="w-4 h-4" />
                      <span>{post.repostsCount || 0}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCopyDeepLink(post.postId)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-[#F3F5F8] hover:bg-[#EBF3FF] text-[#717B8C] hover:text-[#0077FF] transition-colors cursor-pointer ml-auto"
                      title="Скопировать ссылку на запись"
                    >
                      {copiedLinkId === post.postId ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          <span className="text-emerald-600">Скопировано</span>
                        </>
                      ) : (
                        <>
                          <Link2 className="w-3.5 h-3.5" />
                          <span>Ссылка</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Выпадающий блок комментариев */}
                  {Boolean(openCommentsPostIds[post.postId]) && (
                    <div className="space-y-2.5 pt-2.5 border-t border-[#ECEFF4] dark:border-[#262930]">
                      {comments.length > 0 ? (
                        <div className="bg-[#F7F9FC] dark:bg-[#14161B] rounded-xl p-3 border border-[#ECEFF4] dark:border-[#262930] space-y-2.5">
                          {comments.map((comment: PostComment) => {
                            const isMyComment = Boolean(
                              profile?.uid && comment.authorId === profile.uid
                            );
                            const commentLiked = Boolean(commentLikesByMe[comment.commentId]);
                            const commentLikes = commentLikesCount[comment.commentId] || 0;

                            return (
                              <div
                                key={comment.commentId}
                                id={`comment-${comment.commentId}`}
                                className={`flex items-start gap-2.5 text-xs rounded-xl transition-all ${
                                  highlightedCommentId === comment.commentId
                                    ? 'ring-2 ring-[#0077FF]/40 bg-[#EBF3FF]/50 p-1'
                                    : ''
                                }`}
                              >
                                <img
                                  src={comment.authorAvatar}
                                  alt={comment.authorName}
                                  onClick={() => openUserProfile(comment.authorId)}
                                  className="w-7 h-7 rounded-full object-cover shrink-0 mt-0.5 cursor-pointer"
                                  title={`Открыть профиль ${comment.authorName}`}
                                />
                                <div className="flex-1 bg-white dark:bg-[#191B1F] rounded-xl p-2.5 border border-[#ECEFF4] dark:border-[#262930]">
                                  <div className="flex items-center justify-between gap-2 mb-1">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <span
                                        onClick={() => openUserProfile(comment.authorId)}
                                        className="font-semibold text-[#2A5885] hover:underline cursor-pointer truncate inline-flex items-center gap-1"
                                        title={`Открыть профиль ${comment.authorName}`}
                                      >
                                        <span className="truncate">{comment.authorName}</span>
                                        <MenderPlusBadge
                                          user={userById.get(comment.authorId) || (comment.authorId === profile?.uid ? profile : undefined)}
                                          size="xs"
                                        />
                                      </span>
                                      {comment.replyToAuthorName && (
                                        <span className="text-[10px] text-[#0077FF] bg-[#EBF3FF] px-1.5 py-0.5 rounded font-medium truncate">
                                          ↳ {comment.replyToAuthorName}
                                        </span>
                                      )}
                                    </div>
                                    <span className="text-[10px] text-[#818C99] shrink-0">
                                      {formatTime(comment.createdAt)}
                                    </span>
                                  </div>

                                  {editingCommentId === comment.commentId ? (
                                    <div className="space-y-2 mt-1">
                                      <input
                                        type="text"
                                        value={editingCommentText}
                                        onChange={e => setEditingCommentText(e.target.value)}
                                        className="v7-input text-xs py-1.5"
                                      />
                                      <div className="flex justify-end gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() => setEditingCommentId(null)}
                                          className="px-2.5 py-1 rounded-md bg-[#EDEFEF] text-[11px] text-[#2C3138] cursor-pointer"
                                        >
                                          Отмена
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleSaveCommentEdit(post, comment)}
                                          className="px-2.5 py-1 rounded-md bg-[#0077FF] text-[11px] text-white font-semibold cursor-pointer"
                                        >
                                          Сохранить
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="space-y-1.5">
                                      {comment.content && (
                                        <p className="text-[#19191A] break-words whitespace-pre-wrap">
                                          {renderRichText(comment.content, {
                                            onMentionClick: openMentionProfile,
                                            onPostLinkClick: jumpToPostOrComment,
                                          })}
                                        </p>
                                      )}
                                      {comment.mediaUrl && (
                                        <div className="relative inline-block">
                                          <img
                                            src={comment.mediaUrl}
                                            alt={comment.mediaType || 'media'}
                                            onClick={
                                              comment.mediaType === 'sticker'
                                                ? undefined
                                                : () => setLightboxImageUrl(comment.mediaUrl || null)
                                            }
                                            className={
                                              comment.mediaType === 'sticker'
                                                ? 'w-24 h-24 object-contain'
                                                : 'max-w-[200px] max-h-36 rounded-xl object-contain bg-[#F5F6F8] border border-[#E1E3E6] cursor-zoom-in'
                                            }
                                          />
                                          {comment.mediaType === 'gif' && (
                                            <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/60 text-white text-[9px] font-bold pointer-events-none">
                                              GIF
                                            </span>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  )}

                                  <div className="flex flex-wrap items-center gap-3 mt-2 pt-1 border-t border-[#E1E3E6]">
                                    <button
                                      type="button"
                                      onClick={() => toggleLikeComment(comment.commentId)}
                                      className={`flex items-center gap-1 text-[11px] font-medium cursor-pointer transition-colors ${
                                        commentLiked
                                          ? 'text-[#E64646]'
                                          : 'text-[#818C99] hover:text-[#E64646]'
                                      }`}
                                      title="Лайкнуть комментарий"
                                    >
                                      <Heart
                                        className={`w-3 h-3 ${commentLiked ? 'fill-current' : ''}`}
                                      />
                                      <span>{commentLikes > 0 ? commentLikes : 'Нравится'}</span>
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => {
                                        setReplyTargetByPost(prev => ({
                                          ...prev,
                                          [post.postId]: {
                                            commentId: comment.commentId,
                                            authorName: comment.authorName,
                                          },
                                        }));
                                      }}
                                      className="flex items-center gap-1 text-[11px] font-medium text-[#818C99] hover:text-[#0077FF] cursor-pointer"
                                      title="Ответить на комментарий"
                                    >
                                      <Reply className="w-3 h-3" />
                                      <span>Ответить</span>
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => handleCopyDeepLink(post.postId, comment.commentId)}
                                      className="flex items-center gap-1 text-[11px] font-medium text-[#818C99] hover:text-[#0077FF] cursor-pointer"
                                      title="Скопировать ссылку на комментарий"
                                    >
                                      {copiedLinkId === comment.commentId ? (
                                        <span className="text-emerald-600">Скопировано</span>
                                      ) : (
                                        <>
                                          <Link2 className="w-3 h-3" />
                                          <span>Ссылка</span>
                                        </>
                                      )}
                                    </button>

                                    {isMyComment && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingCommentId(comment.commentId);
                                            setEditingCommentText(comment.content);
                                          }}
                                          className="flex items-center gap-1 text-[11px] text-[#0077FF] hover:underline cursor-pointer"
                                          title="Редактировать свой комментарий"
                                        >
                                          <Pencil className="w-2.5 h-2.5" />
                                          <span>Изм.</span>
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => deleteComment(post, comment)}
                                          className="flex items-center gap-1 text-[11px] text-[#818C99] hover:text-red-600 cursor-pointer"
                                          title="Удалить свой комментарий"
                                        >
                                          <Trash2 className="w-2.5 h-2.5" />
                                          <span>Удалить</span>
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="text-xs text-[#818C99] px-1">
                          Комментариев пока нет. Напишите первый!
                        </div>
                      )}

                      {replyTargetByPost[post.postId] && (
                        <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-[#EBF3FF] text-xs text-[#0077FF]">
                          <span>
                            Ответ для <strong>{replyTargetByPost[post.postId]?.authorName}</strong>
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setReplyTargetByPost(prev => ({ ...prev, [post.postId]: null }))
                            }
                            className="p-0.5 hover:bg-white/60 rounded cursor-pointer"
                            title="Отменить ответ"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}

                      {/* Add Comment Input */}
                      <form
                        onSubmit={e => handleAddComment(post, e)}
                        className="flex items-center gap-1.5 pt-1 relative"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setCommentPickerPostId(prev =>
                              prev === post.postId ? null : post.postId
                            )
                          }
                          className="p-2 rounded-full bg-[#F3F5F8] hover:bg-[#EBF3FF] text-[#717B8C] hover:text-[#0077FF] transition-colors cursor-pointer shrink-0"
                          title="Стикер, GIF или эмодзи"
                        >
                          <Smile className="w-4 h-4" />
                        </button>

                        {commentPickerPostId === post.postId && (
                          <div className="absolute left-0 bottom-full mb-2 z-30">
                            <ChatEmojiPicker
                              userId={profile?.uid || 'default'}
                              onSelect={emoji =>
                                setCommentInputs(prev => ({
                                  ...prev,
                                  [post.postId]: `${prev[post.postId] || ''}${emoji}`,
                                }))
                              }
                              onClose={() => setCommentPickerPostId(null)}
                              customStickers={customStickers}
                              onSelectSticker={st => {
                                const reply = replyTargetByPost[post.postId];
                                setCommentPickerPostId(null);
                                setReplyTargetByPost(prev => ({ ...prev, [post.postId]: null }));
                                void addCommentToPost(post, commentInputs[post.postId] || '', {
                                  parentCommentId: reply?.commentId,
                                  replyToAuthorName: reply?.authorName,
                                  mediaUrl: st.imageUrl,
                                  mediaType: 'sticker',
                                });
                                setCommentInputs(prev => ({ ...prev, [post.postId]: '' }));
                              }}
                              onSelectGif={gif => {
                                const reply = replyTargetByPost[post.postId];
                                setCommentPickerPostId(null);
                                setReplyTargetByPost(prev => ({ ...prev, [post.postId]: null }));
                                void addCommentToPost(post, commentInputs[post.postId] || '', {
                                  parentCommentId: reply?.commentId,
                                  replyToAuthorName: reply?.authorName,
                                  mediaUrl: gif.file ? undefined : gif.url,
                                  mediaFile: gif.file || null,
                                  mediaType: 'gif',
                                });
                                setCommentInputs(prev => ({ ...prev, [post.postId]: '' }));
                              }}
                              onOpenStickerStudio={() => {
                                setCommentPickerPostId(null);
                                setCommentStudioPostId(post.postId);
                              }}
                              onDeleteCustomSticker={deleteCustomSticker}
                            />
                          </div>
                        )}

                        <input
                          type="text"
                          placeholder={
                            replyTargetByPost[post.postId]
                              ? `Ответить ${replyTargetByPost[post.postId]?.authorName}...`
                              : 'Написать комментарий (поддерживаются @упоминания и ссылки)...'
                          }
                          value={commentInputs[post.postId] || ''}
                          onChange={e =>
                            setCommentInputs({ ...commentInputs, [post.postId]: e.target.value })
                          }
                          className="v7-input text-xs py-2"
                        />
                        <button
                          type="submit"
                          className="p-2.5 rounded-full bg-[#0077FF] hover:bg-[#0066EA] text-white transition-all cursor-pointer shrink-0 shadow-xs"
                        >
                          <Send className="w-4 h-4" />
                        </button>
                      </form>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Repost Modal */}
      {repostTarget && (
        <div
          onClick={() => !repostBusy && setRepostTarget(null)}
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md bg-white border border-[#ECEFF4] rounded-2xl p-4 shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm text-[#18191C]">
                <Repeat2 className="w-4 h-4 text-[#0077FF]" />
                <span>Репост публикации</span>
              </div>
              <button
                type="button"
                onClick={() => setRepostTarget(null)}
                className="p-1.5 rounded-xl text-[#818C99] hover:text-[#18191C] hover:bg-[#F3F5F8] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <textarea
              value={repostNote}
              onChange={e => setRepostNote(e.target.value)}
              rows={3}
              placeholder="Добавьте свой комментарий к репосту (необязательно)..."
              className="v7-input text-xs resize-none"
              autoFocus
            />

            <div className="rounded-xl border border-[#ECEFF4] bg-[#F7F9FC] p-3 text-xs space-y-1">
              <div className="font-semibold text-[#2A5885]">
                {repostTarget.repostAuthorName || repostTarget.authorName}
              </div>
              <p className="text-[#5C6672] line-clamp-3">
                {repostTarget.repostContent ?? (repostTarget.content || 'Публикация с медиа')}
              </p>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRepostTarget(null)}
                className="px-3.5 py-2 rounded-xl bg-[#F3F5F8] hover:bg-[#E7EBF1] text-xs font-semibold text-[#2C3138] cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="button"
                disabled={repostBusy}
                onClick={handlePublishRepost}
                className="px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                {repostBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Repeat2 className="w-4 h-4" />}
                <span>Поделиться у себя</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {commentStudioPostId && (
        <StickerStudioModal
          onClose={() => setCommentStudioPostId(null)}
          onStickerCreatedAndSend={st => {
            const targetPost = posts.find(p => p.postId === commentStudioPostId);
            setCommentStudioPostId(null);
            if (targetPost) {
              const reply = replyTargetByPost[targetPost.postId];
              setReplyTargetByPost(prev => ({ ...prev, [targetPost.postId]: null }));
              void addCommentToPost(targetPost, '', {
                parentCommentId: reply?.commentId,
                replyToAuthorName: reply?.authorName,
                mediaUrl: st.imageUrl,
                mediaType: 'sticker',
              });
            }
          }}
        />
      )}

      {lightboxImageUrl && (
        <MediaLightbox
          items={[{ url: lightboxImageUrl }]}
          currentIndex={0}
          onClose={() => setLightboxImageUrl(null)}
        />
      )}
    </div>
  );
};
