import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Camera,
  Mic,
  MicOff,
  Monitor,
  Video,
  VideoOff,
  Radio,
  Square,
  RefreshCw,
  AlertCircle,
  Users,
  SwitchCamera,
} from 'lucide-react';
import { auth, db } from '../../firebase';
import { LiveStreamViewer } from '../../types';
import { getLiveRtcConfig, isViewerActive } from '../../utils/liveStream';

interface LiveWebRtcBroadcasterProps {
  streamId: string;
  isLive: boolean;
  onStartLive: () => Promise<void>;
  onEndLive: () => Promise<void>;
}

export const LiveWebRtcBroadcaster: React.FC<LiveWebRtcBroadcasterProps> = ({
  streamId,
  isLive,
  onStartLive,
  onEndLive,
}) => {
  const previewRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const answeredOffersRef = useRef<Map<string, string>>(new Map());
  const addedCandidatesRef = useRef<Map<string, Set<string>>>(new Map());

  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedVideoId, setSelectedVideoId] = useState('');
  const [selectedAudioId, setSelectedAudioId] = useState('');
  const [sourceMode, setSourceMode] = useState<'camera' | 'screen'>('camera');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [videoMuted, setVideoMuted] = useState(false);
  const [audioMuted, setAudioMuted] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [connectedPeersCount, setConnectedPeersCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const canShareScreen =
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getDisplayMedia === 'function';

  const loadDevices = useCallback(async () => {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const cams = devices.filter(d => d.kind === 'videoinput');
      const mics = devices.filter(d => d.kind === 'audioinput');
      setVideoDevices(cams);
      setAudioDevices(mics);
      const obsCam = cams.find(d => /obs/i.test(d.label));
      if (!selectedVideoId && cams.length > 0) {
        setSelectedVideoId((obsCam || cams[0]).deviceId);
      }
      if (!selectedAudioId && mics.length > 0) {
        setSelectedAudioId(mics[0].deviceId);
      }
    } catch {
      // permissions might not be granted yet
    }
  }, [selectedVideoId, selectedAudioId]);

  const stopLocalMedia = useCallback(() => {
    localStreamRef.current?.getTracks().forEach(t => t.stop());
    localStreamRef.current = null;
    if (previewRef.current) previewRef.current.srcObject = null;
    setIsCapturing(false);
  }, []);

  const closeAllPeers = useCallback(() => {
    peersRef.current.forEach(pc => {
      try {
        pc.close();
      } catch {
        // ignore
      }
    });
    peersRef.current.clear();
    answeredOffersRef.current.clear();
    addedCandidatesRef.current.clear();
    setConnectedPeersCount(0);
  }, []);

  const startCapture = useCallback(
    async (
      mode: 'camera' | 'screen',
      vidId?: string,
      audId?: string,
      preferredFacing: 'user' | 'environment' = facingMode
    ) => {
      setCaptureError(null);
      stopLocalMedia();
      try {
        let stream: MediaStream;
        if (mode === 'screen') {
          stream = await navigator.mediaDevices.getDisplayMedia({
            video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
            audio: true,
          });
        } else {
          stream = await navigator.mediaDevices.getUserMedia({
            video: vidId ? { deviceId: { exact: vidId } } : { facingMode: preferredFacing },
            audio: audId ? { deviceId: { exact: audId } } : true,
          });
        }
        localStreamRef.current = stream;
        if (previewRef.current) {
          previewRef.current.srcObject = stream;
          previewRef.current.play().catch(() => {});
        }
        setIsCapturing(true);
        setVideoMuted(false);
        setAudioMuted(false);

        // Replace tracks on any existing viewer peer connections
        peersRef.current.forEach(pc => {
          const senders = pc.getSenders();
          stream.getTracks().forEach(track => {
            const match = senders.find(s => s.track?.kind === track.kind);
            if (match) {
              match.replaceTrack(track).catch(() => {});
            } else {
              pc.addTrack(track, stream);
            }
          });
        });

        await loadDevices();
      } catch (err: any) {
        setCaptureError(
          err?.message ||
            'Не удалось получить доступ к камере, OBS Virtual Camera или экрану. Проверьте разрешения браузера.'
        );
      }
    },
    [stopLocalMedia, loadDevices, facingMode]
  );

  useEffect(() => {
    void loadDevices();
    return () => {
      closeAllPeers();
      stopLocalMedia();
    };
  }, [loadDevices, closeAllPeers, stopLocalMedia]);

  // Real WebRTC Signaling: answer viewer offers via Firestore
  useEffect(() => {
    if (!isLive || !auth.currentUser) {
      closeAllPeers();
      return;
    }

    const q = query(
      collection(db, 'live_streams', streamId, 'viewers'),
      where('streamId', '==', streamId)
    );
    const unsub = onSnapshot(
      q,
      async snap => {
      const stream = localStreamRef.current;
      const activeIds = new Set<string>();

      for (const docSnap of snap.docs) {
        const viewer = docSnap.data() as LiveStreamViewer;
        if (!isViewerActive(viewer.lastSeenMs)) continue;
        activeIds.add(viewer.viewerId);

        if (!viewer.offerSdp || !stream) continue;
        const prevOffer = answeredOffersRef.current.get(viewer.viewerId);

        if (prevOffer !== viewer.offerSdp) {
          answeredOffersRef.current.set(viewer.viewerId, viewer.offerSdp);
          const oldPc = peersRef.current.get(viewer.viewerId);
          if (oldPc) oldPc.close();

          const rtcConfig = await getLiveRtcConfig();
          const pc = new RTCPeerConnection(rtcConfig);
          peersRef.current.set(viewer.viewerId, pc);
          addedCandidatesRef.current.set(viewer.viewerId, new Set());

          const answerCands: RTCIceCandidateInit[] = [];
          pc.onicecandidate = evt => {
            if (!evt.candidate) return;
            answerCands.push(evt.candidate.toJSON());
            const serialized = JSON.stringify(answerCands.slice(0, 35)).slice(0, 12000);
            updateDoc(doc(db, 'live_streams', streamId, 'viewers', viewer.viewerId), {
              answerCandidates: serialized,
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          };

          pc.onconnectionstatechange = () => {
            let count = 0;
            peersRef.current.forEach(p => {
              if (p.connectionState === 'connected') count += 1;
            });
            setConnectedPeersCount(count);
          };

          stream.getTracks().forEach(track => pc.addTrack(track, stream));

          try {
            const offerDesc = JSON.parse(viewer.offerSdp) as RTCSessionDescriptionInit;
            await pc.setRemoteDescription(new RTCSessionDescription(offerDesc));
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await updateDoc(doc(db, 'live_streams', streamId, 'viewers', viewer.viewerId), {
              answerSdp: JSON.stringify(answer),
              updatedAt: serverTimestamp(),
            });
          } catch {
            // ignore broken viewer offer
          }
        }

        // Apply incoming viewer ICE candidates
        if (viewer.offerCandidates) {
          const pc = peersRef.current.get(viewer.viewerId);
          const seen = addedCandidatesRef.current.get(viewer.viewerId) || new Set<string>();
          if (pc && pc.remoteDescription) {
            try {
              const list = JSON.parse(viewer.offerCandidates) as RTCIceCandidateInit[];
              for (const cand of list) {
                const key = `${cand.candidate}_${cand.sdpMLineIndex}`;
                if (!seen.has(key)) {
                  seen.add(key);
                  await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
                }
              }
              addedCandidatesRef.current.set(viewer.viewerId, seen);
            } catch {
              // ignore malformed JSON
            }
          }
        }
      }

      // Close disconnected peers
      peersRef.current.forEach((pc, vId) => {
        if (!activeIds.has(vId)) {
          pc.close();
          peersRef.current.delete(vId);
          answeredOffersRef.current.delete(vId);
          addedCandidatesRef.current.delete(vId);
        }
      });

      let count = 0;
      peersRef.current.forEach(p => {
        if (p.connectionState === 'connected') count += 1;
      });
      setConnectedPeersCount(count);
    }, () => {});

    return () => unsub();
  }, [isLive, streamId, closeAllPeers]);

  const handleToggleVideo = () => {
    const next = !videoMuted;
    localStreamRef.current?.getVideoTracks().forEach(t => {
      t.enabled = !next;
    });
    setVideoMuted(next);
  };

  const handleToggleAudio = () => {
    const next = !audioMuted;
    localStreamRef.current?.getAudioTracks().forEach(t => {
      t.enabled = !next;
    });
    setAudioMuted(next);
  };

  const handleGoLive = async () => {
    setBusy(true);
    try {
      if (!isCapturing) {
        await startCapture(sourceMode, selectedVideoId, selectedAudioId);
      }
      if (!localStreamRef.current) return;
      await onStartLive();
    } finally {
      setBusy(false);
    }
  };

  const handleStopLive = async () => {
    setBusy(true);
    try {
      closeAllPeers();
      await onEndLive();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* Live Preview Stage */}
      <div className="relative w-full aspect-video bg-[#0B1120] rounded-2xl overflow-hidden border border-[#1E293B]">
        <video
          ref={previewRef}
          autoPlay
          playsInline
          muted
          className={`w-full h-full object-contain ${!isCapturing ? 'opacity-0' : 'opacity-100'}`}
        />
        {!isCapturing && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-4 sm:p-6 text-center space-y-1.5 text-white/75">
            <Camera className="w-9 h-9 sm:w-10 sm:h-10 text-[#3B9BFF]" />
            <div className="text-xs sm:text-sm font-bold text-white">Камера / OBS не включена</div>
            <p className="text-[11px] sm:text-xs max-w-md leading-relaxed">
              Нажмите <strong>«Начать эфир»</strong> — камера включится автоматически (или выберите OBS Virtual Camera в списке ниже).
            </p>
          </div>
        )}

        <div className="absolute top-3 left-3 flex items-center gap-2">
          {isLive ? (
            <span className="px-2.5 py-1 rounded-full bg-[#E64646] text-white text-[11px] font-bold flex items-center gap-1.5 shadow-lg">
              <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
              В ЭФИРЕ (WebRTC)
            </span>
          ) : (
            <span className="px-2.5 py-1 rounded-full bg-black/65 text-white/90 text-[11px] font-semibold">
              Предпросмотр (не в эфире)
            </span>
          )}
          {isLive && (
            <span className="px-2.5 py-1 rounded-full bg-black/65 text-white text-[11px] font-semibold inline-flex items-center gap-1 tabular-nums">
              <Users className="w-3 h-3 text-[#3B9BFF]" />
              {connectedPeersCount} P2P
            </span>
          )}
        </div>
      </div>

      {captureError && (
        <div className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-500 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{captureError}</span>
        </div>
      )}

      {/* Controls */}
      <div className="bg-white border border-[#E1E3E6] rounded-2xl p-3.5 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <label className="text-[11px] font-semibold text-[#626D7A] block mb-1">
              Видеоисточник (OBS Virtual Camera / Камера)
            </label>
            <select
              value={selectedVideoId}
              onChange={e => {
                setSelectedVideoId(e.target.value);
                if (isCapturing && sourceMode === 'camera') {
                  void startCapture('camera', e.target.value, selectedAudioId);
                }
              }}
              className="w-full px-3 py-2 rounded-xl border border-[#E1E3E6] bg-[#F7F8FA] text-xs outline-none focus:border-[#0077FF]"
            >
              {videoDevices.length === 0 ? (
                <option value="">Камеры не найдены (выдайте доступ)</option>
              ) : (
                videoDevices.map((d, idx) => (
                  <option key={d.deviceId || idx} value={d.deviceId}>
                    {d.label || `Камера ${idx + 1}`}
                  </option>
                ))
              )}
            </select>
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[#626D7A] block mb-1">Микрофон</label>
            <select
              value={selectedAudioId}
              onChange={e => {
                setSelectedAudioId(e.target.value);
                if (isCapturing && sourceMode === 'camera') {
                  void startCapture('camera', selectedVideoId, e.target.value);
                }
              }}
              className="w-full px-3 py-2 rounded-xl border border-[#E1E3E6] bg-[#F7F8FA] text-xs outline-none focus:border-[#0077FF]"
            >
              {audioDevices.length === 0 ? (
                <option value="">Микрофоны не найдены</option>
              ) : (
                audioDevices.map((d, idx) => (
                  <option key={d.deviceId || idx} value={d.deviceId}>
                    {d.label || `Микрофон ${idx + 1}`}
                  </option>
                ))
              )}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSourceMode('camera');
              void startCapture('camera', selectedVideoId, selectedAudioId);
            }}
            className="px-3 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E5E7EB] text-xs font-semibold text-[#19191A] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5 text-[#0077FF]" />
            <span>{isCapturing && sourceMode === 'camera' ? 'Перезапустить' : 'Включить камеру'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const nextFacing = facingMode === 'user' ? 'environment' : 'user';
              setFacingMode(nextFacing);
              setSourceMode('camera');
              if (videoDevices.length >= 2) {
                const curIdx = videoDevices.findIndex(d => d.deviceId === selectedVideoId);
                const nextCam = videoDevices[(curIdx + 1) % videoDevices.length];
                if (nextCam) {
                  setSelectedVideoId(nextCam.deviceId);
                  void startCapture('camera', nextCam.deviceId, selectedAudioId, nextFacing);
                  return;
                }
              }
              void startCapture('camera', '', selectedAudioId, nextFacing);
            }}
            className="px-3 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E5E7EB] text-xs font-semibold text-[#19191A] inline-flex items-center gap-1.5 cursor-pointer"
            title="Переключить камеру"
          >
            <SwitchCamera className="w-3.5 h-3.5 text-[#0077FF]" />
            <span className="sm:hidden">Камера</span>
          </button>

          {canShareScreen && (
            <button
              type="button"
              onClick={() => {
                setSourceMode('screen');
                void startCapture('screen');
              }}
              className="hidden sm:inline-flex px-3 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E5E7EB] text-xs font-semibold text-[#19191A] items-center gap-1.5 cursor-pointer"
            >
              <Monitor className="w-3.5 h-3.5 text-[#0077FF]" />
              <span>Захват экрана</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void loadDevices()}
            className="p-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E5E7EB] text-[#656565] cursor-pointer"
            title="Обновить список устройств"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>

          {isCapturing && (
            <>
              <button
                type="button"
                onClick={handleToggleVideo}
                className={`p-2 rounded-xl cursor-pointer ${
                  videoMuted ? 'bg-[#FFEAEA] text-[#E64646]' : 'bg-[#F0F2F5] text-[#19191A]'
                }`}
                title={videoMuted ? 'Включить видео' : 'Выключить видео'}
              >
                {videoMuted ? <VideoOff className="w-4 h-4" /> : <Video className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={handleToggleAudio}
                className={`p-2 rounded-xl cursor-pointer ${
                  audioMuted ? 'bg-[#FFEAEA] text-[#E64646]' : 'bg-[#F0F2F5] text-[#19191A]'
                }`}
                title={audioMuted ? 'Включить микрофон' : 'Выключить микрофон'}
              >
                {audioMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>
            </>
          )}

          <div className="w-full sm:w-auto sm:ml-auto pt-1 sm:pt-0">
            {isLive ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleStopLive()}
                className="w-full sm:w-auto px-4 py-2.5 sm:py-2 rounded-xl bg-[#E64646] hover:bg-[#D33636] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>Завершить эфир</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleGoLive()}
                className="w-full sm:w-auto px-4 py-2.5 sm:py-2 rounded-xl bg-[#E64646] hover:bg-[#D33636] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Radio className="w-3.5 h-3.5" />
                <span>Начать эфир</span>
              </button>
            )}
          </div>
        </div>
        <p className="text-[11px] text-[#818C99] leading-relaxed">
          Реальная прямая трансляция через WebRTC (STUN/TURN). Оптимально для небольших эфиров (до ~10–15 зрителей). Для большой аудитории создайте эфир в режиме <strong>OBS → RTMP / HLS (.m3u8)</strong>.
        </p>
      </div>
    </div>
  );
};
