import React, { useEffect, useState, useMemo, useCallback } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Radio,
  Plus,
  Users,
  ArrowLeft,
  Send,
  Trash2,
  Pencil,
  Square,
  Play,
  MessageSquare,
  SlidersHorizontal,
  Pin,
  PinOff,
  Ban,
  Check,
  X,
  Lock,
  Crown,
  Shield,
  Star,
  ExternalLink,
  Copy,
  Monitor,
  Eye,
  EyeOff,
  ChevronRight,
} from 'lucide-react';
import { auth, db } from '../../firebase';
import {
  LiveChatMode,
  LivePlatformSettings,
  LiveStream,
  LiveStreamMessage,
  LiveStreamViewer,
} from '../../types';
import { useAuth } from '../../context/AuthContext';
import { useChat } from '../../context/ChatContext';
import { sanitizeId } from '../../utils/crypto';
import {
  buildLiveChatOverlayUrl,
  formatLiveModeLabel,
  isViewerActive,
  LIVE_PLATFORM_OWNER_EMAIL,
  LOCAL_LIVE_PLATFORM_SETTINGS_KEY,
  parseExternalLiveUrl,
  publishLiveChatOverlaySync,
} from '../../utils/liveStream';
import { LiveHlsPlayer } from './LiveHlsPlayer';
import { LiveWebRtcBroadcaster } from './LiveWebRtcBroadcaster';
import { LiveWebRtcViewer } from './LiveWebRtcViewer';
import { LiveStreamModal } from './LiveStreamModal';
import { LiveRolesModal, LiveRoleTab } from './LiveRolesModal';
import { formatVideoDate } from './VideoCard';

function getLocalStreamsKey(uid: string): string {
  return `mender_local_live_streams_v1_${uid}`;
}

function getLocalChatKey(streamId: string): string {
  return `mender_local_live_chat_v1_${streamId}`;
}

function loadLocalStreams(uid: string): LiveStream[] {
  try {
    const raw = localStorage.getItem(getLocalStreamsKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalStreams(uid: string, streams: LiveStream[]): void {
  try {
    localStorage.setItem(getLocalStreamsKey(uid), JSON.stringify(streams));
  } catch {
    // ignore storage errors
  }
}

function loadLocalPlatformSettings(): LivePlatformSettings | null {
  try {
    const raw = localStorage.getItem(LOCAL_LIVE_PLATFORM_SETTINGS_KEY);
    return raw ? (JSON.parse(raw) as LivePlatformSettings) : null;
  } catch {
    return null;
  }
}

export const LiveStreamsView: React.FC = () => {
  const { firebaseUser, profile, privateData, isCloudSession } = useAuth();
  const { usersDirectory } = useChat();
  const hasCloudAuth = Boolean(
    isCloudSession && firebaseUser && auth.currentUser && auth.currentUser.uid === firebaseUser.uid
  );

  const [publicStreams, setPublicStreams] = useState<LiveStream[]>([]);
  const [myStreams, setMyStreams] = useState<LiveStream[]>([]);
  const [localStreams, setLocalStreams] = useState<LiveStream[]>([]);
  const [platformSettings, setPlatformSettings] = useState<LivePlatformSettings | null>(null);
  const [showAccessSettings, setShowAccessSettings] = useState(false);
  const [creatorSearch, setCreatorSearch] = useState('');

  const [selectedStreamId, setSelectedStreamId] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingStream, setEditingStream] = useState<LiveStream | null>(null);

  const [messages, setMessages] = useState<LiveStreamMessage[]>([]);
  const [viewers, setViewers] = useState<LiveStreamViewer[]>([]);
  const [chatText, setChatText] = useState('');
  const [sending, setSending] = useState(false);
  const [chatNotice, setChatNotice] = useState<string | null>(null);

  // Live chat editor, output menu & message actions (touch-friendly)
  const [showChatEditor, setShowChatEditor] = useState(false);
  const [chatEditorTab, setChatEditorTab] = useState<'settings' | 'mods' | 'vip'>('settings');
  const [showChatOutputPanel, setShowChatOutputPanel] = useState(false);
  const [localShowChatPanel, setLocalShowChatPanel] = useState(true);
  const [copiedObsUrl, setCopiedObsUrl] = useState(false);
  const [rolesModalTab, setRolesModalTab] = useState<LiveRoleTab | null>(null);

  const [activeMsgId, setActiveMsgId] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingMsgText, setEditingMsgText] = useState('');
  const [lastSentMs, setLastSentMs] = useState(0);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const currentUserEmail = (firebaseUser?.email || privateData?.email || '').trim().toLowerCase();
  const isOwnerEmail = currentUserEmail === LIVE_PLATFORM_OWNER_EMAIL;

  // Load platform live creation policy (Cloud or Local)
  useEffect(() => {
    if (!firebaseUser?.uid) return;
    if (!hasCloudAuth) {
      const saved = loadLocalPlatformSettings();
      if (saved) {
        setPlatformSettings(saved);
      } else {
        const initial: LivePlatformSettings = {
          ownerId: firebaseUser.uid,
          ownerEmail: currentUserEmail || LIVE_PLATFORM_OWNER_EMAIL,
          ownerOnlyCreate: true,
          allowedCreatorIds: [],
        };
        setPlatformSettings(initial);
        try {
          localStorage.setItem(LOCAL_LIVE_PLATFORM_SETTINGS_KEY, JSON.stringify(initial));
        } catch {
          // ignore
        }
      }
      return;
    }

    const ref = doc(db, 'app_config', 'live_settings');
    const unsub = onSnapshot(
      ref,
      snap => {
        if (snap.exists()) {
          setPlatformSettings(snap.data() as LivePlatformSettings);
        } else if (isOwnerEmail) {
          const initial: LivePlatformSettings = {
            ownerId: firebaseUser.uid,
            ownerEmail: currentUserEmail,
            ownerOnlyCreate: true,
            allowedCreatorIds: [],
            updatedAt: serverTimestamp(),
          };
          setDoc(ref, initial).catch(() => {});
          setPlatformSettings(initial);
        } else {
          setPlatformSettings(null);
        }
      },
      () => {}
    );
    return () => unsub();
  }, [firebaseUser?.uid, hasCloudAuth, isOwnerEmail, currentUserEmail]);

  const isPlatformOwner = Boolean(
    firebaseUser?.uid &&
      (!hasCloudAuth
        ? !platformSettings || platformSettings.ownerId === firebaseUser.uid || isOwnerEmail
        : isOwnerEmail || platformSettings?.ownerId === firebaseUser.uid)
  );
  const ownerOnlyCreate = platformSettings ? platformSettings.ownerOnlyCreate !== false : true;
  const canCreateLive = Boolean(
    firebaseUser?.uid &&
      (isPlatformOwner ||
        !ownerOnlyCreate ||
        platformSettings?.allowedCreatorIds?.includes(firebaseUser.uid))
  );

  const savePlatformSettings = async (patch: Partial<LivePlatformSettings>) => {
    if (!firebaseUser?.uid || !isPlatformOwner) return;
    const next: LivePlatformSettings = {
      ownerId: platformSettings?.ownerId || firebaseUser.uid,
      ownerEmail: platformSettings?.ownerEmail || currentUserEmail,
      ownerOnlyCreate:
        typeof patch.ownerOnlyCreate === 'boolean'
          ? patch.ownerOnlyCreate
          : ownerOnlyCreate,
      allowedCreatorIds: patch.allowedCreatorIds ?? platformSettings?.allowedCreatorIds ?? [],
    };
    setPlatformSettings(next);
    if (!hasCloudAuth) {
      try {
        localStorage.setItem(LOCAL_LIVE_PLATFORM_SETTINGS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return;
    }
    await setDoc(
      doc(db, 'app_config', 'live_settings'),
      { ...next, updatedAt: serverTimestamp() },
      { merge: true }
    ).catch(() => {});
  };

  // Load local streams when not in cloud mode
  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid || hasCloudAuth) {
      setLocalStreams([]);
      return;
    }
    setLocalStreams(loadLocalStreams(uid));
  }, [firebaseUser?.uid, hasCloudAuth]);

  const upsertLocalStream = useCallback(
    (stream: LiveStream) => {
      if (!firebaseUser?.uid) return;
      setLocalStreams(prev => {
        const next = [stream, ...prev.filter(s => s.streamId !== stream.streamId)];
        saveLocalStreams(firebaseUser.uid, next);
        return next;
      });
    },
    [firebaseUser?.uid]
  );

  // Subscribe to real public streams & user's own streams in cloud mode
  useEffect(() => {
    if (!firebaseUser?.uid || !hasCloudAuth) {
      setPublicStreams([]);
      setMyStreams([]);
      return;
    }
    const uid = firebaseUser.uid;
    const unsubPub = onSnapshot(
      query(collection(db, 'live_streams'), where('visibility', '==', 'public')),
      snap => {
        setPublicStreams(
          snap.docs
            .map(d => d.data() as LiveStream)
            .sort((a, b) => (b.startedAtMs || 0) - (a.startedAtMs || 0))
        );
      },
      () => {}
    );
    const unsubMy = onSnapshot(
      query(collection(db, 'live_streams'), where('authorId', '==', uid)),
      snap => {
        setMyStreams(
          snap.docs
            .map(d => d.data() as LiveStream)
            .sort((a, b) => (b.startedAtMs || 0) - (a.startedAtMs || 0))
        );
      },
      () => {}
    );
    return () => {
      unsubPub();
      unsubMy();
    };
  }, [firebaseUser?.uid, hasCloudAuth]);

  const allStreams = useMemo(() => {
    const map = new Map<string, LiveStream>();
    if (hasCloudAuth) {
      publicStreams.forEach(s => map.set(s.streamId, s));
      myStreams.forEach(s => map.set(s.streamId, s));
    } else {
      localStreams.forEach(s => map.set(s.streamId, s));
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.status === 'live' && b.status !== 'live') return -1;
      if (b.status === 'live' && a.status !== 'live') return 1;
      return (b.startedAtMs || 0) - (a.startedAtMs || 0);
    });
  }, [hasCloudAuth, publicStreams, myStreams, localStreams]);

  const selectedStream = allStreams.find(s => s.streamId === selectedStreamId) || null;
  const isOwner = Boolean(selectedStream && firebaseUser?.uid === selectedStream.authorId);
  const moderatorIds = selectedStream?.moderatorIds || [];
  const vipUserIds = selectedStream?.vipUserIds || [];
  const isModerator = Boolean(
    selectedStream && !isOwner && firebaseUser?.uid && moderatorIds.includes(firebaseUser.uid)
  );
  const isVip = Boolean(
    selectedStream && firebaseUser?.uid && vipUserIds.includes(firebaseUser.uid)
  );
  const canModerate = isOwner || isModerator;

  const chatMode: LiveChatMode =
    selectedStream?.chatMode || (selectedStream?.chatEnabled === false ? 'off' : 'all');
  const slowModeSec = selectedStream?.chatSlowModeSec || 0;
  const isSlowModeImmune = isOwner || isModerator || isVip;
  const cooldownLeftSec =
    !isSlowModeImmune && slowModeSec > 0 && lastSentMs > 0
      ? Math.max(0, Math.ceil((lastSentMs + slowModeSec * 1000 - nowTick) / 1000))
      : 0;

  useEffect(() => {
    if (cooldownLeftSec <= 0) return;
    const t = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [cooldownLeftSec]);

  const userByUid = useMemo(() => {
    const map = new Map<string, { displayName: string; username: string }>();
    usersDirectory.forEach(u => map.set(u.uid, { displayName: u.displayName, username: u.username }));
    return map;
  }, [usersDirectory]);

  const filteredCreatorCandidates = useMemo(() => {
    const q = creatorSearch.trim().toLowerCase().replace(/^@/, '');
    const list = usersDirectory.filter(u => u.uid !== firebaseUser?.uid);
    if (!q) return list.slice(0, 5);
    return list
      .filter(u => u.displayName.toLowerCase().includes(q) || u.username.toLowerCase().includes(q))
      .slice(0, 6);
  }, [creatorSearch, usersDirectory, firebaseUser?.uid]);

  // Subscribe to real-time live chat & real viewer presence when watching a stream
  useEffect(() => {
    if (!selectedStream || !firebaseUser?.uid) {
      setMessages([]);
      setViewers([]);
      setShowChatEditor(false);
      setShowChatOutputPanel(false);
      setActiveMsgId(null);
      setEditingMsgId(null);
      return;
    }
    const sid = selectedStream.streamId;
    setLocalShowChatPanel(selectedStream.chatVisible !== false);

    if (!hasCloudAuth) {
      setViewers([]);
      try {
        const raw = localStorage.getItem(getLocalChatKey(sid));
        const parsed = raw ? (JSON.parse(raw) as LiveStreamMessage[]) : [];
        setMessages(parsed);
        publishLiveChatOverlaySync(sid, { stream: selectedStream, messages: parsed });
      } catch {
        setMessages([]);
      }
      return;
    }

    const unsubMsgs = onSnapshot(
      query(collection(db, 'live_streams', sid, 'messages'), where('streamId', '==', sid)),
      snap => {
        const list = snap.docs
          .map(d => d.data() as LiveStreamMessage)
          .sort((a, b) => (a.createdAt?.seconds || 0) - (b.createdAt?.seconds || 0));
        setMessages(list);
        publishLiveChatOverlaySync(sid, { stream: selectedStream, messages: list });
      },
      () => {}
    );
    const unsubViewers = onSnapshot(
      query(collection(db, 'live_streams', sid, 'viewers'), where('streamId', '==', sid)),
      snap => {
        setViewers(snap.docs.map(d => d.data() as LiveStreamViewer));
      },
      () => {}
    );

    // Presence heartbeat for non-WebRTC modes (WebRTC viewer handles its own signaling doc)
    let timer: number | undefined;
    const viewerRef = doc(db, 'live_streams', sid, 'viewers', firebaseUser.uid);
    if (!isOwner && selectedStream.mode !== 'webrtc') {
      const ping = () => {
        setDoc(
          viewerRef,
          {
            streamId: sid,
            viewerId: firebaseUser.uid,
            displayName: (profile?.displayName || 'Зритель').slice(0, 80),
            avatarUrl: (profile?.avatarUrl || '').slice(0, 500),
            lastSeenMs: Date.now(),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ).catch(() => {});
      };
      ping();
      timer = window.setInterval(ping, 25_000);
    }

    return () => {
      unsubMsgs();
      unsubViewers();
      if (timer) window.clearInterval(timer);
      if (!isOwner && selectedStream.mode !== 'webrtc') {
        deleteDoc(viewerRef).catch(() => {});
      }
    };
  }, [
    selectedStream?.streamId,
    selectedStream?.mode,
    selectedStream?.chatVisible,
    firebaseUser?.uid,
    hasCloudAuth,
    isOwner,
    profile?.displayName,
    profile?.avatarUrl,
  ]);

  // Keep OBS overlay tabs synced whenever stream state updates
  useEffect(() => {
    if (!selectedStream) return;
    publishLiveChatOverlaySync(selectedStream.streamId, { stream: selectedStream, messages });
  }, [selectedStream, messages]);

  const activeViewersCount = viewers.filter(v => isViewerActive(v.lastSeenMs)).length;
  const isBannedFromChat = Boolean(
    !isOwner &&
      firebaseUser?.uid &&
      selectedStream?.bannedChatUserIds?.includes(firebaseUser.uid)
  );
  const canWriteInChat =
    isOwner ||
    isModerator ||
    (!isBannedFromChat && (chatMode === 'all' || (chatMode === 'vip_only' && isVip)));

  const updateStreamFields = async (stream: LiveStream, patch: Partial<LiveStream>) => {
    const nextLocal = { ...stream, ...patch, updatedAt: Date.now() };
    publishLiveChatOverlaySync(stream.streamId, { stream: nextLocal, messages });
    if (!hasCloudAuth) {
      upsertLocalStream(nextLocal);
      return;
    }
    await updateDoc(doc(db, 'live_streams', stream.streamId), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStream || !firebaseUser || !profile || !chatText.trim() || sending) return;
    if (!canWriteInChat || cooldownLeftSec > 0) return;

    setSending(true);
    setChatNotice(null);
    const msgId = sanitizeId(`lmsg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
    const content = chatText.trim().slice(0, 500);

    if (!hasCloudAuth) {
      const localMsg: LiveStreamMessage = {
        messageId: msgId,
        streamId: selectedStream.streamId,
        authorId: firebaseUser.uid,
        authorName: profile.displayName.slice(0, 80),
        authorUsername: profile.username.slice(0, 40),
        authorAvatar: profile.avatarUrl.slice(0, 500),
        content,
        createdAt: { seconds: Math.floor(Date.now() / 1000) },
      };
      setMessages(prev => {
        const next = [...prev, localMsg];
        publishLiveChatOverlaySync(selectedStream.streamId, {
          stream: selectedStream,
          messages: next,
        });
        return next;
      });
      setChatText('');
      setLastSentMs(Date.now());
      setNowTick(Date.now());
      setSending(false);
      return;
    }

    try {
      await setDoc(doc(db, 'live_streams', selectedStream.streamId, 'messages', msgId), {
        messageId: msgId,
        streamId: selectedStream.streamId,
        authorId: firebaseUser.uid,
        authorName: profile.displayName.slice(0, 80),
        authorUsername: profile.username.slice(0, 40),
        authorAvatar: profile.avatarUrl.slice(0, 500),
        content,
        createdAt: serverTimestamp(),
      });
      setChatText('');
      setLastSentMs(Date.now());
      setNowTick(Date.now());
    } catch {
      setChatNotice('Не удалось отправить сообщение (чат ограничен или вы не являетесь VIP/модератором).');
    } finally {
      setSending(false);
    }
  };

  const handleSaveEditedMessage = async (msg: LiveStreamMessage) => {
    if (!selectedStream) return;
    const nextText = editingMsgText.trim().slice(0, 500);
    if (!nextText || nextText === msg.content) {
      setEditingMsgId(null);
      return;
    }
    const editedAtMs = Date.now();
    if (!hasCloudAuth) {
      setMessages(prev => {
        const next = prev.map(m =>
          m.messageId === msg.messageId ? { ...m, content: nextText, editedAtMs } : m
        );
        publishLiveChatOverlaySync(selectedStream.streamId, {
          stream: selectedStream,
          messages: next,
        });
        return next;
      });
      setEditingMsgId(null);
      setActiveMsgId(null);
      return;
    }
    await updateDoc(doc(db, 'live_streams', selectedStream.streamId, 'messages', msg.messageId), {
      content: nextText,
      editedAtMs,
    }).catch(() => {});
    setEditingMsgId(null);
    setActiveMsgId(null);
  };

  const handleDeleteMessage = async (msg: LiveStreamMessage) => {
    if (!selectedStream) return;
    if (!hasCloudAuth) {
      setMessages(prev => {
        const next = prev.filter(m => m.messageId !== msg.messageId);
        publishLiveChatOverlaySync(selectedStream.streamId, {
          stream: selectedStream,
          messages: next,
        });
        return next;
      });
      setActiveMsgId(null);
      return;
    }
    await deleteDoc(doc(db, 'live_streams', selectedStream.streamId, 'messages', msg.messageId)).catch(
      () => {}
    );
    setActiveMsgId(null);
  };

  const handlePinMessage = async (msg: LiveStreamMessage | null) => {
    if (!selectedStream || !canModerate) return;
    await updateStreamFields(selectedStream, {
      pinnedMessageId: msg ? msg.messageId : '',
      pinnedMessageText: msg ? msg.content : '',
      pinnedMessageAuthor: msg ? msg.authorName : '',
    });
    setActiveMsgId(null);
  };

  const handleBanChatUser = async (targetUid: string) => {
    if (!selectedStream || !canModerate || targetUid === selectedStream.authorId) return;
    const prev = selectedStream.bannedChatUserIds || [];
    if (prev.includes(targetUid)) return;
    await updateStreamFields(selectedStream, {
      bannedChatUserIds: [...prev, targetUid].slice(-100),
    });
    setActiveMsgId(null);
  };

  const handleToggleModerator = async (targetUid: string) => {
    if (!selectedStream || !isOwner || targetUid === selectedStream.authorId) return;
    const prev = selectedStream.moderatorIds || [];
    const next = prev.includes(targetUid)
      ? prev.filter(id => id !== targetUid)
      : [...prev, targetUid].slice(0, 50);
    await updateStreamFields(selectedStream, { moderatorIds: next });
    setActiveMsgId(null);
  };

  const handleToggleVip = async (targetUid: string) => {
    if (!selectedStream || !canModerate || targetUid === selectedStream.authorId) return;
    const prev = selectedStream.vipUserIds || [];
    const next = prev.includes(targetUid)
      ? prev.filter(id => id !== targetUid)
      : [...prev, targetUid].slice(0, 100);
    await updateStreamFields(selectedStream, { vipUserIds: next });
    setActiveMsgId(null);
  };

  const handleDeleteStream = async (stream: LiveStream) => {
    if (!firebaseUser || stream.authorId !== firebaseUser.uid) return;
    if (!hasCloudAuth) {
      setLocalStreams(prev => {
        const next = prev.filter(s => s.streamId !== stream.streamId);
        saveLocalStreams(firebaseUser.uid, next);
        return next;
      });
      if (selectedStreamId === stream.streamId) setSelectedStreamId(null);
      return;
    }
    await deleteDoc(doc(db, 'live_streams', stream.streamId)).catch(() => {});
    await deleteDoc(doc(db, 'users', firebaseUser.uid, 'private_live_keys', stream.streamId)).catch(() => {});
    if (selectedStreamId === stream.streamId) setSelectedStreamId(null);
  };

  const handleSetStatus = async (stream: LiveStream, nextStatus: 'live' | 'ended') => {
    await updateStreamFields(stream, {
      status: nextStatus,
      ...(nextStatus === 'live' ? { startedAtMs: Date.now() } : { endedAtMs: Date.now() }),
    });
  };

  if (selectedStream) {
    const extParsed =
      selectedStream.mode === 'external' && selectedStream.externalUrl
        ? parseExternalLiveUrl(selectedStream.externalUrl)
        : null;
    const obsChatUrl = buildLiveChatOverlayUrl(selectedStream.streamId, { bg: 'transparent' });
    const isChatVisible =
      selectedStream.chatVisible === false ? false : localShowChatPanel;

    const copyObsLink = () => {
      navigator.clipboard?.writeText(obsChatUrl).catch(() => {});
      setCopiedObsUrl(true);
      window.setTimeout(() => setCopiedObsUrl(false), 1800);
    };

    const renderVideoOverlayChat = () =>
      selectedStream.chatOverlayOnVideo && messages.length > 0 ? (
        <div className="pointer-events-none absolute left-2.5 bottom-2.5 right-2.5 sm:right-auto sm:max-w-sm flex flex-col gap-1 z-10">
          {messages.slice(-4).map(msg => {
            const mAuthor = selectedStream.authorId === msg.authorId;
            const mMod = moderatorIds.includes(msg.authorId);
            const mVip = vipUserIds.includes(msg.authorId);
            return (
              <div
                key={`ov_${msg.messageId}`}
                className={`px-2.5 py-1 rounded-lg text-[11px] leading-snug backdrop-blur-md border ${
                  mVip
                    ? 'bg-black/70 border-amber-400/50 text-white'
                    : 'bg-black/60 border-white/10 text-white'
                }`}
              >
                {mAuthor && (
                  <span className="mr-1 px-1 py-0.2 rounded bg-[#0077FF] text-white text-[9px] font-bold">
                    Владелец
                  </span>
                )}
                {!mAuthor && mMod && (
                  <span className="mr-1 px-1 py-0.2 rounded bg-emerald-500 text-white text-[9px] font-bold">
                    Мод
                  </span>
                )}
                {!mAuthor && mVip && (
                  <span className="mr-1 px-1 py-0.2 rounded bg-amber-500 text-white text-[9px] font-bold">
                    VIP
                  </span>
                )}
                <span className="font-bold text-sky-300 mr-1">{msg.authorName}:</span>
                <span>{msg.content}</span>
              </div>
            );
          })}
        </div>
      ) : null;

    return (
      <div className="space-y-4">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setSelectedStreamId(null)}
            className="px-3 py-1.5 rounded-xl bg-white hover:bg-[#F0F2F5] border border-[#E1E3E6] text-xs font-semibold text-[#19191A] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Ко всем эфирам</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {/* Вывести чат button — available right in stream bar */}
            <button
              type="button"
              onClick={() => setShowChatOutputPanel(v => !v)}
              className={`px-3 py-1.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                showChatOutputPanel
                  ? 'bg-[#0077FF] border-[#0077FF] text-white'
                  : 'bg-white hover:bg-[#F0F2F5] border-[#E1E3E6] text-[#19191A]'
              }`}
            >
              <Monitor className="w-3.5 h-3.5" />
              <span>Вывести чат</span>
            </button>

            {isOwner && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setEditingStream(selectedStream);
                    setShowCreateModal(true);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-[#F0F2F5] border border-[#E1E3E6] text-xs font-semibold text-[#19191A] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5 text-[#0077FF]" />
                  <span>Настройки эфира</span>
                </button>
                {selectedStream.mode !== 'webrtc' &&
                  (selectedStream.status === 'live' ? (
                    <button
                      type="button"
                      onClick={() => void handleSetStatus(selectedStream, 'ended')}
                      className="px-3 py-1.5 rounded-xl bg-[#FFEAEA] text-[#E64646] text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      <span>Завершить</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleSetStatus(selectedStream, 'live')}
                      className="px-3 py-1.5 rounded-xl bg-[#0077FF] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Открыть эфир</span>
                    </button>
                  ))}
                <button
                  type="button"
                  onClick={() => void handleDeleteStream(selectedStream)}
                  className="p-2 rounded-xl bg-white hover:bg-red-500/10 border border-[#E1E3E6] text-[#818C99] hover:text-[#E64646] cursor-pointer"
                  title="Удалить эфир"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Вывести чат (OBS + поверх видео + скрыть/показать) */}
        {showChatOutputPanel && (
          <div className="bg-white border border-[#E1E3E6] rounded-2xl p-3.5 sm:p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="font-bold text-[#19191A] flex items-center gap-1.5">
                <Monitor className="w-4 h-4 text-[#0077FF]" />
                <span>Как вывести чат (в эфир и OBS)</span>
              </div>
              <button
                type="button"
                onClick={() => setShowChatOutputPanel(false)}
                className="p-1 rounded-lg hover:bg-[#F0F2F5] text-[#818C99] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setLocalShowChatPanel(v => !v)}
                className="px-3 py-2 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] flex items-center justify-between gap-2 font-semibold text-[#19191A] cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  {isChatVisible ? <Eye className="w-3.5 h-3.5 text-[#0077FF]" /> : <EyeOff className="w-3.5 h-3.5 text-[#818C99]" />}
                  <span>Окно чата сбоку</span>
                </span>
                <span className={isChatVisible ? 'text-[#0077FF]' : 'text-[#818C99]'}>
                  {isChatVisible ? 'Показан' : 'Скрыт'}
                </span>
              </button>

              {canModerate && (
                <button
                  type="button"
                  onClick={() =>
                    void updateStreamFields(selectedStream, {
                      chatOverlayOnVideo: !selectedStream.chatOverlayOnVideo,
                    })
                  }
                  className="px-3 py-2 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] flex items-center justify-between gap-2 font-semibold text-[#19191A] cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <MessageSquare className="w-3.5 h-3.5 text-[#0077FF]" />
                    <span>Чат поверх видео (оверлей)</span>
                  </span>
                  <span className={selectedStream.chatOverlayOnVideo ? 'text-[#0077FF]' : 'text-[#818C99]'}>
                    {selectedStream.chatOverlayOnVideo ? 'Вкл' : 'Выкл'}
                  </span>
                </button>
              )}
            </div>

            <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-2">
              <div className="font-bold text-[#19191A]">Вывод чата в OBS Studio (Источник «Браузер»)</div>
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
                <input
                  type="text"
                  readOnly
                  value={obsChatUrl}
                  className="v7-input text-[11px] font-mono flex-1 min-w-0"
                />
                <button
                  type="button"
                  onClick={copyObsLink}
                  className="px-3 py-2 rounded-xl bg-white border border-[#E1E3E6] text-[11px] font-bold text-[#19191A] inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  {copiedObsUrl ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedObsUrl ? 'Скопировано' : 'Копировать'}</span>
                </button>
                <a
                  href={obsChatUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-2 rounded-xl bg-[#0077FF] text-white text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Открыть виджет</span>
                </a>
              </div>
              <p className="text-[11px] text-[#818C99]">
                В OBS нажмите <strong>Источники → + → Браузер</strong>, вставьте эту ссылку (ширина 380, высота 640). Чат откроется на прозрачном фоне со значками Владельца, Модераторов и VIP.
              </p>
            </div>
          </div>
        )}

        {!hasCloudAuth && (
          <div className="px-3.5 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-600 dark:text-amber-300">
            Локальный режим: трансляция, редактор, роли и вывод чата работают на этом устройстве. Для показа другим пользователям подключите облачный аккаунт.
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left: Real Player + Optional Video Chat Overlay */}
          <div className={`${isChatVisible ? 'lg:col-span-8' : 'lg:col-span-12'} space-y-3`}>
            <div className="relative">
              {selectedStream.mode === 'webrtc' ? (
                isOwner ? (
                  <LiveWebRtcBroadcaster
                    streamId={selectedStream.streamId}
                    isLive={selectedStream.status === 'live'}
                    onStartLive={() => handleSetStatus(selectedStream, 'live')}
                    onEndLive={() => handleSetStatus(selectedStream, 'ended')}
                  />
                ) : selectedStream.status === 'live' ? (
                  <LiveWebRtcViewer
                    streamId={selectedStream.streamId}
                    poster={selectedStream.thumbnailUrl}
                  />
                ) : (
                  <div className="aspect-video rounded-2xl bg-[#0B1120] border border-[#1E293B] flex flex-col items-center justify-center p-6 text-center text-white/75 space-y-2">
                    <Radio className="w-8 h-8 text-white/40" />
                    <div className="text-sm font-bold text-white">
                      {selectedStream.status === 'ended' ? 'Эфир завершён' : 'Ожидание начала эфира'}
                    </div>
                  </div>
                )
              ) : selectedStream.mode === 'hls' && selectedStream.hlsUrl ? (
                <LiveHlsPlayer
                  hlsUrl={selectedStream.hlsUrl}
                  poster={selectedStream.thumbnailUrl}
                  title={selectedStream.title}
                />
              ) : extParsed ? (
                <div className="aspect-video rounded-2xl overflow-hidden bg-black border border-[#1E293B]">
                  <iframe
                    src={extParsed.embedUrl}
                    title={selectedStream.title}
                    allow="autoplay; fullscreen; picture-in-picture"
                    allowFullScreen
                    className="w-full h-full border-0"
                  />
                </div>
              ) : (
                <div className="aspect-video rounded-2xl bg-[#0B1120] flex items-center justify-center text-white/60 text-xs">
                  Поток не настроен
                </div>
              )}

              {selectedStream.mode !== 'webrtc' && renderVideoOverlayChat()}
              {selectedStream.mode === 'webrtc' && selectedStream.chatOverlayOnVideo && (
                <div className="mt-2 p-2.5 rounded-xl bg-[#0B1120] border border-[#1E293B] text-white space-y-1">
                  <div className="text-[10px] font-bold text-sky-400 uppercase tracking-wide">
                    Выведенный оверлей чата (последние сообщения)
                  </div>
                  {messages.length === 0 ? (
                    <div className="text-[11px] text-white/50">Сообщений пока нет</div>
                  ) : (
                    messages.slice(-4).map(msg => (
                      <div key={`wov_${msg.messageId}`} className="text-[11px] leading-snug">
                        <span className="font-bold text-sky-300 mr-1">{msg.authorName}:</span>
                        <span>{msg.content}</span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            <div className="bg-white border border-[#E1E3E6] rounded-2xl p-4 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <h1 className="text-base sm:text-lg font-bold text-[#19191A]">
                    {selectedStream.title}
                  </h1>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#818C99]">
                    <span className="font-semibold text-[#19191A] inline-flex items-center gap-1">
                      <Crown className="w-3.5 h-3.5 text-[#0077FF]" />
                      {selectedStream.authorName}
                    </span>
                    <span>·</span>
                    <span>{formatLiveModeLabel(selectedStream.mode)}</span>
                    {selectedStream.category && (
                      <>
                        <span>·</span>
                        <span>{selectedStream.category}</span>
                      </>
                    )}
                    {selectedStream.externalPlatform && <span>({selectedStream.externalPlatform})</span>}
                  </div>
                </div>
                <span className="px-3 py-1 rounded-full bg-[#F0F2F5] text-xs font-bold text-[#19191A] inline-flex items-center gap-1.5 tabular-nums shrink-0">
                  <Users className="w-3.5 h-3.5 text-[#0077FF]" />
                  <span>{activeViewersCount} зрит.</span>
                </span>
              </div>
              {selectedStream.description && (
                <p className="text-xs text-[#3B4E66] leading-relaxed whitespace-pre-wrap">
                  {selectedStream.description}
                </p>
              )}
            </div>
          </div>

          {/* Right: Real Live Chat + Chat Editor (Settings, Moderators, VIP) */}
          {isChatVisible && (
            <div className="lg:col-span-4 bg-white border border-[#E1E3E6] rounded-2xl flex flex-col h-[390px] sm:h-[460px] lg:h-[580px] overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-[#E1E3E6] flex items-center justify-between gap-2 shrink-0">
                <h3 className="text-xs font-bold text-[#19191A] flex items-center gap-1.5 truncate">
                  <MessageSquare className="w-4 h-4 text-[#0077FF] shrink-0" />
                  <span>Чат ({messages.length})</span>
                  {chatMode === 'vip_only' && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-300 text-[10px] font-bold">
                      VIP
                    </span>
                  )}
                  {slowModeSec > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-[#0077FF]/12 text-[#0077FF] text-[10px] font-semibold">
                      {slowModeSec}с
                    </span>
                  )}
                </h3>
                {canModerate && (
                  <button
                    type="button"
                    onClick={() => setShowChatEditor(v => !v)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors ${
                      showChatEditor
                        ? 'bg-[#0077FF] text-white'
                        : 'bg-[#F0F2F5] hover:bg-[#E5E7EB] text-[#19191A]'
                    }`}
                  >
                    <SlidersHorizontal className="w-3 h-3" />
                    <span>Редактор</span>
                  </button>
                )}
              </div>

              {/* Owner / Moderator Chat Editor Drawer */}
              {canModerate && showChatEditor && (
                <div className="p-3 bg-[#F7F8FA] border-b border-[#E1E3E6] space-y-2.5 shrink-0 text-xs max-h-[250px] overflow-y-auto">
                  <div className="grid grid-cols-3 gap-1">
                    <button
                      type="button"
                      onClick={() => setChatEditorTab('settings')}
                      className={`py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                        chatEditorTab === 'settings'
                          ? 'bg-[#0077FF] text-white'
                          : 'bg-white border border-[#E1E3E6] text-[#19191A]'
                      }`}
                    >
                      Настройки
                    </button>
                    <button
                      type="button"
                      onClick={() => setChatEditorTab('mods')}
                      className={`py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                        chatEditorTab === 'mods'
                          ? 'bg-emerald-500 text-white'
                          : 'bg-white border border-[#E1E3E6] text-[#19191A]'
                      }`}
                    >
                      Мод ({moderatorIds.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setChatEditorTab('vip')}
                      className={`py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                        chatEditorTab === 'vip'
                          ? 'bg-amber-500 text-white'
                          : 'bg-white border border-[#E1E3E6] text-[#19191A]'
                      }`}
                    >
                      VIP ({vipUserIds.length})
                    </button>
                  </div>

                  {chatEditorTab === 'settings' && (
                    <div className="space-y-2.5">
                      <div className="space-y-1">
                        <div className="text-[11px] text-[#818C99] font-medium">Кто может писать</div>
                        <div className="grid grid-cols-3 gap-1">
                          {(
                            [
                              ['all', 'Все'],
                              ['vip_only', 'VIP и Мод'],
                              ['off', 'Выкл'],
                            ] as const
                          ).map(([val, lbl]) => (
                            <button
                              key={val}
                              type="button"
                              onClick={() =>
                                void updateStreamFields(selectedStream, {
                                  chatMode: val,
                                  chatEnabled: val !== 'off',
                                })
                              }
                              className={`py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                                chatMode === val
                                  ? 'bg-[#0077FF] text-white'
                                  : 'bg-white border border-[#E1E3E6] text-[#19191A]'
                              }`}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="text-[11px] text-[#818C99] font-medium">Медленный режим</div>
                        <div className="grid grid-cols-4 gap-1">
                          {[0, 5, 15, 30].map(sec => (
                            <button
                              key={sec}
                              type="button"
                              onClick={() =>
                                void updateStreamFields(selectedStream, { chatSlowModeSec: sec })
                              }
                              className={`py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                                slowModeSec === sec
                                  ? 'bg-[#0077FF] text-white'
                                  : 'bg-white border border-[#E1E3E6] text-[#19191A]'
                              }`}
                            >
                              {sec === 0 ? 'Выкл' : `${sec} с`}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#E1E3E6]">
                        <span className="text-[11px] font-medium text-[#19191A]">Оверлей чата поверх видео</span>
                        <button
                          type="button"
                          onClick={() =>
                            void updateStreamFields(selectedStream, {
                              chatOverlayOnVideo: !selectedStream.chatOverlayOnVideo,
                            })
                          }
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                            selectedStream.chatOverlayOnVideo
                              ? 'bg-[#0077FF] text-white'
                              : 'bg-white border border-[#E1E3E6] text-[#19191A]'
                          }`}
                        >
                          {selectedStream.chatOverlayOnVideo ? 'Вкл' : 'Выкл'}
                        </button>
                      </div>

                      {(selectedStream.bannedChatUserIds?.length || 0) > 0 && (
                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#E1E3E6]">
                          <span className="text-[11px] text-[#818C99]">
                            Заблокировано: {selectedStream.bannedChatUserIds?.length}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              void updateStreamFields(selectedStream, { bannedChatUserIds: [] })
                            }
                            className="text-[11px] font-semibold text-[#0077FF] hover:underline cursor-pointer"
                          >
                            Разблокировать всех
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {chatEditorTab === 'mods' && (
                    <div className="space-y-2">
                      {!isOwner ? (
                        <div className="text-[11px] text-[#818C99]">
                          Назначать и снимать модераторов может только владелец эфира.
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setRolesModalTab('mods')}
                          className="w-full px-3 py-2 rounded-xl bg-white hover:bg-[#F0F2F5] border border-[#E1E3E6] flex items-center justify-between gap-2 text-[11px] font-bold text-[#19191A] cursor-pointer"
                        >
                          <span className="flex items-center gap-1.5">
                            <Shield className="w-3.5 h-3.5 text-emerald-500" />
                            <span>Открыть список подписчиков (Модераторы)</span>
                          </span>
                          <ChevronRight className="w-3.5 h-3.5 text-[#818C99]" />
                        </button>
                      )}
                      {moderatorIds.length === 0 ? (
                        <div className="text-[11px] text-[#818C99]">
                          Модераторов пока нет — назначаются из подписчиков.
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {moderatorIds.map(uid => (
                            <span
                              key={`cm_${uid}`}
                              className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold inline-flex items-center gap-1"
                            >
                              <Shield className="w-2.5 h-2.5" />
                              {userByUid.get(uid)?.displayName || uid.slice(0, 8)}
                              {isOwner && (
                                <button
                                  type="button"
                                  onClick={() => void handleToggleModerator(uid)}
                                  className="cursor-pointer"
                                >
                                  <X className="w-2.5 h-2.5" />
                                </button>
                              )}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {chatEditorTab === 'vip' && (
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => setRolesModalTab('vip')}
                        className="w-full px-3 py-2 rounded-xl bg-white hover:bg-[#F0F2F5] border border-[#E1E3E6] flex items-center justify-between gap-2 text-[11px] font-bold text-[#19191A] cursor-pointer"
                      >
                        <span className="flex items-center gap-1.5">
                          <Star className="w-3.5 h-3.5 text-amber-500 fill-current" />
                          <span>Открыть список подписчиков (VIP)</span>
                        </span>
                        <ChevronRight className="w-3.5 h-3.5 text-[#818C99]" />
                      </button>
                      {vipUserIds.length === 0 ? (
                        <div className="text-[11px] text-[#818C99]">
                          VIP-участников пока нет — выдаётся подписчикам.
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {vipUserIds.map(uid => (
                            <span
                              key={`cv_${uid}`}
                              className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-bold inline-flex items-center gap-1"
                            >
                              <Star className="w-2.5 h-2.5 fill-current" />
                              {userByUid.get(uid)?.displayName || uid.slice(0, 8)}
                              <button
                                type="button"
                                onClick={() => void handleToggleVip(uid)}
                                className="cursor-pointer"
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Pinned message banner */}
              {selectedStream.pinnedMessageText && (
                <div className="px-3 py-2 bg-[#0077FF]/10 border-b border-[#0077FF]/20 flex items-start justify-between gap-2 shrink-0">
                  <div className="min-w-0 flex items-start gap-1.5">
                    <Pin className="w-3.5 h-3.5 text-[#0077FF] shrink-0 mt-0.5" />
                    <div className="min-w-0 text-[11px]">
                      <span className="font-bold text-[#0077FF]">{selectedStream.pinnedMessageAuthor}: </span>
                      <span className="text-[#19191A] break-words">{selectedStream.pinnedMessageText}</span>
                    </div>
                  </div>
                  {canModerate && (
                    <button
                      type="button"
                      onClick={() => void handlePinMessage(null)}
                      className="p-1 text-[#818C99] hover:text-[#19191A] cursor-pointer shrink-0"
                      title="Открепить"
                    >
                      <PinOff className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}

              <div className="flex-1 overflow-y-auto p-3 space-y-2">
                {messages.length === 0 ? (
                  <div className="py-10 text-center text-xs text-[#818C99]">
                    В чате пока тихо. Напишите первое сообщение!
                  </div>
                ) : (
                  messages.map(msg => {
                    const isMsgAuthor = firebaseUser?.uid === msg.authorId;
                    const msgIsStreamOwner = msg.authorId === selectedStream.authorId;
                    const msgIsMod = moderatorIds.includes(msg.authorId);
                    const msgIsVip = vipUserIds.includes(msg.authorId);
                    const canDeleteMsg =
                      isMsgAuthor || isOwner || (isModerator && !msgIsStreamOwner);
                    const canManage = isMsgAuthor || canModerate;
                    const isActive = activeMsgId === msg.messageId;
                    const isEditingThis = editingMsgId === msg.messageId;
                    const isPinned = selectedStream.pinnedMessageId === msg.messageId;

                    return (
                      <div
                        key={msg.messageId}
                        onClick={() => {
                          if (!canManage || isEditingThis) return;
                          setActiveMsgId(prev => (prev === msg.messageId ? null : msg.messageId));
                        }}
                        className={`rounded-xl p-1.5 -mx-1.5 transition-colors ${
                          msgIsVip ? 'border border-amber-400/35 bg-amber-500/5' : ''
                        } ${canManage ? 'cursor-pointer hover:bg-[#F7F8FA]' : ''} ${
                          isActive ? 'bg-[#F0F2F5]' : ''
                        }`}
                      >
                        <div className="flex items-start gap-2">
                          <img
                            src={msg.authorAvatar}
                            alt={msg.authorName}
                            referrerPolicy="no-referrer"
                            className="w-7 h-7 rounded-full object-cover border border-[#E1E3E6] shrink-0"
                          />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[11px] font-bold text-[#2A5885] truncate inline-flex items-center gap-1">
                                <span className="truncate">{msg.authorName}</span>
                                {msgIsStreamOwner && (
                                  <span className="px-1 py-0.2 rounded bg-[#0077FF]/12 text-[#0077FF] text-[9px] inline-flex items-center gap-0.5 shrink-0">
                                    <Crown className="w-2.5 h-2.5" />
                                    Владелец
                                  </span>
                                )}
                                {!msgIsStreamOwner && msgIsMod && (
                                  <span className="px-1 py-0.2 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 text-[9px] inline-flex items-center gap-0.5 shrink-0">
                                    <Shield className="w-2.5 h-2.5" />
                                    Мод
                                  </span>
                                )}
                                {!msgIsStreamOwner && msgIsVip && (
                                  <span className="px-1 py-0.2 rounded bg-amber-500/15 text-amber-600 dark:text-amber-300 text-[9px] inline-flex items-center gap-0.5 shrink-0">
                                    <Star className="w-2.5 h-2.5 fill-current" />
                                    VIP
                                  </span>
                                )}
                              </span>
                              <span className="text-[10px] text-[#818C99] shrink-0">
                                {msg.editedAtMs ? 'ред. · ' : ''}
                                {formatVideoDate(msg.createdAt)}
                              </span>
                            </div>

                            {isEditingThis ? (
                              <div
                                className="mt-1 flex items-center gap-1.5"
                                onClick={e => e.stopPropagation()}
                              >
                                <input
                                  type="text"
                                  value={editingMsgText}
                                  onChange={e => setEditingMsgText(e.target.value)}
                                  maxLength={500}
                                  className="flex-1 px-2.5 py-1 rounded-lg bg-white border border-[#0077FF] text-xs outline-none"
                                  autoFocus
                                />
                                <button
                                  type="button"
                                  onClick={() => void handleSaveEditedMessage(msg)}
                                  className="p-1.5 rounded-lg bg-[#0077FF] text-white cursor-pointer"
                                  title="Сохранить"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingMsgId(null)}
                                  className="p-1.5 rounded-lg bg-[#F0F2F5] text-[#19191A] cursor-pointer"
                                  title="Отмена"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <p className="text-xs text-[#19191A] break-words">{msg.content}</p>
                            )}
                          </div>
                        </div>

                        {/* Touch-friendly moderation / role / edit bar on tap */}
                        {isActive && !isEditingThis && canManage && (
                          <div
                            className="mt-1.5 pl-9 flex flex-wrap items-center gap-1.5"
                            onClick={e => e.stopPropagation()}
                          >
                            {isMsgAuthor && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingMsgId(msg.messageId);
                                  setEditingMsgText(msg.content);
                                }}
                                className="px-2 py-1 rounded-lg bg-white border border-[#E1E3E6] text-[11px] font-medium text-[#19191A] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Pencil className="w-3 h-3 text-[#0077FF]" />
                                <span>Изменить</span>
                              </button>
                            )}
                            {canModerate && (
                              <button
                                type="button"
                                onClick={() => void handlePinMessage(isPinned ? null : msg)}
                                className="px-2 py-1 rounded-lg bg-white border border-[#E1E3E6] text-[11px] font-medium text-[#19191A] inline-flex items-center gap-1 cursor-pointer"
                              >
                                {isPinned ? (
                                  <>
                                    <PinOff className="w-3 h-3 text-[#0077FF]" />
                                    <span>Открепить</span>
                                  </>
                                ) : (
                                  <>
                                    <Pin className="w-3 h-3 text-[#0077FF]" />
                                    <span>Закрепить</span>
                                  </>
                                )}
                              </button>
                            )}
                            {isOwner && !msgIsStreamOwner && (
                              <button
                                type="button"
                                onClick={() => void handleToggleModerator(msg.authorId)}
                                className="px-2 py-1 rounded-lg bg-white border border-[#E1E3E6] text-[11px] font-medium text-emerald-600 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Shield className="w-3 h-3" />
                                <span>{msgIsMod ? 'Снять Мод' : 'Назначить Мод'}</span>
                              </button>
                            )}
                            {canModerate && !msgIsStreamOwner && (
                              <button
                                type="button"
                                onClick={() => void handleToggleVip(msg.authorId)}
                                className="px-2 py-1 rounded-lg bg-white border border-[#E1E3E6] text-[11px] font-medium text-amber-600 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Star className="w-3 h-3" />
                                <span>{msgIsVip ? 'Снять VIP' : 'Выдать VIP'}</span>
                              </button>
                            )}
                            {canModerate && !msgIsStreamOwner && (
                              <button
                                type="button"
                                onClick={() => void handleBanChatUser(msg.authorId)}
                                className="px-2 py-1 rounded-lg bg-white border border-[#E1E3E6] text-[11px] font-medium text-amber-600 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Ban className="w-3 h-3" />
                                <span>Бан</span>
                              </button>
                            )}
                            {canDeleteMsg && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteMessage(msg)}
                                className="px-2 py-1 rounded-lg bg-white border border-[#E1E3E6] text-[11px] font-medium text-[#E64646] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>Удалить</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {chatNotice && (
                <div className="px-3 py-1.5 bg-amber-500/10 text-[11px] text-amber-600 dark:text-amber-300 border-t border-amber-500/20">
                  {chatNotice}
                </div>
              )}

              {chatMode === 'off' && !isOwner && !isModerator ? (
                <div className="p-3 border-t border-[#E1E3E6] bg-[#F7F8FA] text-xs text-[#818C99] flex items-center justify-center gap-1.5 shrink-0">
                  <Lock className="w-3.5 h-3.5" />
                  <span>Автор отключил чат эфира</span>
                </div>
              ) : chatMode === 'vip_only' && !isOwner && !isModerator && !isVip ? (
                <div className="p-3 border-t border-[#E1E3E6] bg-amber-500/10 text-xs text-amber-600 dark:text-amber-300 flex items-center justify-center gap-1.5 shrink-0">
                  <Star className="w-3.5 h-3.5" />
                  <span>Чат сейчас только для VIP и модераторов</span>
                </div>
              ) : isBannedFromChat ? (
                <div className="p-3 border-t border-[#E1E3E6] bg-red-500/10 text-xs text-red-500 flex items-center justify-center gap-1.5 shrink-0">
                  <Ban className="w-3.5 h-3.5" />
                  <span>Вы ограничены в чате этого эфира</span>
                </div>
              ) : (
                <form
                  onSubmit={handleSendMessage}
                  className="p-2.5 sm:p-3 border-t border-[#E1E3E6] flex items-center gap-2 shrink-0"
                >
                  <input
                    type="text"
                    value={chatText}
                    onChange={e => setChatText(e.target.value)}
                    maxLength={500}
                    disabled={cooldownLeftSec > 0}
                    placeholder={
                      cooldownLeftSec > 0
                        ? `Медленный режим (${cooldownLeftSec} с)...`
                        : 'Написать в чат эфира...'
                    }
                    className="flex-1 px-3 py-2 rounded-full bg-[#F7F8FA] border border-[#E1E3E6] text-xs outline-none focus:border-[#0077FF] disabled:opacity-60"
                  />
                  <button
                    type="submit"
                    disabled={!chatText.trim() || sending || cooldownLeftSec > 0}
                    className="p-2 rounded-full bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-45 text-white cursor-pointer shrink-0"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              )}
            </div>
          )}
        </div>

        {showCreateModal && (
          <LiveStreamModal
            existingStream={editingStream}
            onClose={() => {
              setShowCreateModal(false);
              setEditingStream(null);
            }}
            onSaved={saved => {
              if (!hasCloudAuth) upsertLocalStream(saved);
              setShowCreateModal(false);
              setEditingStream(null);
              setSelectedStreamId(saved.streamId);
            }}
          />
        )}
        {rolesModalTab && (
          <LiveRolesModal
            initialTab={rolesModalTab}
            moderatorIds={moderatorIds}
            vipUserIds={vipUserIds}
            canEditModerators={isOwner}
            onToggleModerator={uid => void handleToggleModerator(uid)}
            onToggleVip={uid => void handleToggleVip(uid)}
            onClose={() => setRolesModalTab(null)}
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="bg-white border border-[#E1E3E6] rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-base font-bold text-[#19191A] flex items-center gap-2">
            <Radio className="w-4 h-4 text-[#E64646]" />
            <span>Прямые эфиры</span>
          </h2>
          <p className="text-xs text-[#818C99]">
            Выходите в эфир с камеры, экрана или OBS Studio в пару кликов.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isPlatformOwner && (
            <button
              type="button"
              onClick={() => setShowAccessSettings(v => !v)}
              className={`px-3 py-2.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                showAccessSettings
                  ? 'bg-[#0077FF] border-[#0077FF] text-white'
                  : 'bg-[#F7F8FA] border-[#E1E3E6] text-[#19191A]'
              }`}
            >
              <Crown className="w-3.5 h-3.5" />
              <span>Права эфиров</span>
            </button>
          )}

          {canCreateLive ? (
            <button
              type="button"
              onClick={() => {
                setEditingStream(null);
                setShowCreateModal(true);
              }}
              className="px-4 py-2.5 rounded-xl bg-[#E64646] hover:bg-[#D33636] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Создать эфир</span>
            </button>
          ) : (
            <span className="px-3 py-2 rounded-xl bg-[#F0F2F5] border border-[#E1E3E6] text-xs font-semibold text-[#818C99] inline-flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" />
              <span>Эфиры создаёт только владелец</span>
            </span>
          )}
        </div>
      </div>

      {/* Owner Access Control Drawer */}
      {isPlatformOwner && showAccessSettings && (
        <div className="bg-white border border-[#E1E3E6] rounded-2xl p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <div className="font-bold text-[#19191A] flex items-center gap-1.5">
                <Crown className="w-4 h-4 text-[#0077FF]" />
                <span>Кто может создавать эфиры</span>
              </div>
              <div className="text-[11px] text-[#818C99]">
                По умолчанию создавать прямые эфиры может только владелец.
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void savePlatformSettings({ ownerOnlyCreate: true })}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer ${
                  ownerOnlyCreate
                    ? 'bg-[#0077FF] text-white'
                    : 'bg-[#F0F2F5] text-[#19191A]'
                }`}
              >
                Только владелец
              </button>
              <button
                type="button"
                onClick={() => void savePlatformSettings({ ownerOnlyCreate: false })}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer ${
                  !ownerOnlyCreate
                    ? 'bg-[#0077FF] text-white'
                    : 'bg-[#F0F2F5] text-[#19191A]'
                }`}
              >
                Все пользователи
              </button>
            </div>
          </div>

          {ownerOnlyCreate && usersDirectory.length > 0 && (
            <div className="pt-2 border-t border-[#E1E3E6] space-y-2">
              <div className="text-[11px] font-semibold text-[#818C99]">
                Дополнительно разрешить создание эфиров:
              </div>
              <input
                type="text"
                value={creatorSearch}
                onChange={e => setCreatorSearch(e.target.value)}
                placeholder="Найти пользователя по имени или @username..."
                className="v7-input text-xs"
              />
              <div className="flex flex-wrap gap-1.5">
                {filteredCreatorCandidates.map(u => {
                  const allowed = platformSettings?.allowedCreatorIds?.includes(u.uid);
                  return (
                    <button
                      key={`cr_${u.uid}`}
                      type="button"
                      onClick={() => {
                        const prev = platformSettings?.allowedCreatorIds || [];
                        const next = allowed
                          ? prev.filter(id => id !== u.uid)
                          : [...prev, u.uid].slice(0, 50);
                        void savePlatformSettings({ allowedCreatorIds: next });
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                        allowed
                          ? 'bg-emerald-500 text-white'
                          : 'bg-[#F7F8FA] border border-[#E1E3E6] text-[#19191A]'
                      }`}
                    >
                      {u.displayName} {allowed ? '✓' : '+'}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {!hasCloudAuth && (
        <div className="px-4 py-3 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-600 dark:text-amber-300">
          Вы в локальном режиме: можно создать эфир и проверить камеру / OBS на этом устройстве. Для показа другим зрителям подключите облачный аккаунт в Настройках.
        </div>
      )}

      {allStreams.length === 0 ? (
        <div className="bg-white border border-[#E1E3E6] rounded-2xl p-10 text-center space-y-3">
          <div className="w-14 h-14 rounded-2xl bg-[#E64646]/12 text-[#E64646] flex items-center justify-center mx-auto">
            <Radio className="w-7 h-7" />
          </div>
          <h3 className="text-sm font-bold text-[#19191A]">Активных эфиров сейчас нет</h3>
          <p className="text-xs text-[#818C99] max-w-md mx-auto">
            {canCreateLive
              ? 'Нажмите «Создать эфир», выберите камеру, экран или OBS — и трансляция запустится без сложных настроек.'
              : 'Создавать прямые эфиры сейчас может только владелец.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {allStreams.map(stream => (
            <button
              key={stream.streamId}
              type="button"
              onClick={() => setSelectedStreamId(stream.streamId)}
              className="group bg-white border border-[#E1E3E6] hover:border-[#0077FF]/40 rounded-2xl overflow-hidden text-left shadow-xs transition-all cursor-pointer flex flex-col"
            >
              <div className="relative aspect-video bg-[#0B1120] flex items-center justify-center">
                <Radio
                  className={`w-10 h-10 ${
                    stream.status === 'live' ? 'text-[#E64646]' : 'text-white/30'
                  }`}
                />
                <span
                  className={`absolute top-2.5 left-2.5 px-2 py-0.5 rounded-full text-[10px] font-bold flex items-center gap-1 ${
                    stream.status === 'live'
                      ? 'bg-[#E64646] text-white'
                      : stream.status === 'scheduled'
                      ? 'bg-amber-500 text-white'
                      : 'bg-black/70 text-white/80'
                  }`}
                >
                  {stream.status === 'live' && (
                    <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                  )}
                  <span>
                    {stream.status === 'live'
                      ? 'ЭФИР'
                      : stream.status === 'scheduled'
                      ? 'ГОТОВИТСЯ'
                      : 'ЗАВЕРШЁН'}
                  </span>
                </span>
              </div>
              <div className="p-3.5 space-y-1">
                <div className="text-sm font-bold text-[#19191A] line-clamp-1 group-hover:text-[#0077FF]">
                  {stream.title}
                </div>
                <div className="text-xs text-[#656565] truncate">{stream.authorName}</div>
                <div className="text-[11px] text-[#818C99]">{formatLiveModeLabel(stream.mode)}</div>
              </div>
            </button>
          ))}
        </div>
      )}

      {showCreateModal && (
        <LiveStreamModal
          existingStream={editingStream}
          onClose={() => {
            setShowCreateModal(false);
            setEditingStream(null);
          }}
          onSaved={saved => {
            if (!hasCloudAuth) upsertLocalStream(saved);
            setShowCreateModal(false);
            setEditingStream(null);
            setSelectedStreamId(saved.streamId);
          }}
        />
      )}
    </div>
  );
};
