export type UserStatus = 'online' | 'offline' | 'busy';
export type PrivacyLevel = 'everyone' | 'contacts' | 'nobody';
export type MemberRole = 'owner' | 'admin' | 'moderator' | 'member';
export type ChatType = 'direct' | 'group' | 'channel';
export type VisibilityType = 'public' | 'private';
export type MessageType = 'text' | 'image' | 'video' | 'voice' | 'video_circle' | 'file' | 'sticker';
export type CommentMediaType = 'none' | 'image' | 'gif' | 'sticker';

export interface CustomSticker {
  stickerId: string;
  userId: string;
  name: string;
  emojiTag: string;
  imageUrl: string;
  packName: string;
  createdAt?: any;
}

export type WallpaperCategory =
  | 'space'
  | 'neon'
  | 'abstract'
  | 'liquid_glass'
  | 'nature'
  | 'minimal'
  | 'geometry'
  | 'gradients'
  | 'pastel'
  | 'dark';

export interface BuiltinWallpaper {
  id: string;
  name: string;
  subtitle: string;
  category: WallpaperCategory;
  svgDataUrl: string;
  accentColor: string;
}

export interface WallpaperConfig {
  scopeId: string; // 'global' or chatId
  userId: string;
  wallpaperId: string;
  sourceType: 'builtin' | 'custom' | 'color';
  imageUrl: string;
  backgroundColor: string;
  dimming: number; // 0..90
  brightness: number; // 50..150
  blur: number; // 0..30
  scale: number; // 100..300
  posX: number; // -100..100
  posY: number; // -100..100
  updatedAt?: any;
}

export interface CustomWallpaper {
  wallpaperId: string;
  userId: string;
  name: string;
  imageUrl: string;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
  createdAt?: any;
}

export type FriendsPrivacyLevel = 'everyone' | 'friends' | 'friends_and_followers' | 'nobody';
export type ContentPrivacyLevel = 'everyone' | 'followers' | 'friends' | 'only_me' | 'nobody';

export interface UserPublic {
  uid: string;
  displayName: string;
  username: string;
  avatarUrl: string;
  bannerUrl?: string;
  bio: string;
  status: UserStatus;
  privacyLastSeen: PrivacyLevel;
  privacyPhoto: PrivacyLevel;
  privacyCalls: PrivacyLevel;
  privacyFriends?: FriendsPrivacyLevel;
  privacyHighlights?: ContentPrivacyLevel;
  privacyFolders?: ContentPrivacyLevel;
  isPrivateAccount?: boolean;
  relationshipMode?: 'friends' | 'subscribers';
  followersCount: number;
  followingCount: number;
  menderPlusStatus?: 'free' | 'trial' | 'active' | 'expired';
  menderPlusExpiresAtMs?: number;
  menderPlusTrialUsed?: boolean;
  menderPlusSource?: 'trial' | 'gift' | 'giveaway' | 'paid' | 'none';
  menderPlusBadgeStyle?: 'gold' | 'blue' | 'violet' | 'emerald' | 'ruby' | 'cosmic';
  menderPlusShowBadge?: boolean;
  createdAt?: any;
  updatedAt?: any;
}

export interface CallChatMessage {
  messageId: string;
  chatId: string;
  callId: string;
  senderId: string;
  senderName: string;
  senderAvatar: string;
  content: string;
  createdAt?: any;
}

export interface UserConnection {
  uid: string;
  peerUid: string;
  relation: 'friend' | 'follower' | 'following';
  displayName: string;
  username: string;
  avatarUrl: string;
  updatedAt?: any;
}

export interface RecoveryCodeRecord {
  id: string;
  codeHash: string;
  salt: string;
  tag: string;
  hint: string;
  used: boolean;
  createdAtMs: number;
  usedAtMs?: number;
}

export interface PasswordRecoveryRequestDoc {
  requestId: string;
  userId: string;
  uid?: string;
  status: 'pending' | 'approved' | 'rejected' | 'consumed' | 'expired' | 'locked';
  deviceName: string;
  requesterDevice?: string;
  username: string;
  eligibleSessionIds?: string[];
  expiresAtMs: number;
  createdAtMs: number;
  updatedAtMs?: number;
  respondedAtMs?: number;
  approvedSessionId?: string;
  approvedDevice?: string;
  approvedAtMs?: number;
  rejectedAtMs?: number;
  createdAt?: any;
  updatedAt?: any;
}

export interface UserPrivate {
  uid: string;
  email: string;
  phone: string;
  pinHash: string;
  pinSalt: string;
  passwordHash?: string;
  passwordSalt?: string;
  recoveryCodes?: RecoveryCodeRecord[];
  recoveryCodesUpdatedAtMs?: number;
  sessionsRevokedBeforeMs?: number;
  latestRecoverySessionId?: string;
  darkMode: boolean;
  notificationsEnabled: boolean;
  soundEnabled: boolean;
  callRingtoneId?: 'classic' | 'crystal' | 'pulse' | 'custom';
  notificationToneId?: 'drop' | 'chime' | 'pop' | 'custom';
  customCallRingtoneUrl?: string;
  customCallRingtoneName?: string;
  customNotificationToneUrl?: string;
  customNotificationToneName?: string;
  twoFactorEnabled: boolean;
  qr6CodeEnabled?: boolean;
  pinFailedAttempts?: number;
  pinLockoutUntilMs?: number;
  navOrder?: string[];
  navButtonShape?: string;
  navPlusStyle?: string;
  quickReactions?: string[];
  menderPlusTrialUsed?: boolean;
  menderPlusTrialStartedAtMs?: number;
  menderPlusExpiresAtMs?: number;
  menderPlusSource?: 'trial' | 'gift' | 'giveaway' | 'paid' | 'none';
  menderPlusCustomerId?: string;
  menderPlusLastPaymentId?: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface UserBlock {
  blockerId: string;
  blockedUserId: string;
  reason: string;
  createdAt?: any;
}

export interface Subscription {
  subscriberId: string;
  targetId: string;
  targetType: 'user' | 'channel';
  createdAt?: any;
}

export type FriendRequestStatus = 'pending' | 'accepted' | 'declined';

export interface FriendRequest {
  requestId: string;
  fromUid: string;
  toUid: string;
  fromName: string;
  fromUsername: string;
  fromAvatar: string;
  toName: string;
  toUsername: string;
  toAvatar: string;
  status: FriendRequestStatus;
  createdAt?: any;
  updatedAt?: any;
}

export interface UserMembership {
  userId: string;
  chatId: string;
  role: MemberRole;
  isPinned: boolean;
  isMuted: boolean;
  isArchived?: boolean;
  isHidden?: boolean;
  hasLeft?: boolean;
  clearedAtMs?: number;
  joinedAt?: any;
  updatedAt?: any;
}

export interface ChatMember {
  chatId: string;
  userId: string;
  role: MemberRole;
  displayName: string;
  avatarUrl: string;
  joinedAt?: any;
}

export type OwnershipTransferStatus =
  | 'pending'
  | 'accepted'
  | 'declined'
  | 'expired'
  | 'cancelled'
  | 'superseded';

export interface OwnershipTransfer {
  transferId: string;
  chatId: string;
  chatType: 'group' | 'channel';
  chatName: string;
  fromOwnerId: string;
  fromOwnerName: string;
  targetAdminUid: string;
  targetAdminName: string;
  status: OwnershipTransferStatus;
  declinedAdminIds: string[];
  expiresAtMs: number;
  resolvedAtMs?: number;
  createdAt?: any;
  updatedAt?: any;
}

export interface ChatInvite {
  inviteCode: string;
  chatId: string;
  chatType: 'direct' | 'group' | 'channel';
  name: string;
  description: string;
  avatarUrl: string;
  targetUsername?: string;
  visibility: VisibilityType;
  joinByRequest: boolean;
  membersCount: number;
  ownerId: string;
  adminIds: string[];
  createdBy: string;
  isActive: boolean;
  createdAt?: any;
  updatedAt?: any;
}

export type ChatJoinRequestStatus = 'pending' | 'approved' | 'rejected';

export interface ChatJoinRequest {
  requestId: string;
  chatId: string;
  chatType: 'direct' | 'group' | 'channel';
  chatName: string;
  chatOwnerId: string;
  adminIds: string[];
  userId: string;
  displayName: string;
  username: string;
  avatarUrl: string;
  inviteCode: string;
  message: string;
  status: ChatJoinRequestStatus;
  reviewedBy?: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface Chat {
  chatId: string;
  type: ChatType;
  visibility: VisibilityType;
  name: string;
  description: string;
  avatarUrl: string;
  ownerId: string;
  peerUserId: string;
  membersCount: number;
  lastMessageText: string;
  lastMessageType: MessageType;
  lastMessageSenderId: string;
  pinnedMessageId?: string;
  activeTransferId?: string;
  inviteCode?: string;
  joinByRequest?: boolean;
  hideMembersList?: boolean;
  callChatEnabled?: boolean;
  reactionsMode?: 'all' | 'selected' | 'off';
  allowedReactions?: string[];
  maxReactionsPerMessage?: number;
  tags?: string[];
  memberTags?: Record<string, string>;
  createdAt?: any;
  updatedAt?: any;
  myRole?: MemberRole;
  isPinned?: boolean;
  isMuted?: boolean;
  isArchived?: boolean;
}

export interface MessageMediaItem {
  url: string;
  type: 'image' | 'video';
  name?: string;
  size?: number;
}

export interface Message {
  messageId: string;
  chatId: string;
  senderId: string;
  senderName: string;
  senderAvatar: string;
  recipientId: string;
  chatVisibility: VisibilityType;
  type: MessageType;
  content: string;
  mediaUrl: string;
  mediaItems?: MessageMediaItem[];
  mediaName?: string;
  mediaSize?: number;
  duration: number;
  status: 'pending' | 'sent' | 'delivered' | 'read' | 'error';
  localError?: string;
  likesCount: number;
  reactionEmoji?: string;
  reactions?: Record<string, string[]>;
  replyToId?: string;
  replyToSender?: string;
  replyToText?: string;
  forwardedFromName?: string;
  deletedForUserIds?: string[];
  transferId?: string;
  transferChatId?: string;
  transferChatName?: string;
  transferChatType?: 'group' | 'channel';
  transferFromOwnerId?: string;
  transferTargetAdminUid?: string;
  transferExpiresAtMs?: number;
  giftId?: string;
  giftDays?: number;
  giftRecipientId?: string;
  giveawayId?: string;
  giveawayWinnersCount?: number;
  giveawayDays?: number;
  createdAt?: any;
  updatedAt?: any;
}

export interface TypingStatus {
  chatId: string;
  userId: string;
  displayName: string;
  isTyping: boolean;
  updatedAt?: any;
}

export interface PostMediaItem {
  url: string;
  type: 'image' | 'video';
}

export interface Post {
  postId: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorAvatar: string;
  visibility: VisibilityType;
  content: string;
  mediaUrl: string;
  mediaType: 'none' | 'image' | 'video';
  mediaItems?: PostMediaItem[];
  mediaLayout?: 'carousel' | 'grid';
  likesCount: number;
  commentsCount: number;
  repostsCount?: number;
  repostOfPostId?: string;
  repostAuthorName?: string;
  repostAuthorUsername?: string;
  repostAuthorAvatar?: string;
  repostContent?: string;
  repostMediaUrl?: string;
  repostMediaType?: 'none' | 'image' | 'video';
  createdAt?: any;
  updatedAt?: any;
}

export interface PostComment {
  commentId: string;
  postId: string;
  authorId: string;
  authorName: string;
  authorAvatar: string;
  postVisibility: VisibilityType;
  content: string;
  mediaUrl?: string;
  mediaType?: CommentMediaType;
  parentCommentId?: string;
  replyToAuthorName?: string;
  createdAt?: any;
}

export type CallConnectionState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'failed';

export interface ScreenShareOptions {
  surface: 'monitor' | 'window' | 'browser';
  resolution: '1080p' | '720p';
  fps: 30 | 60;
  includeSystemAudio: boolean;
}

export interface CallSession {
  callId: string;
  chatId: string;
  callerId: string;
  callerName: string;
  callerAvatar: string;
  calleeId: string;
  type: 'audio' | 'video';
  status: 'ringing' | 'connected' | 'ended';
  isScreenSharing: boolean;
  callerVideoEnabled?: boolean;
  calleeVideoEnabled?: boolean;
  callerAudioMuted?: boolean;
  calleeAudioMuted?: boolean;
  callerScreenSharing?: boolean;
  calleeScreenSharing?: boolean;
  offerSenderId?: string;
  screenShareSurface?: 'monitor' | 'window' | 'browser';
  offerSdp: string;
  offerType: string;
  answerSdp: string;
  answerType: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface IceCandidateDoc {
  candidateId: string;
  callId: string;
  senderId: string;
  recipientId: string;
  candidate: string;
  sdpMid: string;
  sdpMLineIndex: number;
  createdAt?: any;
}

export interface ReportDoc {
  reportId: string;
  reporterId: string;
  targetId: string;
  targetType: 'user' | 'chat' | 'post' | 'message' | 'video' | 'video_comment' | 'community' | 'community_post';
  reason: string;
  status: 'open' | 'resolved';
  createdAt?: any;
}

export interface ProfileFolder {
  folderId: string;
  userId: string;
  name: string;
  postIds: string[];
  createdAt?: any;
  updatedAt?: any;
}

export interface ChatFolder {
  folderId: string;
  userId: string;
  name: string;
  icon?: string;
  chatIds: string[];
  includeTypes?: ChatType[];
  createdAt?: any;
  updatedAt?: any;
}

export interface UserSessionDoc {
  sessionId: string;
  userId: string;
  device: string;
  ip: string;
  isCurrent?: boolean;
  status: 'active' | 'terminated';
  lastActiveAt?: any;
  createdAt?: any;
}

export type VideoCategory =
  | 'Технологии и IT'
  | 'Музыка'
  | 'Игры'
  | 'Образование'
  | 'Развлечения'
  | 'Спорт'
  | 'Наука'
  | 'Путешествия'
  | 'Творчество'
  | 'Блоги'
  | 'Другое';

export type VideoContentType = 'video' | 'reel';
export type VideoWatchAccess = 'everyone' | 'subscribers' | 'selected' | 'friends' | 'only_me';
export type VideoCommentAccess = 'everyone' | 'subscribers' | 'selected' | 'friends' | 'nobody';
export type VideoShareAccess = 'everyone' | 'subscribers' | 'friends' | 'only_me';
export type VideoDownloadAccess = 'everyone' | 'subscribers' | 'friends' | 'only_me' | 'nobody';
export type VideoCommentMediaAccess =
  | 'everyone'
  | 'subscribers'
  | 'friends'
  | 'selected'
  | 'only_me'
  | 'nobody';

export interface MenderVideo {
  videoId: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorAvatar: string;
  title: string;
  description: string;
  category: string;
  hashtags: string[];
  videoUrl: string;
  thumbnailUrl: string;
  duration: number; // in seconds
  sizeBytes: number;
  mimeType: string;
  status: 'draft' | 'published';
  visibility: VisibilityType;
  contentType?: VideoContentType;
  isReel?: boolean;
  watchAccess?: VideoWatchAccess;
  watchAllowedUserIds?: string[];
  commentAccess?: VideoCommentAccess;
  commentAllowedUserIds?: string[];
  shareAccess?: VideoShareAccess;
  downloadAccess?: VideoDownloadAccess;
  commentMediaAccess?: VideoCommentMediaAccess;
  commentMediaAllowedUserIds?: string[];
  viewsCount: number;
  likesCount: number;
  commentsCount: number;
  createdAt?: any;
  updatedAt?: any;
}

export type LiveStreamMode = 'webrtc' | 'hls' | 'external';
export type LiveStreamStatus = 'live' | 'scheduled' | 'ended';
export type LiveChatMode = 'all' | 'vip_only' | 'off';

export interface LivePlatformSettings {
  ownerId: string;
  ownerEmail?: string;
  ownerOnlyCreate: boolean;
  allowedCreatorIds?: string[];
  updatedAt?: any;
}

export interface LiveStream {
  streamId: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorAvatar: string;
  title: string;
  description: string;
  category: string;
  thumbnailUrl?: string;
  mode: LiveStreamMode;
  status: LiveStreamStatus;
  visibility: VisibilityType;
  hlsUrl?: string;
  externalUrl?: string;
  externalPlatform?: string;
  createdAt?: any;
  updatedAt?: any;
  startedAtMs?: number;
  endedAtMs?: number;
  chatEnabled?: boolean;
  chatMode?: LiveChatMode;
  chatSlowModeSec?: number;
  chatVisible?: boolean;
  chatOverlayOnVideo?: boolean;
  pinnedMessageId?: string;
  pinnedMessageText?: string;
  pinnedMessageAuthor?: string;
  bannedChatUserIds?: string[];
  moderatorIds?: string[];
  vipUserIds?: string[];
}

export interface LiveStreamPrivate {
  streamId: string;
  ownerId: string;
  ingestUrl: string;
  streamKey: string;
  updatedAt?: any;
}

export interface LiveStreamMessage {
  messageId: string;
  streamId: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorAvatar: string;
  content: string;
  editedAtMs?: number;
  createdAt?: any;
}

export interface LiveStreamViewer {
  streamId: string;
  viewerId: string;
  displayName: string;
  avatarUrl: string;
  lastSeenMs: number;
  offerSdp?: string;
  offerCandidates?: string;
  answerSdp?: string;
  answerCandidates?: string;
  updatedAt?: any;
}

export interface MenderVideoView {
  videoId: string;
  viewerId: string;
  createdAt?: any;
}

export interface MenderVideoLike {
  videoId: string;
  userId: string;
  createdAt?: any;
}

export interface MenderVideoComment {
  commentId: string;
  videoId: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorAvatar: string;
  content: string;
  mediaUrl?: string;
  mediaType?: CommentMediaType;
  parentCommentId: string; // '' if top-level comment, otherwise parent commentId
  replyToAuthorName: string;
  likesCount: number;
  likedByUserIds: string[];
  createdAt?: any;
  updatedAt?: any;
}

export interface VideoPlaylist {
  playlistId: string;
  ownerId: string;
  ownerName: string;
  ownerUsername: string;
  ownerAvatar: string;
  title: string;
  description: string;
  visibility: VisibilityType;
  videoIds: string[];
  coverUrl: string;
  createdAt?: any;
  updatedAt?: any;
}

export type VideoNotificationType =
  | 'new_subscriber'
  | 'video_like'
  | 'new_comment'
  | 'comment_reply'
  | 'comment_like';

export interface VideoNotification {
  notificationId: string;
  recipientId: string;
  actorId: string;
  actorName: string;
  actorUsername: string;
  actorAvatar: string;
  type: VideoNotificationType;
  videoId: string;
  videoTitle: string;
  commentText: string;
  isRead: boolean;
  createdAt?: any;
}

export type MusicGenre =
  | 'Электроника'
  | 'Lo-Fi & Chill'
  | 'Синтвейв'
  | 'Хип-Хоп & R&B'
  | 'Инди & Рок'
  | 'Эмбиент'
  | 'Неоклассика'
  | 'Поп';

export type MusicRepeatMode = 'off' | 'all' | 'one';

export interface MenderMusicTrack {
  trackId: string;
  uploaderId: string;
  uploaderName: string;
  uploaderUsername: string;
  uploaderAvatar: string;
  title: string;
  artist: string;
  artistId: string;
  albumTitle: string;
  albumId: string;
  genre: string;
  releaseYear: number;
  audioUrl: string;
  coverUrl: string;
  duration: number; // in seconds
  sizeBytes: number;
  mimeType: string;
  visibility: VisibilityType;
  playsCount: number;
  likesCount: number;
  lyrics: string;
  isBuiltIn?: boolean;
  synthPreset?: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface MenderMusicPlaylist {
  playlistId: string;
  ownerId: string;
  ownerName: string;
  ownerUsername: string;
  ownerAvatar: string;
  title: string;
  description: string;
  visibility: VisibilityType;
  trackIds: string[];
  coverUrl: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface MenderMusicAlbum {
  albumId: string;
  title: string;
  artist: string;
  artistId: string;
  genre: string;
  releaseYear: number;
  coverUrl: string;
  description: string;
  trackIds: string[];
}

export interface MenderMusicArtist {
  artistId: string;
  name: string;
  genre: string;
  avatarUrl: string;
  coverBannerUrl: string;
  bio: string;
  monthlyListeners: number;
  verified: boolean;
}

export type CommunityVisibility = 'public' | 'private';
export type CommunityPostingPolicy = 'owner_admins' | 'members' | 'all';
export type CommunityInvitePolicy = 'owner_admins' | 'members';
export type CommunityClientMessagingPolicy = 'all' | 'subscribers' | 'nobody';
export type CommunityRole = 'owner' | 'admin' | 'moderator' | 'member';
export type CommunityStatus = 'active' | 'suspended';

export interface CommunityCategory {
  id: string;
  slug: string;
  name: string;
  description: string;
  icon: string;
  order: number;
}

export interface Community {
  communityId: string;
  name: string;
  handle: string;
  description: string;
  avatarUrl: string;
  coverUrl: string;
  categoryId: string;
  categoryName: string;
  visibility: CommunityVisibility;
  postingPolicy: CommunityPostingPolicy;
  invitePolicy: CommunityInvitePolicy;
  clientMessagingPolicy?: CommunityClientMessagingPolicy;
  preModerationEnabled: boolean;
  commentsEnabled: boolean;
  reactionsEnabled: boolean;
  rulesText: string;
  ownerId: string;
  ownerName: string;
  ownerUsername: string;
  membersCount: number;
  postsCount: number;
  linkedChatId?: string;
  linkedChatType?: 'group' | 'channel';
  linkedChatTitle?: string;
  isVerified: boolean;
  status: CommunityStatus;
  createdAt?: any;
  updatedAt?: any;
}

export interface CommunityHandleRecord {
  handle: string;
  communityId: string;
  ownerId: string;
  createdAt?: any;
}

export interface CommunityMember {
  communityId: string;
  userId: string;
  displayName: string;
  username: string;
  avatarUrl: string;
  role: CommunityRole;
  canReplyClients?: boolean;
  joinedAt?: any;
  updatedAt?: any;
}

export interface CommunityClientThread {
  threadId: string;
  communityId: string;
  clientId: string;
  clientName: string;
  clientUsername: string;
  clientAvatar: string;
  status: 'open' | 'closed';
  lastMessageText: string;
  lastMessageType?: MessageType;
  lastMessageSenderId: string;
  lastStaffResponderName?: string;
  unreadByStaffCount: number;
  unreadByClientCount: number;
  createdAt?: any;
  updatedAt?: any;
}

export interface CommunityClientMessage {
  messageId: string;
  threadId: string;
  communityId: string;
  senderId: string;
  senderRole: 'client' | 'staff';
  senderName: string;
  senderAvatar: string;
  type?: MessageType;
  content: string;
  mediaUrl?: string;
  mediaItems?: MessageMediaItem[];
  mediaName?: string;
  mediaSize?: number;
  duration?: number;
  createdAt?: any;
}

export interface CommunityPollOption {
  id: string;
  text: string;
  voterIds: string[];
}

export interface CommunityPoll {
  question: string;
  allowsMultiple: boolean;
  options: CommunityPollOption[];
}

export interface CommunityFolder {
  folderId: string;
  communityId: string;
  name: string;
  description?: string;
  createdBy: string;
  order: number;
  createdAt?: any;
  updatedAt?: any;
}

export interface CommunityPost {
  postId: string;
  communityId: string;
  folderId?: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorAvatar: string;
  content: string;
  mediaUrl: string;
  mediaType: 'none' | 'image' | 'video';
  isPinned: boolean;
  isAnnouncement: boolean;
  moderationStatus: 'approved' | 'pending' | 'rejected';
  reactions: Record<string, string[]>;
  commentsCount: number;
  poll?: CommunityPoll;
  createdAt?: any;
  updatedAt?: any;
}

export interface CommunityPostComment {
  commentId: string;
  postId: string;
  communityId: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorAvatar: string;
  content: string;
  mediaUrl?: string;
  mediaType?: CommentMediaType;
  createdAt?: any;
}

export interface CommunityJoinRequest {
  requestId: string;
  communityId: string;
  userId: string;
  displayName: string;
  username: string;
  avatarUrl: string;
  message: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt?: any;
  updatedAt?: any;
}

export interface CommunityAuditLog {
  logId: string;
  communityId: string;
  actorId: string;
  actorName: string;
  action: string;
  targetId: string;
  details: string;
  createdAt?: any;
}

export type StoryOwnerType = 'user' | 'channel' | 'community';

export interface StoryItem {
  storyId: string;
  ownerType: StoryOwnerType;
  ownerId: string;
  authorId: string;
  authorName: string;
  authorAvatar: string;
  authorBadgeStyle?: 'gold' | 'blue' | 'violet' | 'emerald' | 'ruby' | 'cosmic';
  authorHasMenderPlus?: boolean;
  targetName: string;
  targetAvatar: string;
  mediaType: 'video' | 'image';
  mediaUrl: string;
  caption: string;
  durationSec: number;
  createdAtMs: number;
  expiresAtMs: number;
  createdAt?: any;
  updatedAt?: any;
}

export interface StoryHighlightItem {
  storyId: string;
  mediaType: 'video' | 'image';
  mediaUrl: string;
  caption: string;
  createdAtMs: number;
}

export interface StoryHighlight {
  highlightId: string;
  ownerType: StoryOwnerType;
  ownerId: string;
  title: string;
  coverUrl: string;
  items: StoryHighlightItem[];
  createdBy: string;
  createdAtMs: number;
  updatedAtMs: number;
  createdAt?: any;
  updatedAt?: any;
}

export interface MenderPlusGift {
  giftId: string;
  chatId: string;
  messageId: string;
  senderId: string;
  senderName: string;
  recipientId: string;
  recipientName: string;
  durationDays: 7 | 30 | 90;
  status: 'pending' | 'claimed' | 'cancelled';
  note: string;
  createdAtMs: number;
  claimedAtMs?: number;
  createdAt?: any;
  updatedAt?: any;
}

export interface MenderPlusGiveaway {
  giveawayId: string;
  chatId: string;
  chatType: 'group' | 'channel';
  chatName: string;
  creatorId: string;
  creatorName: string;
  durationDays: 7 | 30 | 90;
  winnersCount: number;
  participantIds: string[];
  winnerIds: string[];
  winnerNames: Record<string, string>;
  status: 'active' | 'completed';
  messageId: string;
  endsAtMs: number;
  createdAtMs: number;
  drawnAtMs?: number;
  createdAt?: any;
  updatedAt?: any;
}

export interface MenderPlusStatusPayload {
  uid: string;
  isActive: boolean;
  isTrial: boolean;
  status: 'free' | 'trial' | 'active' | 'expired';
  source: 'trial' | 'gift' | 'giveaway' | 'paid' | 'none';
  expiresAtMs: number;
  daysLeft: number;
  trialUsed: boolean;
  canClaimTrial: boolean;
  badgeStyle: 'gold' | 'blue' | 'violet' | 'emerald' | 'ruby' | 'cosmic';
  showBadge: boolean;
  reactionLimit: number;
  dailyVideoStoryLimit: number;
  todayVideoStoriesUsed: number;
  todayVideoStoriesRemaining: number;
  billing: {
    stripeConfigured: boolean;
    yookassaConfigured: boolean;
    anyConfigured: boolean;
  };
}




