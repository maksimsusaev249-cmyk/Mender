import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useChat } from '../../context/ChatContext';
import { useAuth } from '../../context/AuthContext';
import { ScreenShareOptions } from '../../types';
import { Toggle } from '../common/Toggle';
import {
  finalizeRecording,
  RecordingMediaKind,
  upsertRecording,
} from '../../utils/recordingsVault';
import {
  stopIncomingCallRingtone,
  unlockCallAudioPlayback,
} from '../../utils/soundEffects';
import { formatFirestoreErrorForUser } from '../../firebase';
import {
  Phone,
  PhoneOff,
  Mic,
  MicOff,
  Video,
  VideoOff,
  Monitor,
  MonitorOff,
  PhoneIncoming,
  ChevronLeft,
  X,
  RefreshCw,
  Volume2,
  VolumeX,
  Users,
  Maximize2,
  Minimize2,
  LayoutGrid,
  PictureInPicture2,
  Camera,
  Sparkles,
  AppWindow,
  Globe,
  Check,
  ArrowLeftRight,
  MoreHorizontal,
  Disc,
  Square,
  MessageSquare,
  MessageSquareOff,
  Send,
  Lock,
  FolderLock,
  GripVertical,
} from 'lucide-react';

const useOffsetDrag = (resetKey?: string | null) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const movedRef = useRef(false);
  const offsetRef = useRef(offset);
  offsetRef.current = offset;

  useEffect(() => {
    setOffset({ x: 0, y: 0 });
  }, [resetKey]);

  useEffect(() => {
    if (offset.x === 0 && offset.y === 0) return;
    const clampOnResize = () => {
      const el = cardRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cur = offsetRef.current;
      const baseLeft = rect.left - cur.x;
      const baseTop = rect.top - cur.y;
      const minX = 8 - baseLeft;
      const maxX = Math.max(minX, window.innerWidth - rect.width - 8 - baseLeft);
      const minY = 8 - baseTop;
      const maxY = Math.max(minY, window.innerHeight - rect.height - 8 - baseTop);
      const nextX = Math.min(maxX, Math.max(minX, cur.x));
      const nextY = Math.min(maxY, Math.max(minY, cur.y));
      if (nextX !== cur.x || nextY !== cur.y) {
        setOffset({ x: nextX, y: nextY });
      }
    };
    window.addEventListener('resize', clampOnResize);
    return () => window.removeEventListener('resize', clampOnResize);
  }, [offset.x, offset.y]);

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('[data-no-drag="true"]')) return;
    const el = cardRef.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    const startOffset = offsetRef.current;
    const baseLeft = rect.left - startOffset.x;
    const baseTop = rect.top - startOffset.y;
    const startPointerX = e.clientX;
    const startPointerY = e.clientY;
    movedRef.current = false;

    const onPointerMove = (moveEv: PointerEvent) => {
      const dx = moveEv.clientX - startPointerX;
      const dy = moveEv.clientY - startPointerY;
      if (!movedRef.current && Math.hypot(dx, dy) >= 5) {
        movedRef.current = true;
        setIsDragging(true);
      }
      if (movedRef.current) {
        const minX = 8 - baseLeft;
        const maxX = Math.max(minX, window.innerWidth - rect.width - 8 - baseLeft);
        const minY = 8 - baseTop;
        const maxY = Math.max(minY, window.innerHeight - rect.height - 8 - baseTop);
        setOffset({
          x: Math.min(maxX, Math.max(minX, startOffset.x + dx)),
          y: Math.min(maxY, Math.max(minY, startOffset.y + dy)),
        });
      }
    };

    const stopDrag = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', stopDrag);
      window.removeEventListener('pointercancel', stopDrag);
      setIsDragging(false);
      if (movedRef.current) {
        window.setTimeout(() => {
          movedRef.current = false;
        }, 80);
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', stopDrag);
    window.addEventListener('pointercancel', stopDrag);
  }, []);

  return { cardRef, offset, isDragging, movedRef, onPointerDown };
};

export const CallModal: React.FC = () => {
  const {
    activeCall,
    incomingCall,
    localStream,
    localCameraStream,
    localScreenStream,
    remoteStream,
    isAudioMuted,
    isVideoMuted,
    isScreenSharing,
    isSpeakerOn,
    cameraFacingMode,
    availableCameras,
    selectedCameraId,
    availableMics,
    selectedMicId,
    callMicError,
    callScreenShareError,
    clearCallScreenShareError,
    callConnectionState,
    isCallMinimized,
    setIsCallMinimized,
    groupCallParticipants,
    usersDirectory,
    acceptIncomingCall,
    declineOrEndCall,
    toggleMuteAudio,
    toggleMuteVideo,
    startScreenShare,
    stopScreenShare,
    switchCamera,
    refreshAvailableCameras,
    switchMicrophone,
    refreshAvailableMics,
    retryMicrophoneAccess,
    reconnectCall,
    toggleSpeakerphone,
    activeCallChat,
    activeCallChatMessages,
    sendCallChatMessage,
    setChatCallChatEnabled,
  } = useChat();
  const { profile } = useAuth();

  const [durationSeconds, setDurationSeconds] = useState(0);
  const [layoutMode, setLayoutMode] = useState<'pip' | 'grid'>('pip');
  const [isSwappedStage, setIsSwappedStage] = useState(false);
  const [fitContain, setFitContain] = useState(false);
  const [showScreenShareModal, setShowScreenShareModal] = useState(false);
  const [showCallMenu, setShowCallMenu] = useState(false);
  const [showCallChat, setShowCallChat] = useState(false);
  const [callChatText, setCallChatText] = useState('');
  const [isSendingCallChat, setIsSendingCallChat] = useState(false);
  const [callChatError, setCallChatError] = useState<string | null>(null);
  const [unreadCallChatCount, setUnreadCallChatCount] = useState(0);
  const callChatScrollRef = useRef<HTMLDivElement | null>(null);
  const prevCallChatLenRef = useRef(0);
  const [isRecordingCall, setIsRecordingCall] = useState(false);
  const [callRecordSeconds, setCallRecordSeconds] = useState(0);
  const [callRecordNotice, setCallRecordNotice] = useState<string | null>(null);
  const [isAudioAutoplayBlocked, setIsAudioAutoplayBlocked] = useState(false);
  const [acceptCallError, setAcceptCallError] = useState<string | null>(null);
  const callMenuRef = useRef<HTMLDivElement | null>(null);
  const callRecorderRef = useRef<MediaRecorder | null>(null);
  const callRecordChunksRef = useRef<BlobPart[]>([]);
  const callRecordTimerRef = useRef<number | null>(null);
  const callRecordAudioCtxRef = useRef<AudioContext | null>(null);
  const callRecordDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const connectedAudioTrackIdsRef = useRef<Set<string>>(new Set());
  const callRecordMimeRef = useRef<string>('audio/webm');
  const callRecordIdRef = useRef<string | null>(null);
  const callRecordSecondsRef = useRef<number>(0);
  const callRecordLastCheckpointRef = useRef<number>(0);
  const callRecordTitleRef = useRef<string>('Запись звонка');
  const callRecordPeerRef = useRef<string>('');
  const callRecordKindRef = useRef<RecordingMediaKind>('audio');
  const callRecordCreatedAtRef = useRef<number>(0);
  const [screenOptions, setScreenOptions] = useState<ScreenShareOptions>({
    surface: 'monitor',
    resolution: '1080p',
    fps: 30,
    includeSystemAudio: true,
  });

  const mainVideoRef = useRef<HTMLVideoElement | null>(null);
  const pipVideoRef = useRef<HTMLVideoElement | null>(null);
  const gridRemoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const gridLocalVideoRef = useRef<HTMLVideoElement | null>(null);
  const miniCamPreviewRef = useRef<HTMLVideoElement | null>(null);
  const minimizedVideoRef = useRef<HTMLVideoElement | null>(null);
  const minimizedLocalPipRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);

  const miniCallCardRef = useRef<HTMLDivElement | null>(null);
  const [miniCallPos, setMiniCallPos] = useState<{ left: number; top: number } | null>(null);
  const [isDraggingMiniCall, setIsDraggingMiniCall] = useState(false);
  const miniDragMovedRef = useRef(false);

  const incomingDrag = useOffsetDrag(incomingCall?.callId);
  const pipDrag = useOffsetDrag(activeCall?.callId);
  const miniCamDrag = useOffsetDrag(activeCall?.callId);
  const screenBannerDrag = useOffsetDrag(activeCall?.callId);
  const callChatDrag = useOffsetDrag(activeCall?.callId);

  const isCaller = Boolean(activeCall && profile && activeCall.callerId === profile.uid);
  const isDirectChat = activeCallChat?.type === 'direct';
  const isOwnerOrAdmin = Boolean(
    profile &&
      activeCallChat &&
      (activeCallChat.ownerId === profile.uid ||
        activeCallChat.myRole === 'owner' ||
        activeCallChat.myRole === 'admin')
  );
  const canManageCallChat = isDirectChat || isOwnerOrAdmin;
  const isCallChatEnabled = activeCallChat?.callChatEnabled !== false;

  // Determine whether remote participant currently has active camera or screen share
  const remoteScreenSharing = Boolean(
    activeCall &&
      (isCaller
        ? activeCall.calleeScreenSharing
        : activeCall.callerScreenSharing ?? activeCall.isScreenSharing)
  );

  const remoteVideoFlag = Boolean(
    activeCall &&
      (isCaller
        ? activeCall.calleeVideoEnabled || activeCall.calleeScreenSharing
        : (activeCall.callerVideoEnabled ?? activeCall.type === 'video') ||
          activeCall.callerScreenSharing ||
          activeCall.isScreenSharing)
  );

  const remoteAudioMuted = Boolean(
    activeCall &&
      (isCaller ? activeCall.calleeAudioMuted : activeCall.callerAudioMuted)
  );

  const hasExplicitRemoteVideoFlag = Boolean(
    activeCall &&
      (isCaller
        ? typeof activeCall.calleeVideoEnabled === 'boolean'
        : typeof activeCall.callerVideoEnabled === 'boolean')
  );

  const liveRemoteVideoTracks =
    remoteStream?.getVideoTracks().filter(t => t.readyState === 'live' && !t.muted) || [];

  const hasRemoteVideo = Boolean(
    remoteStream &&
      remoteStream.getVideoTracks().length > 0 &&
      (remoteVideoFlag ||
        remoteScreenSharing ||
        (!hasExplicitRemoteVideoFlag && liveRemoteVideoTracks.length > 0))
  );

  const activeLocalVisualStream = isScreenSharing
    ? localScreenStream || localStream
    : localCameraStream || localStream;

  const hasLocalVideo = Boolean(
    activeLocalVisualStream &&
      (!isVideoMuted || isScreenSharing) &&
      activeLocalVisualStream.getVideoTracks().some(t => t.readyState === 'live')
  );

  const hasSimultaneousCamDuringScreenShare = Boolean(
    isScreenSharing &&
      !isVideoMuted &&
      localCameraStream &&
      localCameraStream.getVideoTracks().some(t => t.readyState === 'live')
  );

  // Start call duration timer ONLY when the call is actually connected
  useEffect(() => {
    if (!activeCall || activeCall.status !== 'connected') {
      setDurationSeconds(0);
      return;
    }

    const timer = setInterval(() => {
      setDurationSeconds(prev => prev + 1);
    }, 1000);

    return () => clearInterval(timer);
  }, [activeCall?.callId, activeCall?.status]);

  useEffect(() => {
    if (activeCall) {
      void refreshAvailableMics();
    }
  }, [activeCall?.callId, refreshAvailableMics]);

  useEffect(() => {
    setShowCallChat(false);
    setUnreadCallChatCount(0);
    setCallChatError(null);
    setCallChatText('');
    prevCallChatLenRef.current = 0;
    setShowCallMenu(false);
    setShowScreenShareModal(false);
    setIsSwappedStage(false);
    setMiniCallPos(null);
  }, [activeCall?.callId]);

  const clampMiniCallIntoViewport = useCallback(() => {
    const cardEl = miniCallCardRef.current;
    if (!cardEl) return;
    const w = cardEl.offsetWidth || 360;
    const h = cardEl.offsetHeight || 72;
    setMiniCallPos((prev) => {
      if (!prev) return prev;
      const maxLeft = Math.max(8, window.innerWidth - w - 8);
      const maxTop = Math.max(8, window.innerHeight - h - 8);
      const nextLeft = Math.min(maxLeft, Math.max(8, prev.left));
      const nextTop = Math.min(maxTop, Math.max(8, prev.top));
      if (nextLeft === prev.left && nextTop === prev.top) return prev;
      return { left: nextLeft, top: nextTop };
    });
  }, []);

  useEffect(() => {
    if (!miniCallPos) return;
    clampMiniCallIntoViewport();
    window.addEventListener('resize', clampMiniCallIntoViewport);
    return () => window.removeEventListener('resize', clampMiniCallIntoViewport);
  }, [miniCallPos, hasRemoteVideo, hasLocalVideo, isCallMinimized, clampMiniCallIntoViewport]);

  const handleMiniCallPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('[data-no-drag="true"]')) return;
    const cardEl = miniCallCardRef.current;
    if (!cardEl) return;

    const rect = cardEl.getBoundingClientRect();
    const startPointerX = e.clientX;
    const startPointerY = e.clientY;
    const startLeft = rect.left;
    const startTop = rect.top;
    miniDragMovedRef.current = false;

    const onPointerMove = (moveEv: PointerEvent) => {
      const dx = moveEv.clientX - startPointerX;
      const dy = moveEv.clientY - startPointerY;
      if (!miniDragMovedRef.current && Math.hypot(dx, dy) >= 5) {
        miniDragMovedRef.current = true;
        setIsDraggingMiniCall(true);
      }
      if (miniDragMovedRef.current) {
        const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
        const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
        setMiniCallPos({
          left: Math.min(maxLeft, Math.max(8, startLeft + dx)),
          top: Math.min(maxTop, Math.max(8, startTop + dy)),
        });
      }
    };

    const stopDrag = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', stopDrag);
      window.removeEventListener('pointercancel', stopDrag);
      setIsDraggingMiniCall(false);
      if (miniDragMovedRef.current) {
        window.setTimeout(() => {
          miniDragMovedRef.current = false;
        }, 80);
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', stopDrag);
    window.addEventListener('pointercancel', stopDrag);
  }, []);

  useEffect(() => {
    const curLen = activeCallChatMessages?.length || 0;
    if (curLen > prevCallChatLenRef.current) {
      if (!showCallChat) {
        setUnreadCallChatCount(prev => prev + (curLen - prevCallChatLenRef.current));
      } else {
        setTimeout(() => {
          if (callChatScrollRef.current) {
            callChatScrollRef.current.scrollTop = callChatScrollRef.current.scrollHeight;
          }
        }, 50);
      }
    }
    prevCallChatLenRef.current = curLen;
  }, [activeCallChatMessages?.length, showCallChat]);

  const handleOpenCallChat = useCallback(() => {
    setShowCallChat(true);
    setUnreadCallChatCount(0);
    setTimeout(() => {
      if (callChatScrollRef.current) {
        callChatScrollRef.current.scrollTop = callChatScrollRef.current.scrollHeight;
      }
    }, 50);
  }, []);

  const handleSendCallChatMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const text = callChatText.trim();
    if (!text || isSendingCallChat) return;
    setIsSendingCallChat(true);
    setCallChatError(null);
    try {
      await sendCallChatMessage(text);
      setCallChatText('');
      setTimeout(() => {
        if (callChatScrollRef.current) {
          callChatScrollRef.current.scrollTop = callChatScrollRef.current.scrollHeight;
        }
      }, 50);
    } catch (err: any) {
      setCallChatError(err?.message || 'Не удалось отправить сообщение');
    } finally {
      setIsSendingCallChat(false);
    }
  };

  // Automatically switch to fit-contain when anyone shares screen so text/UI is never cropped
  useEffect(() => {
    if (isScreenSharing || remoteScreenSharing) {
      setFitContain(true);
    } else {
      setFitContain(false);
    }
  }, [isScreenSharing, remoteScreenSharing]);

  useEffect(() => {
    if (isSwappedStage && !hasLocalVideo) {
      setIsSwappedStage(false);
    }
  }, [isSwappedStage, hasLocalVideo]);

  useEffect(() => {
    if (!showCallMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (callMenuRef.current && !callMenuRef.current.contains(e.target as Node)) {
        setShowCallMenu(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowCallMenu(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [showCallMenu]);

  const stopCallRecording = useCallback(async () => {
    if (callRecordTimerRef.current !== null) {
      window.clearInterval(callRecordTimerRef.current);
      callRecordTimerRef.current = null;
    }
    const recorder = callRecorderRef.current;
    callRecorderRef.current = null;
    setIsRecordingCall(false);
    setCallRecordSeconds(0);

    if (recorder && recorder.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        const prevOnStop = recorder.onstop;
        recorder.onstop = (ev) => {
          if (typeof prevOnStop === 'function') prevOnStop.call(recorder, ev);
          resolve();
        };
        try {
          recorder.stop();
        } catch {
          resolve();
        }
      });
    }

    if (callRecordAudioCtxRef.current) {
      callRecordAudioCtxRef.current.close().catch(() => {});
      callRecordAudioCtxRef.current = null;
    }
    callRecordDestRef.current = null;
    connectedAudioTrackIdsRef.current.clear();
  }, []);

  const attachAudioTracksToCallRecording = useCallback((stream: MediaStream | null) => {
    const ctx = callRecordAudioCtxRef.current;
    const dest = callRecordDestRef.current;
    if (!ctx || !dest || !stream) return;
    stream.getAudioTracks().forEach((track) => {
      if (track.readyState !== 'live' || connectedAudioTrackIdsRef.current.has(track.id)) return;
      try {
        const src = ctx.createMediaStreamSource(new MediaStream([track]));
        src.connect(dest);
        connectedAudioTrackIdsRef.current.add(track.id);
      } catch {
        // ignore unsupported track source
      }
    });
  }, []);

  useEffect(() => {
    if (!isRecordingCall) return;
    attachAudioTracksToCallRecording(localStream);
    attachAudioTracksToCallRecording(localCameraStream);
    attachAudioTracksToCallRecording(localScreenStream);
    attachAudioTracksToCallRecording(remoteStream);
  }, [
    isRecordingCall,
    localStream,
    localCameraStream,
    localScreenStream,
    remoteStream,
    attachAudioTracksToCallRecording,
  ]);

  useEffect(() => {
    if (!activeCall && isRecordingCall) {
      void stopCallRecording();
    }
  }, [activeCall, isRecordingCall, stopCallRecording]);

  useEffect(() => {
    return () => {
      void stopCallRecording();
    };
  }, [stopCallRecording]);

  const startCallRecording = useCallback(async () => {
    if (isRecordingCall) return;
    if (typeof MediaRecorder === 'undefined') {
      setCallRecordNotice('Браузер не поддерживает запись звонков.');
      return;
    }
    try {
      setCallRecordNotice(null);
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      const dest = ctx.createMediaStreamDestination();
      callRecordAudioCtxRef.current = ctx;
      callRecordDestRef.current = dest;
      connectedAudioTrackIdsRef.current.clear();

      attachAudioTracksToCallRecording(localStream);
      attachAudioTracksToCallRecording(localCameraStream);
      attachAudioTracksToCallRecording(localScreenStream);
      attachAudioTracksToCallRecording(remoteStream);

      const videoTrack =
        remoteStream?.getVideoTracks().find((t) => t.readyState === 'live') ||
        localScreenStream?.getVideoTracks().find((t) => t.readyState === 'live') ||
        localCameraStream?.getVideoTracks().find((t) => t.readyState === 'live') ||
        localStream?.getVideoTracks().find((t) => t.readyState === 'live') ||
        null;

      const combinedStream = new MediaStream();
      if (videoTrack) combinedStream.addTrack(videoTrack);
      dest.stream.getAudioTracks().forEach((t) => combinedStream.addTrack(t));

      const candidateMimes = videoTrack
        ? [
            'video/webm;codecs=vp9,opus',
            'video/webm;codecs=vp8,opus',
            'video/webm',
            'video/mp4',
          ]
        : ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
      const chosenMime =
        typeof MediaRecorder.isTypeSupported === 'function'
          ? candidateMimes.find((m) => MediaRecorder.isTypeSupported(m))
          : undefined;
      callRecordMimeRef.current = chosenMime || (videoTrack ? 'video/webm' : 'audio/webm');
      callRecordChunksRef.current = [];

      const recorder = chosenMime
        ? new MediaRecorder(combinedStream, { mimeType: chosenMime })
        : new MediaRecorder(combinedStream);
      if (recorder.mimeType) {
        callRecordMimeRef.current = recorder.mimeType;
      }
      callRecorderRef.current = recorder;

      const uid = profile?.uid || 'guest';
      const nowMs = Date.now();
      const targetPeerUid = isCaller ? activeCall?.calleeId : activeCall?.callerId;
      const targetPeer = usersDirectory.find((u) => u.uid === targetPeerUid);
      const peerLabel =
        groupCallParticipants.length > 1
          ? activeCall?.callerName || 'Групповой звонок'
          : targetPeer?.displayName || activeCall?.callerName || 'Собеседник';
      const kind: RecordingMediaKind = videoTrack
        ? isScreenSharing || remoteScreenSharing
          ? 'screen'
          : 'video'
        : 'audio';
      const dateStr = new Date(nowMs).toLocaleString('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
      const recTitle = `Звонок: ${peerLabel} · ${dateStr}`;
      const recordId = `callrec_${nowMs}_${Math.random().toString(36).slice(2, 8)}`;

      callRecordIdRef.current = recordId;
      callRecordSecondsRef.current = 0;
      callRecordLastCheckpointRef.current = nowMs;
      callRecordTitleRef.current = recTitle;
      callRecordPeerRef.current = peerLabel;
      callRecordKindRef.current = kind;
      callRecordCreatedAtRef.current = nowMs;

      // Immediately register started recording in the Recordings Folder
      void upsertRecording({
        id: recordId,
        uid,
        title: recTitle,
        source: 'call',
        mediaKind: kind,
        peerName: peerLabel,
        mimeType: callRecordMimeRef.current,
        durationSeconds: 0,
        sizeBytes: 0,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
        status: 'recording',
        blob: new Blob([], { type: callRecordMimeRef.current }),
      });

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          callRecordChunksRef.current.push(ev.data);
          const curMs = Date.now();
          if (curMs - callRecordLastCheckpointRef.current >= 3000 && callRecordIdRef.current) {
            callRecordLastCheckpointRef.current = curMs;
            const partialMime = recorder.mimeType || callRecordMimeRef.current || 'audio/webm';
            const partialBlob = new Blob(callRecordChunksRef.current, { type: partialMime });
            void upsertRecording({
              id: callRecordIdRef.current,
              uid,
              title: callRecordTitleRef.current,
              source: 'call',
              mediaKind: callRecordKindRef.current,
              peerName: callRecordPeerRef.current,
              mimeType: partialMime,
              durationSeconds: callRecordSecondsRef.current,
              sizeBytes: partialBlob.size,
              createdAtMs: callRecordCreatedAtRef.current || curMs,
              updatedAtMs: curMs,
              status: 'recording',
              blob: partialBlob,
            });
          }
        }
      };

      recorder.onstop = () => {
        const chunks = callRecordChunksRef.current;
        const targetId = callRecordIdRef.current;
        const dur = callRecordSecondsRef.current;
        callRecordChunksRef.current = [];
        callRecordIdRef.current = null;
        if (targetId && chunks.length > 0) {
          const finalMime = recorder.mimeType || callRecordMimeRef.current || 'audio/webm';
          const blob = new Blob(chunks, { type: finalMime });
          void finalizeRecording(targetId, blob, dur).then(() => {
            setCallRecordNotice('Запись сохранена в «Папку записей»');
            window.setTimeout(() => setCallRecordNotice(null), 4500);
          });
        }
      };

      recorder.start(1000);
      setIsRecordingCall(true);
      setCallRecordSeconds(0);
      callRecordTimerRef.current = window.setInterval(() => {
        callRecordSecondsRef.current += 1;
        setCallRecordSeconds(callRecordSecondsRef.current);
      }, 1000);
    } catch {
      setCallRecordNotice('Не удалось запустить запись звонка.');
      window.setTimeout(() => setCallRecordNotice(null), 4500);
      await stopCallRecording();
    }
  }, [
    isRecordingCall,
    profile?.uid,
    isCaller,
    activeCall?.calleeId,
    activeCall?.callerId,
    activeCall?.callerName,
    usersDirectory,
    groupCallParticipants.length,
    isScreenSharing,
    remoteScreenSharing,
    localStream,
    localCameraStream,
    localScreenStream,
    remoteStream,
    attachAudioTracksToCallRecording,
    stopCallRecording,
  ]);

  // Bind strictly VIDEO-ONLY streams to video elements across PIP and Grid modes so <video> never leaks audio
  useEffect(() => {
    const toVideoOnlyStream = (s: MediaStream | null): MediaStream | null => {
      if (!s) return null;
      const vTracks = s.getVideoTracks().filter(t => t.readyState === 'live');
      if (vTracks.length === 0) return null;
      return new MediaStream(vTracks);
    };

    const primaryVideoStream = toVideoOnlyStream(
      isSwappedStage ? activeLocalVisualStream : remoteStream
    );
    const secondaryVideoStream = toVideoOnlyStream(
      isSwappedStage ? remoteStream : activeLocalVisualStream
    );
    const remoteVideoOnly = toVideoOnlyStream(remoteStream);
    const localVideoOnly = toVideoOnlyStream(activeLocalVisualStream);
    const camPreviewVideoOnly = toVideoOnlyStream(localCameraStream);

    const bindSilentVideo = (el: HTMLVideoElement | null, targetStream: MediaStream | null) => {
      if (!el) return;
      el.muted = true;
      el.volume = 0;
      const currentTracks = (el.srcObject as MediaStream | null)?.getVideoTracks() || [];
      const nextTracks = targetStream?.getVideoTracks() || [];
      const sameTrack =
        currentTracks.length === nextTracks.length &&
        currentTracks.every((t, i) => t.id === nextTracks[i]?.id);

      if (!sameTrack || (el.srcObject === null && targetStream !== null) || (el.srcObject !== null && targetStream === null)) {
        el.srcObject = targetStream;
      }
      if (targetStream) {
        el.play().catch(() => {});
      }
    };

    const miniPrimaryVideo = hasRemoteVideo
      ? (isSwappedStage && hasLocalVideo ? localVideoOnly : remoteVideoOnly)
      : localVideoOnly;
    const miniPipVideo = hasRemoteVideo && hasLocalVideo
      ? (isSwappedStage ? remoteVideoOnly : localVideoOnly)
      : null;

    bindSilentVideo(mainVideoRef.current, primaryVideoStream);
    bindSilentVideo(pipVideoRef.current, secondaryVideoStream);
    bindSilentVideo(gridRemoteVideoRef.current, remoteVideoOnly);
    bindSilentVideo(gridLocalVideoRef.current, localVideoOnly);
    bindSilentVideo(minimizedVideoRef.current, miniPrimaryVideo);
    bindSilentVideo(minimizedLocalPipRef.current, miniPipVideo);
    if (hasSimultaneousCamDuringScreenShare) {
      bindSilentVideo(miniCamPreviewRef.current, camPreviewVideoOnly);
    }
  }, [
    remoteStream,
    activeLocalVisualStream,
    localCameraStream,
    hasRemoteVideo,
    hasLocalVideo,
    hasSimultaneousCamDuringScreenShare,
    isScreenSharing,
    remoteScreenSharing,
    activeCall?.callerScreenSharing,
    activeCall?.calleeScreenSharing,
    isSwappedStage,
    isCallMinimized,
    layoutMode,
    activeCall?.status,
    activeCall?.updatedAt,
  ]);

  // Attach remote audio tracks to dedicated audio element without pausing on mute toggles (prevents autoplay blocks)
  const tryPlayRemoteAudio = useCallback(async () => {
    const audioEl = remoteAudioRef.current;
    if (!audioEl || !remoteStream) return;
    const liveAudioTracks = remoteStream
      .getAudioTracks()
      .filter(t => t.readyState === 'live');
    if (liveAudioTracks.length === 0) return;

    const currentAudioTracks = (audioEl.srcObject as MediaStream | null)?.getAudioTracks() || [];
    const sameAudio =
      currentAudioTracks.length === liveAudioTracks.length &&
      currentAudioTracks.every((t, i) => t.id === liveAudioTracks[i]?.id);

    if (!sameAudio) {
      audioEl.srcObject = new MediaStream(liveAudioTracks);
    }

    const shouldSilence = !isSpeakerOn || remoteAudioMuted;
    if (shouldSilence) {
      audioEl.muted = true;
      audioEl.volume = 0;
      setIsAudioAutoplayBlocked(false);
      return;
    }

    audioEl.muted = false;
    audioEl.volume = 1.0;
    try {
      await audioEl.play();
      setIsAudioAutoplayBlocked(false);
    } catch {
      setIsAudioAutoplayBlocked(true);
    }
  }, [remoteStream, isSpeakerOn, remoteAudioMuted]);

  useEffect(() => {
    const audioEl = remoteAudioRef.current;
    if (!audioEl) return;

    if (!remoteStream) {
      audioEl.muted = true;
      audioEl.volume = 0;
      audioEl.pause();
      setIsAudioAutoplayBlocked(false);
      return;
    }

    const liveAudioTracks = remoteStream
      .getAudioTracks()
      .filter(t => t.readyState === 'live');

    if (liveAudioTracks.length === 0) {
      audioEl.muted = true;
      audioEl.volume = 0;
      return;
    }

    void tryPlayRemoteAudio();
  }, [remoteStream, activeCall?.callId, activeCall?.status, isSpeakerOn, remoteAudioMuted, tryPlayRemoteAudio]);

  useEffect(() => {
    const resumeRemoteAudio = () => {
      unlockCallAudioPlayback();
      void tryPlayRemoteAudio();
    };
    window.addEventListener('mender:call-foreground-resume', resumeRemoteAudio);
    window.addEventListener('mender:visibility-resume', resumeRemoteAudio);
    return () => {
      window.removeEventListener('mender:call-foreground-resume', resumeRemoteAudio);
      window.removeEventListener('mender:visibility-resume', resumeRemoteAudio);
    };
  }, [tryPlayRemoteAudio]);

  useEffect(() => {
    if (!activeCall || !isAudioAutoplayBlocked) return;
    const handleUnlockGesture = () => {
      unlockCallAudioPlayback();
      void tryPlayRemoteAudio();
    };
    window.addEventListener('pointerdown', handleUnlockGesture, { passive: true });
    window.addEventListener('keydown', handleUnlockGesture, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleUnlockGesture);
      window.removeEventListener('keydown', handleUnlockGesture);
    };
  }, [activeCall, isAudioAutoplayBlocked, tryPlayRemoteAudio]);

  useEffect(() => {
    if (!incomingCall) {
      setAcceptCallError(null);
    }
  }, [incomingCall?.callId]);

  // Incoming Call Banner (shows caller name, avatar, and Accept / Decline buttons — draggable)
  if (incomingCall && !activeCall) {
    return (
      <div
        ref={incomingDrag.cardRef}
        onPointerDown={incomingDrag.onPointerDown}
        style={{
          transform: `translate3d(${incomingDrag.offset.x}px, ${incomingDrag.offset.y}px, 0)`,
        }}
        title="Потяните, чтобы переместить"
        className={`fixed top-6 right-4 sm:right-6 z-50 bg-[#101228]/95 backdrop-blur-xl border border-[#4A3AFF]/50 rounded-3xl p-5 shadow-2xl shadow-[#050611]/90 w-[min(352px,calc(100vw-24px))] text-white select-none touch-none ${
          incomingDrag.isDragging ? 'cursor-grabbing ring-2 ring-[#8B5CF6]/70' : 'cursor-grab'
        }`}
      >
        <div className="flex items-center gap-3 mb-4">
          <div className="text-white/35 hover:text-white/75 shrink-0 -ml-1 flex items-center">
            <GripVertical className="w-4 h-4" />
          </div>
          <img
            src={incomingCall.callerAvatar}
            alt={incomingCall.callerName}
            draggable={false}
            className="w-12 h-12 rounded-2xl object-cover ring-2 ring-[#7C3AED] shrink-0"
          />
          <div className="flex-1 overflow-hidden">
            <div className="text-xs font-semibold text-[#A78BFA] uppercase tracking-wider flex items-center gap-1.5">
              <PhoneIncoming className="w-3.5 h-3.5 animate-pulse" />
              <span>Входящий {incomingCall.type === 'video' ? 'видеозвонок' : 'аудиозвонок'}</span>
            </div>
            <h4 className="text-base font-bold truncate">{incomingCall.callerName}</h4>
          </div>
        </div>
        {acceptCallError && (
          <div className="mb-3 px-3 py-2 rounded-xl bg-rose-500/20 border border-rose-400/40 text-[11px] text-rose-200">
            {acceptCallError}
          </div>
        )}
        <div className="flex items-center gap-3" data-no-drag="true">
          <button
            type="button"
            data-no-drag="true"
            onClick={declineOrEndCall}
            className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <PhoneOff className="w-4 h-4" />
            <span>Отклонить</span>
          </button>
          <button
            type="button"
            data-no-drag="true"
            onClick={() => {
              setAcceptCallError(null);
              unlockCallAudioPlayback();
              stopIncomingCallRingtone();
              void acceptIncomingCall().catch(err => {
                setAcceptCallError(formatFirestoreErrorForUser(err, 'Не удалось принять звонок'));
              });
            }}
            className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Phone className="w-4 h-4" />
            <span>Принять</span>
          </button>
        </div>
      </div>
    );
  }

  if (!activeCall) return null;

  const formatDuration = (totalSec: number) => {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  // Resolve remote peer info (when we are the caller, show callee's name/avatar; when callee, show caller's)
  const peerUid = isCaller ? activeCall.calleeId : activeCall.callerId;
  const peerUser = usersDirectory.find(u => u.uid === peerUid);
  const displayPeerName =
    groupCallParticipants.length > 1
      ? activeCall.callerName
      : peerUser?.displayName || activeCall.callerName || 'Собеседник';
  const displayPeerAvatar =
    groupCallParticipants.length > 1
      ? activeCall.callerAvatar
      : peerUser?.avatarUrl || activeCall.callerAvatar;

  const isGroupCall = groupCallParticipants.length > 1;

  // Stage & PIP assignment based on whether user swapped them
  const mainStageHasVideo = isSwappedStage ? hasLocalVideo : hasRemoteVideo;
  const pipHasVideo = isSwappedStage ? hasRemoteVideo : hasLocalVideo;
  const mainStageIsLocal = isSwappedStage;
  const pipIsLocal = !isSwappedStage;

  const mainStageMirror =
    mainStageIsLocal && !isScreenSharing && cameraFacingMode === 'user';
  const pipMirror =
    pipIsLocal && !isScreenSharing && cameraFacingMode === 'user';

  const handleStartScreenShareConfirm = async () => {
    setShowScreenShareModal(false);
    await startScreenShare(screenOptions);
  };

  const shouldSilenceRemoteAudio = !isSpeakerOn || remoteAudioMuted;

  return (
    <>
      {/* Dedicated offscreen audio element kept mounted (never display:none so WebKit/Safari allows audio playback) */}
      <audio
        ref={remoteAudioRef}
        autoPlay
        playsInline
        className="sr-only"
        onPause={e => {
          if (activeCall && remoteStream && !shouldSilenceRemoteAudio) {
            const hasLive = remoteStream
              .getAudioTracks()
              .some(t => t.readyState === 'live');
            if (hasLive) {
              e.currentTarget.play().catch(() => setIsAudioAutoplayBlocked(true));
            }
          }
        }}
      />

      {isCallMinimized ? (
        (() => {
          const hasMiniVideo = hasRemoteVideo || hasLocalVideo;
          const miniPrimaryIsLocal = !hasRemoteVideo || (isSwappedStage && hasLocalVideo);
          const miniPrimaryIsScreen = miniPrimaryIsLocal ? isScreenSharing : remoteScreenSharing;
          const miniPrimaryMirror = miniPrimaryIsLocal && !isScreenSharing && cameraFacingMode === 'user';
          const miniPipIsLocal = !isSwappedStage;
          const miniPipMirror = miniPipIsLocal && !isScreenSharing && cameraFacingMode === 'user';

          return (
            <div
              ref={miniCallCardRef}
              onPointerDown={handleMiniCallPointerDown}
              style={
                miniCallPos
                  ? { left: `${miniCallPos.left}px`, top: `${miniCallPos.top}px` }
                  : undefined
              }
              className={`fixed z-50 w-[min(368px,calc(100vw-20px))] rounded-2xl bg-[#10132C]/95 backdrop-blur-xl border border-[#6351FF]/45 shadow-2xl shadow-black/60 text-white p-2.5 sm:p-3 select-none touch-none ${
                miniCallPos ? '' : 'bottom-16 md:bottom-5 right-2.5 sm:right-5'
              } ${isDraggingMiniCall ? 'cursor-grabbing ring-2 ring-[#8B5CF6]/70' : 'cursor-grab'}`}
              role="region"
              aria-label="Активный звонок (можно перетаскивать)"
              title="Перетащите окно в удобное место"
            >
              {hasMiniVideo && (
                <div
                  onClick={() => {
                    if (miniDragMovedRef.current) return;
                    setIsCallMinimized(false);
                  }}
                  className="relative w-full aspect-video rounded-xl overflow-hidden bg-[#060816] border border-white/15 mb-2.5 group"
                  title="Потяните, чтобы переместить · Нажмите, чтобы развернуть"
                >
                  <video
                    ref={minimizedVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className={`w-full h-full ${
                      miniPrimaryIsScreen || fitContain ? 'object-contain bg-black' : 'object-cover'
                    } ${miniPrimaryMirror ? 'scale-x-[-1]' : ''}`}
                  />

                  {/* Corner self-view / secondary PiP inside floating video call widget */}
                  {hasRemoteVideo && hasLocalVideo && (
                    <div
                      data-no-drag="true"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setIsSwappedStage(prev => !prev);
                      }}
                      className="absolute bottom-2 right-2 w-20 h-14 rounded-lg overflow-hidden bg-[#151836] border border-white/35 hover:border-[#8B5CF6] shadow-lg cursor-pointer"
                      title="Нажмите, чтобы поменять камеры местами"
                    >
                      <video
                        ref={minimizedLocalPipRef}
                        autoPlay
                        playsInline
                        muted
                        className={`w-full h-full ${
                          (miniPipIsLocal ? isScreenSharing : remoteScreenSharing)
                            ? 'object-contain bg-black'
                            : 'object-cover'
                        } ${miniPipMirror ? 'scale-x-[-1]' : ''}`}
                      />
                    </div>
                  )}

                  {/* Top badges inside floating video viewport */}
                  <div className="absolute top-2 left-2 right-2 flex items-center justify-between gap-2 pointer-events-none">
                    <div className="flex items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-md bg-black/65 backdrop-blur-md text-[10px] font-semibold text-white/95">
                        {miniPrimaryIsScreen
                          ? 'Экран'
                          : miniPrimaryIsLocal
                          ? 'Ваша камера'
                          : 'Видеозвонок'}
                      </span>
                      {isRecordingCall && (
                        <span className="px-1.5 py-0.5 rounded-md bg-rose-600/90 text-[10px] font-bold text-white flex items-center gap-1 tabular-nums">
                          <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                          <span>REC {formatDuration(callRecordSeconds)}</span>
                        </span>
                      )}
                    </div>
                    <span className="px-1.5 py-1 rounded-lg bg-black/55 backdrop-blur-md text-white/80 group-hover:text-white flex items-center">
                      <Maximize2 className="w-3 h-3" />
                    </span>
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2">
                <div
                  className="text-white/40 hover:text-white/80 shrink-0 -ml-0.5 flex items-center"
                  title="Потяните, чтобы переместить"
                >
                  <GripVertical className="w-4 h-4" />
                </div>

                {!hasMiniVideo && (
                  <button
                    type="button"
                    onClick={() => {
                      if (miniDragMovedRef.current) return;
                      setIsCallMinimized(false);
                    }}
                    className="relative shrink-0 cursor-pointer group"
                    title="Развернуть окно звонка"
                  >
                    <img
                      src={displayPeerAvatar || '/icon.svg'}
                      alt={displayPeerName}
                      draggable={false}
                      className="w-10 h-10 rounded-full object-cover ring-2 ring-[#7C3AED] group-hover:ring-white transition-all"
                    />
                    <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 ring-2 ring-[#10132C] animate-pulse" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    if (miniDragMovedRef.current) return;
                    setIsCallMinimized(false);
                  }}
                  className="flex-1 min-w-0 text-left cursor-grab active:cursor-grabbing"
                  title="Потяните, чтобы переместить · Нажмите, чтобы развернуть"
                >
                  <div className="text-xs font-bold truncate flex items-center gap-1.5">
                    <span className="truncate">{displayPeerName}</span>
                    {!hasMiniVideo && isRecordingCall && (
                      <span className="px-1.5 py-0.2 rounded bg-rose-600 text-[9px] font-bold text-white shrink-0">
                        REC
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[#B4BCE6] flex items-center gap-1.5 font-mono">
                    <span className="truncate">
                      {activeCall.status === 'connected'
                        ? formatDuration(durationSeconds)
                        : 'Вызов...'}
                    </span>
                    {callConnectionState === 'reconnecting' && (
                      <span className="text-amber-300 font-sans">· Сеть…</span>
                    )}
                    {callConnectionState === 'failed' && (
                      <span className="text-rose-400 font-sans">· Потеряна</span>
                    )}
                  </div>
                </button>

                <div className="flex items-center gap-1 shrink-0" data-no-drag="true">
                  <button
                    type="button"
                    data-no-drag="true"
                    onClick={toggleMuteAudio}
                    className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                      isAudioMuted
                        ? 'bg-red-500 text-white'
                        : 'bg-white/10 hover:bg-white/20 text-white'
                    }`}
                    title={isAudioMuted ? 'Включить микрофон' : 'Выключить микрофон'}
                  >
                    {isAudioMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                  </button>

                  <button
                    type="button"
                    data-no-drag="true"
                    onClick={() => toggleMuteVideo()}
                    className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                      isVideoMuted
                        ? 'bg-white/10 hover:bg-white/20 text-white/70'
                        : 'bg-[#6351FF] hover:bg-[#523EE8] text-white'
                    }`}
                    title={isVideoMuted ? 'Включить камеру' : 'Выключить камеру'}
                  >
                    {isVideoMuted ? <VideoOff className="w-3.5 h-3.5" /> : <Video className="w-3.5 h-3.5" />}
                  </button>

                  <button
                    type="button"
                    data-no-drag="true"
                    onClick={toggleSpeakerphone}
                    className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                      isSpeakerOn
                        ? 'bg-[#6351FF]/80 hover:bg-[#6351FF] text-white'
                        : 'bg-white/10 hover:bg-white/20 text-white/70'
                    }`}
                    title={isSpeakerOn ? 'Выключить динамик' : 'Включить динамик'}
                  >
                    {isSpeakerOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                  </button>

                  <button
                    type="button"
                    data-no-drag="true"
                    onClick={() => {
                      if (isRecordingCall) {
                        void stopCallRecording();
                      } else {
                        void startCallRecording();
                      }
                    }}
                    className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                      isRecordingCall
                        ? 'bg-rose-600 hover:bg-rose-500 text-white animate-pulse'
                        : 'bg-white/10 hover:bg-white/20 text-white'
                    }`}
                    title={isRecordingCall ? 'Остановить запись звонка' : 'Начать запись звонка'}
                  >
                    {isRecordingCall ? (
                      <Square className="w-3 h-3 fill-current" />
                    ) : (
                      <Disc className="w-3.5 h-3.5 text-rose-400" />
                    )}
                  </button>

                  <button
                    type="button"
                    data-no-drag="true"
                    onClick={() => setIsCallMinimized(false)}
                    className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors cursor-pointer"
                    title="Развернуть звонок"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    data-no-drag="true"
                    onClick={async () => {
                      if (isRecordingCall) await stopCallRecording();
                      await declineOrEndCall();
                    }}
                    className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-[#EF4444] hover:bg-[#DC2626] text-white flex items-center justify-center transition-colors cursor-pointer"
                    title="Завершить звонок"
                  >
                    <PhoneOff className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              {(isAudioAutoplayBlocked || callMicError) && (
                <div className="mt-2 flex flex-col gap-1.5" data-no-drag="true">
                  {isAudioAutoplayBlocked && (
                    <button
                      type="button"
                      data-no-drag="true"
                      onClick={() => {
                        unlockCallAudioPlayback();
                        void tryPlayRemoteAudio();
                      }}
                      className="w-full py-1.5 px-2.5 rounded-xl bg-amber-500/25 hover:bg-amber-500/35 border border-amber-400/50 text-[11px] font-semibold text-amber-100 flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Volume2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Нажмите, чтобы включить звук</span>
                    </button>
                  )}
                  {callMicError && (
                    <button
                      type="button"
                      data-no-drag="true"
                      onClick={() => void retryMicrophoneAccess()}
                      className="w-full py-1.5 px-2.5 rounded-xl bg-rose-500/25 hover:bg-rose-500/35 border border-rose-400/50 text-[11px] font-semibold text-rose-100 flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Mic className="w-3.5 h-3.5 shrink-0" />
                      <span>Повторить доступ к микрофону</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })()
      ) : (
        <div
          onDoubleClick={() => {
            if (!document.fullscreenElement) {
              document.documentElement.requestFullscreen?.().catch(() => {});
            } else {
              document.exitFullscreen?.().catch(() => {});
            }
          }}
          className="fixed inset-0 w-screen h-[100dvh] bg-[#070814] z-50 text-white select-none overflow-hidden"
        >
          <div className="relative w-full h-full overflow-hidden bg-gradient-to-b from-[#1A133B] via-[#11132E] to-[#090B1A] flex flex-col justify-between">
        {/* Main Stage / Grid Backdrop */}
        <div className="absolute inset-0">
          {layoutMode === 'grid' && !isGroupCall ? (
            /* Discord / Zoom 50-50 Split Grid View */
            <div className="w-full h-full grid grid-cols-1 md:grid-cols-2 gap-3 p-3 sm:p-5 pt-20 pb-28 bg-[#090B1A]">
              {/* Remote Participant Tile */}
              <div className="relative rounded-2xl overflow-hidden bg-[#131633] border border-white/15 flex items-center justify-center shadow-2xl">
                {hasRemoteVideo ? (
                  <video
                    ref={gridRemoteVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className={`w-full h-full ${
                      remoteScreenSharing || fitContain ? 'object-contain bg-black' : 'object-cover'
                    }`}
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center p-6 text-center">
                    <img
                      src={displayPeerAvatar}
                      alt={displayPeerName}
                      className="w-24 h-24 sm:w-28 sm:h-28 rounded-full object-cover ring-4 ring-[#8B5CF6]/50 shadow-xl mb-3"
                    />
                    <span className="text-sm font-bold text-white">{displayPeerName}</span>
                    <span className="text-xs text-[#9AA3D4] mt-1">
                      {activeCall.status === 'ringing' ? 'Вызов...' : 'Камера выключена'}
                    </span>
                  </div>
                )}
                <div className="absolute bottom-3 left-3 flex items-center gap-2 px-3 py-1.5 rounded-xl bg-black/65 backdrop-blur-md border border-white/10 text-xs font-semibold">
                  <span>{displayPeerName}</span>
                  {remoteScreenSharing && (
                    <span className="px-2 py-0.5 rounded-md bg-[#6351FF] text-[10px] font-bold">
                      Экран
                    </span>
                  )}
                  {remoteAudioMuted && (
                    <span className="inline-flex items-center gap-1 text-rose-400 text-[11px]">
                      <MicOff className="w-3.5 h-3.5" />
                      <span>Без звука</span>
                    </span>
                  )}
                </div>
              </div>

              {/* Local Participant Tile */}
              <div className="relative rounded-2xl overflow-hidden bg-[#131633] border border-[#6351FF]/40 flex items-center justify-center shadow-2xl">
                {hasLocalVideo ? (
                  <video
                    ref={gridLocalVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className={`w-full h-full ${
                      isScreenSharing || fitContain ? 'object-contain bg-black' : 'object-cover'
                    } ${!isScreenSharing && cameraFacingMode === 'user' ? 'scale-x-[-1]' : ''}`}
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center p-6 text-center">
                    <img
                      src={profile?.avatarUrl || activeCall.callerAvatar}
                      alt="Вы"
                      className="w-24 h-24 sm:w-28 sm:h-28 rounded-full object-cover ring-4 ring-[#6351FF]/50 shadow-xl mb-3"
                    />
                    <span className="text-sm font-bold text-white">
                      {profile?.displayName || 'Вы'} (Вы)
                    </span>
                    <span className="text-xs text-[#9AA3D4] mt-1">Камера выключена</span>
                  </div>
                )}
                <div className="absolute bottom-3 left-3 flex items-center gap-2 px-3 py-1.5 rounded-xl bg-black/65 backdrop-blur-md border border-white/10 text-xs font-semibold">
                  <span>Вы ({cameraFacingMode === 'user' ? 'Фронтальная' : 'Основная'})</span>
                  {isScreenSharing && (
                    <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-[10px] font-bold">
                      Демонстрация экрана
                    </span>
                  )}
                  {isAudioMuted && <MicOff className="w-3.5 h-3.5 text-rose-400" />}
                </div>
              </div>
            </div>
          ) : mainStageHasVideo ? (
            <video
              ref={mainVideoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full ${
                (mainStageIsLocal ? isScreenSharing : remoteScreenSharing) || fitContain
                  ? 'object-contain bg-[#05060F]'
                  : 'object-cover'
              } ${mainStageMirror ? 'scale-x-[-1]' : ''}`}
            />
          ) : isGroupCall ? (
            <div className="w-full h-full flex flex-col justify-center bg-[radial-gradient(circle_at_50%_30%,rgba(124,58,237,0.35),rgba(10,12,28,0.95))] p-4 sm:p-8 pt-20 pb-28 overflow-y-auto">
              <div className="flex items-center justify-center gap-1.5 text-xs sm:text-sm font-semibold text-indigo-300 mb-4">
                <Users className="w-4 h-4" />
                <span>Групповой звонок ({groupCallParticipants.length + 1} уч.)</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4 max-w-6xl mx-auto w-full">
                {groupCallParticipants.map(part => (
                  <div
                    key={part.uid}
                    className="rounded-2xl bg-[#141736]/90 border border-[#2E356B] p-4 sm:p-6 flex flex-col items-center justify-center text-center"
                  >
                    <img
                      src={part.avatarUrl}
                      alt={part.displayName}
                      className="w-16 h-16 sm:w-20 sm:h-20 rounded-full object-cover ring-2 ring-[#7C3AED] mb-2.5"
                    />
                    <span className="text-xs sm:text-sm font-bold text-white truncate max-w-full">
                      {part.displayName}
                    </span>
                    <span
                      className={`text-[10px] sm:text-xs font-mono mt-0.5 ${
                        part.status === 'connected' ? 'text-emerald-400' : 'text-amber-300'
                      }`}
                    >
                      {part.status === 'connected' ? 'В звонке' : 'Вызов...'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center bg-[radial-gradient(circle_at_50%_30%,rgba(124,58,237,0.35),rgba(10,12,28,0.95))] p-6 text-center">
              <div className="relative mb-5">
                <img
                  src={mainStageIsLocal ? profile?.avatarUrl || displayPeerAvatar : displayPeerAvatar}
                  alt={mainStageIsLocal ? 'Вы' : displayPeerName}
                  className="w-32 h-32 sm:w-40 sm:h-40 rounded-full object-cover ring-4 ring-[#8B5CF6]/60 shadow-[0_0_40px_rgba(139,92,246,0.6)]"
                />
              </div>
              <p className="text-xs sm:text-sm text-[#B4BCE6] max-w-md">
                {activeCall.status === 'ringing'
                  ? 'Вызов собеседника в реальном времени (WebRTC)...'
                  : remoteAudioMuted
                  ? 'Собеседник выключил микрофон / камеру — звук не передаётся'
                  : isAudioMuted
                  ? 'Ваш микрофон выключен — собеседник вас не слышит'
                  : !isSpeakerOn
                  ? 'Динамик выключен — звук собеседника заглушён'
                  : activeCall.isScreenSharing
                  ? 'Демонстрация экрана активна'
                  : 'Соединение WebRTC установлено — вы на связи'}
              </p>
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-b from-black/60 via-transparent to-black/75 pointer-events-none" />
        </div>

        {/* Top Bar: < | Peer Name + Status/Timer + Mode Controls | X */}
        <div className="relative z-10 flex items-center justify-between px-4 sm:px-8 pt-4 sm:pt-6 pb-3 gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsCallMinimized(true)}
              className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 backdrop-blur-md flex items-center justify-center text-white transition-colors cursor-pointer"
              title="Свернуть окно звонка — разговор продолжится"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => setLayoutMode(prev => (prev === 'pip' ? 'grid' : 'pip'))}
              className="px-3 h-10 rounded-full bg-white/10 hover:bg-white/20 backdrop-blur-md flex items-center gap-1.5 text-xs font-semibold text-white transition-colors cursor-pointer"
              title="Переключить вид (Картинка-в-картинке / Сетка как в Discord)"
            >
              {layoutMode === 'pip' ? (
                <>
                  <LayoutGrid className="w-4 h-4 text-[#A78BFA]" />
                  <span className="hidden sm:inline">Сетка</span>
                </>
              ) : (
                <>
                  <PictureInPicture2 className="w-4 h-4 text-[#A78BFA]" />
                  <span className="hidden sm:inline">Докладчик</span>
                </>
              )}
            </button>

            {(hasRemoteVideo || hasLocalVideo) && (
              <button
                type="button"
                onClick={() => setFitContain(prev => !prev)}
                className="px-3 h-10 rounded-full bg-white/10 hover:bg-white/20 backdrop-blur-md flex items-center gap-1.5 text-xs font-semibold text-white transition-colors cursor-pointer"
                title={fitContain ? 'Заполнить экран' : 'Вписать видео целиком'}
              >
                {fitContain ? (
                  <>
                    <Maximize2 className="w-4 h-4 text-emerald-400" />
                    <span className="hidden md:inline">Весь кадр</span>
                  </>
                ) : (
                  <>
                    <Minimize2 className="w-4 h-4 text-indigo-300" />
                    <span className="hidden md:inline">Заполнить</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (showCallChat) {
                  setShowCallChat(false);
                } else {
                  handleOpenCallChat();
                }
              }}
              className={`relative px-3 h-10 rounded-full backdrop-blur-md flex items-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                showCallChat
                  ? 'bg-[#6351FF] text-white shadow-md shadow-[#6351FF]/40'
                  : 'bg-white/10 hover:bg-white/20 text-white'
              }`}
              title={showCallChat ? 'Скрыть чат звонка' : 'Чат звонка'}
            >
              <MessageSquare className="w-4 h-4 text-[#A78BFA]" />
              <span className="hidden sm:inline">Чат</span>
              {unreadCallChatCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-[10px] font-bold text-white tabular-nums animate-pulse">
                  {unreadCallChatCount}
                </span>
              )}
            </button>
          </div>

          <div className="text-center min-w-0 px-2">
            <div className="flex items-center justify-center gap-2">
              <h3 className="text-base sm:text-lg font-extrabold text-white truncate">
                {displayPeerName}
              </h3>
              {(isScreenSharing || remoteScreenSharing) && (
                <span className="px-2 py-0.5 rounded-md bg-[#6351FF] text-[10px] font-bold uppercase tracking-wider">
                  Экран LIVE
                </span>
              )}
              {isRecordingCall && (
                <button
                  type="button"
                  onClick={() => void stopCallRecording()}
                  className="px-2 py-0.5 rounded-full bg-rose-600/90 hover:bg-rose-500 text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer tabular-nums"
                  title="Нажмите, чтобы остановить и сохранить запись"
                >
                  <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                  <span>REC {formatDuration(callRecordSeconds)}</span>
                </button>
              )}
            </div>
            <div className="flex items-center justify-center gap-2 mt-0.5 flex-wrap">
              <p className="text-xs sm:text-sm text-[#D5DAFF] font-mono">
                {activeCall.status === 'connected'
                  ? formatDuration(durationSeconds)
                  : 'Вызов...'}
              </p>
              {callConnectionState === 'connecting' && (
                <span className="px-2 py-0.5 rounded-full bg-white/10 text-[10px] font-semibold text-indigo-200">
                  Соединение…
                </span>
              )}
              {callConnectionState === 'reconnecting' && (
                <span className="px-2 py-0.5 rounded-full bg-amber-500/25 text-[10px] font-semibold text-amber-200">
                  Переподключение…
                </span>
              )}
              {callConnectionState === 'failed' && (
                <button
                  type="button"
                  onClick={() => void reconnectCall()}
                  className="px-2.5 py-0.5 rounded-full bg-rose-500/85 hover:bg-rose-500 text-[10px] font-bold text-white flex items-center gap-1 cursor-pointer"
                  title="Повторить подключение WebRTC"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Переподключить</span>
                </button>
              )}
            </div>
            {callRecordNotice && (
              <button
                type="button"
                onClick={() => {
                  window.dispatchEvent(new CustomEvent('mender:open-recordings-folder'));
                }}
                className="mt-1 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/25 hover:bg-emerald-500/40 border border-emerald-400/35 text-[10px] font-semibold text-emerald-200 cursor-pointer"
                title="Открыть папку записей"
              >
                <span>{callRecordNotice}</span>
                <span>→</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setIsCallMinimized(true)}
            className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 backdrop-blur-md flex items-center justify-center text-white transition-colors cursor-pointer"
            title="Свернуть окно звонка — разговор продолжится"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {(isAudioAutoplayBlocked || callMicError || callScreenShareError) && (
          <div className="relative z-20 mx-auto max-w-md px-4 flex flex-col gap-2">
            {isAudioAutoplayBlocked && (
              <button
                type="button"
                onClick={() => {
                  unlockCallAudioPlayback();
                  void tryPlayRemoteAudio();
                }}
                className="px-4 py-2 rounded-2xl bg-amber-500/90 hover:bg-amber-400 text-[#070814] font-bold text-xs shadow-xl flex items-center justify-center gap-2 cursor-pointer"
              >
                <Volume2 className="w-4 h-4 shrink-0" />
                <span>Нажмите, чтобы включить звук собеседника</span>
              </button>
            )}
            {callMicError && (
              <div className="px-3.5 py-2 rounded-2xl bg-rose-950/90 border border-rose-500/50 backdrop-blur-xl text-xs text-rose-100 flex items-center justify-between gap-2.5 shadow-xl">
                <span className="leading-snug">{callMicError}</span>
                <button
                  type="button"
                  onClick={() => void retryMicrophoneAccess()}
                  className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold shrink-0 cursor-pointer"
                >
                  Повторить
                </button>
              </div>
            )}
            {callScreenShareError && (
              <div className="px-3.5 py-2 rounded-2xl bg-amber-950/90 border border-amber-500/50 backdrop-blur-xl text-xs text-amber-100 flex items-center justify-between gap-2.5 shadow-xl">
                <span className="leading-snug">{callScreenShareError}</span>
                <button
                  type="button"
                  onClick={clearCallScreenShareError}
                  className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-amber-100 shrink-0 cursor-pointer"
                  aria-label="Закрыть предупреждение"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Active Screen Share Floating Banner (Zoom / Discord style — draggable) */}
        {isScreenSharing && (
          <div
            ref={screenBannerDrag.cardRef}
            onPointerDown={screenBannerDrag.onPointerDown}
            style={{
              transform: `translate3d(${screenBannerDrag.offset.x}px, ${screenBannerDrag.offset.y}px, 0)`,
            }}
            title="Потяните, чтобы переместить"
            className={`relative z-20 mx-auto px-4 py-2 rounded-2xl bg-emerald-950/90 border border-emerald-500/40 backdrop-blur-xl shadow-xl flex items-center gap-3 text-xs select-none touch-none ${
              screenBannerDrag.isDragging ? 'cursor-grabbing ring-2 ring-emerald-400/60' : 'cursor-grab'
            }`}
          >
            <GripVertical className="w-3.5 h-3.5 text-emerald-300/70 shrink-0 -ml-1" />
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping" />
            <span className="font-semibold text-emerald-100">
              Вы демонстрируете свой экран собеседнику
            </span>
            <button
              type="button"
              data-no-drag="true"
              onClick={() => setShowScreenShareModal(true)}
              className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white font-semibold transition-colors cursor-pointer"
            >
              Сменить окно
            </button>
            <button
              type="button"
              data-no-drag="true"
              onClick={() => stopScreenShare()}
              className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold transition-colors cursor-pointer"
            >
              Остановить показ
            </button>
          </div>
        )}

        {/* Picture-in-Picture (PIP) Self-View / Secondary View in Top-Right (shown when camera/video is ON) */}
        {layoutMode === 'pip' && (pipHasVideo || hasSimultaneousCamDuringScreenShare) && (
          <div className="relative z-10 flex-1 px-4 sm:px-8 pointer-events-none flex flex-col items-end gap-3">
            {pipHasVideo && (
              <div
                ref={pipDrag.cardRef}
                onPointerDown={pipDrag.onPointerDown}
                onClick={() => {
                  if (pipDrag.movedRef.current) return;
                  setIsSwappedStage(prev => !prev);
                }}
                style={{
                  transform: `translate3d(${pipDrag.offset.x}px, ${pipDrag.offset.y}px, 0)`,
                }}
                title="Потяните, чтобы переместить · Нажмите, чтобы поменять местами с главным экраном"
                className={`w-32 h-44 sm:w-48 sm:h-64 md:w-64 md:h-44 rounded-2xl overflow-hidden bg-[#151836] border-2 border-white/25 hover:border-[#8B5CF6] shadow-2xl relative pointer-events-auto touch-none select-none group ${
                  pipDrag.isDragging ? 'cursor-grabbing border-[#8B5CF6]' : 'cursor-grab transition-all'
                }`}
              >
                <video
                  ref={pipVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className={`w-full h-full ${
                    (pipIsLocal ? isScreenSharing : remoteScreenSharing)
                      ? 'object-contain bg-black'
                      : 'object-cover'
                  } ${pipMirror ? 'scale-x-[-1]' : ''}`}
                />

                {/* Bottom badge inside PIP */}
                <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between px-2 py-1 rounded-lg bg-black/65 backdrop-blur-md text-[10px] font-semibold text-white">
                  <span className="truncate">
                    {pipIsLocal
                      ? isScreenSharing
                        ? 'Ваш экран'
                        : `Вы (${cameraFacingMode === 'user' ? 'Фронт.' : 'Осн.'})`
                      : displayPeerName}
                  </span>
                  <ArrowLeftRight className="w-3 h-3 text-indigo-300 opacity-80 group-hover:opacity-100 shrink-0" />
                </div>
              </div>
            )}

            {/* Extra mini webcam preview when simultaneously screen-sharing + camera is ON (draggable) */}
            {hasSimultaneousCamDuringScreenShare && (
              <div
                ref={miniCamDrag.cardRef}
                onPointerDown={miniCamDrag.onPointerDown}
                style={{
                  transform: `translate3d(${miniCamDrag.offset.x}px, ${miniCamDrag.offset.y}px, 0)`,
                }}
                title="Потяните, чтобы переместить"
                className={`w-24 h-32 sm:w-36 sm:h-24 rounded-xl overflow-hidden bg-[#151836] border border-[#6351FF] shadow-xl relative pointer-events-auto touch-none select-none ${
                  miniCamDrag.isDragging ? 'cursor-grabbing ring-2 ring-[#8B5CF6]' : 'cursor-grab'
                }`}
              >
                <video
                  ref={miniCamPreviewRef}
                  autoPlay
                  muted
                  playsInline
                  className={`w-full h-full object-cover ${
                    cameraFacingMode === 'user' ? 'scale-x-[-1]' : ''
                  }`}
                />
                <div className="absolute bottom-1 left-1.5 px-1.5 py-0.5 rounded bg-black/65 text-[9px] font-semibold flex items-center gap-1">
                  <GripVertical className="w-2.5 h-2.5 text-white/60" />
                  <span>Камера</span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Bottom Call Control Buttons:
            4 main buttons (Микрофон, Камера, Демонстрация, Сбросить звонок) + Меню */}
        <div className="relative z-20 mt-auto flex items-center justify-center gap-3 sm:gap-4 px-4 pb-6 sm:pb-8 pt-4">
          {/* 1. Микрофон */}
          <button
            type="button"
            onClick={toggleMuteAudio}
            className={`w-12 h-12 rounded-full flex items-center justify-center transition-all cursor-pointer ${
              isAudioMuted
                ? 'bg-red-500 text-white shadow-lg shadow-red-500/40'
                : 'bg-white/15 hover:bg-white/25 text-white backdrop-blur-md border border-white/15'
            }`}
            title={isAudioMuted ? 'Включить микрофон' : 'Выключить микрофон'}
            aria-label={isAudioMuted ? 'Включить микрофон' : 'Выключить микрофон'}
          >
            {isAudioMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
          </button>

          {/* 2. Камера */}
          <button
            type="button"
            onClick={() => toggleMuteVideo()}
            className={`w-12 h-12 rounded-full flex items-center justify-center transition-all cursor-pointer ${
              isVideoMuted
                ? 'bg-red-500 text-white shadow-lg shadow-red-500/40'
                : 'bg-[#6351FF] text-white shadow-lg shadow-[#6351FF]/40'
            }`}
            title={isVideoMuted ? 'Включить камеру' : 'Выключить камеру'}
            aria-label={isVideoMuted ? 'Включить камеру' : 'Выключить камеру'}
          >
            {isVideoMuted ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
          </button>

          {/* 3. Демонстрация экрана */}
          <button
            type="button"
            onClick={() => {
              if (isScreenSharing) {
                stopScreenShare();
              } else {
                setShowScreenShareModal(true);
              }
            }}
            className={`w-12 h-12 rounded-full flex items-center justify-center transition-all cursor-pointer ${
              isScreenSharing
                ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/40'
                : 'bg-white/15 hover:bg-white/25 text-white backdrop-blur-md border border-white/15'
            }`}
            title={
              isScreenSharing
                ? 'Остановить демонстрацию экрана'
                : 'Демонстрация экрана'
            }
            aria-label="Демонстрация экрана"
          >
            {isScreenSharing ? <MonitorOff className="w-5 h-5" /> : <Monitor className="w-5 h-5" />}
          </button>

          {/* 4. Меню (дополнительные настройки звонка) */}
          <div ref={callMenuRef} className="relative">
            <button
              type="button"
              onClick={() => {
                const next = !showCallMenu;
                setShowCallMenu(next);
                if (next) {
                  void refreshAvailableCameras();
                  void refreshAvailableMics();
                }
              }}
              className={`relative w-12 h-12 rounded-full flex items-center justify-center transition-all cursor-pointer ${
                showCallMenu
                  ? 'bg-[#6351FF] text-white shadow-lg shadow-[#6351FF]/40'
                  : 'bg-white/15 hover:bg-white/25 text-white backdrop-blur-md border border-white/15'
              }`}
              title="Меню звонка"
              aria-label="Меню звонка"
            >
              <MoreHorizontal className="w-5 h-5" />
              {isRecordingCall && (
                <span className="absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full bg-rose-500 ring-2 ring-[#070814] animate-pulse" />
              )}
            </button>

            {showCallMenu && (
              <div className="absolute bottom-16 left-1/2 -translate-x-1/2 w-[min(288px,calc(100vw-24px))] max-h-[65dvh] overflow-y-auto rounded-2xl bg-[#11142D]/95 backdrop-blur-xl border border-white/15 p-3 shadow-2xl text-left z-30 space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-white/10">
                  <span className="text-xs font-bold text-white">Меню звонка</span>
                  <button
                    type="button"
                    onClick={() => setShowCallMenu(false)}
                    className="text-white/60 hover:text-white cursor-pointer"
                    aria-label="Закрыть меню"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Quick Call Actions */}
                <div className="space-y-1">
                  <button
                    type="button"
                    onClick={() => {
                      setShowCallMenu(false);
                      handleOpenCallChat();
                    }}
                    className="w-full px-2.5 py-2 rounded-xl text-xs flex items-center justify-between hover:bg-white/10 text-white cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <MessageSquare className="w-4 h-4 text-[#A78BFA]" />
                      <span>Чат звонка</span>
                    </span>
                    <span className="flex items-center gap-1">
                      {unreadCallChatCount > 0 && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-rose-500 text-white tabular-nums">
                          +{unreadCallChatCount}
                        </span>
                      )}
                      <span className="text-[10px] text-white/60">
                        {isCallChatEnabled ? 'Вкл' : 'Выкл'}
                      </span>
                    </span>
                  </button>

                  <div className="w-full px-2.5 py-2 rounded-xl text-xs flex items-center justify-between hover:bg-white/5 text-white">
                    <span className="flex items-center gap-2 min-w-0 pr-2">
                      {isCallChatEnabled ? (
                        <MessageSquare className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : (
                        <MessageSquareOff className="w-4 h-4 text-rose-400 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="font-medium truncate">Разрешить чат в звонке</div>
                        <div className="text-[10px] text-white/50 truncate">
                          {activeCallChat?.type === 'direct'
                            ? 'Личный диалог'
                            : activeCallChat?.type === 'group'
                            ? 'Для группы'
                            : 'Для канала'}
                        </div>
                      </div>
                    </span>
                    {canManageCallChat ? (
                      <Toggle
                        size="sm"
                        dark
                        checked={isCallChatEnabled}
                        ariaLabel="Разрешить чат в звонке"
                        onChange={async (checked) => {
                          if (activeCall?.chatId) {
                            setCallChatError(null);
                            try {
                              await setChatCallChatEnabled(activeCall.chatId, checked);
                            } catch (err: any) {
                              setCallChatError(
                                err?.message || 'Не удалось изменить настройку чата в звонке'
                              );
                            }
                          }
                        }}
                      />
                    ) : (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-white/10 text-white/50 shrink-0">
                        {isCallChatEnabled ? 'Разрешён' : 'Выключен'}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (isRecordingCall) {
                        void stopCallRecording();
                      } else {
                        void startCallRecording();
                      }
                      setShowCallMenu(false);
                    }}
                    className={`w-full px-2.5 py-2 rounded-xl text-xs flex items-center justify-between cursor-pointer ${
                      isRecordingCall
                        ? 'bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 font-semibold'
                        : 'hover:bg-white/10 text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      {isRecordingCall ? (
                        <Square className="w-4 h-4 text-rose-400 fill-current" />
                      ) : (
                        <Disc className="w-4 h-4 text-rose-400" />
                      )}
                      <span>{isRecordingCall ? 'Остановить запись' : 'Запись звонка'}</span>
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-md tabular-nums ${
                        isRecordingCall
                          ? 'bg-rose-500 text-white'
                          : 'bg-white/10 text-white/70'
                      }`}
                    >
                      {isRecordingCall ? formatDuration(callRecordSeconds) : 'Выкл'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowCallMenu(false);
                      window.dispatchEvent(new CustomEvent('mender:open-recordings-folder'));
                    }}
                    className="w-full px-2.5 py-2 rounded-xl text-xs flex items-center justify-between hover:bg-white/10 text-white cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <FolderLock className="w-4 h-4 text-[#A78BFA]" />
                      <span>Папка записей</span>
                    </span>
                    <span className="text-[10px] text-white/60">Открыть</span>
                  </button>
                  <button
                    type="button"
                    onClick={toggleSpeakerphone}
                    className="w-full px-2.5 py-2 rounded-xl text-xs flex items-center justify-between hover:bg-white/10 text-white cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      {isSpeakerOn ? (
                        <Volume2 className="w-4 h-4 text-[#A78BFA]" />
                      ) : (
                        <VolumeX className="w-4 h-4 text-white/60" />
                      )}
                      <span>Динамик / Громкая связь</span>
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                        isSpeakerOn ? 'bg-[#6351FF]/35 text-[#D5DAFF]' : 'bg-white/10 text-white/60'
                      }`}
                    >
                      {isSpeakerOn ? 'Вкл' : 'Выкл'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      await switchCamera();
                      await refreshAvailableCameras();
                    }}
                    className="w-full px-2.5 py-2 rounded-xl text-xs flex items-center justify-between hover:bg-white/10 text-white cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <RefreshCw className="w-4 h-4 text-[#A78BFA]" />
                      <span>Переключить камеру</span>
                    </span>
                    <span className="text-[10px] text-white/70">
                      {cameraFacingMode === 'user' ? 'Фронт.' : 'Осн.'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setLayoutMode(prev => (prev === 'pip' ? 'grid' : 'pip'));
                      setShowCallMenu(false);
                    }}
                    className="w-full px-2.5 py-2 rounded-xl text-xs flex items-center justify-between hover:bg-white/10 text-white cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      {layoutMode === 'pip' ? (
                        <LayoutGrid className="w-4 h-4 text-[#A78BFA]" />
                      ) : (
                        <PictureInPicture2 className="w-4 h-4 text-[#A78BFA]" />
                      )}
                      <span>Режим отображения</span>
                    </span>
                    <span className="text-[10px] text-white/70">
                      {layoutMode === 'pip' ? 'Сетка' : 'Докладчик'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowCallMenu(false);
                      void reconnectCall();
                    }}
                    className="w-full px-2.5 py-2 rounded-xl text-xs flex items-center gap-2 hover:bg-white/10 text-white cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4 text-emerald-400" />
                    <span>Переподключить связь</span>
                  </button>
                </div>

                {/* Microphones List */}
                {availableMics.length > 0 && (
                  <div className="pt-2 border-t border-white/10 space-y-1">
                    <div className="px-1 text-[10px] font-bold uppercase tracking-wider text-white/50 flex items-center gap-1.5">
                      <Mic className="w-3 h-3" />
                      <span>Микрофон</span>
                    </div>
                    {availableMics.map((mic, idx) => (
                      <button
                        key={mic.deviceId || idx}
                        type="button"
                        onClick={async () => {
                          await switchMicrophone(mic.deviceId);
                          setShowCallMenu(false);
                        }}
                        className={`w-full px-2.5 py-1.5 rounded-xl text-xs flex items-center justify-between cursor-pointer ${
                          selectedMicId === mic.deviceId
                            ? 'bg-[#6351FF]/30 text-white font-semibold'
                            : 'hover:bg-white/10 text-white/80'
                        }`}
                      >
                        <span className="truncate pr-2">
                          {mic.label || `Микрофон #${idx + 1}`}
                        </span>
                        {selectedMicId === mic.deviceId && (
                          <Check className="w-3.5 h-3.5 text-[#A78BFA] shrink-0" />
                        )}
                      </button>
                    ))}
                  </div>
                )}

                {/* Cameras List */}
                {availableCameras.length > 0 && (
                  <div className="pt-2 border-t border-white/10 space-y-1">
                    <div className="px-1 text-[10px] font-bold uppercase tracking-wider text-white/50 flex items-center gap-1.5">
                      <Camera className="w-3 h-3" />
                      <span>Камера</span>
                    </div>
                    {availableCameras.map((cam, idx) => (
                      <button
                        key={cam.deviceId || idx}
                        type="button"
                        onClick={async () => {
                          await switchCamera(cam.deviceId);
                          setShowCallMenu(false);
                        }}
                        className={`w-full px-2.5 py-1.5 rounded-xl text-xs flex items-center justify-between cursor-pointer ${
                          selectedCameraId === cam.deviceId
                            ? 'bg-[#6351FF]/30 text-white font-semibold'
                            : 'hover:bg-white/10 text-white/80'
                        }`}
                      >
                        <span className="truncate pr-2">
                          {cam.label || `Камера #${idx + 1}`}
                        </span>
                        {selectedCameraId === cam.deviceId && (
                          <Check className="w-3.5 h-3.5 text-[#A78BFA] shrink-0" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 5. Сбросить звонок */}
          <button
            type="button"
            onClick={async () => {
              if (isRecordingCall) await stopCallRecording();
              declineOrEndCall();
            }}
            className="w-12 h-12 rounded-full bg-[#EF4444] hover:bg-[#DC2626] text-white shadow-[0_0_24px_rgba(239,68,68,0.65)] flex items-center justify-center transition-all cursor-pointer"
            title="Сбросить звонок"
            aria-label="Сбросить звонок"
          >
            <PhoneOff className="w-5 h-5" />
          </button>
        </div>

        {/* Zoom / Discord Screen Share Source & Quality Selector Modal */}
        {showScreenShareModal && (
          <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4">
            <div className="w-full max-w-md rounded-3xl bg-[#11142D] border border-white/15 p-6 shadow-2xl text-white space-y-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#6351FF]/20 border border-[#6351FF]/40 flex items-center justify-center text-[#A78BFA]">
                    <Monitor className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="text-base font-bold">Демонстрация экрана</h4>
                    <p className="text-xs text-[#9AA3D4]">
                      Выберите тип источника и качество потока WebRTC
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowScreenShareModal(false)}
                  className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/80 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Source Type Selection */}
              <div className="space-y-2">
                <label className="text-xs font-semibold text-[#B4BCE6]">
                  Что вы хотите показать?
                </label>
                <div className="grid grid-cols-3 gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      setScreenOptions(prev => ({ ...prev, surface: 'monitor' }))
                    }
                    className={`p-3 rounded-2xl border text-center flex flex-col items-center gap-1.5 transition-all cursor-pointer ${
                      screenOptions.surface === 'monitor'
                        ? 'bg-[#6351FF]/25 border-[#6351FF] text-white'
                        : 'bg-white/5 border-white/10 text-[#B4BCE6] hover:bg-white/10'
                    }`}
                  >
                    <Monitor className="w-5 h-5 text-[#A78BFA]" />
                    <span className="text-xs font-semibold">Весь экран</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setScreenOptions(prev => ({ ...prev, surface: 'window' }))
                    }
                    className={`p-3 rounded-2xl border text-center flex flex-col items-center gap-1.5 transition-all cursor-pointer ${
                      screenOptions.surface === 'window'
                        ? 'bg-[#6351FF]/25 border-[#6351FF] text-white'
                        : 'bg-white/5 border-white/10 text-[#B4BCE6] hover:bg-white/10'
                    }`}
                  >
                    <AppWindow className="w-5 h-5 text-[#A78BFA]" />
                    <span className="text-xs font-semibold">Окно</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setScreenOptions(prev => ({ ...prev, surface: 'browser' }))
                    }
                    className={`p-3 rounded-2xl border text-center flex flex-col items-center gap-1.5 transition-all cursor-pointer ${
                      screenOptions.surface === 'browser'
                        ? 'bg-[#6351FF]/25 border-[#6351FF] text-white'
                        : 'bg-white/5 border-white/10 text-[#B4BCE6] hover:bg-white/10'
                    }`}
                  >
                    <Globe className="w-5 h-5 text-[#A78BFA]" />
                    <span className="text-xs font-semibold">Вкладка</span>
                  </button>
                </div>
              </div>

              {/* Resolution & Frame Rate */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-[#B4BCE6]">Разрешение</label>
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-white/5 border border-white/10">
                    {(['1080p', '720p'] as const).map(res => (
                      <button
                        key={res}
                        type="button"
                        onClick={() =>
                          setScreenOptions(prev => ({ ...prev, resolution: res }))
                        }
                        className={`py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                          screenOptions.resolution === res
                            ? 'bg-[#6351FF] text-white'
                            : 'text-[#B4BCE6] hover:text-white'
                        }`}
                      >
                        {res}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-[#B4BCE6]">Частота кадров</label>
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-white/5 border border-white/10">
                    {([30, 60] as const).map(fpsVal => (
                      <button
                        key={fpsVal}
                        type="button"
                        onClick={() =>
                          setScreenOptions(prev => ({ ...prev, fps: fpsVal }))
                        }
                        className={`py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                          screenOptions.fps === fpsVal
                            ? 'bg-[#6351FF] text-white'
                            : 'text-[#B4BCE6] hover:text-white'
                        }`}
                      >
                        {fpsVal} FPS
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* System Audio Toggle */}
              <div
                onClick={() =>
                  setScreenOptions(prev => ({
                    ...prev,
                    includeSystemAudio: !prev.includeSystemAudio,
                  }))
                }
                className="flex items-center justify-between gap-3 p-3 rounded-2xl bg-white/5 border border-white/10 cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Sparkles className="w-4 h-4 text-[#A78BFA] shrink-0" />
                  <div>
                    <div className="text-xs font-bold text-white">Передавать звук компьютера</div>
                    <div className="text-[11px] text-[#9AA3D4]">
                      Собеседник услышит звук из выбранной вкладки или экрана
                    </div>
                  </div>
                </div>
                <div onClick={e => e.stopPropagation()} className="shrink-0">
                  <Toggle
                    size="sm"
                    dark
                    checked={screenOptions.includeSystemAudio}
                    ariaLabel="Передавать звук компьютера"
                    onChange={checked =>
                      setScreenOptions(prev => ({
                        ...prev,
                        includeSystemAudio: checked,
                      }))
                    }
                  />
                </div>
              </div>

              {/* Actions */}
              <div className="flex items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setShowScreenShareModal(false)}
                  className="flex-1 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
                >
                  Отмена
                </button>
                <button
                  type="button"
                  onClick={handleStartScreenShareConfirm}
                  className="flex-1 py-2.5 rounded-xl bg-[#6351FF] hover:bg-[#523EE8] text-xs font-bold text-white shadow-lg shadow-[#6351FF]/40 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Monitor className="w-4 h-4" />
                  <span>Выбрать экран</span>
                </button>
              </div>
            </div>
          </div>
        )}
        {/* Floating In-Call Chat Panel (Zoom / Discord style — draggable by header) */}
        {showCallChat && (
          <div
            ref={callChatDrag.cardRef}
            style={{
              transform: `translate3d(${callChatDrag.offset.x}px, ${callChatDrag.offset.y}px, 0)`,
            }}
            className={`fixed right-3 sm:right-6 top-20 bottom-24 w-[min(380px,calc(100vw-24px))] z-30 rounded-3xl bg-[#0F112A]/95 backdrop-blur-2xl border border-white/20 shadow-2xl shadow-black/80 flex flex-col overflow-hidden text-white ${
              callChatDrag.isDragging ? 'ring-2 ring-[#8B5CF6]/70' : ''
            }`}
          >
            {/* Chat Panel Header */}
            <div
              onPointerDown={callChatDrag.onPointerDown}
              title="Потяните за шапку, чтобы переместить чат"
              className={`px-4 py-3 bg-white/5 border-b border-white/10 flex items-center justify-between gap-2 shrink-0 select-none touch-none ${
                callChatDrag.isDragging ? 'cursor-grabbing' : 'cursor-grab'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <GripVertical className="w-4 h-4 text-white/35 shrink-0 -ml-1" />
                <div className="w-8 h-8 rounded-xl bg-[#6351FF]/25 border border-[#6351FF]/50 flex items-center justify-center text-[#A78BFA] shrink-0">
                  <MessageSquare className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h4 className="text-sm font-bold truncate">Чат звонка</h4>
                    <span className="px-1.5 py-0.5 rounded-md bg-white/10 text-[10px] font-semibold text-white/70">
                      {activeCallChat?.type === 'direct'
                        ? 'Личный'
                        : activeCallChat?.type === 'group'
                        ? 'Группа'
                        : 'Канал'}
                    </span>
                  </div>
                  <p className="text-[10px] text-white/50 truncate">
                    {isCallChatEnabled ? 'Сообщения видны участникам звонка' : 'Чат выключен'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0" data-no-drag="true">
                {canManageCallChat && (
                  <div
                    data-no-drag="true"
                    className="flex items-center gap-1 px-2 py-1 rounded-xl bg-white/5 border border-white/10"
                    title="Включить / Выключить чат для всех"
                  >
                    <span className="text-[10px] font-semibold text-white/70">
                      {isCallChatEnabled ? 'Вкл' : 'Выкл'}
                    </span>
                    <Toggle
                      size="sm"
                      dark
                      checked={isCallChatEnabled}
                      ariaLabel="Включить / выключить чат звонка"
                      onChange={async (checked) => {
                        if (activeCall?.chatId) {
                          setCallChatError(null);
                          try {
                            await setChatCallChatEnabled(activeCall.chatId, checked);
                          } catch (err: any) {
                            setCallChatError(
                              err?.message || 'Не удалось изменить настройку чата в звонке'
                            );
                          }
                        }
                      }}
                    />
                  </div>
                )}
                <button
                  type="button"
                  data-no-drag="true"
                  onClick={() => setShowCallChat(false)}
                  className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/70 hover:text-white cursor-pointer"
                  title="Закрыть чат"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Error Notification */}
            {callChatError && (
              <div className="px-3 py-1.5 bg-rose-500/20 border-b border-rose-500/30 text-[11px] text-rose-200 flex items-center justify-between">
                <span>{callChatError}</span>
                <button
                  type="button"
                  onClick={() => setCallChatError(null)}
                  className="text-white/60 hover:text-white cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            {/* Chat Body */}
            {!isCallChatEnabled ? (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3">
                <div className="w-14 h-14 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center text-white/40">
                  <MessageSquareOff className="w-7 h-7" />
                </div>
                <div>
                  <h5 className="text-sm font-bold text-white">Чат звонка выключен</h5>
                  <p className="text-xs text-white/50 mt-1 max-w-xs">
                    {canManageCallChat
                      ? 'Вы можете включить чат обратно переключателем выше или кнопкой ниже.'
                      : 'Создатель или администраторы отключили текстовый чат в данном звонке.'}
                  </p>
                </div>
                {canManageCallChat && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (activeCall?.chatId) {
                        setCallChatError(null);
                        try {
                          await setChatCallChatEnabled(activeCall.chatId, true);
                        } catch (err: any) {
                          setCallChatError(
                            err?.message || 'Не удалось включить чат в звонке'
                          );
                        }
                      }
                    }}
                    className="px-4 py-2 rounded-xl bg-[#6351FF] hover:bg-[#523EE8] text-xs font-bold text-white shadow-lg shadow-[#6351FF]/40 cursor-pointer"
                  >
                    Включить чат звонка
                  </button>
                )}
              </div>
            ) : (
              <>
                {/* Messages List */}
                <div
                  ref={callChatScrollRef}
                  className="flex-1 overflow-y-auto p-4 space-y-3 min-h-0"
                >
                  {(!activeCallChatMessages || activeCallChatMessages.length === 0) ? (
                    <div className="h-full flex flex-col items-center justify-center text-center p-4 text-white/40">
                      <MessageSquare className="w-8 h-8 mb-2 opacity-40" />
                      <p className="text-xs">Сообщений в звонке пока нет</p>
                      <p className="text-[11px] text-white/30 mt-0.5">
                        Напишите сообщение собеседникам во время разговора
                      </p>
                    </div>
                  ) : (
                    activeCallChatMessages.map((msg) => {
                      const isMe = Boolean(profile && msg.senderId === profile.uid);
                      const timeStr = msg.createdAt?.seconds
                        ? new Date(msg.createdAt.seconds * 1000).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : 'сейчас';
                      return (
                        <div
                          key={msg.messageId}
                          className={`flex items-end gap-2 ${isMe ? 'flex-row-reverse' : 'flex-row'}`}
                        >
                          {!isMe && (
                            <img
                              src={msg.senderAvatar || '/icon.svg'}
                              alt={msg.senderName}
                              className="w-7 h-7 rounded-full object-cover ring-1 ring-white/20 shrink-0"
                            />
                          )}
                          <div
                            className={`max-w-[78%] rounded-2xl px-3 py-2 text-xs shadow-md ${
                              isMe
                                ? 'bg-[#6351FF] text-white rounded-br-xs'
                                : 'bg-white/10 text-white rounded-bl-xs border border-white/10'
                            }`}
                          >
                            {!isMe && (
                              <div className="text-[10px] font-bold text-[#A78BFA] mb-0.5 truncate">
                                {msg.senderName}
                              </div>
                            )}
                            <p className="break-words whitespace-pre-wrap leading-relaxed select-text">
                              {msg.content}
                            </p>
                            <div
                              className={`text-[9px] mt-1 tabular-nums text-right ${
                                isMe ? 'text-indigo-200/80' : 'text-white/40'
                              }`}
                            >
                              {timeStr}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Composer Form */}
                <form
                  onSubmit={handleSendCallChatMessage}
                  className="p-3 bg-white/5 border-t border-white/10 flex items-center gap-2 shrink-0"
                >
                  <input
                    type="text"
                    value={callChatText}
                    onChange={(e) => setCallChatText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleSendCallChatMessage();
                      }
                    }}
                    placeholder="Написать в чат звонка..."
                    maxLength={2000}
                    className="flex-1 bg-black/40 border border-white/15 focus:border-[#6351FF] rounded-xl px-3 py-2 text-xs text-white placeholder-white/40 outline-none transition-colors"
                  />
                  <button
                    type="submit"
                    disabled={!callChatText.trim() || isSendingCallChat}
                    className="w-9 h-9 rounded-xl bg-[#6351FF] hover:bg-[#523EE8] disabled:opacity-40 disabled:hover:bg-[#6351FF] text-white flex items-center justify-center transition-all cursor-pointer shrink-0 shadow-md shadow-[#6351FF]/40"
                    title="Отправить"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              </>
            )}
          </div>
        )}

      </div>
    </div>
      )}
    </>
  );
};
