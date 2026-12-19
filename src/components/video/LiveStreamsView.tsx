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
  Settings,
  Square,
  Play,
  MessageSquare,
} from 'lucide-react';
import { auth, db } from '../../firebase';
import { LiveStream, LiveStreamMessage, LiveStreamViewer } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { sanitizeId } from '../../utils/crypto';
import {
  formatLiveModeLabel,
  isViewerActive,
  parseExternalLiveUrl,
} from '../../utils/liveStream';
import { LiveHlsPlayer } from './LiveHlsPlayer';
import { LiveWebRtcBroadcaster } from './LiveWebRtcBroadcaster';
import { LiveWebRtcViewer } from './LiveWebRtcViewer';
import { LiveStreamModal } from './LiveStreamModal';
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

export const LiveStreamsView: React.FC = () => {
  const { firebaseUser, profile, isCloudSession } = useAuth();
  const hasCloudAuth = Boolean(
    isCloudSession && firebaseUser && auth.currentUser && auth.currentUser.uid === firebaseUser.uid
  );

  const [publicStreams, setPublicStreams] = useState<LiveStream[]>([]);
  const [myStreams, setMyStreams] = useState<LiveStream[]>([]);
  const [localStreams, setLocalStreams] = useState<LiveStream[]>([]);
  const [selectedStreamId, setSelectedStreamId] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingStream, setEditingStream] = useState<LiveStream | null>(null);

  const [messages, setMessages] = useState<LiveStreamMessage[]>([]);
  const [viewers, setViewers] = useState<LiveStreamViewer[]>([]);
  const [chatText, setChatText] = useState('');
  const [sending, setSending] = useState(false);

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

  // Subscribe to real-time live chat & real viewer presence when watching a stream
  useEffect(() => {
    if (!selectedStream || !firebaseUser?.uid) {
      setMessages([]);
      setViewers([]);
      return;
    }
    const sid = selectedStream.streamId;

    if (!hasCloudAuth) {
      setViewers([]);
      try {
        const raw = localStorage.getItem(getLocalChatKey(sid));
        setMessages(raw ? (JSON.parse(raw) as LiveStreamMessage[]) : []);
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
  }, [selectedStream?.streamId, selectedStream?.mode, firebaseUser?.uid, hasCloudAuth, isOwner, profile?.displayName, profile?.avatarUrl]);

  const activeViewersCount = viewers.filter(v => isViewerActive(v.lastSeenMs)).length;

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStream || !firebaseUser || !profile || !chatText.trim() || sending) return;
    setSending(true);
    const msgId = sanitizeId(`lmsg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);

    if (!hasCloudAuth) {
      const localMsg: LiveStreamMessage = {
        messageId: msgId,
        streamId: selectedStream.streamId,
        authorId: firebaseUser.uid,
        authorName: profile.displayName.slice(0, 80),
        authorUsername: profile.username.slice(0, 40),
        authorAvatar: profile.avatarUrl.slice(0, 500),
        content: chatText.trim().slice(0, 500),
        createdAt: { seconds: Math.floor(Date.now() / 1000) },
      };
      setMessages(prev => {
        const next = [...prev, localMsg];
        try {
          localStorage.setItem(getLocalChatKey(selectedStream.streamId), JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
      setChatText('');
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
        content: chatText.trim().slice(0, 500),
        createdAt: serverTimestamp(),
      });
      setChatText('');
    } finally {
      setSending(false);
    }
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
    if (!hasCloudAuth) {
      upsertLocalStream({
        ...stream,
        status: nextStatus,
        ...(nextStatus === 'live' ? { startedAtMs: Date.now() } : { endedAtMs: Date.now() }),
      });
      return;
    }
    await updateDoc(doc(db, 'live_streams', stream.streamId), {
      status: nextStatus,
      ...(nextStatus === 'live' ? { startedAtMs: Date.now() } : { endedAtMs: Date.now() }),
      updatedAt: serverTimestamp(),
    });
  };

  if (selectedStream) {
    const extParsed =
      selectedStream.mode === 'external' && selectedStream.externalUrl
        ? parseExternalLiveUrl(selectedStream.externalUrl)
        : null;

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setSelectedStreamId(null)}
            className="px-3 py-1.5 rounded-xl bg-white hover:bg-[#F0F2F5] border border-[#E1E3E6] text-xs font-semibold text-[#19191A] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Ко всем эфирам</span>
          </button>

          {isOwner && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingStream(selectedStream);
                  setShowCreateModal(true);
                }}
                className="px-3 py-1.5 rounded-xl bg-white hover:bg-[#F0F2F5] border border-[#E1E3E6] text-xs font-semibold text-[#19191A] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Settings className="w-3.5 h-3.5 text-[#0077FF]" />
                <span>Настройки OBS</span>
              </button>
              {selectedStream.mode !== 'webrtc' && (
                selectedStream.status === 'live' ? (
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
                )
              )}
              <button
                type="button"
                onClick={() => void handleDeleteStream(selectedStream)}
                className="p-2 rounded-xl bg-white hover:bg-red-50 border border-[#E1E3E6] text-[#818C99] hover:text-[#E64646] cursor-pointer"
                title="Удалить эфир"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {!hasCloudAuth && (
          <div className="px-3.5 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-600 dark:text-amber-300">
            Локальный режим: трансляция и камера/OBS проверяются на этом устройстве. Для показа другим пользователям подключите облачный аккаунт.
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left: Real Player */}
          <div className="lg:col-span-8 space-y-3">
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

            <div className="bg-white border border-[#E1E3E6] rounded-2xl p-4 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <h1 className="text-base sm:text-lg font-bold text-[#19191A]">
                    {selectedStream.title}
                  </h1>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#818C99]">
                    <span className="font-semibold text-[#19191A]">{selectedStream.authorName}</span>
                    <span>·</span>
                    <span>{formatLiveModeLabel(selectedStream.mode)}</span>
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

          {/* Right: Real Live Chat */}
          <div className="lg:col-span-4 bg-white border border-[#E1E3E6] rounded-2xl flex flex-col h-[460px] lg:h-[560px]">
            <div className="px-4 py-3 border-b border-[#E1E3E6] flex items-center justify-between">
              <h3 className="text-xs font-bold text-[#19191A] flex items-center gap-1.5">
                <MessageSquare className="w-4 h-4 text-[#0077FF]" />
                <span>Чат эфира ({messages.length})</span>
              </h3>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
              {messages.length === 0 ? (
                <div className="py-12 text-center text-xs text-[#818C99]">
                  В чате пока тихо. Напишите первое сообщение!
                </div>
              ) : (
                messages.map(msg => {
                  const canDel =
                    firebaseUser?.uid === msg.authorId || firebaseUser?.uid === selectedStream.authorId;
                  return (
                    <div key={msg.messageId} className="flex items-start gap-2 group">
                      <img
                        src={msg.authorAvatar}
                        alt={msg.authorName}
                        referrerPolicy="no-referrer"
                        className="w-7 h-7 rounded-full object-cover border border-[#E1E3E6] shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[11px] font-bold text-[#2A5885] truncate">
                            {msg.authorName}
                          </span>
                          <span className="text-[10px] text-[#818C99] shrink-0">
                            {formatVideoDate(msg.createdAt)}
                          </span>
                        </div>
                        <p className="text-xs text-[#19191A] break-words">{msg.content}</p>
                      </div>
                      {canDel && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!hasCloudAuth) {
                              setMessages(prev => {
                                const next = prev.filter(m => m.messageId !== msg.messageId);
                                try {
                                  localStorage.setItem(
                                    getLocalChatKey(selectedStream.streamId),
                                    JSON.stringify(next)
                                  );
                                } catch {
                                  // ignore
                                }
                                return next;
                              });
                              return;
                            }
                            void deleteDoc(
                              doc(db, 'live_streams', selectedStream.streamId, 'messages', msg.messageId)
                            );
                          }}
                          className="opacity-0 group-hover:opacity-100 p-1 text-[#818C99] hover:text-[#E64646] cursor-pointer"
                          title="Удалить"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <form
              onSubmit={handleSendMessage}
              className="p-3 border-t border-[#E1E3E6] flex items-center gap-2"
            >
              <input
                type="text"
                value={chatText}
                onChange={e => setChatText(e.target.value)}
                maxLength={500}
                placeholder="Написать в чат эфира..."
                className="flex-1 px-3 py-2 rounded-full bg-[#F7F8FA] border border-[#E1E3E6] text-xs outline-none focus:border-[#0077FF]"
              />
              <button
                type="submit"
                disabled={!chatText.trim() || sending}
                className="p-2 rounded-full bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-45 text-white cursor-pointer shrink-0"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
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

        <button
          type="button"
          onClick={() => {
            setEditingStream(null);
            setShowCreateModal(true);
          }}
          className="px-4 py-2.5 rounded-xl bg-[#E64646] hover:bg-[#D33636] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Создать эфир</span>
        </button>
      </div>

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
            Нажмите «Создать эфир», выберите камеру, экран или OBS — и трансляция запустится без сложных настроек.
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
