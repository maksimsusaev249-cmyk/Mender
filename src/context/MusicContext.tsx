import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from 'react';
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
  MenderMusicTrack,
  MenderMusicPlaylist,
  MenderMusicAlbum,
  MenderMusicArtist,
  MusicRepeatMode,
  VisibilityType,
} from '../types';
import {
  BUILTIN_MUSIC_TRACKS,
  BUILTIN_MUSIC_ALBUMS,
  BUILTIN_MUSIC_ARTISTS,
  BUILTIN_MUSIC_COVERS,
  resolveSynthAudioUrl,
} from '../utils/musicAudioGenerator';
import {
  resolvePlayableMediaUrl,
  uploadAudioTrackWithProgress,
  uploadMediaFile,
  validateCoverImageFile,
  saveAudioForOffline,
  removeAudioFromOffline,
  listOfflineAudioIds,
  cacheMediaUrlForOffline,
} from '../utils/media';
import {
  saveOfflineSnapshot,
  loadOfflineSnapshot,
  sanitizeForSnapshot,
} from '../utils/offlineSync';
import { sanitizeId } from '../utils/crypto';

export type MusicSubView =
  | 'home'
  | 'library'
  | 'search'
  | 'genres'
  | 'albums'
  | 'album_detail'
  | 'artists'
  | 'artist_detail'
  | 'playlists'
  | 'playlist_detail'
  | 'favorites'
  | 'history'
  | 'my_uploads'
  | 'upload';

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

function getTrackSourceKey(track: MenderMusicTrack): string {
  return `${track.trackId}::${track.audioUrl}`;
}

function inferImageMimeType(src: string): string {
  const lower = src.toLowerCase();
  if (lower.startsWith('data:image/jpeg') || lower.endsWith('.jpg') || lower.endsWith('.jpeg')) {
    return 'image/jpeg';
  }
  if (lower.startsWith('data:image/webp') || lower.endsWith('.webp')) {
    return 'image/webp';
  }
  if (lower.startsWith('data:image/svg') || lower.endsWith('.svg')) {
    return 'image/svg+xml';
  }
  return 'image/png';
}

function toAbsoluteMediaUrl(url: string): string {
  if (!url) return '';
  if (url.startsWith('data:') || url.startsWith('blob:') || /^https?:\/\//i.test(url)) {
    return url;
  }
  try {
    return new URL(url, window.location.origin).href;
  } catch {
    return url;
  }
}

function buildMediaArtwork(coverUrl?: string): MediaImage[] {
  const list: MediaImage[] = [];
  if (coverUrl) {
    const absCover = toAbsoluteMediaUrl(coverUrl);
    if (absCover) {
      list.push({
        src: absCover,
        sizes: '512x512',
        type: inferImageMimeType(absCover),
      });
    }
  }
  const fallback512 = toAbsoluteMediaUrl('/pwa-512.png');
  const fallback192 = toAbsoluteMediaUrl('/pwa-192.png');
  if (fallback512) {
    list.push({ src: fallback512, sizes: '512x512', type: 'image/png' });
  }
  if (fallback192) {
    list.push({ src: fallback192, sizes: '192x192', type: 'image/png' });
  }
  return list;
}

interface MusicContextType {
  // Catalog
  allTracks: MenderMusicTrack[];
  uploadedTracks: MenderMusicTrack[];
  myUploadedTracks: MenderMusicTrack[];
  albums: MenderMusicAlbum[];
  artists: MenderMusicArtist[];
  playlists: MenderMusicPlaylist[];
  myPlaylists: MenderMusicPlaylist[];
  officialMenderPlaylist: MenderMusicPlaylist;
  favoriteTrackIds: Record<string, boolean>;
  favoriteTracks: MenderMusicTrack[];
  recentlyPlayedTracks: MenderMusicTrack[];
  // Navigation inside Mender Music
  musicSubView: MusicSubView;
  setMusicSubView: (view: MusicSubView) => void;
  selectedGenre: string;
  setSelectedGenre: (genre: string) => void;
  selectedAlbumId: string | null;
  selectedArtistId: string | null;
  selectedPlaylistId: string | null;
  openAlbum: (albumId: string) => void;
  openArtist: (artistId: string) => void;
  openPlaylist: (playlistId: string) => void;
  openUploadTrackStudio: () => void;
  // Audio Player State
  currentTrack: MenderMusicTrack | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  isShuffle: boolean;
  repeatMode: MusicRepeatMode;
  queue: MenderMusicTrack[];
  isFullScreenPlayerOpen: boolean;
  setIsFullScreenPlayerOpen: (open: boolean) => void;
  // Audio Player Controls
  playTrack: (track: MenderMusicTrack, customQueue?: MenderMusicTrack[]) => Promise<void>;
  togglePlayPause: () => Promise<void>;
  pauseMusic: () => void;
  resumeMusic: () => Promise<void>;
  nextTrack: () => Promise<void>;
  prevTrack: () => Promise<void>;
  seekTo: (seconds: number) => void;
  setVolume: (vol: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeatMode: () => void;
  addToQueue: (track: MenderMusicTrack) => void;
  removeFromQueue: (trackId: string) => void;
  clearQueue: () => void;
  closePlayer: () => void;
  // Offline downloads
  offlineAudioIds: Record<string, boolean>;
  downloadingAudioIds: Record<string, number>;
  toggleOfflineTrack: (track: MenderMusicTrack) => Promise<void>;
  // Library & Playlists Actions
  toggleFavoriteTrack: (track: MenderMusicTrack) => Promise<void>;
  clearListeningHistory: () => void;
  createMusicPlaylist: (params: {
    title: string;
    description: string;
    visibility: VisibilityType;
    coverUrl?: string;
    initialTrackId?: string;
  }) => Promise<MenderMusicPlaylist>;
  deleteMusicPlaylist: (playlistId: string) => Promise<void>;
  toggleTrackInPlaylist: (playlistId: string, trackId: string) => Promise<void>;
  // Upload & Management
  uploadMusicTrack: (params: {
    audioFile: File;
    coverFile?: File | null;
    coverUrl?: string;
    title: string;
    artist: string;
    albumTitle: string;
    genre: string;
    releaseYear: number;
    lyrics: string;
    visibility: VisibilityType;
    duration: number;
    onProgress?: (pct: number) => void;
  }) => Promise<MenderMusicTrack>;
  deleteUploadedTrack: (track: MenderMusicTrack) => Promise<void>;
}

const MusicContext = createContext<MusicContextType | undefined>(undefined);

export const MusicProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { firebaseUser, profile, isAuthReady, isCloudSession } = useAuth();
  const hasCloudAuth = Boolean(
    isCloudSession && firebaseUser && auth.currentUser && auth.currentUser.uid === firebaseUser.uid
  );

  const [publicUploadedTracks, setPublicUploadedTracks] = useState<MenderMusicTrack[]>([]);
  const [myUploadedTracks, setMyUploadedTracks] = useState<MenderMusicTrack[]>([]);
  const [publicPlaylists, setPublicPlaylists] = useState<MenderMusicPlaylist[]>([]);
  const [myPlaylists, setMyPlaylists] = useState<MenderMusicPlaylist[]>([]);

  const [favoriteTrackIds, setFavoriteTrackIds] = useState<Record<string, boolean>>({});
  const [offlineAudioIds, setOfflineAudioIds] = useState<Record<string, boolean>>({});
  const [downloadingAudioIds, setDownloadingAudioIds] = useState<Record<string, number>>({});
  const [localBuiltinStats, setLocalBuiltinStats] = useState<
    Record<string, { playsDelta: number; likesDelta: number }>
  >({});
  const [recentlyPlayedIds, setRecentlyPlayedIds] = useState<string[]>([]);

  // Navigation state inside Mender Music
  const [musicSubView, setMusicSubView] = useState<MusicSubView>('home');
  const [selectedGenre, setSelectedGenre] = useState<string>('Все жанры');
  const [selectedAlbumId, setSelectedAlbumId] = useState<string | null>(null);
  const [selectedArtistId, setSelectedArtistId] = useState<string | null>(null);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [isFullScreenPlayerOpen, setIsFullScreenPlayerOpen] = useState(false);

  // Player state
  const [currentTrack, setCurrentTrack] = useState<MenderMusicTrack | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState<number>(() => {
    try {
      const v = localStorage.getItem('mender_music_volume');
      return v ? Math.max(0, Math.min(1, Number(v))) : 0.85;
    } catch {
      return 0.85;
    }
  });
  const [isMuted, setIsMuted] = useState(false);
  const [isShuffle, setIsShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<MusicRepeatMode>('off');
  const [queue, setQueue] = useState<MenderMusicTrack[]>(BUILTIN_MUSIC_TRACKS);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playbackReqIdRef = useRef<number>(0);
  const checkedTrackLikesRef = useRef<Set<string>>(new Set());
  const resolvedSrcCacheRef = useRef<Map<string, string>>(new Map());

  // Load user-specific favorites, history, and built-in track counters from localStorage
  useEffect(() => {
    const uid = firebaseUser?.uid || 'guest';
    try {
      const savedFavs = localStorage.getItem(`mender_music_favs_${uid}`);
      if (savedFavs) {
        setFavoriteTrackIds(JSON.parse(savedFavs));
      } else {
        setFavoriteTrackIds({});
      }
      const savedHist = localStorage.getItem(`mender_music_history_${uid}`);
      if (savedHist) {
        setRecentlyPlayedIds(JSON.parse(savedHist));
      } else {
        setRecentlyPlayedIds([]);
      }
      const savedStats = localStorage.getItem(`mender_music_builtin_stats_${uid}`);
      if (savedStats) {
        setLocalBuiltinStats(JSON.parse(savedStats));
      }
    } catch {
      // ignore storage errors
    }
  }, [firebaseUser?.uid]);

  // Load cached offline audio IDs on mount
  useEffect(() => {
    let active = true;
    listOfflineAudioIds().then(ids => {
      if (!active) return;
      const map: Record<string, boolean> = {};
      ids.forEach(id => {
        map[id] = true;
      });
      setOfflineAudioIds(map);
    });
    return () => {
      active = false;
    };
  }, []);

  // Subscribe to Firestore music tracks and playlists + hydrate/persist offline snapshots
  useEffect(() => {
    if (!isAuthReady || !firebaseUser || !profile) {
      setPublicUploadedTracks([]);
      setMyUploadedTracks([]);
      setPublicPlaylists([]);
      setMyPlaylists([]);
      checkedTrackLikesRef.current.clear();
      return;
    }

    const uid = firebaseUser.uid;
    let active = true;

    Promise.all([
      loadOfflineSnapshot<MenderMusicTrack[]>(`music_pub_tracks_${uid}`),
      loadOfflineSnapshot<MenderMusicTrack[]>(`music_my_tracks_${uid}`),
      loadOfflineSnapshot<MenderMusicPlaylist[]>(`music_pub_playlists_${uid}`),
      loadOfflineSnapshot<MenderMusicPlaylist[]>(`music_my_playlists_${uid}`),
    ]).then(([pubT, myT, pubP, myP]) => {
      if (!active) return;
      if (pubT?.length) setPublicUploadedTracks(prev => (prev.length === 0 ? pubT : prev));
      if (myT?.length) setMyUploadedTracks(prev => (prev.length === 0 ? myT : prev));
      if (pubP?.length) setPublicPlaylists(prev => (prev.length === 0 ? pubP : prev));
      if (myP?.length) setMyPlaylists(prev => (prev.length === 0 ? myP : prev));
    });

    if (!hasCloudAuth) {
      return () => {
        active = false;
      };
    }

    // 1. Public tracks in Firestore
    const pubTracksQuery = query(
      collection(db, 'mender_music_tracks'),
      where('visibility', '==', 'public')
    );
    const unsubPubTracks = onSnapshot(
      pubTracksQuery,
      snap => {
        const list = snap.docs
          .map(d => d.data() as MenderMusicTrack)
          .sort((a, b) => extractTsMs(b.createdAt, b.trackId) - extractTsMs(a.createdAt, a.trackId));
        setPublicUploadedTracks(list);

        list.forEach(t => {
          if (!checkedTrackLikesRef.current.has(t.trackId)) {
            checkedTrackLikesRef.current.add(t.trackId);
            getDoc(doc(db, 'mender_music_tracks', t.trackId, 'likes', uid))
              .then(likeSnap => {
                if (likeSnap.exists()) {
                  setFavoriteTrackIds(prev => ({ ...prev, [t.trackId]: true }));
                }
              })
              .catch(() => {});
          }
        });
      },
      err => {
        if (isRecoverableFirestoreWatchError(err)) return;
        handleFirestoreError(err, OperationType.LIST, 'mender_music_tracks (public)');
      }
    );

    // 2. User's own uploaded tracks
    const myTracksQuery = query(
      collection(db, 'mender_music_tracks'),
      where('uploaderId', '==', uid)
    );
    const unsubMyTracks = onSnapshot(
      myTracksQuery,
      snap => {
        const list = snap.docs
          .map(d => d.data() as MenderMusicTrack)
          .sort((a, b) => extractTsMs(b.createdAt, b.trackId) - extractTsMs(a.createdAt, a.trackId));
        setMyUploadedTracks(list);
      },
      err => {
        if (isRecoverableFirestoreWatchError(err)) return;
        handleFirestoreError(err, OperationType.LIST, 'mender_music_tracks (uploaderId)');
      }
    );

    // 3. Public music playlists
    const pubPlaylistsQuery = query(
      collection(db, 'mender_music_playlists'),
      where('visibility', '==', 'public')
    );
    const unsubPubPlaylists = onSnapshot(
      pubPlaylistsQuery,
      snap => {
        const list = snap.docs
          .map(d => d.data() as MenderMusicPlaylist)
          .sort(
            (a, b) =>
              extractTsMs(b.updatedAt, b.playlistId) - extractTsMs(a.updatedAt, a.playlistId)
          );
        setPublicPlaylists(list);
      },
      err => {
        if (isRecoverableFirestoreWatchError(err)) return;
        handleFirestoreError(err, OperationType.LIST, 'mender_music_playlists (public)');
      }
    );

    // 4. User's own music playlists
    const myPlaylistsQuery = query(
      collection(db, 'mender_music_playlists'),
      where('ownerId', '==', uid)
    );
    const unsubMyPlaylists = onSnapshot(
      myPlaylistsQuery,
      snap => {
        const list = snap.docs
          .map(d => d.data() as MenderMusicPlaylist)
          .sort(
            (a, b) =>
              extractTsMs(b.updatedAt, b.playlistId) - extractTsMs(a.updatedAt, a.playlistId)
          );
        setMyPlaylists(list);
      },
      err => {
        if (isRecoverableFirestoreWatchError(err)) return;
        handleFirestoreError(err, OperationType.LIST, 'mender_music_playlists (ownerId)');
      }
    );

    const handleAppRefreshed = () => {
      if (!active || !hasCloudAuth) return;
      void Promise.all([
        getDocs(query(collection(db, 'mender_music_tracks'), where('visibility', '==', 'public'))).catch(() => null),
        getDocs(query(collection(db, 'mender_music_tracks'), where('uploaderId', '==', uid))).catch(() => null),
        getDocs(query(collection(db, 'mender_music_playlists'), where('visibility', '==', 'public'))).catch(() => null),
        getDocs(query(collection(db, 'mender_music_playlists'), where('ownerId', '==', uid))).catch(() => null),
      ]).then(([pubTSnap, myTSnap, pubPSnap, myPSnap]) => {
        if (!active) return;
        if (pubTSnap) {
          setPublicUploadedTracks(
            pubTSnap.docs
              .map(d => d.data() as MenderMusicTrack)
              .sort((a, b) => extractTsMs(b.createdAt, b.trackId) - extractTsMs(a.createdAt, a.trackId))
          );
        }
        if (myTSnap) {
          setMyUploadedTracks(
            myTSnap.docs
              .map(d => d.data() as MenderMusicTrack)
              .sort((a, b) => extractTsMs(b.createdAt, b.trackId) - extractTsMs(a.createdAt, a.trackId))
          );
        }
        if (pubPSnap) {
          setPublicPlaylists(
            pubPSnap.docs
              .map(d => d.data() as MenderMusicPlaylist)
              .sort((a, b) => extractTsMs(b.updatedAt, b.playlistId) - extractTsMs(a.updatedAt, a.playlistId))
          );
        }
        if (myPSnap) {
          setMyPlaylists(
            myPSnap.docs
              .map(d => d.data() as MenderMusicPlaylist)
              .sort((a, b) => extractTsMs(b.updatedAt, b.playlistId) - extractTsMs(a.updatedAt, a.playlistId))
          );
        }
      });
    };

    window.addEventListener('mender:app-refreshed', handleAppRefreshed);

    return () => {
      active = false;
      window.removeEventListener('mender:app-refreshed', handleAppRefreshed);
      unsubPubTracks();
      unsubMyTracks();
      unsubPubPlaylists();
      unsubMyPlaylists();
    };
  }, [isAuthReady, firebaseUser, profile, hasCloudAuth]);

  // Persist music snapshots whenever lists change
  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid) return;
    if (publicUploadedTracks.length > 0) {
      void saveOfflineSnapshot(`music_pub_tracks_${uid}`, sanitizeForSnapshot(publicUploadedTracks.slice(0, 120)));
    }
    if (myUploadedTracks.length > 0) {
      void saveOfflineSnapshot(`music_my_tracks_${uid}`, sanitizeForSnapshot(myUploadedTracks.slice(0, 120)));
    }
    if (publicPlaylists.length > 0) {
      void saveOfflineSnapshot(`music_pub_playlists_${uid}`, sanitizeForSnapshot(publicPlaylists));
    }
    if (myPlaylists.length > 0) {
      void saveOfflineSnapshot(`music_my_playlists_${uid}`, sanitizeForSnapshot(myPlaylists));
    }
  }, [firebaseUser?.uid, publicUploadedTracks, myUploadedTracks, publicPlaylists, myPlaylists]);

  // Combine uploaded tracks and built-in tracks
  const uploadedTracks = useMemo(() => {
    const map = new Map<string, MenderMusicTrack>();
    publicUploadedTracks.forEach(t => map.set(t.trackId, t));
    myUploadedTracks.forEach(t => map.set(t.trackId, t));
    return Array.from(map.values()).sort(
      (a, b) => extractTsMs(b.createdAt, b.trackId) - extractTsMs(a.createdAt, a.trackId)
    );
  }, [publicUploadedTracks, myUploadedTracks]);

  const allTracks = useMemo(() => {
    const builtinWithStats = BUILTIN_MUSIC_TRACKS.map(t => {
      const delta = localBuiltinStats[t.trackId];
      if (!delta) return t;
      return {
        ...t,
        playsCount: Math.max(0, t.playsCount + (delta.playsDelta || 0)),
        likesCount: Math.max(0, t.likesCount + (delta.likesDelta || 0)),
      };
    });
    return [...uploadedTracks, ...builtinWithStats];
  }, [uploadedTracks, localBuiltinStats]);

  // Keep currentTrack metadata synced if likes/plays update
  useEffect(() => {
    if (!currentTrack) return;
    const updated = allTracks.find(t => t.trackId === currentTrack.trackId);
    if (updated && (updated.likesCount !== currentTrack.likesCount || updated.playsCount !== currentTrack.playsCount)) {
      setCurrentTrack(updated);
    }
  }, [allTracks, currentTrack]);

  // Dynamic albums & artists including user uploads
  const albums = useMemo(() => {
    const list: MenderMusicAlbum[] = BUILTIN_MUSIC_ALBUMS.map(a => ({ ...a, trackIds: [...a.trackIds] }));
    const byId = new Map<string, MenderMusicAlbum>(list.map(a => [a.albumId, a]));

    uploadedTracks.forEach(t => {
      const existing = byId.get(t.albumId);
      if (existing) {
        if (!existing.trackIds.includes(t.trackId)) {
          existing.trackIds.unshift(t.trackId);
        }
      } else {
        const newAlb: MenderMusicAlbum = {
          albumId: t.albumId,
          title: t.albumTitle || 'Сингл',
          artist: t.artist,
          artistId: t.artistId,
          genre: t.genre,
          releaseYear: t.releaseYear || 2026,
          coverUrl: t.coverUrl || BUILTIN_MUSIC_COVERS.aurora,
          description: `Альбом / релиз исполнителя ${t.artist} в Mender Music.`,
          trackIds: [t.trackId],
        };
        byId.set(newAlb.albumId, newAlb);
        list.unshift(newAlb);
      }
    });
    return list;
  }, [uploadedTracks]);

  const artists = useMemo(() => {
    const list: MenderMusicArtist[] = [...BUILTIN_MUSIC_ARTISTS];
    const byId = new Map<string, MenderMusicArtist>(list.map(a => [a.artistId, a]));

    uploadedTracks.forEach(t => {
      if (!byId.has(t.artistId)) {
        const newArt: MenderMusicArtist = {
          artistId: t.artistId,
          name: t.artist,
          genre: t.genre,
          avatarUrl: t.coverUrl || t.uploaderAvatar || BUILTIN_MUSIC_COVERS.aurora,
          coverBannerUrl: t.coverUrl || BUILTIN_MUSIC_COVERS.aurora,
          bio: `Исполнитель на платформе Mender Music (@${t.uploaderUsername}).`,
          monthlyListeners: Math.max(120, (t.playsCount || 1) * 45),
          verified: true,
        };
        byId.set(newArt.artistId, newArt);
        list.push(newArt);
      }
    });
    return list;
  }, [uploadedTracks]);

  const officialMenderPlaylist: MenderMusicPlaylist = useMemo(
    () => ({
      playlistId: 'mpl_mender_official',
      ownerId: 'mender_official',
      ownerName: 'Mender',
      ownerUsername: 'mender_official',
      ownerAvatar: BUILTIN_MUSIC_COVERS.aurora,
      title: 'Общий плейлист от Mender',
      description:
        'Единый официальный плейлист Mender Music: фирменные мелодии Mender и все публичные треки сообщества.',
      visibility: 'public',
      trackIds: allTracks.map(t => t.trackId),
      coverUrl: BUILTIN_MUSIC_COVERS.aurora,
    }),
    [allTracks]
  );

  const playlists = useMemo(() => {
    const map = new Map<string, MenderMusicPlaylist>();
    map.set(officialMenderPlaylist.playlistId, officialMenderPlaylist);
    publicPlaylists.forEach(p => map.set(p.playlistId, p));
    myPlaylists.forEach(p => map.set(p.playlistId, p));
    return Array.from(map.values());
  }, [officialMenderPlaylist, publicPlaylists, myPlaylists]);

  const favoriteTracks = useMemo(
    () => allTracks.filter(t => Boolean(favoriteTrackIds[t.trackId])),
    [allTracks, favoriteTrackIds]
  );

  const recentlyPlayedTracks = useMemo(() => {
    const trackMap = new Map(allTracks.map(t => [t.trackId, t]));
    return recentlyPlayedIds
      .map(id => trackMap.get(id))
      .filter((t): t is MenderMusicTrack => Boolean(t));
  }, [allTracks, recentlyPlayedIds]);

  const recordTrackPlay = useCallback(
    async (track: MenderMusicTrack) => {
      const uid = firebaseUser?.uid || 'guest';
      setRecentlyPlayedIds(prev => {
        const next = [track.trackId, ...prev.filter(id => id !== track.trackId)].slice(0, 40);
        try {
          localStorage.setItem(`mender_music_history_${uid}`, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });

      if (track.isBuiltIn) {
        setLocalBuiltinStats(prev => {
          const cur = prev[track.trackId] || { playsDelta: 0, likesDelta: 0 };
          const next = {
            ...prev,
            [track.trackId]: { ...cur, playsDelta: cur.playsDelta + 1 },
          };
          try {
            localStorage.setItem(`mender_music_builtin_stats_${uid}`, JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });
      } else if (firebaseUser) {
        try {
          await updateDoc(doc(db, 'mender_music_tracks', track.trackId), {
            playsCount: (track.playsCount || 0) + 1,
            updatedAt: serverTimestamp(),
          });
        } catch {
          // ignore permission or offline delay
        }
      }
    },
    [firebaseUser]
  );

  // Initialize the persistent HTML5 Audio element (preserved across all sections & background)
  useEffect(() => {
    if (!audioRef.current) {
      const audio = new Audio();
      audio.preload = 'auto';
      audio.setAttribute('playsinline', 'true');
      audio.setAttribute('webkit-playsinline', 'true');
      audio.setAttribute('x-webkit-airplay', 'allow');
      audio.volume = isMuted ? 0 : volume;
      audioRef.current = audio;
    }
  }, []);

  // Keep native HTMLAudioElement loop flag synced so repeatMode === 'one' loops natively in background
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.loop = repeatMode === 'one';
    }
  }, [repeatMode]);

  const getCachedTrackAudioSrc = useCallback((track: MenderMusicTrack): string | null => {
    const key = getTrackSourceKey(track);
    const cached = resolvedSrcCacheRef.current.get(key);
    if (cached) return cached;

    if (track.audioUrl.startsWith('synth://') || track.synthPreset) {
      const synthSrc = resolveSynthAudioUrl(track.synthPreset || track.audioUrl);
      if (synthSrc) {
        resolvedSrcCacheRef.current.set(key, synthSrc);
        return synthSrc;
      }
    }

    const offlineMode = typeof navigator !== 'undefined' && !navigator.onLine;
    if (!offlineMode && (/^https?:\/\//i.test(track.audioUrl) || track.audioUrl.startsWith('blob:'))) {
      resolvedSrcCacheRef.current.set(key, track.audioUrl);
      return track.audioUrl;
    }

    return null;
  }, []);

  const resolveTrackAudioSrc = useCallback(
    async (track: MenderMusicTrack): Promise<string> => {
      const syncCached = getCachedTrackAudioSrc(track);
      if (syncCached) return syncCached;

      const resolved = await resolvePlayableMediaUrl(track.audioUrl, track.trackId);
      if (resolved) {
        resolvedSrcCacheRef.current.set(getTrackSourceKey(track), resolved);
      }
      return resolved;
    },
    [getCachedTrackAudioSrc]
  );

  const toggleOfflineTrack = useCallback(
    async (track: MenderMusicTrack) => {
      if (!track?.trackId) return;
      if (offlineAudioIds[track.trackId]) {
        await removeAudioFromOffline(track.trackId);
        resolvedSrcCacheRef.current.delete(getTrackSourceKey(track));
        setOfflineAudioIds(prev => {
          const next = { ...prev };
          delete next[track.trackId];
          return next;
        });
        return;
      }

      setDownloadingAudioIds(prev => ({ ...prev, [track.trackId]: 10 }));
      try {
        const srcUrl =
          track.audioUrl.startsWith('synth://') && track.synthPreset
            ? resolveSynthAudioUrl(track.synthPreset) || track.audioUrl
            : track.audioUrl;
        const ok = await saveAudioForOffline(track.trackId, srcUrl, pct => {
          setDownloadingAudioIds(prev => ({ ...prev, [track.trackId]: pct }));
        });
        if (ok) {
          if (track.coverUrl && /^https?:\/\//i.test(track.coverUrl)) {
            void cacheMediaUrlForOffline(track.coverUrl, `cov_${track.trackId}`, 'image/png');
          }
          resolvedSrcCacheRef.current.delete(getTrackSourceKey(track));
          setOfflineAudioIds(prev => ({ ...prev, [track.trackId]: true }));
        }
      } finally {
        setDownloadingAudioIds(prev => {
          const next = { ...prev };
          delete next[track.trackId];
          return next;
        });
      }
    },
    [offlineAudioIds]
  );

  // Pre-resolve current, next, and previous track URLs so background `ended` transitions have zero async delay
  useEffect(() => {
    if (!currentTrack) return;
    const activeList = queue.length > 0 ? queue : allTracks;
    if (activeList.length === 0) return;

    const idx = activeList.findIndex(t => t.trackId === currentTrack.trackId);
    if (idx < 0) return;

    const candidates: MenderMusicTrack[] = [activeList[idx]];
    if (idx + 1 < activeList.length) {
      candidates.push(activeList[idx + 1]);
    } else if (repeatMode === 'all' && activeList[0]) {
      candidates.push(activeList[0]);
    }

    const prevIdx = idx > 0 ? idx - 1 : activeList.length - 1;
    if (activeList[prevIdx] && activeList[prevIdx].trackId !== currentTrack.trackId) {
      candidates.push(activeList[prevIdx]);
    }

    candidates.forEach(item => {
      if (!getCachedTrackAudioSrc(item)) {
        void resolveTrackAudioSrc(item);
      }
    });
  }, [allTracks, currentTrack, getCachedTrackAudioSrc, queue, repeatMode, resolveTrackAudioSrc]);

  const playTrack = useCallback(
    async (track: MenderMusicTrack, customQueue?: MenderMusicTrack[]) => {
      const audio = audioRef.current;
      if (!audio) return;

      const reqId = ++playbackReqIdRef.current;

      if (customQueue && customQueue.length > 0) {
        if (isShuffle) {
          const others = customQueue.filter(t => t.trackId !== track.trackId);
          for (let i = others.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [others[i], others[j]] = [others[j], others[i]];
          }
          setQueue([track, ...others]);
        } else {
          setQueue(customQueue);
        }
      } else if (!queue.some(t => t.trackId === track.trackId)) {
        setQueue(prev => [track, ...prev]);
      }

      // If clicking the already loaded track, toggle play/pause or restart if ended
      if (currentTrack?.trackId === track.trackId && audio.src) {
        if (audio.paused) {
          audio.volume = isMuted ? 0 : volume;
          try {
            await audio.play();
            if (reqId === playbackReqIdRef.current) {
              setIsPlaying(true);
            }
          } catch {
            setIsPlaying(false);
          }
        } else {
          audio.pause();
          setIsPlaying(false);
        }
        return;
      }

      setCurrentTrack(track);
      setCurrentTime(0);
      setDuration(track.duration || 36);

      const playableSrc = getCachedTrackAudioSrc(track) || (await resolveTrackAudioSrc(track));
      if (!playableSrc || reqId !== playbackReqIdRef.current) return;

      audio.pause();
      audio.src = playableSrc;
      audio.currentTime = 0;
      audio.volume = isMuted ? 0 : volume;

      try {
        await audio.play();
        if (reqId !== playbackReqIdRef.current) {
          audio.pause();
          return;
        }
        setIsPlaying(true);
        void recordTrackPlay(track);
      } catch {
        setIsPlaying(false);
      }
    },
    [
      currentTrack,
      getCachedTrackAudioSrc,
      isMuted,
      isShuffle,
      queue,
      recordTrackPlay,
      resolveTrackAudioSrc,
      volume,
    ]
  );

  const pauseMusic = useCallback(() => {
    ++playbackReqIdRef.current;
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
    }
    setIsPlaying(false);
  }, []);

  const resumeMusic = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) return;

    if (!currentTrack) {
      const first = queue[0] || allTracks[0];
      if (first) {
        await playTrack(first, allTracks);
      }
      return;
    }

    const reqId = ++playbackReqIdRef.current;
    if (!audio.src) {
      const src = getCachedTrackAudioSrc(currentTrack) || (await resolveTrackAudioSrc(currentTrack));
      if (!src || reqId !== playbackReqIdRef.current) return;
      audio.src = src;
    }

    audio.volume = isMuted ? 0 : volume;
    try {
      await audio.play();
      if (reqId !== playbackReqIdRef.current) {
        audio.pause();
        return;
      }
      setIsPlaying(true);
    } catch {
      setIsPlaying(false);
    }
  }, [
    allTracks,
    currentTrack,
    getCachedTrackAudioSrc,
    isMuted,
    playTrack,
    queue,
    resolveTrackAudioSrc,
    volume,
  ]);

  const togglePlayPause = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) return;

    if (!currentTrack) {
      const first = queue[0] || allTracks[0];
      if (first) {
        await playTrack(first, allTracks);
      }
      return;
    }

    if (isPlaying && !audio.paused) {
      pauseMusic();
    } else {
      await resumeMusic();
    }
  }, [allTracks, currentTrack, isPlaying, pauseMusic, playTrack, queue, resumeMusic]);

  const nextTrack = useCallback(async () => {
    const activeList = queue.length > 0 ? queue : allTracks;
    if (activeList.length === 0) return;

    if (!currentTrack) {
      await playTrack(activeList[0], activeList);
      return;
    }

    const idx = activeList.findIndex(t => t.trackId === currentTrack.trackId);
    if (idx < 0) {
      await playTrack(activeList[0], activeList);
      return;
    }

    const nextItem =
      idx + 1 < activeList.length
        ? activeList[idx + 1]
        : repeatMode === 'all'
          ? activeList[0]
          : null;

    if (nextItem) {
      const audio = audioRef.current;
      if (audio) {
        const reqId = ++playbackReqIdRef.current;
        const src = getCachedTrackAudioSrc(nextItem) || (await resolveTrackAudioSrc(nextItem));
        if (!src || reqId !== playbackReqIdRef.current) return;
        setCurrentTrack(nextItem);
        setCurrentTime(0);
        setDuration(nextItem.duration || 36);
        audio.volume = isMuted ? 0 : volume;
        audio.src = src;
        audio.currentTime = 0;
        try {
          await audio.play();
          if (reqId !== playbackReqIdRef.current) {
            audio.pause();
            return;
          }
          setIsPlaying(true);
          void recordTrackPlay(nextItem);
        } catch {
          setIsPlaying(false);
        }
      }
    } else {
      const audio = audioRef.current;
      if (audio) {
        audio.pause();
        audio.currentTime = 0;
      }
      setIsPlaying(false);
      setCurrentTime(0);
    }
  }, [
    allTracks,
    currentTrack,
    getCachedTrackAudioSrc,
    isMuted,
    playTrack,
    queue,
    recordTrackPlay,
    repeatMode,
    resolveTrackAudioSrc,
    volume,
  ]);

  const prevTrack = useCallback(async () => {
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      setCurrentTime(0);
      return;
    }

    const activeList = queue.length > 0 ? queue : allTracks;
    if (activeList.length === 0 || !currentTrack) return;

    const idx = activeList.findIndex(t => t.trackId === currentTrack.trackId);
    const targetIdx = idx > 0 ? idx - 1 : activeList.length - 1;
    const prevItem = activeList[targetIdx];
    if (!prevItem || !audio) return;

    const reqId = ++playbackReqIdRef.current;
    const src = getCachedTrackAudioSrc(prevItem) || (await resolveTrackAudioSrc(prevItem));
    if (!src || reqId !== playbackReqIdRef.current) return;
    setCurrentTrack(prevItem);
    setCurrentTime(0);
    setDuration(prevItem.duration || 36);
    audio.volume = isMuted ? 0 : volume;
    audio.src = src;
    audio.currentTime = 0;
    try {
      await audio.play();
      if (reqId !== playbackReqIdRef.current) {
        audio.pause();
        return;
      }
      setIsPlaying(true);
      void recordTrackPlay(prevItem);
    } catch {
      setIsPlaying(false);
    }
  }, [
    allTracks,
    currentTrack,
    getCachedTrackAudioSrc,
    isMuted,
    queue,
    recordTrackPlay,
    resolveTrackAudioSrc,
    volume,
  ]);

  const seekTo = useCallback(
    (seconds: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      const totalDur = Math.max(
        0,
        Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : duration || currentTrack?.duration || 0
      );
      const clamped = Math.max(0, Math.min(seconds, totalDur));
      audio.currentTime = clamped;
      setCurrentTime(clamped);
      if (
        totalDur > 0 &&
        'mediaSession' in navigator &&
        typeof navigator.mediaSession.setPositionState === 'function'
      ) {
        try {
          navigator.mediaSession.setPositionState({
            duration: totalDur,
            playbackRate: audio.playbackRate || 1,
            position: clamped,
          });
        } catch {
          // ignore
        }
      }
    },
    [currentTrack?.duration, duration]
  );

  const setVolume = useCallback((vol: number) => {
    const clamped = Math.max(0, Math.min(1, vol));
    setVolumeState(clamped);
    setIsMuted(clamped === 0);
    if (audioRef.current) {
      audioRef.current.volume = clamped;
    }
    try {
      localStorage.setItem('mender_music_volume', String(clamped));
    } catch {
      // ignore
    }
  }, []);

  const toggleMute = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (isMuted) {
      setIsMuted(false);
      audio.volume = volume > 0 ? volume : 0.75;
    } else {
      setIsMuted(true);
      audio.volume = 0;
    }
  }, [isMuted, volume]);

  const toggleShuffle = useCallback(() => {
    setIsShuffle(prev => {
      const nextShuffle = !prev;
      if (nextShuffle && queue.length > 1) {
        const current = currentTrack;
        const others = queue.filter(t => t.trackId !== current?.trackId);
        for (let i = others.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [others[i], others[j]] = [others[j], others[i]];
        }
        setQueue(current ? [current, ...others] : others);
      } else if (!nextShuffle) {
        setQueue(allTracks);
      }
      return nextShuffle;
    });
  }, [allTracks, currentTrack, queue]);

  const cycleRepeatMode = useCallback(() => {
    setRepeatMode(prev => (prev === 'off' ? 'all' : prev === 'all' ? 'one' : 'off'));
  }, []);

  const addToQueue = useCallback((track: MenderMusicTrack) => {
    setQueue(prev => {
      if (prev.some(t => t.trackId === track.trackId)) return prev;
      return [...prev, track];
    });
  }, []);

  const removeFromQueue = useCallback((trackId: string) => {
    setQueue(prev => prev.filter(t => t.trackId !== trackId));
  }, []);

  const clearQueue = useCallback(() => {
    setQueue(currentTrack ? [currentTrack] : []);
  }, [currentTrack]);

  const closePlayer = useCallback(() => {
    ++playbackReqIdRef.current;
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.currentTime = 0;
      audio.removeAttribute('src');
      audio.load();
    }
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = 'none';
      } catch {
        // ignore
      }
    }
    setIsPlaying(false);
    setCurrentTime(0);
    setIsFullScreenPlayerOpen(false);
    setCurrentTrack(null);
  }, []);

  // Attach HTML5 Audio listeners for timeupdate, loadedmetadata, ended, error, and background sync
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const syncPositionState = () => {
      if ('mediaSession' in navigator && typeof navigator.mediaSession.setPositionState === 'function') {
        const dur =
          Number.isFinite(audio.duration) && audio.duration > 0
            ? audio.duration
            : currentTrack?.duration || duration;
        if (dur > 0 && Number.isFinite(audio.currentTime) && audio.currentTime <= dur) {
          try {
            navigator.mediaSession.setPositionState({
              duration: dur,
              playbackRate: audio.playbackRate || 1,
              position: Math.max(0, audio.currentTime),
            });
          } catch {
            // ignore
          }
        }
      }
    };

    const handleTimeUpdate = () => {
      setCurrentTime(audio.currentTime || 0);
      syncPositionState();
    };

    const handleLoadedMetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
      syncPositionState();
    };

    const handleEnded = () => {
      if (repeatMode === 'one') {
        audio.currentTime = 0;
        audio.play().catch(() => setIsPlaying(false));
      } else {
        void nextTrack();
      }
    };

    const handlePlay = () => setIsPlaying(true);
    const handlePause = () => setIsPlaying(false);
    const handleError = () => setIsPlaying(false);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        const actuallyPlaying = Boolean(audio.src) && !audio.paused && !audio.ended;
        setIsPlaying(actuallyPlaying);
        setCurrentTime(audio.currentTime || 0);
        syncPositionState();
        if ('mediaSession' in navigator) {
          try {
            navigator.mediaSession.playbackState = currentTrack
              ? actuallyPlaying
                ? 'playing'
                : 'paused'
              : 'none';
          } catch {
            // ignore
          }
        }
      }
    };

    audio.addEventListener('timeupdate', handleTimeUpdate);
    audio.addEventListener('loadedmetadata', handleLoadedMetadata);
    audio.addEventListener('ended', handleEnded);
    audio.addEventListener('play', handlePlay);
    audio.addEventListener('pause', handlePause);
    audio.addEventListener('error', handleError);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      audio.removeEventListener('timeupdate', handleTimeUpdate);
      audio.removeEventListener('loadedmetadata', handleLoadedMetadata);
      audio.removeEventListener('ended', handleEnded);
      audio.removeEventListener('play', handlePlay);
      audio.removeEventListener('pause', handlePause);
      audio.removeEventListener('error', handleError);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [currentTrack, duration, nextTrack, repeatMode]);

  // Keep latest callbacks in ref so MediaSession handlers never re-register & flicker OS notification
  const mediaSessionActionsRef = useRef({
    resumeMusic,
    pauseMusic,
    closePlayer,
    prevTrack,
    nextTrack,
    seekTo,
  });

  useEffect(() => {
    mediaSessionActionsRef.current = {
      resumeMusic,
      pauseMusic,
      closePlayer,
      prevTrack,
      nextTrack,
      seekTo,
    };
  }, [closePlayer, nextTrack, pauseMusic, prevTrack, resumeMusic, seekTo]);

  // Register MediaSession OS lock-screen / notification bar action handlers once
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;

    const actions: MediaSessionAction[] = [
      'play',
      'pause',
      'stop',
      'previoustrack',
      'nexttrack',
      'seekbackward',
      'seekforward',
      'seekto',
    ];

    try {
      navigator.mediaSession.setActionHandler('play', () => {
        void mediaSessionActionsRef.current.resumeMusic();
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        mediaSessionActionsRef.current.pauseMusic();
      });
      navigator.mediaSession.setActionHandler('stop', () => {
        mediaSessionActionsRef.current.closePlayer();
      });
      navigator.mediaSession.setActionHandler('previoustrack', () => {
        void mediaSessionActionsRef.current.prevTrack();
      });
      navigator.mediaSession.setActionHandler('nexttrack', () => {
        void mediaSessionActionsRef.current.nextTrack();
      });
      navigator.mediaSession.setActionHandler('seekbackward', details => {
        const audio = audioRef.current;
        const offset = details.seekOffset || 10;
        const cur = audio ? audio.currentTime : 0;
        mediaSessionActionsRef.current.seekTo(Math.max(0, cur - offset));
      });
      navigator.mediaSession.setActionHandler('seekforward', details => {
        const audio = audioRef.current;
        const offset = details.seekOffset || 10;
        const cur = audio ? audio.currentTime : 0;
        mediaSessionActionsRef.current.seekTo(cur + offset);
      });
      navigator.mediaSession.setActionHandler('seekto', details => {
        if (typeof details.seekTime === 'number') {
          mediaSessionActionsRef.current.seekTo(details.seekTime);
        }
      });
    } catch {
      // ignore unsupported MediaSession handlers
    }

    return () => {
      actions.forEach(action => {
        try {
          navigator.mediaSession.setActionHandler(action, null);
        } catch {
          // ignore
        }
      });
    };
  }, []);

  // Update lock-screen MediaMetadata only when track identity/cover changes
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    try {
      if (!currentTrack) {
        navigator.mediaSession.metadata = null;
        return;
      }
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.artist,
        album: currentTrack.albumTitle || 'Mender Music',
        artwork: buildMediaArtwork(currentTrack.coverUrl),
      });
    } catch {
      // ignore unsupported MediaMetadata
    }
  }, [
    currentTrack?.trackId,
    currentTrack?.title,
    currentTrack?.artist,
    currentTrack?.albumTitle,
    currentTrack?.coverUrl,
  ]);

  // Update OS lock-screen playbackState cleanly
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.playbackState = currentTrack
        ? isPlaying
          ? 'playing'
          : 'paused'
        : 'none';
    } catch {
      // ignore
    }
  }, [currentTrack, isPlaying]);

  // Toggle favorite / like on a track
  const toggleFavoriteTrack = useCallback(
    async (track: MenderMusicTrack) => {
      const uid = firebaseUser?.uid || 'guest';
      const isFav = Boolean(favoriteTrackIds[track.trackId]);

      setFavoriteTrackIds(prev => {
        const next = { ...prev, [track.trackId]: !isFav };
        try {
          localStorage.setItem(`mender_music_favs_${uid}`, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });

      if (track.isBuiltIn) {
        setLocalBuiltinStats(prev => {
          const cur = prev[track.trackId] || { playsDelta: 0, likesDelta: 0 };
          const next = {
            ...prev,
            [track.trackId]: {
              ...cur,
              likesDelta: cur.likesDelta + (isFav ? -1 : 1),
            },
          };
          try {
            localStorage.setItem(`mender_music_builtin_stats_${uid}`, JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });
        return;
      }

      if (!firebaseUser || !hasCloudAuth) return;

      const likeRef = doc(db, 'mender_music_tracks', track.trackId, 'likes', firebaseUser.uid);
      const trackRef = doc(db, 'mender_music_tracks', track.trackId);

      try {
        const batch = writeBatch(db);
        if (isFav) {
          batch.delete(likeRef);
          batch.update(trackRef, {
            likesCount: Math.max(0, (track.likesCount || 1) - 1),
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(likeRef, {
            trackId: track.trackId,
            userId: firebaseUser.uid,
            createdAt: serverTimestamp(),
          });
          batch.update(trackRef, {
            likesCount: (track.likesCount || 0) + 1,
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `mender_music_tracks/${track.trackId}/likes`);
      }
    },
    [favoriteTrackIds, firebaseUser]
  );

  const clearListeningHistory = useCallback(() => {
    const uid = firebaseUser?.uid || 'guest';
    setRecentlyPlayedIds([]);
    try {
      localStorage.removeItem(`mender_music_history_${uid}`);
    } catch {
      // ignore
    }
  }, [firebaseUser?.uid]);

  // Create a playlist in Firestore
  const createMusicPlaylist = useCallback(
    async (params: {
      title: string;
      description: string;
      visibility: VisibilityType;
      coverUrl?: string;
      initialTrackId?: string;
    }): Promise<MenderMusicPlaylist> => {
      if (!firebaseUser || !profile) {
        throw new Error('Необходима авторизация');
      }
      const playlistId = sanitizeId(
        `mpl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
      );
      const trackIds = params.initialTrackId ? [params.initialTrackId] : [];
      const coverUrl =
        (params.coverUrl || BUILTIN_MUSIC_COVERS.aurora).slice(0, 900000);

      const newPl: MenderMusicPlaylist = {
        playlistId,
        ownerId: firebaseUser.uid,
        ownerName: profile.displayName.slice(0, 80),
        ownerUsername: profile.username.slice(0, 40),
        ownerAvatar: (profile.avatarUrl || '').slice(0, 2000),
        title: params.title.trim().slice(0, 120) || 'Мой плейлист',
        description: params.description.trim().slice(0, 1000),
        visibility: params.visibility,
        trackIds,
        coverUrl,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      if (!hasCloudAuth) {
        setMyPlaylists(prev => [newPl, ...prev]);
        return newPl;
      }

      try {
        await setDoc(doc(db, 'mender_music_playlists', playlistId), newPl);
        return newPl;
      } catch (err) {
        handleFirestoreError(
          err,
          OperationType.CREATE,
          `mender_music_playlists/${playlistId}`
        );
        throw err;
      }
    },
    [firebaseUser, profile, hasCloudAuth]
  );

  const deleteMusicPlaylist = useCallback(
    async (playlistId: string) => {
      if (!hasCloudAuth) {
        setMyPlaylists(prev => prev.filter(p => p.playlistId !== playlistId));
        if (selectedPlaylistId === playlistId) {
          setSelectedPlaylistId(null);
          setMusicSubView('playlists');
        }
        return;
      }
      try {
        await deleteDoc(doc(db, 'mender_music_playlists', playlistId));
        if (selectedPlaylistId === playlistId) {
          setSelectedPlaylistId(null);
          setMusicSubView('playlists');
        }
      } catch (err) {
        handleFirestoreError(
          err,
          OperationType.DELETE,
          `mender_music_playlists/${playlistId}`
        );
      }
    },
    [selectedPlaylistId, hasCloudAuth]
  );

  const toggleTrackInPlaylist = useCallback(
    async (playlistId: string, trackId: string) => {
      const target = playlists.find(p => p.playlistId === playlistId);
      if (!target) return;

      const exists = target.trackIds.includes(trackId);
      const nextTrackIds = exists
        ? target.trackIds.filter(id => id !== trackId)
        : [...target.trackIds, trackId].slice(0, 500);

      if (!hasCloudAuth) {
        setMyPlaylists(prev =>
          prev.map(p => (p.playlistId === playlistId ? { ...p, trackIds: nextTrackIds } : p))
        );
        return;
      }

      try {
        await updateDoc(doc(db, 'mender_music_playlists', playlistId), {
          trackIds: nextTrackIds,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(
          err,
          OperationType.UPDATE,
          `mender_music_playlists/${playlistId}`
        );
      }
    },
    [playlists, hasCloudAuth]
  );

  // Upload a new audio track to Storage/IndexedDB and save metadata to Firestore
  const uploadMusicTrack = useCallback(
    async (params: {
      audioFile: File;
      coverFile?: File | null;
      coverUrl?: string;
      title: string;
      artist: string;
      albumTitle: string;
      genre: string;
      releaseYear: number;
      lyrics: string;
      visibility: VisibilityType;
      duration: number;
      onProgress?: (pct: number) => void;
    }): Promise<MenderMusicTrack> => {
      if (!firebaseUser || !profile) {
        throw new Error('Необходима авторизация для загрузки музыки');
      }

      const trackId = sanitizeId(
        `mtrk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
      );

      let finalCoverUrl = params.coverUrl || BUILTIN_MUSIC_COVERS.aurora;
      if (params.coverFile) {
        const coverErr = validateCoverImageFile(params.coverFile);
        if (coverErr) throw new Error(coverErr);
        finalCoverUrl = await uploadMediaFile(
          params.coverFile,
          firebaseUser.uid,
          'posts',
          params.coverFile.name,
          450000
        );
      }

      const audioUrl = await uploadAudioTrackWithProgress(
        params.audioFile,
        firebaseUser.uid,
        trackId,
        pct => params.onProgress?.(pct)
      );

      const cleanTitle = params.title.trim().slice(0, 140) || 'Без названия';
      const cleanArtist =
        params.artist.trim().slice(0, 100) || profile.displayName || 'Исполнитель Mender';
      const cleanAlbum = params.albumTitle.trim().slice(0, 120) || 'Сингл';
      const artistId = sanitizeId(
        `art_${cleanArtist.toLowerCase().replace(/[^a-z0-9]/g, '_') || firebaseUser.uid}`
      );
      const albumId = sanitizeId(
        `alb_${cleanAlbum.toLowerCase().replace(/[^a-z0-9]/g, '_') || trackId}`
      );

      const newTrack: MenderMusicTrack = {
        trackId,
        uploaderId: firebaseUser.uid,
        uploaderName: profile.displayName.slice(0, 80),
        uploaderUsername: profile.username.slice(0, 40),
        uploaderAvatar: (profile.avatarUrl || '').slice(0, 2000),
        title: cleanTitle,
        artist: cleanArtist,
        artistId,
        albumTitle: cleanAlbum,
        albumId,
        genre: params.genre.slice(0, 60) || 'Электроника',
        releaseYear: Math.min(2100, Math.max(1900, Math.round(params.releaseYear || 2026))),
        audioUrl: audioUrl.slice(0, 1950000),
        coverUrl: finalCoverUrl.slice(0, 950000),
        duration: Math.max(1, Math.round(params.duration || 180)),
        sizeBytes: Math.max(0, params.audioFile.size || 0),
        mimeType: (params.audioFile.type || 'audio/mpeg').slice(0, 64),
        visibility: params.visibility,
        playsCount: 0,
        likesCount: 0,
        lyrics: (params.lyrics || '').trim().slice(0, 5000),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      if (!hasCloudAuth) {
        setMyUploadedTracks(prev => [newTrack, ...prev]);
        return newTrack;
      }

      try {
        await setDoc(doc(db, 'mender_music_tracks', trackId), newTrack);
        return newTrack;
      } catch (err) {
        handleFirestoreError(
          err,
          OperationType.CREATE,
          `mender_music_tracks/${trackId}`
        );
        throw err;
      }
    },
    [firebaseUser, profile, hasCloudAuth]
  );

  const deleteUploadedTrack = useCallback(
    async (track: MenderMusicTrack) => {
      if (track.isBuiltIn) return;
      if (!hasCloudAuth) {
        if (currentTrack?.trackId === track.trackId) {
          closePlayer();
        }
        setMyUploadedTracks(prev => prev.filter(t => t.trackId !== track.trackId));
        return;
      }
      try {
        if (currentTrack?.trackId === track.trackId) {
          closePlayer();
        }
        await deleteDoc(doc(db, 'mender_music_tracks', track.trackId));
      } catch (err) {
        handleFirestoreError(
          err,
          OperationType.DELETE,
          `mender_music_tracks/${track.trackId}`
        );
      }
    },
    [closePlayer, currentTrack, hasCloudAuth]
  );

  const openAlbum = useCallback((albumId: string) => {
    setSelectedAlbumId(albumId);
    setMusicSubView('album_detail');
  }, []);

  const openArtist = useCallback((artistId: string) => {
    setSelectedArtistId(artistId);
    setMusicSubView('artist_detail');
  }, []);

  const openPlaylist = useCallback((playlistId: string) => {
    setSelectedPlaylistId(playlistId);
    setMusicSubView('playlist_detail');
  }, []);

  const openUploadTrackStudio = useCallback(() => {
    setMusicSubView('upload');
  }, []);

  return (
    <MusicContext.Provider
      value={{
        allTracks,
        uploadedTracks,
        myUploadedTracks,
        albums,
        artists,
        playlists,
        myPlaylists,
        officialMenderPlaylist,
        favoriteTrackIds,
        favoriteTracks,
        recentlyPlayedTracks,
        musicSubView,
        setMusicSubView,
        selectedGenre,
        setSelectedGenre,
        selectedAlbumId,
        selectedArtistId,
        selectedPlaylistId,
        openAlbum,
        openArtist,
        openPlaylist,
        openUploadTrackStudio,
        currentTrack,
        isPlaying,
        currentTime,
        duration,
        volume,
        isMuted,
        isShuffle,
        repeatMode,
        queue,
        isFullScreenPlayerOpen,
        setIsFullScreenPlayerOpen,
        playTrack,
        togglePlayPause,
        pauseMusic,
        resumeMusic,
        nextTrack,
        prevTrack,
        seekTo,
        setVolume,
        toggleMute,
        toggleShuffle,
        cycleRepeatMode,
        addToQueue,
        removeFromQueue,
        clearQueue,
        closePlayer,
        offlineAudioIds,
        downloadingAudioIds,
        toggleOfflineTrack,
        toggleFavoriteTrack,
        clearListeningHistory,
        createMusicPlaylist,
        deleteMusicPlaylist,
        toggleTrackInPlaylist,
        uploadMusicTrack,
        deleteUploadedTrack,
      }}
    >
      {children}
    </MusicContext.Provider>
  );
};

export const useMusic = (): MusicContextType => {
  const ctx = useContext(MusicContext);
  if (!ctx) {
    throw new Error('useMusic must be used within a MusicProvider');
  }
  return ctx;
};
