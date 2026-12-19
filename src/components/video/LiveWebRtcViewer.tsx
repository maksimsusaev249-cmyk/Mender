import React, { useEffect, useRef, useState } from 'react';
import {
  deleteDoc,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { Loader2, AlertCircle, RefreshCw, Volume2, VolumeX, Maximize2 } from 'lucide-react';
import { db } from '../../firebase';
import { LiveStreamViewer } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { getLiveRtcConfig } from '../../utils/liveStream';

interface LiveWebRtcViewerProps {
  streamId: string;
  poster?: string;
}

export const LiveWebRtcViewer: React.FC<LiveWebRtcViewerProps> = ({ streamId, poster }) => {
  const { firebaseUser, profile } = useAuth();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [status, setStatus] = useState<'connecting' | 'live' | 'error'>('connecting');
  const [muted, setMuted] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid) return;

    let pc: RTCPeerConnection | null = null;
    let alive = true;
    const seenCands = new Set<string>();
    const viewerRef = doc(db, 'live_streams', streamId, 'viewers', uid);

    const start = async () => {
      setStatus('connecting');
      const rtcConfig = await getLiveRtcConfig();
      if (!alive) return;

      pc = new RTCPeerConnection(rtcConfig);
      pc.addTransceiver('video', { direction: 'recvonly' });
      pc.addTransceiver('audio', { direction: 'recvonly' });

      const offerCands: RTCIceCandidateInit[] = [];
      pc.onicecandidate = evt => {
        if (!evt.candidate) return;
        offerCands.push(evt.candidate.toJSON());
        setDoc(
          viewerRef,
          {
            streamId,
            viewerId: uid,
            displayName: (profile?.displayName || 'Зритель').slice(0, 80),
            avatarUrl: (profile?.avatarUrl || '').slice(0, 500),
            lastSeenMs: Date.now(),
            offerCandidates: JSON.stringify(offerCands.slice(0, 35)).slice(0, 12000),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ).catch(() => {});
      };

      pc.ontrack = evt => {
        const remoteStream = evt.streams?.[0];
        if (remoteStream && videoRef.current) {
          videoRef.current.srcObject = remoteStream;
          videoRef.current
            .play()
            .then(() => {
              if (alive) setStatus('live');
            })
            .catch(() => {
              if (!videoRef.current) return;
              videoRef.current.muted = true;
              setMuted(true);
              videoRef.current.play().catch(() => {});
              if (alive) setStatus('live');
            });
        }
      };

      pc.onconnectionstatechange = () => {
        if (!alive || !pc) return;
        if (pc.connectionState === 'connected') setStatus('live');
        else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          setStatus('error');
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      await setDoc(viewerRef, {
        streamId,
        viewerId: uid,
        displayName: (profile?.displayName || 'Зритель').slice(0, 80),
        avatarUrl: (profile?.avatarUrl || '').slice(0, 500),
        lastSeenMs: Date.now(),
        offerSdp: JSON.stringify(offer),
        offerCandidates: '[]',
        updatedAt: serverTimestamp(),
      });
    };

    void start().catch(() => {
      if (alive) setStatus('error');
    });

    const unsub = onSnapshot(viewerRef, async snap => {
      if (!snap.exists() || !pc) return;
      const data = snap.data() as LiveStreamViewer;
      if (data.answerSdp && !pc.remoteDescription) {
        try {
          const answer = JSON.parse(data.answerSdp) as RTCSessionDescriptionInit;
          await pc.setRemoteDescription(new RTCSessionDescription(answer));
        } catch {
          // ignore
        }
      }
      if (data.answerCandidates && pc.remoteDescription) {
        try {
          const list = JSON.parse(data.answerCandidates) as RTCIceCandidateInit[];
          for (const cand of list) {
            const key = `${cand.candidate}_${cand.sdpMLineIndex}`;
            if (!seenCands.has(key)) {
              seenCands.add(key);
              await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
            }
          }
        } catch {
          // ignore
        }
      }
    });

    const heartbeatTimer = window.setInterval(() => {
      if (!alive) return;
      updateDoc(viewerRef, {
        lastSeenMs: Date.now(),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }, 25_000);

    return () => {
      alive = false;
      window.clearInterval(heartbeatTimer);
      unsub();
      if (pc) pc.close();
      deleteDoc(viewerRef).catch(() => {});
    };
  }, [streamId, firebaseUser?.uid, profile?.displayName, profile?.avatarUrl, retryTick]);

  return (
    <div className="relative w-full aspect-video bg-black rounded-2xl overflow-hidden border border-[#1E293B]">
      <video
        ref={videoRef}
        poster={poster || undefined}
        autoPlay
        playsInline
        muted={muted}
        className="w-full h-full object-contain"
      />

      <div className="absolute top-3 left-3 flex items-center gap-2 pointer-events-none">
        {status === 'live' ? (
          <span className="px-2.5 py-1 rounded-full bg-[#E64646] text-white text-[11px] font-bold flex items-center gap-1.5 shadow-lg">
            <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
            В ЭФИРЕ (WebRTC)
          </span>
        ) : status === 'connecting' ? (
          <span className="px-2.5 py-1 rounded-full bg-black/70 text-white text-[11px] font-semibold flex items-center gap-1.5">
            <Loader2 className="w-3 h-3 animate-spin" />
            Подключение к ведущему...
          </span>
        ) : null}
      </div>

      {status === 'live' && (
        <div className="absolute top-3 right-3 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              const next = !muted;
              setMuted(next);
              if (videoRef.current) videoRef.current.muted = next;
            }}
            className="w-8 h-8 rounded-full bg-black/60 hover:bg-black/80 text-white flex items-center justify-center cursor-pointer"
            title={muted ? 'Включить звук' : 'Выключить звук'}
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => videoRef.current?.requestFullscreen?.().catch(() => {})}
            className="w-8 h-8 rounded-full bg-black/60 hover:bg-black/80 text-white flex items-center justify-center cursor-pointer"
            title="На весь экран"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
        </div>
      )}

      {status === 'error' && (
        <div className="absolute inset-0 bg-[#0B1120]/95 flex flex-col items-center justify-center p-6 text-center space-y-3">
          <AlertCircle className="w-8 h-8 text-amber-400" />
          <div className="text-sm font-bold text-white">Не удалось подключиться к эфиру</div>
          <p className="text-xs text-white/70 max-w-sm">
            Возможно, автор ещё не включил камеру/OBS или закрыл вкладку с трансляцией.
          </p>
          <button
            type="button"
            onClick={() => setRetryTick(t => t + 1)}
            className="px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Переподключиться</span>
          </button>
        </div>
      )}
    </div>
  );
};
