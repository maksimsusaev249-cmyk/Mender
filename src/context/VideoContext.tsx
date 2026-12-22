import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
  writeBatch,
  serverTimestamp,
  increment,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  isRecoverableFirestoreWatchError,
  OperationType,
} from '../firebase';
import { useAuth } from './AuthContext';
import {
  MenderVideo,
  MenderVideoComment,
  VideoPlaylist,
  VideoNotification,
  VisibilityType,
  CommentMediaType,
  VideoContentType,
} from '../types';
import { sanitizeId } from '../utils/crypto';
import {
  uploadVideoWithProgress,
  uploadToStorageResumable,
  uploadMediaFile,
  validateCoverImageFile,
  listOfflineVideoIds,
  listOfflineVideoMeta,
  saveOfflineMediaMeta,
  cacheMediaUrlForOffline,
  resolvePlayableMediaUrl,
  isCloudHttpUrl,
  StorageUploadError,
  compressImageToDataUrl,
} from '../utils/media';
import {
  VideoUploadQueueItem,
  enqueueVideoUpload,
  flushVideoUploadQueue,
  isNetworkOnlineNow,
  listVideoUploads,
  registerVideoUploadProcessor,
  removeVideoUpload,
  retryVideoUploadItem,
  VIDEO_UPLOAD_QUEUE_EVENT,
} from '../utils/videoUploadQueue';
import { migrateLegacyVideos } from '../utils/legacyIdbMigration';

export class VideoQueuedError extends Error {
  public readonly queueId: string;
  public readonly isQueuedOffline = true;
  constructor(message: string, queueId: string) {
    super(message);
    this.name = 'VideoQueuedError';
    this.queueId = queueId;
  }
}
import { saveBlobOnDesktopOrBrowser } from '../utils/electron';
import {
  saveOfflineSnapshot,
  loadOfflineSnapshot,
  sanitizeForSnapshot,
} from '../utils/offlineSync';
import {
  DEFAULT_VIDEO_PRIVACY,
  VideoAccessContext,
  VideoPrivacySettings,
  canWatchVideo,
  extractVideoPrivacy,
  getCommentAccessResult,
  getCommentMediaAccessResult,
  getDownloadAccessResult,
  isReelVideo,
  sanitizeAllowedUserIds,
  watchAccessToVisibility,
} from '../utils/videoPrivacy';

function extractTsMs(ts: any, fallbackId?: string): number {
  if (ts) {
    if (typeof ts.seconds === 'number') {
      return ts.seconds * 1000 + Math.floor((ts.nanoseconds || 0) / 1e6);
    }
    if (typeof ts.toMillis === 'function') {
      return ts.toMillis();
    }
    if (typeof ts === 'number') {
      return ts;
    }
  }
  if (fallbackId) {
    const m = fallbackId.match(/_(\d{12,14})/);
    if (m) return Number(m[1]);
  }
  return Date.now();
}

export type VideoSubView =
  | 'home'
  | 'reels'
  | 'live'
  | 'watch'
  | 'upload'
  | 'author'
  | 'playlists'
  | 'analytics'
  | 'my_videos';

interface VideoContextType {
  publicVideos: MenderVideo[];
  myVideos: MenderVideo[];
  allAccessibleVideos: MenderVideo[];
  regularVideos: MenderVideo[];
  reels: MenderVideo[];
  likedVideos: MenderVideo[];
  videoLikesByMe: Record<string, boolean>;
  videoLikesListMap: Record<string, VideoLikeEntry[]>;
  videoCommentsMap: Record<string, MenderVideoComment[]>;
  publicPlaylists: VideoPlaylist[];
  myPlaylists: VideoPlaylist[];
  allAccessiblePlaylists: VideoPlaylist[];
  videoNotifications: VideoNotification[];
  unreadNotificationsCount: number;
  offlineVideoIds: Record<string, boolean>;
  offlineSavedVideos: MenderVideo[];
  queuedUploads: VideoUploadQueueItem[];
  retryQueuedUpload: (queueId: string) => Promise<void>;
  cancelQueuedUpload: (queueId: string) => Promise<void>;
  refreshOfflineVideoIds: () => Promise<void>;
  accessContext: VideoAccessContext;
  // Navigation state inside Mender Video
  videoSubView: VideoSubView;
  setVideoSubView: (view: VideoSubView) => void;
  activeVideoId: string | null;
  activeReelId: string | null;
  activePlaylistId: string | null;
  selectedAuthorId: string | null;
  editingVideo: MenderVideo | null;
  uploadDefaultContentType: VideoContentType;
  setEditingVideo: (video: MenderVideo | null) => void;
  openVideoPlayer: (videoId: string, playlistId?: string | null) => void;
  openReels: (reelId?: string | null) => void;
  ensureVideoLoaded: (videoId: string) => Promise<MenderVideo | null>;
  openAuthorProfile: (authorId: string) => void;
  openUploadStudio: (videoToEdit?: MenderVideo | null, defaultContentType?: VideoContentType) => void;
  refreshVideosFeed: () => Promise<void>;
  // Actions
  publishOrSaveVideo: (params: {
    file?: File | null;
    existingVideo?: MenderVideo | null;
    title: string;
    description: string;
    category: string;
    hashtags: string[];
    thumbnailUrl: string;
    customCoverFile?: File | null;
    duration: number;
    status: 'draft' | 'published';
    visibility?: VisibilityType;
    contentType?: VideoContentType;
    privacy?: VideoPrivacySettings;
    onProgress?: (pct: number) => void;
  }) => Promise<MenderVideo>;
  updateVideoMetadata: (
    videoId: string,
    updates: {
      title: string;
      description: string;
      category: string;
      hashtags: string[];
      thumbnailUrl: string;
      status: 'draft' | 'published';
      visibility?: VisibilityType;
      contentType?: VideoContentType;
      privacy?: VideoPrivacySettings;
    }
  ) => Promise<void>;
  deleteVideo: (videoId: string) => Promise<void>;
  downloadVideo: (video: MenderVideo) => Promise<{ ok: boolean; error?: string }>;
  recordUniqueVideoView: (video: MenderVideo) => Promise<void>;
  toggleLikeVideo: (video: MenderVideo) => Promise<void>;
  subscribeToVideoLikes: (videoId: string) => () => void;
  subscribeToVideoComments: (videoId: string) => () => void;
  addVideoComment: (
    video: MenderVideo,
    content: string,
    parentComment?: MenderVideoComment | null,
    mediaOptions?: { mediaUrl?: string; mediaFile?: File | null; mediaType?: CommentMediaType }
  ) => Promise<void>;
  toggleLikeVideoComment: (video: MenderVideo, comment: MenderVideoComment) => Promise<void>;
  deleteVideoComment: (video: MenderVideo, comment: MenderVideoComment) => Promise<void>;
  // Playlists
  createPlaylist: (params: {
    title: string;
    description: string;
    visibility: VisibilityType;
    initialVideoId?: string;
    coverUrl?: string;
  }) => Promise<VideoPlaylist>;
  updatePlaylist: (
    playlistId: string,
    updates: {
      title?: string;
      description?: string;
      visibility?: VisibilityType;
      coverUrl?: string;
    }
  ) => Promise<void>;
  deletePlaylist: (playlistId: string) => Promise<void>;
  toggleVideoInPlaylist: (playlistId: string, video: MenderVideo) => Promise<void>;
  // Notifications
  markNotificationRead: (notificationId: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
}

export interface VideoLikeEntry {
  videoId: string;
  userId: string;
  createdAt?: any;
}

const VideoContext = createContext<VideoContextType | undefined>(undefined);

export const VideoProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { firebaseUser, profile, isAuthReady, isCloudSession, friendsUids, subscriptions, isSubscribed } = useAuth();
  const hasCloudAuth = Boolean(
    isCloudSession && firebaseUser && auth.currentUser && auth.currentUser.uid === firebaseUser.uid
  );

  const [publicVideos, setPublicVideos] = useState<MenderVideo[]>([]);
  const [myVideos, setMyVideos] = useState<MenderVideo[]>([]);
  const [selectedAccessVideos, setSelectedAccessVideos] = useState<MenderVideo[]>([]);
  const [fetchedLikedExtraVideos, setFetchedLikedExtraVideos] = useState<MenderVideo[]>([]);
  const [deepLinkedVideos, setDeepLinkedVideos] = useState<MenderVideo[]>([]);
  const [videoLikesByMe, setVideoLikesByMe] = useState<Record<string, boolean>>({});
  const [videoLikesListMap, setVideoLikesListMap] = useState<Record<string, VideoLikeEntry[]>>({});
  const [videoCommentsMap, setVideoCommentsMap] = useState<Record<string, MenderVideoComment[]>>({});
  const [publicPlaylists, setPublicPlaylists] = useState<VideoPlaylist[]>([]);
  const [myPlaylists, setMyPlaylists] = useState<VideoPlaylist[]>([]);
  const [videoNotifications, setVideoNotifications] = useState<VideoNotification[]>([]);
  const [offlineVideoIds, setOfflineVideoIds] = useState<Record<string, boolean>>({});
  const [offlineSavedSnapshots, setOfflineSavedSnapshots] = useState<MenderVideo[]>([]);
  const [queuedUploads, setQueuedUploads] = useState<VideoUploadQueueItem[]>([]);

  const [videoSubView, setVideoSubView] = useState<VideoSubView>('home');
  const [activeVideoId, setActiveVideoId] = useState<string | null>(null);
  const [activeReelId, setActiveReelId] = useState<string | null>(null);
  const [activePlaylistId, setActivePlaylistId] = useState<string | null>(null);
  const [selectedAuthorId, setSelectedAuthorId] = useState<string | null>(null);
  const [editingVideo, setEditingVideo] = useState<MenderVideo | null>(null);
  const [uploadDefaultContentType, setUploadDefaultContentType] = useState<VideoContentType>('video');

  const checkedLikesRef = useRef<Set<string>>(new Set());
  const fetchedLikedVideoIdsRef = useRef<Set<string>>(new Set());
  const triedDeepLinkFetchRef = useRef<Set<string>>(new Set());
  const inFlightViewSetRef = useRef<Set<string>>(new Set());

  const accessContext = React.useMemo<VideoAccessContext>(
    () => ({
      friendsUids: friendsUids || [],
      isSubscribedToAuthor: (authorId: string) => isSubscribed(authorId),
    }),
    [friendsUids, isSubscribed]
  );

  const refreshOfflineVideoIds = useCallback(async () => {
    const [ids, metas] = await Promise.all([listOfflineVideoIds(), listOfflineVideoMeta()]);
    const map: Record<string, boolean> = {};
    ids.forEach(id => {
      map[id] = true;
    });
    const snapshots: MenderVideo[] = [];
    for (const meta of metas) {
      if ((meta.kind === 'video' || meta.kind === 'reel') && meta.docSnapshot && map[meta.id]) {
        const snap = meta.docSnapshot as unknown as MenderVideo;
        if (snap && snap.videoId) {
          snapshots.push(snap);
        }
      }
    }
    setOfflineVideoIds(map);
    setOfflineSavedSnapshots(snapshots);
  }, []);

  const refreshQueuedUploads = useCallback(async () => {
    const uid = firebaseUser?.uid;
    const list = await listVideoUploads(uid || undefined);
    setQueuedUploads(list.filter(i => i.kind === 'video'));
  }, [firebaseUser?.uid]);

  useEffect(() => {
    void refreshOfflineVideoIds();
    const handleOfflineChanged = () => {
      void refreshOfflineVideoIds();
    };
    window.addEventListener('mender:offline-media-changed', handleOfflineChanged);
    return () => {
      window.removeEventListener('mender:offline-media-changed', handleOfflineChanged);
    };
  }, [refreshOfflineVideoIds]);

  useEffect(() => {
    void refreshQueuedUploads();
    const handleQueueChanged = () => {
      void refreshQueuedUploads();
    };
    window.addEventListener(VIDEO_UPLOAD_QUEUE_EVENT, handleQueueChanged);
    return () => {
      window.removeEventListener(VIDEO_UPLOAD_QUEUE_EVENT, handleQueueChanged);
    };
  }, [refreshQueuedUploads]);

  const retryQueuedUpload = useCallback(async (queueId: string) => {
    await retryVideoUploadItem(queueId);
    await refreshQueuedUploads();
  }, [refreshQueuedUploads]);

  const cancelQueuedUpload = useCallback(async (queueId: string) => {
    await removeVideoUpload(queueId);
    await refreshQueuedUploads();
  }, [refreshQueuedUploads]);

  const refreshVideosFeed = useCallback(async () => {
    const uid = hasCloudAuth ? firebaseUser?.uid : null;
    if (!uid) return;
    try {
      const [pubSnap, mySnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'mender_videos'),
            where('visibility', '==', 'public'),
            where('status', '==', 'published')
          )
        ),
        getDocs(query(collection(db, 'mender_videos'), where('authorId', '==', uid))),
      ]);
      const pubList = pubSnap.docs
        .map(d => d.data() as MenderVideo)
        .filter(v => v.status === 'published')
        .sort((a, b) => extractTsMs(b.createdAt, b.videoId) - extractTsMs(a.createdAt, a.videoId));
      const myList = mySnap.docs
        .map(d => d.data() as MenderVideo)
        .sort((a, b) => extractTsMs(b.createdAt, b.videoId) - extractTsMs(a.createdAt, a.videoId));

      setPublicVideos(pubList);
      setMyVideos(myList);

      [...pubList, ...myList].forEach(v => {
        if (!checkedLikesRef.current.has(v.videoId)) {
          checkedLikesRef.current.add(v.videoId);
          getDoc(doc(db, 'mender_videos', v.videoId, 'likes', uid))
            .then(likeSnap => {
              setVideoLikesByMe(prev => ({ ...prev, [v.videoId]: likeSnap.exists() }));
            })
            .catch(() => {});
        }
      });
    } catch (err) {
      if (isRecoverableFirestoreWatchError(err)) return;
      handleFirestoreError(err, OperationType.LIST, 'mender_videos (refresh)');
    }
  }, [hasCloudAuth, firebaseUser?.uid]);

  const patchVideoCounts = useCallback(
    (
      videoId: string,
      patch: {
        likesDelta?: number;
        commentsDelta?: number;
        setLikesCount?: number;
        setCommentsCount?: number;
      }
    ) => {
      const apply = (list: MenderVideo[]) => {
        let changed = false;
        const next = list.map(v => {
          if (v.videoId !== videoId) return v;
          const nextLikes =
            typeof patch.setLikesCount === 'number'
              ? Math.max(0, patch.setLikesCount)
              : typeof patch.likesDelta === 'number'
              ? Math.max(0, (v.likesCount || 0) + patch.likesDelta)
              : v.likesCount;
          const nextComments =
            typeof patch.setCommentsCount === 'number'
              ? Math.max(0, patch.setCommentsCount)
              : typeof patch.commentsDelta === 'number'
              ? Math.max(0, (v.commentsCount || 0) + patch.commentsDelta)
              : v.commentsCount;
          if (nextLikes === v.likesCount && nextComments === v.commentsCount) return v;
          changed = true;
          return { ...v, likesCount: nextLikes, commentsCount: nextComments };
        });
        return changed ? next : list;
      };
      setPublicVideos(apply);
      setMyVideos(apply);
      setSelectedAccessVideos(apply);
      setFetchedLikedExtraVideos(apply);
    },
    []
  );

  useEffect(() => {
    if (!isAuthReady || !firebaseUser || !profile) {
      setPublicVideos([]);
      setMyVideos([]);
      setSelectedAccessVideos([]);
      setFetchedLikedExtraVideos([]);
      setVideoLikesByMe({});
      setPublicPlaylists([]);
      setMyPlaylists([]);
      setVideoNotifications([]);
      checkedLikesRef.current.clear();
      fetchedLikedVideoIdsRef.current.clear();
      return;
    }

    const uid = firebaseUser.uid;
    let active = true;

    Promise.all([
      loadOfflineSnapshot<MenderVideo[]>(`video_pub_videos_${uid}`),
      loadOfflineSnapshot<MenderVideo[]>(`video_my_videos_${uid}`),
      loadOfflineSnapshot<VideoPlaylist[]>(`video_pub_playlists_${uid}`),
      loadOfflineSnapshot<VideoPlaylist[]>(`video_my_playlists_${uid}`),
      loadOfflineSnapshot<Record<string, boolean>>(`video_likes_by_me_${uid}`),
    ]).then(([pubV, myV, pubP, myP, likesSnap]) => {
      if (!active) return;
      if (pubV?.length) setPublicVideos(prev => (prev.length === 0 ? pubV : prev));
      if (myV?.length) setMyVideos(prev => (prev.length === 0 ? myV : prev));
      if (pubP?.length) setPublicPlaylists(prev => (prev.length === 0 ? pubP : prev));
      if (myP?.length) setMyPlaylists(prev => (prev.length === 0 ? myP : prev));
      if (likesSnap && Object.keys(likesSnap).length > 0) {
        setVideoLikesByMe(prev => (Object.keys(prev).length === 0 ? likesSnap : prev));
      }
    });

    if (!hasCloudAuth) {
      return () => {
        active = false;
      };
    }

    // 1. Public published videos (status filter is required to satisfy Firestore list rules)
    const pubVideosQuery = query(
      collection(db, 'mender_videos'),
      where('visibility', '==', 'public'),
      where('status', '==', 'published')
    );
    const unsubPubVideos = onSnapshot(
      pubVideosQuery,
      snap => {
        const list = snap.docs
          .map(d => d.data() as MenderVideo)
          .filter(v => v.status === 'published')
          .sort((a, b) => extractTsMs(b.createdAt, b.videoId) - extractTsMs(a.createdAt, a.videoId));
        setPublicVideos(list);

        list.forEach(v => {
          if (!checkedLikesRef.current.has(v.videoId)) {
            checkedLikesRef.current.add(v.videoId);
            getDoc(doc(db, 'mender_videos', v.videoId, 'likes', uid))
              .then(likeSnap => {
                setVideoLikesByMe(prev => ({ ...prev, [v.videoId]: likeSnap.exists() }));
              })
              .catch(() => {});
          }
        });
      },
      err => {
        if (isRecoverableFirestoreWatchError(err)) return;
        handleFirestoreError(err, OperationType.LIST, 'mender_videos (public)');
      }
    );

    // 2. User's own videos (including drafts and private)
    const myVideosQuery = query(
      collection(db, 'mender_videos'),
      where('authorId', '==', uid)
    );
    const unsubMyVideos = onSnapshot(
      myVideosQuery,
      snap => {
        const list = snap.docs
          .map(d => d.data() as MenderVideo)
          .sort((a, b) => extractTsMs(b.createdAt, b.videoId) - extractTsMs(a.createdAt, a.videoId));
        setMyVideos(list);

        list.forEach(v => {
          if (!checkedLikesRef.current.has(v.videoId)) {
            checkedLikesRef.current.add(v.videoId);
            getDoc(doc(db, 'mender_videos', v.videoId, 'likes', uid))
              .then(likeSnap => {
                setVideoLikesByMe(prev => ({ ...prev, [v.videoId]: likeSnap.exists() }));
              })
              .catch(() => {});
          }
        });
      },
      err => {
        if (isRecoverableFirestoreWatchError(err)) return;
        handleFirestoreError(err, OperationType.LIST, 'mender_videos (authorId)');
      }
    );

    // 3. Public playlists
    const pubPlaylistsQuery = query(
      collection(db, 'video_playlists'),
      where('visibility', '==', 'public')
    );
    const unsubPubPlaylists = onSnapshot(
      pubPlaylistsQuery,
      snap => {
        const list = snap.docs
          .map(d => d.data() as VideoPlaylist)
          .sort((a, b) => extractTsMs(b.updatedAt, b.playlistId) - extractTsMs(a.updatedAt, a.playlistId));
        setPublicPlaylists(list);
      },
      err => {
        if (isRecoverableFirestoreWatchError(err)) return;
        handleFirestoreError(err, OperationType.LIST, 'video_playlists (public)');
      }
    );

    // 4. User's own playlists (public & private)
    const myPlaylistsQuery = query(
      collection(db, 'video_playlists'),
      where('ownerId', '==', uid)
    );
    const unsubMyPlaylists = onSnapshot(
      myPlaylistsQuery,
      snap => {
        const list = snap.docs
          .map(d => d.data() as VideoPlaylist)
          .sort((a, b) => extractTsMs(b.updatedAt, b.playlistId) - extractTsMs(a.updatedAt, a.playlistId));
        setMyPlaylists(list);
      },
      err => {
        if (isRecoverableFirestoreWatchError(err)) return;
        handleFirestoreError(err, OperationType.LIST, 'video_playlists (ownerId)');
      }
    );

    // 5. Real-time notifications for current user
    const notifQuery = query(
      collection(db, 'users', uid, 'video_notifications'),
      where('recipientId', '==', uid)
    );
    const unsubNotifs = onSnapshot(
      notifQuery,
      snap => {
        const list = snap.docs
          .map(d => d.data() as VideoNotification)
          .sort((a, b) => extractTsMs(b.createdAt, b.notificationId) - extractTsMs(a.createdAt, a.notificationId));
        setVideoNotifications(list);
      },
      err => {
        if (isRecoverableFirestoreWatchError(err)) return;
        handleFirestoreError(err, OperationType.LIST, `users/${uid}/video_notifications`);
      }
    );

    // 6. Videos shared directly with me via "selected users" privacy
    const selectedVideosQuery = query(
      collection(db, 'mender_videos'),
      where('watchAllowedUserIds', 'array-contains', uid),
      where('status', '==', 'published')
    );
    const unsubSelectedVideos = onSnapshot(
      selectedVideosQuery,
      snap => {
        const list = snap.docs
          .map(d => d.data() as MenderVideo)
          .filter(v => v.status === 'published');
        setSelectedAccessVideos(list);
      },
      () => {
        // Silently ignore if index/permission isn't ready yet
      }
    );

    // 7. User's liked videos index (persistent cross-device «Понравилось»)
    const likedVideosQuery = query(
      collection(db, 'users', uid, 'liked_videos'),
      where('userId', '==', uid)
    );
    const unsubLikedVideos = onSnapshot(
      likedVideosQuery,
      snap => {
        const nextMap: Record<string, boolean> = {};
        snap.docs.forEach(d => {
          const data = d.data() as { videoId?: string };
          const vidId = data.videoId || d.id;
          if (vidId) {
            nextMap[vidId] = true;
            if (!fetchedLikedVideoIdsRef.current.has(vidId)) {
              fetchedLikedVideoIdsRef.current.add(vidId);
              getDoc(doc(db, 'mender_videos', vidId))
                .then(vSnap => {
                  if (vSnap.exists()) {
                    const vData = vSnap.data() as MenderVideo;
                    setFetchedLikedExtraVideos(prev =>
                      prev.some(item => item.videoId === vData.videoId)
                        ? prev.map(item => (item.videoId === vData.videoId ? vData : item))
                        : [vData, ...prev]
                    );
                  }
                })
                .catch(() => {});
            }
          }
        });
        setVideoLikesByMe(prev => ({ ...prev, ...nextMap }));
      },
      () => {
        // Silently ignore if subcollection rules are still propagating
      }
    );

    const handleAppRefreshed = () => {
      if (!active || !hasCloudAuth) return;
      void Promise.all([
        getDocs(
          query(
            collection(db, 'mender_videos'),
            where('visibility', '==', 'public'),
            where('status', '==', 'published')
          )
        ).catch(() => null),
        getDocs(query(collection(db, 'mender_videos'), where('authorId', '==', uid))).catch(() => null),
        getDocs(query(collection(db, 'video_playlists'), where('visibility', '==', 'public'))).catch(() => null),
        getDocs(query(collection(db, 'video_playlists'), where('ownerId', '==', uid))).catch(() => null),
      ]).then(([pubVSnap, myVSnap, pubPSnap, myPSnap]) => {
        if (!active) return;
        if (pubVSnap) {
          setPublicVideos(
            pubVSnap.docs
              .map(d => d.data() as MenderVideo)
              .filter(v => v.status === 'published')
              .sort((a, b) => extractTsMs(b.createdAt, b.videoId) - extractTsMs(a.createdAt, a.videoId))
          );
        }
        if (myVSnap) {
          setMyVideos(
            myVSnap.docs
              .map(d => d.data() as MenderVideo)
              .sort((a, b) => extractTsMs(b.createdAt, b.videoId) - extractTsMs(a.createdAt, a.videoId))
          );
        }
        if (pubPSnap) {
          setPublicPlaylists(
            pubPSnap.docs
              .map(d => d.data() as VideoPlaylist)
              .sort((a, b) => extractTsMs(b.updatedAt, b.playlistId) - extractTsMs(a.updatedAt, a.playlistId))
          );
        }
        if (myPSnap) {
          setMyPlaylists(
            myPSnap.docs
              .map(d => d.data() as VideoPlaylist)
              .sort((a, b) => extractTsMs(b.updatedAt, b.playlistId) - extractTsMs(a.updatedAt, a.playlistId))
          );
        }
      });
    };

    window.addEventListener('mender:app-refreshed', handleAppRefreshed);

    return () => {
      active = false;
      window.removeEventListener('mender:app-refreshed', handleAppRefreshed);
      unsubPubVideos();
      unsubMyVideos();
      unsubSelectedVideos();
      unsubLikedVideos();
      unsubPubPlaylists();
      unsubMyPlaylists();
      unsubNotifs();
    };
  }, [isAuthReady, firebaseUser, profile, hasCloudAuth]);

  // Persist video snapshots & pre-cache thumbnails when online
  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid) return;
    if (publicVideos.length > 0) {
      void saveOfflineSnapshot(`video_pub_videos_${uid}`, sanitizeForSnapshot(publicVideos.slice(0, 80)));
      if (typeof navigator === 'undefined' || navigator.onLine) {
        publicVideos.slice(0, 24).forEach(v => {
          if (v.thumbnailUrl && /^https?:\/\//i.test(v.thumbnailUrl)) {
            void cacheMediaUrlForOffline(v.thumbnailUrl, `vthumb_${v.videoId}`, 'image/jpeg');
          }
        });
      }
    }
    if (myVideos.length > 0) {
      void saveOfflineSnapshot(`video_my_videos_${uid}`, sanitizeForSnapshot(myVideos.slice(0, 80)));
    }
    if (publicPlaylists.length > 0) {
      void saveOfflineSnapshot(`video_pub_playlists_${uid}`, sanitizeForSnapshot(publicPlaylists));
    }
    if (myPlaylists.length > 0) {
      void saveOfflineSnapshot(`video_my_playlists_${uid}`, sanitizeForSnapshot(myPlaylists));
    }
  }, [firebaseUser?.uid, publicVideos, myVideos, publicPlaylists, myPlaylists]);

  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid) return;
    void saveOfflineSnapshot(`video_likes_by_me_${uid}`, videoLikesByMe);
  }, [firebaseUser?.uid, videoLikesByMe]);

  // Also fetch friends-only & subscribers-only videos from authors I follow/befriend
  const [relationVideos, setRelationVideos] = useState<MenderVideo[]>([]);
  const friendAuthorsKey = React.useMemo(
    () => Array.from(new Set(friendsUids || [])).sort().join(','),
    [friendsUids]
  );
  const subAuthorsKey = React.useMemo(() => {
    const set = new Set<string>(friendsUids || []);
    (subscriptions || []).forEach(s => {
      if (s.targetType === 'user' && s.targetId) set.add(s.targetId);
    });
    return Array.from(set).sort().join(',');
  }, [friendsUids, subscriptions]);

  useEffect(() => {
    if (!hasCloudAuth || !firebaseUser?.uid || (!friendAuthorsKey && !subAuthorsKey)) {
      setRelationVideos([]);
      return;
    }
    const chunkList = (list: string[], size = 30): string[][] => {
      const chunks: string[][] = [];
      for (let i = 0; i < list.length; i += size) {
        chunks.push(list.slice(i, i + size));
      }
      return chunks;
    };
    const friendUids = friendAuthorsKey.split(',').filter(Boolean);
    const subUids = subAuthorsKey.split(',').filter(Boolean);

    let active = true;
    const tasks: Array<Promise<any>> = [];
    for (const batch of chunkList(friendUids, 30)) {
      tasks.push(
        getDocs(
          query(
            collection(db, 'mender_videos'),
            where('authorId', 'in', batch),
            where('watchAccess', '==', 'friends'),
            where('status', '==', 'published')
          )
        ).catch(() => null)
      );
    }
    for (const batch of chunkList(subUids, 30)) {
      tasks.push(
        getDocs(
          query(
            collection(db, 'mender_videos'),
            where('authorId', 'in', batch),
            where('watchAccess', '==', 'subscribers'),
            where('status', '==', 'published')
          )
        ).catch(() => null)
      );
    }
    Promise.all(tasks).then(snaps => {
      if (!active) return;
      const merged = new Map<string, MenderVideo>();
      snaps.forEach(sn => {
        sn?.docs.forEach((d: any) => {
          const v = d.data() as MenderVideo;
          if (v.status === 'published') merged.set(v.videoId, v);
        });
      });
      setRelationVideos(Array.from(merged.values()));
    });
    return () => {
      active = false;
    };
  }, [hasCloudAuth, firebaseUser?.uid, friendAuthorsKey, subAuthorsKey]);

  const allAccessibleVideos: MenderVideo[] = React.useMemo(() => {
    const map = new Map<string, MenderVideo>();
    offlineSavedSnapshots.forEach(v => map.set(v.videoId, v));
    publicVideos.forEach(v => map.set(v.videoId, v));
    selectedAccessVideos.forEach(v => map.set(v.videoId, v));
    relationVideos.forEach(v => map.set(v.videoId, v));
    fetchedLikedExtraVideos.forEach(v => map.set(v.videoId, v));
    deepLinkedVideos.forEach(v => map.set(v.videoId, v));
    myVideos.forEach(v => map.set(v.videoId, v));
    const viewerUid = firebaseUser?.uid || null;
    return Array.from(map.values())
      .filter(v => offlineVideoIds[v.videoId] || canWatchVideo(v, viewerUid, accessContext))
      .sort((a, b) => extractTsMs(b.createdAt, b.videoId) - extractTsMs(a.createdAt, a.videoId));
  }, [
    offlineSavedSnapshots,
    publicVideos,
    selectedAccessVideos,
    relationVideos,
    fetchedLikedExtraVideos,
    deepLinkedVideos,
    myVideos,
    offlineVideoIds,
    firebaseUser?.uid,
    accessContext,
  ]);

  const offlineSavedVideos: MenderVideo[] = React.useMemo(
    () => allAccessibleVideos.filter(v => Boolean(offlineVideoIds[v.videoId])),
    [allAccessibleVideos, offlineVideoIds]
  );

  // Trigger non-destructive legacy idb:// video migration when online
  useEffect(() => {
    if (!hasCloudAuth || !firebaseUser?.uid || !myVideos.length) return;
    const hasLegacy = myVideos.some(v => v.authorId === firebaseUser.uid && v.videoUrl?.startsWith('idb://'));
    if (!hasLegacy) return;
    void migrateLegacyVideos(
      firebaseUser.uid,
      myVideos.map(v => ({
        videoId: v.videoId,
        authorId: v.authorId,
        videoUrl: v.videoUrl,
        thumbnailUrl: v.thumbnailUrl,
        mimeType: v.mimeType,
        title: v.title,
        isReel: isReelVideo(v),
      }))
    );
  }, [hasCloudAuth, firebaseUser?.uid, myVideos]);

  // Register background queue processor for offline video/reel uploads
  useEffect(() => {
    if (!hasCloudAuth || !firebaseUser?.uid) return;
    const uid = firebaseUser.uid;

    registerVideoUploadProcessor('video', async (item, helpers) => {
      const m = item.metadata as {
        videoId: string;
        authorName: string;
        authorUsername: string;
        authorAvatar: string;
        title: string;
        description: string;
        category: string;
        hashtags: string[];
        thumbnailUrl: string;
        duration: number;
        status: 'draft' | 'published';
        visibility: VisibilityType;
        contentType: VideoContentType;
        isReel: boolean;
        privacy: VideoPrivacySettings;
        isEdit?: boolean;
      };

      const videoId = sanitizeId(m.videoId || item.id);
      let finalThumbnailUrl = String(m.thumbnailUrl || '').slice(0, 750000);
      if (item.coverBlob) {
        try {
          const safeCover = (item.coverFileName || 'cover.jpg').replace(/[^a-zA-Z0-9._-]/g, '_');
          finalThumbnailUrl = await uploadToStorageResumable(
            `mender_videos/${uid}/${videoId}_cover_${safeCover}`,
            item.coverBlob,
            item.coverBlob.type || 'image/jpeg'
          );
        } catch {
          finalThumbnailUrl = await compressImageToDataUrl(item.coverBlob, 720, 0.72, 220000);
        }
      }

      const fileObj = new File([item.fileBlob], item.fileName, { type: item.mimeType || 'video/mp4' });
      const cloudUrl = await uploadVideoWithProgress(
        fileObj,
        uid,
        videoId,
        pct => void helpers.setProgress(pct),
        finalThumbnailUrl
      );

      if (!isCloudHttpUrl(cloudUrl)) {
        throw new StorageUploadError(
          'Firebase Storage не вернул облачный URL для видео.',
          'unknown',
          true,
          'no_cloud_url'
        );
      }

      const videoDoc: MenderVideo = {
        videoId,
        authorId: uid,
        authorName: (m.authorName || profile?.displayName || 'Пользователь').slice(0, 80),
        authorUsername: (m.authorUsername || profile?.username || 'user').slice(0, 40),
        authorAvatar: (m.authorAvatar || profile?.avatarUrl || '').slice(0, 2000),
        title: (m.title || item.title).slice(0, 140),
        description: (m.description || '').slice(0, 4000),
        category: (m.category || 'Технологии и IT').slice(0, 60),
        hashtags: Array.isArray(m.hashtags) ? m.hashtags : [],
        videoUrl: cloudUrl,
        thumbnailUrl: finalThumbnailUrl.slice(0, 800000),
        duration: Math.max(1, Math.min(86400, Math.round(m.duration || 10))),
        sizeBytes: item.sizeBytes,
        mimeType: (item.mimeType || 'video/mp4').slice(0, 64),
        status: m.status || 'published',
        visibility: m.visibility || 'public',
        contentType: m.contentType || 'video',
        isReel: Boolean(m.isReel),
        watchAccess: m.privacy?.watchAccess || 'everyone',
        watchAllowedUserIds: sanitizeAllowedUserIds(m.privacy?.watchAllowedUserIds || []),
        commentAccess: m.privacy?.commentAccess || 'everyone',
        commentAllowedUserIds: sanitizeAllowedUserIds(m.privacy?.commentAllowedUserIds || []),
        shareAccess: m.privacy?.shareAccess || 'everyone',
        downloadAccess: m.privacy?.downloadAccess || 'everyone',
        commentMediaAccess: m.privacy?.commentMediaAccess || 'everyone',
        commentMediaAllowedUserIds: sanitizeAllowedUserIds(m.privacy?.commentMediaAllowedUserIds || []),
        viewsCount: 0,
        likesCount: 0,
        commentsCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const videoRef = doc(db, 'mender_videos', videoId);
      if (m.isEdit) {
        await updateDoc(videoRef, {
          title: videoDoc.title,
          description: videoDoc.description,
          category: videoDoc.category,
          hashtags: videoDoc.hashtags,
          videoUrl: videoDoc.videoUrl,
          thumbnailUrl: videoDoc.thumbnailUrl,
          duration: videoDoc.duration,
          sizeBytes: videoDoc.sizeBytes,
          mimeType: videoDoc.mimeType,
          status: videoDoc.status,
          visibility: videoDoc.visibility,
          contentType: videoDoc.contentType,
          isReel: videoDoc.isReel,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(videoRef, videoDoc);
      }

      await saveOfflineMediaMeta({
        id: videoId,
        localKey: `offline_vid_${videoId}`,
        kind: videoDoc.isReel ? 'reel' : 'video',
        title: videoDoc.title,
        remoteUrl: cloudUrl,
        mimeType: videoDoc.mimeType,
        sizeBytes: videoDoc.sizeBytes,
        posterDataUrl: videoDoc.thumbnailUrl,
        duration: videoDoc.duration,
        authorName: videoDoc.authorName,
        savedAtMs: Date.now(),
        docSnapshot: sanitizeForSnapshot({
          ...videoDoc,
          createdAt: { seconds: Math.floor(Date.now() / 1000) },
          updatedAt: { seconds: Math.floor(Date.now() / 1000) },
        }) as unknown as Record<string, unknown>,
      });

      await refreshOfflineVideoIds();
      return { remoteUrl: cloudUrl };
    });

    void flushVideoUploadQueue(uid);
  }, [hasCloudAuth, firebaseUser?.uid, profile?.displayName, profile?.username, profile?.avatarUrl, refreshOfflineVideoIds]);

  const regularVideos: MenderVideo[] = React.useMemo(
    () => allAccessibleVideos.filter(v => !isReelVideo(v)),
    [allAccessibleVideos]
  );

  const reels: MenderVideo[] = React.useMemo(
    () => allAccessibleVideos.filter(v => v.status === 'published' && isReelVideo(v)),
    [allAccessibleVideos]
  );

  const likedVideos: MenderVideo[] = React.useMemo(
    () => allAccessibleVideos.filter(v => Boolean(videoLikesByMe[v.videoId])),
    [allAccessibleVideos, videoLikesByMe]
  );

  const allAccessiblePlaylists: VideoPlaylist[] = React.useMemo(() => {
    const map = new Map<string, VideoPlaylist>();
    publicPlaylists.forEach(p => map.set(p.playlistId, p));
    myPlaylists.forEach(p => map.set(p.playlistId, p));
    return Array.from(map.values()).sort(
      (a, b) => extractTsMs(b.updatedAt, b.playlistId) - extractTsMs(a.updatedAt, a.playlistId)
    );
  }, [publicPlaylists, myPlaylists]);

  const unreadNotificationsCount = React.useMemo(
    () => videoNotifications.filter(n => !n.isRead).length,
    [videoNotifications]
  );

  const ensureVideoLoaded = useCallback(
    async (videoId: string): Promise<MenderVideo | null> => {
      const cleanId = videoId.trim();
      if (!cleanId) return null;
      const existing = allAccessibleVideos.find(v => v.videoId === cleanId);
      if (existing) return existing;
      try {
        const snap = await getDoc(doc(db, 'mender_videos', cleanId));
        if (!snap.exists()) return null;
        const data = snap.data() as MenderVideo;
        setDeepLinkedVideos(prev =>
          prev.some(item => item.videoId === data.videoId)
            ? prev.map(item => (item.videoId === data.videoId ? data : item))
            : [data, ...prev]
        );
        return data;
      } catch {
        return null;
      }
    },
    [allAccessibleVideos]
  );

  const openVideoPlayer = useCallback(
    (videoId: string, playlistId: string | null = null) => {
      setActiveVideoId(videoId);
      setActivePlaylistId(playlistId);
      setVideoSubView('watch');
      if (videoId) {
        void ensureVideoLoaded(videoId);
      }
    },
    [ensureVideoLoaded]
  );

  const openReels = useCallback(
    (reelId: string | null = null) => {
      setActiveReelId(reelId);
      setVideoSubView('reels');
      if (reelId) {
        void ensureVideoLoaded(reelId);
      }
    },
    [ensureVideoLoaded]
  );

  // Retry deep-linked video/reel fetch once auth state finishes initializing
  useEffect(() => {
    const targetId =
      videoSubView === 'reels' ? activeReelId : videoSubView === 'watch' ? activeVideoId : null;
    if (!targetId || !isAuthReady) return;
    if (allAccessibleVideos.some(v => v.videoId === targetId)) return;
    const key = `${hasCloudAuth ? firebaseUser?.uid || 'cloud' : 'local'}:${targetId}`;
    if (triedDeepLinkFetchRef.current.has(key)) return;
    triedDeepLinkFetchRef.current.add(key);
    void ensureVideoLoaded(targetId);
  }, [
    isAuthReady,
    hasCloudAuth,
    firebaseUser?.uid,
    videoSubView,
    activeVideoId,
    activeReelId,
    allAccessibleVideos,
    ensureVideoLoaded,
  ]);

  const openAuthorProfile = useCallback((authorId: string) => {
    setSelectedAuthorId(authorId);
    setVideoSubView('author');
  }, []);

  const openUploadStudio = useCallback(
    (videoToEdit: MenderVideo | null = null, defaultContentType: VideoContentType = 'video') => {
      setEditingVideo(videoToEdit);
      setUploadDefaultContentType(videoToEdit ? (isReelVideo(videoToEdit) ? 'reel' : 'video') : defaultContentType);
      setVideoSubView('upload');
    },
    []
  );

  const publishOrSaveVideo = async (params: {
    file?: File | null;
    existingVideo?: MenderVideo | null;
    title: string;
    description: string;
    category: string;
    hashtags: string[];
    thumbnailUrl: string;
    customCoverFile?: File | null;
    duration: number;
    status: 'draft' | 'published';
    visibility?: VisibilityType;
    contentType?: VideoContentType;
    privacy?: VideoPrivacySettings;
    onProgress?: (pct: number) => void;
  }): Promise<MenderVideo> => {
    if (!firebaseUser || !profile) {
      throw new Error('Необходимо войти в аккаунт для загрузки видео.');
    }

    const uid = firebaseUser.uid;
    const cleanTitle = params.title.trim().slice(0, 150);
    if (!cleanTitle) {
      throw new Error('Укажите название видеоролика.');
    }

    if (params.existingVideo && params.existingVideo.authorId !== uid) {
      throw new Error('Отказано в доступе: вы можете редактировать только собственные видео.');
    }

    if (!params.existingVideo && !params.file) {
      throw new Error('Выберите видеофайл на устройстве для загрузки.');
    }

    const videoId = params.existingVideo
      ? params.existingVideo.videoId
      : sanitizeId(`vid_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);

    const reportProgress = (p: number) => {
      if (params.onProgress) params.onProgress(Math.max(0, Math.min(100, Math.round(p))));
    };

    const cleanTags = Array.from(
      new Set(
        params.hashtags
          .map(t => t.trim().replace(/^#/, '').toLowerCase())
          .filter(Boolean)
          .slice(0, 15)
          .map(t => `#${t.slice(0, 35)}`)
      )
    );

    const contentType: VideoContentType =
      params.contentType || (params.existingVideo && isReelVideo(params.existingVideo) ? 'reel' : 'video');
    const privacy: VideoPrivacySettings = params.privacy
      ? {
          ...params.privacy,
          watchAllowedUserIds: sanitizeAllowedUserIds(params.privacy.watchAllowedUserIds),
          commentAllowedUserIds: sanitizeAllowedUserIds(params.privacy.commentAllowedUserIds),
          commentMediaAllowedUserIds: sanitizeAllowedUserIds(params.privacy.commentMediaAllowedUserIds),
        }
      : params.existingVideo
      ? extractVideoPrivacy(params.existingVideo)
      : {
          ...DEFAULT_VIDEO_PRIVACY,
          watchAccess: params.visibility === 'private' ? 'only_me' : 'everyone',
        };
    const resolvedVisibility: VisibilityType =
      params.status === 'draft' ? 'private' : watchAccessToVisibility(privacy.watchAccess);

    let finalThumbnailUrl = (params.thumbnailUrl || '').slice(0, 750000);
    if (params.customCoverFile) {
      const coverErr = validateCoverImageFile(params.customCoverFile);
      if (coverErr) throw new Error(coverErr);
    }

    const enqueueForLater = async (reasonMsg: string) => {
      const qItem = await enqueueVideoUpload({
        id: `vq_vid_${videoId}`,
        uid,
        kind: 'video',
        title: cleanTitle,
        fileBlob: params.file!,
        fileName: params.file!.name,
        mimeType: params.file!.type || 'video/mp4',
        coverBlob: params.customCoverFile || null,
        coverFileName: params.customCoverFile?.name,
        lastError: reasonMsg,
        metadata: {
          videoId,
          authorName: profile.displayName.slice(0, 80),
          authorUsername: profile.username.slice(0, 40),
          authorAvatar: profile.avatarUrl.slice(0, 2000),
          title: cleanTitle,
          description: (params.description || '').trim().slice(0, 4000),
          category: (params.category || 'Технологии и IT').trim().slice(0, 60),
          hashtags: cleanTags,
          thumbnailUrl: finalThumbnailUrl,
          duration: Math.max(1, Math.min(86400, Math.round(params.duration || 10))),
          status: params.status,
          visibility: resolvedVisibility,
          contentType,
          isReel: contentType === 'reel',
          privacy,
          isEdit: Boolean(params.existingVideo),
        },
      });
      await refreshQueuedUploads();
      throw new VideoQueuedError(reasonMsg, qItem.id);
    };

    if (params.file && !(await isNetworkOnlineNow())) {
      await enqueueForLater(
        'Нет интернета. Видео сохранено в очередь и автоматически загрузится в облако после восстановления сети.'
      );
    }

    if (params.customCoverFile) {
      try {
        const safeCover = params.customCoverFile.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        finalThumbnailUrl = await uploadToStorageResumable(
          `mender_videos/${uid}/${videoId}_cover_${safeCover}`,
          params.customCoverFile,
          params.customCoverFile.type || 'image/jpeg'
        );
      } catch (coverErr) {
        if (params.file && coverErr instanceof StorageUploadError && coverErr.code === 'offline') {
          await enqueueForLater(
            'Нет интернета. Видео сохранено в очередь и автоматически загрузится в облако после восстановления сети.'
          );
        }
        finalThumbnailUrl = await compressImageToDataUrl(params.customCoverFile, 720, 0.72, 220000);
      }
    }

    let finalVideoUrl = params.existingVideo?.videoUrl || '';
    let sizeBytes = params.existingVideo?.sizeBytes || 0;
    let mimeType = params.existingVideo?.mimeType || 'video/mp4';

    if (params.file) {
      sizeBytes = Math.min(200000000, params.file.size);
      mimeType = (params.file.type || 'video/mp4').slice(0, 64);
      try {
        finalVideoUrl = await uploadVideoWithProgress(
          params.file,
          uid,
          videoId,
          pct => reportProgress(Math.round(pct * 0.94)),
          finalThumbnailUrl
        );
      } catch (err) {
        const isRetryableStorageErr =
          err instanceof StorageUploadError && (err.code === 'offline' || err.retryable);
        if (isRetryableStorageErr) {
          await enqueueForLater(
            err.code === 'offline'
              ? 'Нет интернета. Видео сохранено в очередь и загрузится автоматически после восстановления сети.'
              : `${err.message} Видео сохранено в очередь для повторной загрузки.`
          );
        }
        throw err;
      }
    } else {
      reportProgress(85);
    }

    // Strict guard: never persist idb:// as a published video URL
    if (!finalVideoUrl || finalVideoUrl.startsWith('idb://') || (!isCloudHttpUrl(finalVideoUrl) && params.file)) {
      throw new StorageUploadError(
        'Не удалось получить облачный URL из Firebase Storage. Публикация не завершена.',
        'unknown',
        true,
        'no_cloud_url'
      );
    }

    const videoDoc: MenderVideo = {
      videoId,
      authorId: uid,
      authorName: profile.displayName.slice(0, 80),
      authorUsername: profile.username.slice(0, 40),
      authorAvatar: profile.avatarUrl.slice(0, 2000),
      title: cleanTitle,
      description: (params.description || '').trim().slice(0, 4000),
      category: (params.category || 'Технологии и IT').trim().slice(0, 60),
      hashtags: cleanTags,
      videoUrl: finalVideoUrl.slice(0, 900000),
      thumbnailUrl: finalThumbnailUrl.slice(0, 800000),
      duration: Math.max(1, Math.min(86400, Math.round(params.duration || 10))),
      sizeBytes,
      mimeType,
      status: params.status,
      visibility: resolvedVisibility,
      contentType,
      isReel: contentType === 'reel',
      watchAccess: privacy.watchAccess,
      watchAllowedUserIds: privacy.watchAllowedUserIds,
      commentAccess: privacy.commentAccess,
      commentAllowedUserIds: privacy.commentAllowedUserIds,
      shareAccess: privacy.shareAccess,
      downloadAccess: privacy.downloadAccess,
      commentMediaAccess: privacy.commentMediaAccess,
      commentMediaAllowedUserIds: privacy.commentMediaAllowedUserIds,
      viewsCount: params.existingVideo ? params.existingVideo.viewsCount : 0,
      likesCount: params.existingVideo ? params.existingVideo.likesCount : 0,
      commentsCount: params.existingVideo ? params.existingVideo.commentsCount : 0,
      createdAt: params.existingVideo ? params.existingVideo.createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (!hasCloudAuth) {
      setMyVideos(prev => {
        const next = params.existingVideo
          ? prev.map(v => (v.videoId === videoId ? videoDoc : v))
          : [videoDoc, ...prev];
        return next;
      });
      reportProgress(100);
      return videoDoc;
    }

    try {
      const videoRef = doc(db, 'mender_videos', videoId);
      if (params.existingVideo) {
        await updateDoc(videoRef, {
          title: videoDoc.title,
          description: videoDoc.description,
          category: videoDoc.category,
          hashtags: videoDoc.hashtags,
          videoUrl: videoDoc.videoUrl,
          thumbnailUrl: videoDoc.thumbnailUrl,
          duration: videoDoc.duration,
          sizeBytes: videoDoc.sizeBytes,
          mimeType: videoDoc.mimeType,
          status: videoDoc.status,
          visibility: videoDoc.visibility,
          contentType: videoDoc.contentType,
          isReel: videoDoc.isReel,
          watchAccess: videoDoc.watchAccess,
          watchAllowedUserIds: videoDoc.watchAllowedUserIds,
          commentAccess: videoDoc.commentAccess,
          commentAllowedUserIds: videoDoc.commentAllowedUserIds,
          shareAccess: videoDoc.shareAccess,
          downloadAccess: videoDoc.downloadAccess,
          commentMediaAccess: videoDoc.commentMediaAccess,
          commentMediaAllowedUserIds: videoDoc.commentMediaAllowedUserIds,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(videoRef, videoDoc);
      }

      if (params.file) {
        await saveOfflineMediaMeta({
          id: videoId,
          localKey: `offline_vid_${videoId}`,
          kind: videoDoc.isReel ? 'reel' : 'video',
          title: videoDoc.title,
          remoteUrl: videoDoc.videoUrl,
          mimeType: videoDoc.mimeType,
          sizeBytes: videoDoc.sizeBytes,
          posterDataUrl: videoDoc.thumbnailUrl,
          duration: videoDoc.duration,
          authorName: videoDoc.authorName,
          savedAtMs: Date.now(),
          docSnapshot: sanitizeForSnapshot({
            ...videoDoc,
            createdAt: { seconds: Math.floor(Date.now() / 1000) },
            updatedAt: { seconds: Math.floor(Date.now() / 1000) },
          }) as unknown as Record<string, unknown>,
        });
        await refreshOfflineVideoIds();
      }
      reportProgress(100);
      return videoDoc;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `mender_videos/${videoId}`);
    }
  };

  const updateVideoMetadata = async (
    videoId: string,
    updates: {
      title: string;
      description: string;
      category: string;
      hashtags: string[];
      thumbnailUrl: string;
      status: 'draft' | 'published';
      visibility?: VisibilityType;
      contentType?: VideoContentType;
      privacy?: VideoPrivacySettings;
    }
  ) => {
    if (!firebaseUser) throw new Error('Необходима авторизация');
    const target = allAccessibleVideos.find(v => v.videoId === videoId);
    if (!target || target.authorId !== firebaseUser.uid) {
      throw new Error('Вы можете редактировать только собственные видео.');
    }

    const cleanTags = Array.from(
      new Set(
        updates.hashtags
          .map(t => t.trim().replace(/^#/, '').toLowerCase())
          .filter(Boolean)
          .slice(0, 15)
          .map(t => `#${t.slice(0, 35)}`)
      )
    );

    const contentType: VideoContentType =
      updates.contentType || (isReelVideo(target) ? 'reel' : 'video');
    const privacy: VideoPrivacySettings = updates.privacy
      ? {
          ...updates.privacy,
          watchAllowedUserIds: sanitizeAllowedUserIds(updates.privacy.watchAllowedUserIds),
          commentAllowedUserIds: sanitizeAllowedUserIds(updates.privacy.commentAllowedUserIds),
          commentMediaAllowedUserIds: sanitizeAllowedUserIds(updates.privacy.commentMediaAllowedUserIds),
        }
      : {
          ...extractVideoPrivacy(target),
          watchAccess: updates.visibility === 'private' ? 'only_me' : extractVideoPrivacy(target).watchAccess,
        };
    const resolvedVisibility: VisibilityType =
      updates.status === 'draft' ? 'private' : watchAccessToVisibility(privacy.watchAccess);

    if (!hasCloudAuth) {
      const applyUpdate = (list: MenderVideo[]) =>
        list.map(v =>
          v.videoId === videoId
            ? {
                ...v,
                title: updates.title.trim().slice(0, 150),
                description: updates.description.trim().slice(0, 4000),
                category: updates.category.trim().slice(0, 60),
                hashtags: cleanTags,
                thumbnailUrl: updates.thumbnailUrl.slice(0, 800000),
                status: updates.status,
                visibility: resolvedVisibility,
                contentType,
                isReel: contentType === 'reel',
                watchAccess: privacy.watchAccess,
                watchAllowedUserIds: privacy.watchAllowedUserIds,
                commentAccess: privacy.commentAccess,
                commentAllowedUserIds: privacy.commentAllowedUserIds,
                shareAccess: privacy.shareAccess,
                downloadAccess: privacy.downloadAccess,
                commentMediaAccess: privacy.commentMediaAccess,
                commentMediaAllowedUserIds: privacy.commentMediaAllowedUserIds,
              }
            : v
        );
      setMyVideos(applyUpdate);
      setPublicVideos(applyUpdate);
      return;
    }

    try {
      await updateDoc(doc(db, 'mender_videos', videoId), {
        title: updates.title.trim().slice(0, 150),
        description: updates.description.trim().slice(0, 4000),
        category: updates.category.trim().slice(0, 60),
        hashtags: cleanTags,
        thumbnailUrl: updates.thumbnailUrl.slice(0, 800000),
        status: updates.status,
        visibility: resolvedVisibility,
        contentType,
        isReel: contentType === 'reel',
        watchAccess: privacy.watchAccess,
        watchAllowedUserIds: privacy.watchAllowedUserIds,
        commentAccess: privacy.commentAccess,
        commentAllowedUserIds: privacy.commentAllowedUserIds,
        shareAccess: privacy.shareAccess,
        downloadAccess: privacy.downloadAccess,
        commentMediaAccess: privacy.commentMediaAccess,
        commentMediaAllowedUserIds: privacy.commentMediaAllowedUserIds,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `mender_videos/${videoId}`);
    }
  };

  const downloadVideo = useCallback(
    async (video: MenderVideo): Promise<{ ok: boolean; error?: string }> => {
      const check = getDownloadAccessResult(video, firebaseUser?.uid || null, accessContext);
      if (!check.allowed) {
        return { ok: false, error: check.reason || 'Скачивание этого видео запрещено.' };
      }
      try {
        const playableUrl = await resolvePlayableMediaUrl(video.videoUrl, video.videoId);
        if (!playableUrl) {
          return { ok: false, error: 'Не удалось подготовить файл для скачивания.' };
        }
        const ext = video.mimeType?.includes('webm')
          ? 'webm'
          : video.mimeType?.includes('quicktime')
          ? 'mov'
          : 'mp4';
        const safeName = `${(video.title || 'mender_video')
          .replace(/[^\p{L}\p{N}_\- ]+/gu, '')
          .trim()
          .slice(0, 48)
          .replace(/\s+/g, '_') || 'mender_video'}.${ext}`;

        const resp = await fetch(playableUrl);
        if (!resp.ok) throw new Error('Не удалось получить видеофайл');
        const blob = await resp.blob();
        await saveBlobOnDesktopOrBrowser(blob, safeName);
        return { ok: true };
      } catch (err: any) {
        return { ok: false, error: err?.message || 'Ошибка при скачивании видео.' };
      }
    },
    [firebaseUser?.uid, accessContext]
  );

  const deleteVideo = async (videoId: string) => {
    if (!firebaseUser) throw new Error('Необходима авторизация');
    const target = allAccessibleVideos.find(v => v.videoId === videoId);
    if (!target || target.authorId !== firebaseUser.uid) {
      throw new Error('Удаление чужих видео запрещено.');
    }

    if (!hasCloudAuth) {
      setMyVideos(prev => prev.filter(v => v.videoId !== videoId));
      setPublicVideos(prev => prev.filter(v => v.videoId !== videoId));
      setMyPlaylists(prev =>
        prev.map(pl => ({ ...pl, videoIds: pl.videoIds.filter(id => id !== videoId) }))
      );
      if (activeVideoId === videoId) {
        setActiveVideoId(null);
        setVideoSubView('home');
      }
      return;
    }

    try {
      await deleteDoc(doc(db, 'mender_videos', videoId));
      // Remove deleted videoId from user's playlists
      for (const pl of myPlaylists) {
        if (pl.videoIds.includes(videoId)) {
          await updateDoc(doc(db, 'video_playlists', pl.playlistId), {
            videoIds: pl.videoIds.filter(id => id !== videoId),
            updatedAt: serverTimestamp(),
          });
        }
      }
      if (activeVideoId === videoId) {
        setActiveVideoId(null);
        setVideoSubView('home');
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `mender_videos/${videoId}`);
    }
  };

  /**
   * Deduplicated view counter:
   * Checks both local storage and Firestore `/mender_videos/{videoId}/views/{uid}`.
   * Prevents duplicate view creation when refreshing the page or reopening the same video.
   */
  const recordUniqueVideoView = useCallback(
    async (video: MenderVideo) => {
      if (!firebaseUser || !video?.videoId) return;
      const uid = firebaseUser.uid;
      const viewKey = `${video.videoId}_${uid}`;

      if (inFlightViewSetRef.current.has(viewKey)) return;

      const localStorageKey = `mender_video_viewed_${viewKey}`;
      if (localStorage.getItem(localStorageKey) === '1') {
        return;
      }

      if (!hasCloudAuth) {
        localStorage.setItem(localStorageKey, '1');
        return;
      }

      inFlightViewSetRef.current.add(viewKey);
      try {
        const viewRef = doc(db, 'mender_videos', video.videoId, 'views', uid);
        const existingSnap = await getDoc(viewRef);
        if (existingSnap.exists()) {
          localStorage.setItem(localStorageKey, '1');
          return;
        }

        const batch = writeBatch(db);
        batch.set(viewRef, {
          videoId: video.videoId,
          viewerId: uid,
          createdAt: serverTimestamp(),
        });
        batch.update(doc(db, 'mender_videos', video.videoId), {
          viewsCount: (video.viewsCount || 0) + 1,
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
        localStorage.setItem(localStorageKey, '1');
      } catch {
        // ignore if already recorded
      } finally {
        inFlightViewSetRef.current.delete(viewKey);
      }
    },
    [firebaseUser, hasCloudAuth]
  );

  const toggleLikeVideo = async (video: MenderVideo) => {
    if (!firebaseUser || !profile) return;
    const uid = firebaseUser.uid;
    const isLiked = Boolean(videoLikesByMe[video.videoId]);
    const likeRef = doc(db, 'mender_videos', video.videoId, 'likes', uid);
    const userLikedRef = doc(db, 'users', uid, 'liked_videos', video.videoId);
    const videoRef = doc(db, 'mender_videos', video.videoId);

    setVideoLikesByMe(prev => {
      const next = { ...prev };
      if (isLiked) delete next[video.videoId];
      else next[video.videoId] = true;
      return next;
    });
    setVideoLikesListMap(prev => {
      const current = prev[video.videoId] || [];
      if (isLiked) {
        return { ...prev, [video.videoId]: current.filter(l => l.userId !== uid) };
      }
      if (current.some(l => l.userId === uid)) return prev;
      return {
        ...prev,
        [video.videoId]: [
          { videoId: video.videoId, userId: uid, createdAt: { seconds: Math.floor(Date.now() / 1000) } },
          ...current,
        ],
      };
    });
    patchVideoCounts(video.videoId, { likesDelta: isLiked ? -1 : 1 });
    if (!isLiked) {
      setFetchedLikedExtraVideos(prev =>
        prev.some(v => v.videoId === video.videoId) ? prev : [video, ...prev]
      );
    }
    if (!hasCloudAuth) return;

    try {
      const batch = writeBatch(db);
      if (isLiked) {
        const videoSnap = await getDoc(videoRef);
        const liveLikes = Number(videoSnap.data()?.likesCount ?? video.likesCount ?? 1);
        batch.delete(likeRef);
        batch.delete(userLikedRef);
        batch.update(videoRef, {
          likesCount: Math.max(0, liveLikes - 1),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(likeRef, {
          videoId: video.videoId,
          userId: uid,
          createdAt: serverTimestamp(),
        });
        batch.set(userLikedRef, {
          videoId: video.videoId,
          userId: uid,
          createdAt: serverTimestamp(),
        });
        batch.update(videoRef, {
          likesCount: increment(1),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();

      if (!isLiked && video.authorId !== uid) {
        const notifId = sanitizeId(`vnotif_like_${video.videoId}_${uid}`);
        await setDoc(doc(db, 'users', video.authorId, 'video_notifications', notifId), {
          notificationId: notifId,
          recipientId: video.authorId,
          actorId: uid,
          actorName: profile.displayName.slice(0, 80),
          actorUsername: profile.username.slice(0, 40),
          actorAvatar: profile.avatarUrl.slice(0, 2000),
          type: 'video_like',
          videoId: video.videoId,
          videoTitle: video.title.slice(0, 150),
          commentText: '',
          isRead: false,
          createdAt: serverTimestamp(),
        }).catch(() => {});
      }
    } catch (err) {
      setVideoLikesByMe(prev => ({ ...prev, [video.videoId]: isLiked }));
      patchVideoCounts(video.videoId, { likesDelta: isLiked ? 1 : -1 });
      handleFirestoreError(err, OperationType.WRITE, `mender_videos/${video.videoId}/likes/${uid}`);
    }
  };

  const subscribeToVideoLikes = useCallback(
    (videoId: string) => {
      if (!videoId || !hasCloudAuth) return () => {};
      const likesQuery = query(
        collection(db, 'mender_videos', videoId, 'likes'),
        where('videoId', '==', videoId)
      );
      const unsub = onSnapshot(
        likesQuery,
        snap => {
          const list = snap.docs
            .map(d => d.data() as VideoLikeEntry)
            .sort((a, b) => extractTsMs(b.createdAt, b.userId) - extractTsMs(a.createdAt, a.userId));
          setVideoLikesListMap(prev => ({ ...prev, [videoId]: list }));
          patchVideoCounts(videoId, { setLikesCount: list.length });
          if (firebaseUser?.uid) {
            const likedByMe = list.some(l => l.userId === firebaseUser.uid);
            setVideoLikesByMe(prev =>
              prev[videoId] === likedByMe ? prev : { ...prev, [videoId]: likedByMe }
            );
          }
        },
        err => {
          if (isRecoverableFirestoreWatchError(err)) return;
          handleFirestoreError(err, OperationType.LIST, `mender_videos/${videoId}/likes`);
        }
      );
      return unsub;
    },
    [hasCloudAuth, firebaseUser?.uid, patchVideoCounts]
  );

  const subscribeToVideoComments = useCallback((videoId: string) => {
    if (!videoId || !hasCloudAuth) return () => {};
    const commentsQuery = query(
      collection(db, 'mender_videos', videoId, 'comments'),
      where('videoId', '==', videoId)
    );
    const unsub = onSnapshot(
      commentsQuery,
      snap => {
        const list = snap.docs
          .map(d => d.data() as MenderVideoComment)
          .sort((a, b) => extractTsMs(a.createdAt, a.commentId) - extractTsMs(b.createdAt, b.commentId));
        setVideoCommentsMap(prev => ({ ...prev, [videoId]: list }));
        patchVideoCounts(videoId, { setCommentsCount: list.length });
      },
      err => {
        if (isRecoverableFirestoreWatchError(err)) return;
        handleFirestoreError(err, OperationType.LIST, `mender_videos/${videoId}/comments`);
      }
    );
    return unsub;
  }, [hasCloudAuth, patchVideoCounts]);

  const addVideoComment = async (
    video: MenderVideo,
    content: string,
    parentComment: MenderVideoComment | null = null,
    mediaOptions?: { mediaUrl?: string; mediaFile?: File | null; mediaType?: CommentMediaType }
  ) => {
    if (!firebaseUser || !profile) return;
    const uid = firebaseUser.uid;
    const commentCheck = getCommentAccessResult(video, uid, accessContext);
    if (!commentCheck.allowed) {
      throw new Error(commentCheck.reason || 'Комментирование недоступно.');
    }

    const cleanText = content.trim().slice(0, 1500);
    const hasMedia = Boolean(mediaOptions?.mediaUrl || mediaOptions?.mediaFile);
    if (!cleanText && !hasMedia) return;

    if (hasMedia) {
      const mediaCheck = getCommentMediaAccessResult(video, uid, accessContext);
      if (!mediaCheck.allowed) {
        throw new Error(mediaCheck.reason || 'Отправка GIF и стикеров недоступна.');
      }
    }

    let finalMediaUrl = (mediaOptions?.mediaUrl || '').slice(0, 800000);
    let finalMediaType: CommentMediaType = hasMedia ? mediaOptions?.mediaType || 'image' : 'none';
    if (mediaOptions?.mediaFile) {
      finalMediaUrl = await uploadMediaFile(
        mediaOptions.mediaFile,
        uid,
        'posts',
        mediaOptions.mediaFile.name,
        450000
      );
      if (!finalMediaUrl || finalMediaUrl.startsWith('idb://') || finalMediaUrl.startsWith('blob:')) {
        throw new StorageUploadError(
          'Не удалось загрузить медиафайл комментария в Firebase Storage.',
          'unknown',
          true,
          'no_cloud_url'
        );
      }
    } else if (finalMediaUrl && (finalMediaUrl.startsWith('idb://') || finalMediaUrl.startsWith('blob:'))) {
      throw new StorageUploadError(
        'Нельзя прикреплять локальную ссылку к комментарию.',
        'invalid',
        false,
        'local_url'
      );
    }

    const commentId = sanitizeId(`vcom_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
    const commentRef = doc(db, 'mender_videos', video.videoId, 'comments', commentId);
    const videoRef = doc(db, 'mender_videos', video.videoId);

    const newComment: MenderVideoComment = {
      commentId,
      videoId: video.videoId,
      authorId: uid,
      authorName: profile.displayName.slice(0, 80),
      authorUsername: profile.username.slice(0, 40),
      authorAvatar: profile.avatarUrl.slice(0, 2000),
      content: cleanText,
      ...(finalMediaUrl ? { mediaUrl: finalMediaUrl, mediaType: finalMediaType } : {}),
      parentCommentId: parentComment ? parentComment.commentId : '',
      replyToAuthorName: parentComment ? parentComment.authorName.slice(0, 80) : '',
      likesCount: 0,
      likedByUserIds: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (!hasCloudAuth) {
      const localCom: MenderVideoComment = {
        ...newComment,
        createdAt: { seconds: Math.floor(Date.now() / 1000) },
        updatedAt: { seconds: Math.floor(Date.now() / 1000) },
      };
      setVideoCommentsMap(prev => ({
        ...prev,
        [video.videoId]: [...(prev[video.videoId] || []), localCom],
      }));
      patchVideoCounts(video.videoId, { commentsDelta: 1 });
      return;
    }

    patchVideoCounts(video.videoId, { commentsDelta: 1 });
    try {
      const batch = writeBatch(db);
      batch.set(commentRef, newComment);
      batch.update(videoRef, {
        commentsCount: increment(1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();

      const previewText =
        cleanText ||
        (finalMediaType === 'gif'
          ? 'GIF'
          : finalMediaType === 'sticker'
          ? 'Стикер'
          : 'Изображение');

      // Notify video author if someone else commented
      if (video.authorId !== uid) {
        const notifId = sanitizeId(`vnotif_com_${commentId}`);
        await setDoc(doc(db, 'users', video.authorId, 'video_notifications', notifId), {
          notificationId: notifId,
          recipientId: video.authorId,
          actorId: uid,
          actorName: profile.displayName.slice(0, 80),
          actorUsername: profile.username.slice(0, 40),
          actorAvatar: profile.avatarUrl.slice(0, 2000),
          type: 'new_comment',
          videoId: video.videoId,
          videoTitle: video.title.slice(0, 150),
          commentText: previewText.slice(0, 300),
          isRead: false,
          createdAt: serverTimestamp(),
        }).catch(() => {});
      }

      // Notify parent comment author if this is a reply to someone else
      if (parentComment && parentComment.authorId !== uid && parentComment.authorId !== video.authorId) {
        const replyNotifId = sanitizeId(`vnotif_rep_${commentId}`);
        await setDoc(doc(db, 'users', parentComment.authorId, 'video_notifications', replyNotifId), {
          notificationId: replyNotifId,
          recipientId: parentComment.authorId,
          actorId: uid,
          actorName: profile.displayName.slice(0, 80),
          actorUsername: profile.username.slice(0, 40),
          actorAvatar: profile.avatarUrl.slice(0, 2000),
          type: 'comment_reply',
          videoId: video.videoId,
          videoTitle: video.title.slice(0, 150),
          commentText: previewText.slice(0, 300),
          isRead: false,
          createdAt: serverTimestamp(),
        }).catch(() => {});
      }
    } catch (err) {
      patchVideoCounts(video.videoId, { commentsDelta: -1 });
      handleFirestoreError(
        err,
        OperationType.CREATE,
        `mender_videos/${video.videoId}/comments/${commentId}`
      );
    }
  };

  const toggleLikeVideoComment = async (video: MenderVideo, comment: MenderVideoComment) => {
    if (!firebaseUser || !profile) return;
    const uid = firebaseUser.uid;
    const existingList = Array.isArray(comment.likedByUserIds) ? comment.likedByUserIds : [];
    const alreadyLiked = existingList.includes(uid);
    const nextList = alreadyLiked
      ? existingList.filter(id => id !== uid)
      : [...existingList, uid].slice(0, 100);
    const nextCount = Math.max(0, nextList.length);

    if (!hasCloudAuth) {
      setVideoCommentsMap(prev => ({
        ...prev,
        [video.videoId]: (prev[video.videoId] || []).map(c =>
          c.commentId === comment.commentId
            ? { ...c, likedByUserIds: nextList, likesCount: nextCount }
            : c
        ),
      }));
      return;
    }

    try {
      await updateDoc(doc(db, 'mender_videos', video.videoId, 'comments', comment.commentId), {
        likedByUserIds: nextList,
        likesCount: nextCount,
        updatedAt: serverTimestamp(),
      });

      if (!alreadyLiked && comment.authorId !== uid) {
        const notifId = sanitizeId(`vnotif_clike_${comment.commentId}_${uid}`);
        await setDoc(doc(db, 'users', comment.authorId, 'video_notifications', notifId), {
          notificationId: notifId,
          recipientId: comment.authorId,
          actorId: uid,
          actorName: profile.displayName.slice(0, 80),
          actorUsername: profile.username.slice(0, 40),
          actorAvatar: profile.avatarUrl.slice(0, 2000),
          type: 'comment_like',
          videoId: video.videoId,
          videoTitle: video.title.slice(0, 150),
          commentText: comment.content.slice(0, 300),
          isRead: false,
          createdAt: serverTimestamp(),
        }).catch(() => {});
      }
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `mender_videos/${video.videoId}/comments/${comment.commentId}`
      );
    }
  };

  const deleteVideoComment = async (video: MenderVideo, comment: MenderVideoComment) => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    if (comment.authorId !== uid && video.authorId !== uid) {
      throw new Error('Вы можете удалять только собственные комментарии.');
    }

    if (!hasCloudAuth) {
      setVideoCommentsMap(prev => ({
        ...prev,
        [video.videoId]: (prev[video.videoId] || []).filter(c => c.commentId !== comment.commentId),
      }));
      patchVideoCounts(video.videoId, { commentsDelta: -1 });
      return;
    }

    patchVideoCounts(video.videoId, { commentsDelta: -1 });
    try {
      const videoRef = doc(db, 'mender_videos', video.videoId);
      const videoSnap = await getDoc(videoRef);
      const liveComments = Number(videoSnap.data()?.commentsCount ?? video.commentsCount ?? 1);
      const batch = writeBatch(db);
      batch.delete(doc(db, 'mender_videos', video.videoId, 'comments', comment.commentId));
      batch.update(videoRef, {
        commentsCount: Math.max(0, liveComments - 1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.DELETE,
        `mender_videos/${video.videoId}/comments/${comment.commentId}`
      );
    }
  };

  // Playlists
  const createPlaylist = async (params: {
    title: string;
    description: string;
    visibility: VisibilityType;
    initialVideoId?: string;
    coverUrl?: string;
  }): Promise<VideoPlaylist> => {
    if (!firebaseUser || !profile) throw new Error('Необходима авторизация');
    const uid = firebaseUser.uid;
    const cleanTitle = params.title.trim().slice(0, 120);
    if (!cleanTitle) throw new Error('Введите название плейлиста');

    const playlistId = sanitizeId(`vpl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
    const videoIds = params.initialVideoId ? [params.initialVideoId] : [];

    const newPlaylist: VideoPlaylist = {
      playlistId,
      ownerId: uid,
      ownerName: profile.displayName.slice(0, 80),
      ownerUsername: profile.username.slice(0, 40),
      ownerAvatar: profile.avatarUrl.slice(0, 2000),
      title: cleanTitle,
      description: (params.description || '').trim().slice(0, 1000),
      visibility: params.visibility,
      videoIds,
      coverUrl: (params.coverUrl || '').slice(0, 800000),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (!hasCloudAuth) {
      setMyPlaylists(prev => [newPlaylist, ...prev]);
      return newPlaylist;
    }

    try {
      await setDoc(doc(db, 'video_playlists', playlistId), newPlaylist);
      return newPlaylist;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `video_playlists/${playlistId}`);
    }
  };

  const updatePlaylist = async (
    playlistId: string,
    updates: {
      title?: string;
      description?: string;
      visibility?: VisibilityType;
      coverUrl?: string;
    }
  ) => {
    if (!firebaseUser) return;
    const existing = myPlaylists.find(p => p.playlistId === playlistId);
    if (!existing || existing.ownerId !== firebaseUser.uid) {
      throw new Error('Вы можете редактировать только свои плейлисты.');
    }

    if (!hasCloudAuth) {
      setMyPlaylists(prev =>
        prev.map(p =>
          p.playlistId === playlistId
            ? {
                ...p,
                title: (updates.title ?? existing.title).trim().slice(0, 120),
                description: (updates.description ?? existing.description).trim().slice(0, 1000),
                visibility: updates.visibility ?? existing.visibility,
                coverUrl: (updates.coverUrl ?? existing.coverUrl).slice(0, 800000),
              }
            : p
        )
      );
      return;
    }

    try {
      await updateDoc(doc(db, 'video_playlists', playlistId), {
        title: (updates.title ?? existing.title).trim().slice(0, 120),
        description: (updates.description ?? existing.description).trim().slice(0, 1000),
        visibility: updates.visibility ?? existing.visibility,
        coverUrl: (updates.coverUrl ?? existing.coverUrl).slice(0, 800000),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `video_playlists/${playlistId}`);
    }
  };

  const deletePlaylist = async (playlistId: string) => {
    if (!firebaseUser) return;
    const existing = myPlaylists.find(p => p.playlistId === playlistId);
    if (!existing || existing.ownerId !== firebaseUser.uid) {
      throw new Error('Удаление чужих плейлистов запрещено.');
    }

    if (!hasCloudAuth) {
      setMyPlaylists(prev => prev.filter(p => p.playlistId !== playlistId));
      if (activePlaylistId === playlistId) {
        setActivePlaylistId(null);
      }
      return;
    }

    try {
      await deleteDoc(doc(db, 'video_playlists', playlistId));
      if (activePlaylistId === playlistId) {
        setActivePlaylistId(null);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `video_playlists/${playlistId}`);
    }
  };

  const toggleVideoInPlaylist = async (playlistId: string, video: MenderVideo) => {
    if (!firebaseUser) return;
    const existing = myPlaylists.find(p => p.playlistId === playlistId);
    if (!existing || existing.ownerId !== firebaseUser.uid) {
      throw new Error('Вы можете изменять только свои плейлисты.');
    }

    const hasVideo = existing.videoIds.includes(video.videoId);
    const nextVideoIds = hasVideo
      ? existing.videoIds.filter(id => id !== video.videoId)
      : [...existing.videoIds, video.videoId].slice(0, 100);

    const nextCover =
      existing.coverUrl || (!hasVideo && video.thumbnailUrl ? video.thumbnailUrl : existing.coverUrl);

    if (!hasCloudAuth) {
      setMyPlaylists(prev =>
        prev.map(p =>
          p.playlistId === playlistId
            ? { ...p, videoIds: nextVideoIds, coverUrl: (nextCover || '').slice(0, 800000) }
            : p
        )
      );
      return;
    }

    try {
      await updateDoc(doc(db, 'video_playlists', playlistId), {
        videoIds: nextVideoIds,
        coverUrl: (nextCover || '').slice(0, 800000),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `video_playlists/${playlistId}`);
    }
  };

  const markNotificationRead = async (notificationId: string) => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    if (!hasCloudAuth) {
      setVideoNotifications(prev =>
        prev.map(n => (n.notificationId === notificationId ? { ...n, isRead: true } : n))
      );
      return;
    }
    try {
      await updateDoc(doc(db, 'users', uid, 'video_notifications', notificationId), {
        isRead: true,
      });
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `users/${uid}/video_notifications/${notificationId}`
      );
    }
  };

  const markAllNotificationsRead = async () => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    const unread = videoNotifications.filter(n => !n.isRead);
    if (unread.length === 0) return;

    if (!hasCloudAuth) {
      setVideoNotifications(prev => prev.map(n => ({ ...n, isRead: true })));
      return;
    }

    try {
      const batch = writeBatch(db);
      unread.forEach(n => {
        batch.update(doc(db, 'users', uid, 'video_notifications', n.notificationId), {
          isRead: true,
        });
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/video_notifications`);
    }
  };

  return (
    <VideoContext.Provider
      value={{
        publicVideos,
        myVideos,
        allAccessibleVideos,
        regularVideos,
        reels,
        likedVideos,
        videoLikesByMe,
        videoLikesListMap,
        videoCommentsMap,
        publicPlaylists,
        myPlaylists,
        allAccessiblePlaylists,
        videoNotifications,
        unreadNotificationsCount,
        offlineVideoIds,
        offlineSavedVideos,
        queuedUploads,
        retryQueuedUpload,
        cancelQueuedUpload,
        refreshOfflineVideoIds,
        accessContext,
        videoSubView,
        setVideoSubView,
        activeVideoId,
        activeReelId,
        activePlaylistId,
        selectedAuthorId,
        editingVideo,
        uploadDefaultContentType,
        setEditingVideo,
        openVideoPlayer,
        openReels,
        ensureVideoLoaded,
        openAuthorProfile,
        openUploadStudio,
        refreshVideosFeed,
        publishOrSaveVideo,
        updateVideoMetadata,
        deleteVideo,
        downloadVideo,
        recordUniqueVideoView,
        toggleLikeVideo,
        subscribeToVideoLikes,
        subscribeToVideoComments,
        addVideoComment,
        toggleLikeVideoComment,
        deleteVideoComment,
        createPlaylist,
        updatePlaylist,
        deletePlaylist,
        toggleVideoInPlaylist,
        markNotificationRead,
        markAllNotificationsRead,
      }}
    >
      {children}
    </VideoContext.Provider>
  );
};

export const useVideo = () => {
  const ctx = useContext(VideoContext);
  if (!ctx) throw new Error('useVideo must be used within a VideoProvider');
  return ctx;
};
