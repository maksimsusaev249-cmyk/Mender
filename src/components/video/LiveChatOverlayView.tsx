import React, { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup } from 'firebase/auth';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import { Crown, Shield, Star, Pin, Radio, EyeOff, Eye, LogIn } from 'lucide-react';
import { auth, db, googleProvider } from '../../firebase';
import { LiveStream, LiveStreamMessage } from '../../types';
import { getLiveChatChannelName } from '../../utils/liveStream';

interface LiveChatOverlayViewProps {
  streamId: string;
}

export const LiveChatOverlayView: React.FC<LiveChatOverlayViewProps> = ({ streamId }) => {
  const initialParams =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const initialBg = (initialParams?.get('bg') as 'transparent' | 'dark' | 'light') || 'transparent';
  const initialFont = Number(initialParams?.get('font')) || 14;

  const [bgMode, setBgMode] = useState<'transparent' | 'dark' | 'light'>(
    initialBg === 'dark' || initialBg === 'light' ? initialBg : 'transparent'
  );
  const [fontSize, setFontSize] = useState<number>(
    Number.isFinite(initialFont) && initialFont >= 11 && initialFont <= 22 ? initialFont : 14
  );
  const [showToolbar, setShowToolbar] = useState(true);
  const [authUid, setAuthUid] = useState<string | null>(() => auth.currentUser?.uid || null);
  const [authReady, setAuthReady] = useState(false);
  const [stream, setStream] = useState<LiveStream | null>(null);
  const [messages, setMessages] = useState<LiveStreamMessage[]>([]);
  const [signingIn, setSigningIn] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const prevHtmlBg = document.documentElement.style.background;
    const prevBodyBg = document.body.style.background;
    if (bgMode === 'transparent') {
      document.documentElement.style.background = 'transparent';
      document.body.style.background = 'transparent';
    } else if (bgMode === 'dark') {
      document.documentElement.style.background = '#0B1120';
      document.body.style.background = '#0B1120';
    } else {
      document.documentElement.style.background = '#F7F8FA';
      document.body.style.background = '#F7F8FA';
    }
    return () => {
      document.documentElement.style.background = prevHtmlBg;
      document.body.style.background = prevBodyBg;
    };
  }, [bgMode]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, user => {
      setAuthUid(user?.uid || null);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  // Load & subscribe local / BroadcastChannel updates (works in local mode & same-browser tabs)
  useEffect(() => {
    const loadFromStorage = () => {
      try {
        const sRaw = localStorage.getItem(`mender_live_stream_snapshot_${streamId}`);
        if (sRaw) setStream(JSON.parse(sRaw) as LiveStream);
        const mRaw = localStorage.getItem(`mender_local_live_chat_v1_${streamId}`);
        if (mRaw) {
          const parsed = JSON.parse(mRaw);
          if (Array.isArray(parsed)) setMessages(parsed as LiveStreamMessage[]);
        }
      } catch {
        // ignore storage errors
      }
    };
    loadFromStorage();

    const onStorage = (e: StorageEvent) => {
      if (
        e.key === `mender_local_live_chat_v1_${streamId}` ||
        e.key === `mender_live_stream_snapshot_${streamId}`
      ) {
        loadFromStorage();
      }
    };
    window.addEventListener('storage', onStorage);

    let bc: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        bc = new BroadcastChannel(getLiveChatChannelName(streamId));
        bc.onmessage = evt => {
          const data = evt.data as { stream?: LiveStream; messages?: LiveStreamMessage[] };
          if (data?.stream) setStream(data.stream);
          if (Array.isArray(data?.messages)) setMessages(data.messages);
        };
      }
    } catch {
      // ignore BroadcastChannel errors
    }

    return () => {
      window.removeEventListener('storage', onStorage);
      bc?.close();
    };
  }, [streamId]);

  // Real-time Firestore listener when signed in
  useEffect(() => {
    if (!authUid) return;
    const unsubStream = onSnapshot(
      doc(db, 'live_streams', streamId),
      snap => {
        if (snap.exists()) setStream(snap.data() as LiveStream);
      },
      () => {}
    );
    const unsubMsgs = onSnapshot(
      query(collection(db, 'live_streams', streamId, 'messages'), where('streamId', '==', streamId)),
      snap => {
        const list = snap.docs
          .map(d => d.data() as LiveStreamMessage)
          .sort((a, b) => (a.createdAt?.seconds || 0) - (b.createdAt?.seconds || 0));
        setMessages(list);
      },
      () => {}
    );
    return () => {
      unsubStream();
      unsubMsgs();
    };
  }, [authUid, streamId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleSignInForObs = async () => {
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch {
      // ignore popup cancel
    } finally {
      setSigningIn(false);
    }
  };

  const isLight = bgMode === 'light';
  const modIds = stream?.moderatorIds || [];
  const vipIds = stream?.vipUserIds || [];

  return (
    <div
      className={`min-h-[100dvh] h-[100dvh] w-full flex flex-col overflow-hidden p-2.5 sm:p-3 ${
        bgMode === 'transparent'
          ? 'bg-transparent text-white'
          : bgMode === 'dark'
          ? 'bg-[#0B1120] text-white'
          : 'bg-[#F7F8FA] text-[#19191A]'
      }`}
    >
      {/* Compact OBS overlay toolbar (can be hidden for clean capture) */}
      <div className="flex items-center justify-between gap-2 pb-2 shrink-0">
        {showToolbar ? (
          <div
            className={`w-full px-2.5 py-1.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-[11px] ${
              isLight
                ? 'bg-white border-[#E1E3E6] text-[#19191A]'
                : 'bg-black/65 backdrop-blur-md border-white/15 text-white'
            }`}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <Radio className="w-3.5 h-3.5 text-[#E64646] shrink-0" />
              <span className="font-bold truncate max-w-[160px]">
                {stream?.title || 'Чат эфира Mender'}
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {(['transparent', 'dark', 'light'] as const).map(mode => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setBgMode(mode)}
                  className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer ${
                    bgMode === mode
                      ? 'bg-[#0077FF] text-white'
                      : isLight
                      ? 'bg-[#F0F2F5] text-[#656565]'
                      : 'bg-white/10 text-white/80'
                  }`}
                >
                  {mode === 'transparent' ? 'Прозр.' : mode === 'dark' ? 'Тёмн.' : 'Светл.'}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setFontSize(s => (s >= 18 ? 12 : s + 2))}
                className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer ${
                  isLight ? 'bg-[#F0F2F5] text-[#19191A]' : 'bg-white/10 text-white'
                }`}
                title="Размер шрифта"
              >
                {fontSize}px
              </button>
              <button
                type="button"
                onClick={() => setShowToolbar(false)}
                className="p-1 rounded hover:bg-white/15 cursor-pointer"
                title="Скрыть панель (для OBS)"
              >
                <EyeOff className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setShowToolbar(true)}
            className="ml-auto p-1.5 rounded-lg bg-black/35 hover:bg-black/65 text-white/70 hover:text-white opacity-40 hover:opacity-100 transition-opacity cursor-pointer"
            title="Показать настройки виджета"
          >
            <Eye className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Pinned message in overlay */}
      {stream?.pinnedMessageText && (
        <div
          className={`mb-2 px-3 py-2 rounded-xl border flex items-start gap-1.5 shrink-0 ${
            isLight
              ? 'bg-[#0077FF]/10 border-[#0077FF]/25 text-[#19191A]'
              : 'bg-[#0077FF]/30 backdrop-blur-md border-[#3B9BFF]/40 text-white'
          }`}
          style={{ fontSize: `${Math.max(11, fontSize - 2)}px` }}
        >
          <Pin className="w-3.5 h-3.5 text-[#3B9BFF] shrink-0 mt-0.5" />
          <div className="min-w-0 leading-snug">
            <span className="font-bold">{stream.pinnedMessageAuthor}: </span>
            <span>{stream.pinnedMessageText}</span>
          </div>
        </div>
      )}

      {/* Auth hint when opened standalone in OBS without session & no local messages */}
      {authReady && !authUid && messages.length === 0 && (
        <div className="p-3 mb-2 rounded-xl bg-black/75 border border-white/15 text-white text-xs space-y-2 shrink-0">
          <div className="font-semibold">Подключите аккаунт для облачного чата в OBS</div>
          <p className="text-[11px] text-white/75 leading-relaxed">
            Если вы открыли эту ссылку в OBS Browser Source впервые, нажмите «Взаимодействовать» в OBS и войдите в аккаунт один раз.
          </p>
          <button
            type="button"
            disabled={signingIn}
            onClick={() => void handleSignInForObs()}
            className="px-3 py-1.5 rounded-lg bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>{signingIn ? 'Вход...' : 'Войти через Google'}</span>
          </button>
        </div>
      )}

      {/* Messages feed */}
      <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-1 flex flex-col justify-end">
        {messages.length === 0 ? (
          <div
            className={`px-3 py-2 rounded-xl text-xs ${
              isLight ? 'bg-white/80 text-[#818C99]' : 'bg-black/45 text-white/70'
            }`}
          >
            Ожидание сообщений в чате эфира...
          </div>
        ) : (
          messages.slice(-50).map(msg => {
            const isAuthor = stream?.authorId === msg.authorId;
            const isMod = modIds.includes(msg.authorId);
            const isVip = vipIds.includes(msg.authorId);
            return (
              <div
                key={msg.messageId}
                className={`px-3 py-1.5 rounded-xl border leading-snug break-words animate-fadeIn ${
                  isLight
                    ? isVip
                      ? 'bg-amber-50 border-amber-300 text-[#19191A]'
                      : 'bg-white/95 border-[#E1E3E6] text-[#19191A] shadow-xs'
                    : isVip
                    ? 'bg-black/65 backdrop-blur-md border-amber-400/50 text-white'
                    : 'bg-black/58 backdrop-blur-md border-white/10 text-white'
                }`}
                style={{ fontSize: `${fontSize}px` }}
              >
                <span className="inline-flex items-center gap-1 mr-1.5 align-middle">
                  {isAuthor && (
                    <span className="px-1.5 py-0.5 rounded bg-[#0077FF] text-white text-[10px] font-bold inline-flex items-center gap-0.5">
                      <Crown className="w-2.5 h-2.5" />
                      Владелец
                    </span>
                  )}
                  {!isAuthor && isMod && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500 text-white text-[10px] font-bold inline-flex items-center gap-0.5">
                      <Shield className="w-2.5 h-2.5" />
                      Мод
                    </span>
                  )}
                  {!isAuthor && isVip && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500 text-white text-[10px] font-bold inline-flex items-center gap-0.5">
                      <Star className="w-2.5 h-2.5 fill-current" />
                      VIP
                    </span>
                  )}
                </span>
                <span
                  className={`font-bold mr-1.5 ${
                    isAuthor
                      ? isLight
                        ? 'text-[#0077FF]'
                        : 'text-[#60A5FA]'
                      : isMod
                      ? isLight
                        ? 'text-emerald-600'
                        : 'text-emerald-400'
                      : isVip
                      ? isLight
                        ? 'text-amber-600'
                        : 'text-amber-300'
                      : isLight
                      ? 'text-[#2A5885]'
                      : 'text-sky-300'
                  }`}
                >
                  {msg.authorName}:
                </span>
                <span>{msg.content}</span>
                {msg.editedAtMs && (
                  <span className="ml-1.5 text-[10px] opacity-60">(ред.)</span>
                )}
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>
    </div>
  );
};
