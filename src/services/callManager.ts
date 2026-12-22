import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  CallConnectionState,
  CallSession,
  Chat,
  ChatMember,
  IceCandidateDoc,
  ScreenShareOptions,
  UserPublic,
} from '../types';
import { sanitizeId } from '../utils/crypto';
import { resolveApiUrl } from '../utils/api';
import { unlockCallAudioPlayback } from '../utils/soundEffects';
import {
  requestNativeCallPermissions,
  subscribeNativeCallPlatformEvents,
  syncBackgroundCallPlatforms,
  syncNativeSpeakerphone,
} from '../utils/backgroundCall';

export interface GroupCallParticipant {
  uid: string;
  displayName: string;
  avatarUrl: string;
  status: 'ringing' | 'connected' | 'ended';
  callId: string;
}

export interface CallManagerSnapshot {
  activeCall: CallSession | null;
  callConnectionState: CallConnectionState;
  localStream: MediaStream | null;
  localCameraStream: MediaStream | null;
  localScreenStream: MediaStream | null;
  remoteStream: MediaStream | null;
  isAudioMuted: boolean;
  isVideoMuted: boolean;
  isScreenSharing: boolean;
  isSpeakerOn: boolean;
  isCallMinimized: boolean;
  isAudioAutoplayBlocked: boolean;
  callConnectedAtMs: number;
  cameraFacingMode: 'user' | 'environment';
  availableCameras: MediaDeviceInfo[];
  selectedCameraId: string;
  availableMics: MediaDeviceInfo[];
  selectedMicId: string;
  callMicError: string | null;
  callScreenShareError: string | null;
  groupCallParticipants: GroupCallParticipant[];
}

export interface CallManagerRuntimeContext {
  uid: string | null;
  profile: UserPublic | null;
  hasCloudAuth: boolean;
  usersDirectory: UserPublic[];
  isOnline: boolean;
  latestIdToken: string;
  checkNetworkNow?: () => Promise<boolean>;
}

const FALLBACK_RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun4.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
  iceCandidatePoolSize: 10,
};

const RECONNECT_BACKOFF_MS = [2500, 6000, 12000, 20000, 30000];

function extractCallTimestampMs(ts: any, idWithTimestamp?: string): number {
  if (ts !== null && ts !== undefined) {
    if (typeof ts === 'number') return Number.isFinite(ts) && ts > 0 ? ts : 0;
    if (ts instanceof Date) return Number.isFinite(ts.getTime()) ? ts.getTime() : 0;
    if (typeof ts === 'string') {
      const parsed = Date.parse(ts);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    }
    if (typeof ts === 'object') {
      if (typeof ts.toMillis === 'function') {
        try {
          const ms = ts.toMillis();
          return Number.isFinite(ms) && ms > 0 ? ms : 0;
        } catch {
          return 0;
        }
      }
      if (typeof ts.seconds === 'number') {
        return ts.seconds * 1000 + Math.floor((ts.nanoseconds || 0) / 1e6);
      }
      if (typeof ts._seconds === 'number') {
        return ts._seconds * 1000 + Math.floor((ts._nanoseconds || 0) / 1e6);
      }
    }
  }
  if (idWithTimestamp) {
    const match = idWithTimestamp.match(/_(\d{12,14})(?:_|$)/);
    if (match?.[1]) {
      const num = Number(match[1]);
      if (Number.isFinite(num) && num > 0) return num;
    }
  }
  return 0;
}

async function getDynamicRtcConfig(): Promise<RTCConfiguration> {
  try {
    const idToken = await auth.currentUser?.getIdToken?.();
    if (!idToken) return FALLBACK_RTC_CONFIG;

    const res = await fetch(resolveApiUrl('/api/turn-credentials'), {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return FALLBACK_RTC_CONFIG;

    const data = (await res.json()) as { iceServers?: RTCIceServer[] };
    if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
      return {
        iceServers: data.iceServers,
        iceCandidatePoolSize: 10,
      };
    }
  } catch {
    // Fallback gracefully to STUN when offline or endpoint unavailable
  }
  return FALLBACK_RTC_CONFIG;
}

/**
 * Independent Call Manager singleton.
 * Owns WebRTC peer connection, media streams, persistent remote audio element,
 * signaling listeners, reconnect scheduler, and duplicate-call guards outside React pages.
 */
class MenderCallManager {
  private listeners = new Set<() => void>();
  private snapshot: CallManagerSnapshot = {
    activeCall: null,
    callConnectionState: 'idle',
    localStream: null,
    localCameraStream: null,
    localScreenStream: null,
    remoteStream: null,
    isAudioMuted: false,
    isVideoMuted: false,
    isScreenSharing: false,
    isSpeakerOn: true,
    isCallMinimized: false,
    isAudioAutoplayBlocked: false,
    callConnectedAtMs: 0,
    cameraFacingMode: 'user',
    availableCameras: [],
    selectedCameraId: '',
    availableMics: [],
    selectedMicId: '',
    callMicError: null,
    callScreenShareError: null,
    groupCallParticipants: [],
  };

  private runtime: CallManagerRuntimeContext = {
    uid: null,
    profile: null,
    hasCloudAuth: false,
    usersDirectory: [],
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
    latestIdToken: '',
  };

  private peerConnection: RTCPeerConnection | null = null;
  private localStream: MediaStream | null = null;
  private cameraStream: MediaStream | null = null;
  private screenStream: MediaStream | null = null;
  private screenMixAudioCtx: AudioContext | null = null;
  private screenMixedAudioTrack: MediaStreamTrack | null = null;
  private remoteStream: MediaStream | null = null;
  private callUnsub: (() => void) | null = null;
  private candidatesUnsub: (() => void) | null = null;
  private groupCallUnsubs: Array<() => void> = [];
  private pendingCandidates: RTCIceCandidateInit[] = [];
  private lastHandledOfferSdp = '';
  private lastHandledAnswerSdp = '';
  private pendingRenegotiation = false;
  private iceRestartAttempted = false;
  private reconnectRetryTimer: number | null = null;
  private reconnectAttemptCount = 0;
  private isStartingCall = false;
  private isAcceptingCall = false;
  private globalListenersBound = false;
  private platformCleanup: (() => void) | null = null;
  private remoteAudioEl: HTMLAudioElement | null = null;
  private lastIncomingCallForDecline: CallSession | null = null;
  private onClearIncomingCall: (() => void) | null = null;

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  public getSnapshot = (): CallManagerSnapshot => this.snapshot;

  public hasActiveCall(): boolean {
    return Boolean(this.snapshot.activeCall && this.snapshot.activeCall.status !== 'ended');
  }

  public getConnectedAtMs(): number {
    return this.snapshot.callConnectedAtMs;
  }

  public registerIncomingCallClearer(cb: (() => void) | null): void {
    this.onClearIncomingCall = cb;
  }

  public setLatestIncomingCall(call: CallSession | null): void {
    this.lastIncomingCallForDecline = call;
  }

  public syncRuntimeContext(patch: Partial<CallManagerRuntimeContext>): void {
    const prevOnline = this.runtime.isOnline;
    this.runtime = { ...this.runtime, ...patch };
    this.ensureGlobalListeners();

    if (patch.isOnline === true && !prevOnline) {
      this.handleNetworkOnline();
    }
    if (this.hasActiveCall()) {
      this.syncPlatforms();
    }
  }

  private emit(): void {
    this.listeners.forEach(fn => {
      try {
        fn();
      } catch {
        // ignore listener failure
      }
    });
  }

  private updateSnapshot(patch: Partial<CallManagerSnapshot>, syncPlatformBridge = true): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.emit();
    if (syncPlatformBridge) {
      this.syncPlatforms();
    }
  }

  private ensurePersistentAudioElement(): HTMLAudioElement | null {
    if (typeof document === 'undefined') return null;
    if (this.remoteAudioEl && document.body?.contains(this.remoteAudioEl)) {
      return this.remoteAudioEl;
    }

    const existing = document.getElementById('mender-persistent-call-audio') as HTMLAudioElement | null;
    if (existing) {
      this.remoteAudioEl = existing;
      return existing;
    }

    const el = document.createElement('audio');
    el.id = 'mender-persistent-call-audio';
    el.autoplay = true;
    el.setAttribute('playsinline', '');
    // Offscreen rather than display:none so Chromium/WebKit always keeps audio alive
    el.style.position = 'fixed';
    el.style.width = '1px';
    el.style.height = '1px';
    el.style.opacity = '0';
    el.style.pointerEvents = 'none';
    el.style.left = '-9999px';
    el.style.top = '-9999px';
    el.addEventListener('pause', () => {
      if (this.hasActiveCall() && this.remoteStream && !this.shouldSilenceRemoteAudio()) {
        const hasLive = this.remoteStream.getAudioTracks().some(t => t.readyState === 'live');
        if (hasLive) {
          el.play().catch(() => {
            if (!this.snapshot.isAudioAutoplayBlocked) {
              this.updateSnapshot({ isAudioAutoplayBlocked: true }, false);
            }
          });
        }
      }
    });
    document.body?.appendChild(el);
    this.remoteAudioEl = el;
    return el;
  }

  private isCallerSide(): boolean {
    const { activeCall } = this.snapshot;
    const uid = this.runtime.uid;
    return Boolean(activeCall && uid && activeCall.callerId === uid);
  }

  private isRemoteAudioMuted(): boolean {
    const { activeCall } = this.snapshot;
    if (!activeCall) return false;
    return Boolean(this.isCallerSide() ? activeCall.calleeAudioMuted : activeCall.callerAudioMuted);
  }

  private shouldSilenceRemoteAudio(): boolean {
    return !this.snapshot.isSpeakerOn || this.isRemoteAudioMuted();
  }

  public tryPlayRemoteAudio = async (): Promise<void> => {
    const audioEl = this.ensurePersistentAudioElement();
    if (!audioEl) return;

    const stream = this.remoteStream;
    if (!stream) {
      audioEl.muted = true;
      audioEl.volume = 0;
      audioEl.pause();
      if (this.snapshot.isAudioAutoplayBlocked) {
        this.updateSnapshot({ isAudioAutoplayBlocked: false }, false);
      }
      return;
    }

    const liveAudioTracks = stream.getAudioTracks().filter(t => t.readyState === 'live');
    if (liveAudioTracks.length === 0) {
      audioEl.muted = true;
      audioEl.volume = 0;
      return;
    }

    const currentAudioTracks = (audioEl.srcObject as MediaStream | null)?.getAudioTracks() || [];
    const sameAudio =
      currentAudioTracks.length === liveAudioTracks.length &&
      currentAudioTracks.every((t, i) => t.id === liveAudioTracks[i]?.id);

    if (!sameAudio) {
      audioEl.srcObject = new MediaStream(liveAudioTracks);
    }

    if (this.shouldSilenceRemoteAudio()) {
      audioEl.muted = true;
      audioEl.volume = 0;
      if (this.snapshot.isAudioAutoplayBlocked) {
        this.updateSnapshot({ isAudioAutoplayBlocked: false }, false);
      }
      return;
    }

    audioEl.muted = false;
    audioEl.volume = 1.0;
    try {
      await audioEl.play();
      if (this.snapshot.isAudioAutoplayBlocked) {
        this.updateSnapshot({ isAudioAutoplayBlocked: false }, false);
      }
    } catch {
      if (!this.snapshot.isAudioAutoplayBlocked) {
        this.updateSnapshot({ isAudioAutoplayBlocked: true }, false);
      }
    }
  };

  public ensureGlobalListeners(): void {
    if (this.globalListenersBound || typeof window === 'undefined') return;
    this.globalListenersBound = true;

    this.platformCleanup = subscribeNativeCallPlatformEvents({
      onCallAction: action => {
        if (action === 'toggle_mute') {
          this.toggleMuteAudio();
        } else if (action === 'toggle_speaker') {
          this.toggleSpeakerphone();
        } else if (action === 'toggle_camera') {
          void this.toggleMuteVideo();
        } else if (action === 'end_call') {
          void this.declineOrEndCall();
        } else if (action === 'open_call') {
          this.setIsCallMinimized(false);
        } else if (action === 'app_quitting') {
          this.sendCallEndBeacon();
          void this.declineOrEndCall();
        }
      },
      onPowerEvent: event => {
        if (event === 'resume' || event === 'unlock-screen') {
          void this.recoverAudioAndConnectionOnResume();
        }
      },
      onTaskRemoved: () => {
        // Android calls this only when Activity/WebView is destroyed or task is removed
        this.sendCallEndBeacon();
        this.cleanupCallResources();
      },
    });

    window.addEventListener('mender:visibility-resume', () => {
      void this.recoverAudioAndConnectionOnResume();
    });
    window.addEventListener('online', () => {
      this.handleNetworkOnline();
    });
    window.addEventListener('beforeunload', () => {
      this.sendCallEndBeacon();
      void syncBackgroundCallPlatforms(null);
    });
    window.addEventListener('pagehide', (e: PageTransitionEvent) => {
      // Do NOT end call on bfcache/tab suspend — only real process unload
      if (e.persisted) return;
      this.sendCallEndBeacon();
      void syncBackgroundCallPlatforms(null);
    });
    window.addEventListener(
      'pointerdown',
      () => {
        if (this.hasActiveCall() && this.snapshot.isAudioAutoplayBlocked) {
          unlockCallAudioPlayback();
          void this.tryPlayRemoteAudio();
        }
      },
      { passive: true }
    );
    window.addEventListener(
      'keydown',
      () => {
        if (this.hasActiveCall() && this.snapshot.isAudioAutoplayBlocked) {
          unlockCallAudioPlayback();
          void this.tryPlayRemoteAudio();
        }
      },
      { passive: true }
    );
  }

  public setIsCallMinimized = (minimized: boolean): void => {
    // Closing/minimizing call UI NEVER ends the call
    if (this.snapshot.isCallMinimized === minimized) return;
    this.updateSnapshot({ isCallMinimized: minimized }, false);
    if (!minimized && this.hasActiveCall()) {
      void this.tryPlayRemoteAudio();
    }
  };

  public clearCallScreenShareError = (): void => {
    if (this.snapshot.callScreenShareError) {
      this.updateSnapshot({ callScreenShareError: null }, false);
    }
  };

  private teardownScreenAudioMixer(): void {
    if (this.screenMixedAudioTrack) {
      try {
        this.screenMixedAudioTrack.stop();
      } catch {
        // ignore
      }
      this.screenMixedAudioTrack = null;
    }
    if (this.screenMixAudioCtx) {
      try {
        void this.screenMixAudioCtx.close();
      } catch {
        // ignore
      }
      this.screenMixAudioCtx = null;
    }
  }

  private getActiveMicAudioTracks(): MediaStreamTrack[] {
    const mixedId = this.screenMixedAudioTrack?.id;
    const screenAudioIds = new Set(
      (this.screenStream?.getAudioTracks() || []).map(t => t.id)
    );
    const camTracks = (this.cameraStream?.getAudioTracks() || []).filter(
      t => t.readyState === 'live' && t.id !== mixedId && !screenAudioIds.has(t.id)
    );
    if (camTracks.length > 0) return camTracks;
    return (this.localStream?.getAudioTracks() || []).filter(
      t => t.readyState === 'live' && t.id !== mixedId && !screenAudioIds.has(t.id)
    );
  }

  private resolvePeerInfo(call: CallSession): { peerName: string; peerAvatar: string } {
    const uid = this.runtime.uid;
    const isCaller = Boolean(uid && call.callerId === uid);
    const peerUid = isCaller ? call.calleeId : call.callerId;
    const peerUser = this.runtime.usersDirectory.find(u => u.uid === peerUid);
    const isGroup = this.snapshot.groupCallParticipants.length > 1;
    return {
      peerName: isGroup ? call.callerName : peerUser?.displayName || call.callerName || 'Собеседник',
      peerAvatar: isGroup ? call.callerAvatar : peerUser?.avatarUrl || call.callerAvatar || '',
    };
  }

  private syncPlatforms(): void {
    const call = this.snapshot.activeCall;
    if (!call || call.status === 'ended') {
      void syncBackgroundCallPlatforms(null);
      return;
    }

    const { peerName, peerAvatar } = this.resolvePeerInfo(call);
    const statusText =
      call.status === 'ringing'
        ? 'Вызов...'
        : this.snapshot.callConnectionState === 'reconnecting'
        ? 'Переподключение...'
        : this.snapshot.callConnectionState === 'connecting'
        ? 'Соединение...'
        : this.snapshot.callConnectionState === 'failed'
        ? 'Связь прервана'
        : 'На связи';

    const startedAtMs =
      this.snapshot.callConnectedAtMs ||
      extractCallTimestampMs(call.createdAt, call.callId) ||
      Date.now();

    void syncBackgroundCallPlatforms(
      {
        callId: call.callId,
        peerName,
        peerAvatar,
        callType: call.type,
        status: call.status,
        statusText,
        isAudioMuted: this.snapshot.isAudioMuted,
        isVideoMuted: this.snapshot.isVideoMuted,
        isSpeakerOn: this.snapshot.isSpeakerOn,
        isScreenSharing: this.snapshot.isScreenSharing,
        startedAtMs,
      },
      {
        onToggleMute: () => this.toggleMuteAudio(),
        onToggleCamera: () => void this.toggleMuteVideo(),
        onEndCall: () => void this.declineOrEndCall(),
      }
    );
  }

  public sendCallEndBeacon = (): void => {
    const targetCall = this.snapshot.activeCall;
    if (!targetCall || targetCall.status === 'ended') return;
    const token = this.runtime.latestIdToken;
    const extraIds = this.snapshot.groupCallParticipants
      .map(p => p.callId)
      .filter(id => id && id !== targetCall.callId);

    if (!token) return;
    try {
      void fetch(resolveApiUrl('/api/calls/end-beacon'), {
        method: 'POST',
        keepalive: true,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          callId: targetCall.callId,
          extraCallIds: extraIds,
        }),
      });
    } catch {
      // ignore network unload errors
    }
  };

  public refreshAvailableCameras = async (): Promise<void> => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices.filter(d => d.kind === 'videoinput');
      const currentTrack =
        this.cameraStream?.getVideoTracks()[0] || this.localStream?.getVideoTracks()[0];
      const activeDeviceId = currentTrack?.getSettings?.().deviceId;
      let nextSelected = this.snapshot.selectedCameraId;
      if (activeDeviceId) nextSelected = activeDeviceId;
      else if (videoInputs[0]?.deviceId && !nextSelected) nextSelected = videoInputs[0].deviceId;
      this.updateSnapshot(
        { availableCameras: videoInputs, selectedCameraId: nextSelected },
        false
      );
    } catch {
      // ignore enumeration errors
    }
  };

  public refreshAvailableMics = async (): Promise<void> => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const audioInputs = devices.filter(d => d.kind === 'audioinput');
      const currentTrack =
        this.cameraStream?.getAudioTracks()[0] || this.localStream?.getAudioTracks()[0];
      const activeDeviceId = currentTrack?.getSettings?.().deviceId;
      let nextSelected = this.snapshot.selectedMicId;
      if (activeDeviceId) nextSelected = activeDeviceId;
      else if (audioInputs[0]?.deviceId && !nextSelected) nextSelected = audioInputs[0].deviceId;
      this.updateSnapshot(
        { availableMics: audioInputs, selectedMicId: nextSelected },
        false
      );
    } catch {
      // ignore enumeration errors
    }
  };

  public cleanupCallResources = (): void => {
    if (this.reconnectRetryTimer !== null) {
      window.clearTimeout(this.reconnectRetryTimer);
      this.reconnectRetryTimer = null;
    }
    this.reconnectAttemptCount = 0;
    this.iceRestartAttempted = false;
    this.pendingCandidates = [];
    this.lastHandledOfferSdp = '';
    this.lastHandledAnswerSdp = '';
    this.pendingRenegotiation = false;

    if (this.callUnsub) {
      this.callUnsub();
      this.callUnsub = null;
    }
    if (this.candidatesUnsub) {
      this.candidatesUnsub();
      this.candidatesUnsub = null;
    }
    if (this.groupCallUnsubs.length > 0) {
      this.groupCallUnsubs.forEach(u => u());
      this.groupCallUnsubs = [];
    }

    if (this.peerConnection) {
      try {
        this.peerConnection.onconnectionstatechange = null;
        this.peerConnection.oniceconnectionstatechange = null;
        this.peerConnection.onsignalingstatechange = null;
        this.peerConnection.ontrack = null;
        this.peerConnection.onicecandidate = null;
        this.peerConnection.close();
      } catch {
        // ignore
      }
      this.peerConnection = null;
    }

    this.teardownScreenAudioMixer();

    if (this.screenStream) {
      this.screenStream.getTracks().forEach(t => {
        t.onended = null;
        t.stop();
      });
      this.screenStream = null;
    }
    if (this.cameraStream) {
      this.cameraStream.getTracks().forEach(t => t.stop());
      this.cameraStream = null;
    }
    if (this.localStream) {
      this.localStream.getTracks().forEach(t => t.stop());
      this.localStream = null;
    }
    this.remoteStream = null;

    if (this.remoteAudioEl) {
      this.remoteAudioEl.muted = true;
      this.remoteAudioEl.volume = 0;
      this.remoteAudioEl.pause();
      this.remoteAudioEl.srcObject = null;
    }

    this.updateSnapshot(
      {
        activeCall: null,
        callConnectionState: 'idle',
        localStream: null,
        localCameraStream: null,
        localScreenStream: null,
        remoteStream: null,
        isAudioMuted: false,
        isVideoMuted: false,
        isScreenSharing: false,
        isCallMinimized: false,
        isAudioAutoplayBlocked: false,
        callConnectedAtMs: 0,
        callMicError: null,
        callScreenShareError: null,
        groupCallParticipants: [],
      },
      true
    );
  };

  private async acquireMediaStreamSafe(
    wantVideo: boolean,
    facingMode: 'user' | 'environment' = 'user',
    deviceId?: string
  ): Promise<MediaStream> {
    let lastMicError: any = null;
    if (navigator.mediaDevices?.getUserMedia) {
      const videoConstraints: MediaTrackConstraints | boolean = wantVideo
        ? deviceId
          ? {
              deviceId: { exact: deviceId },
              width: { ideal: 1280 },
              height: { ideal: 720 },
              frameRate: { ideal: 30 },
            }
          : {
              facingMode: { ideal: facingMode },
              width: { ideal: 1280 },
              height: { ideal: 720 },
              frameRate: { ideal: 30 },
            }
        : false;

      const audioConstraints: MediaTrackConstraints = this.snapshot.selectedMicId
        ? {
            deviceId: { exact: this.snapshot.selectedMicId },
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          }
        : {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          };

      try {
        const media = await navigator.mediaDevices.getUserMedia({
          audio: audioConstraints,
          video: videoConstraints,
        });
        this.updateSnapshot({ callMicError: null }, false);
        await this.refreshAvailableCameras();
        await this.refreshAvailableMics();
        return media;
      } catch (err) {
        lastMicError = err;
        try {
          const genericVideo: MediaTrackConstraints | boolean = wantVideo
            ? {
                facingMode: { ideal: facingMode },
                width: { ideal: 1280 },
                height: { ideal: 720 },
                frameRate: { ideal: 30 },
              }
            : false;
          const media = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
            video: genericVideo,
          });
          this.updateSnapshot({ callMicError: null }, false);
          await this.refreshAvailableCameras();
          await this.refreshAvailableMics();
          return media;
        } catch (err2) {
          lastMicError = err2;
          try {
            const audioOnly = await navigator.mediaDevices.getUserMedia({
              audio: true,
              video: false,
            });
            this.updateSnapshot({ callMicError: null }, false);
            await this.refreshAvailableMics();
            return audioOnly;
          } catch (err3) {
            lastMicError = err3;
          }
        }
      }
    }

    const errName = String(lastMicError?.name || '');
    const micMsg =
      errName === 'NotAllowedError' || errName === 'PermissionDeniedError'
        ? 'Нет доступа к микрофону — собеседник вас не слышит. Разрешите микрофон в браузере и нажмите «Повторить».'
        : errName === 'NotFoundError' || errName === 'DevicesNotFoundError'
        ? 'Микрофон не найден — вы слышите собеседника, но он вас не слышит.'
        : errName === 'NotReadableError' || errName === 'TrackStartError'
        ? 'Микрофон занят другим приложением — закройте его и нажмите «Повторить».'
        : 'Микрофон недоступен — проверьте разрешения и нажмите «Повторить».';
    this.updateSnapshot({ callMicError: micMsg }, false);

    // Fallback silent stream so remote audio playback still establishes
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const dest = ctx.createMediaStreamDestination();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0;
      osc.connect(gain);
      gain.connect(dest);
      osc.start();
      return dest.stream;
    } catch {
      return new MediaStream();
    }
  }

  private async flushPendingIceCandidates(pc: RTCPeerConnection): Promise<void> {
    if (!pc.remoteDescription || this.pendingCandidates.length === 0) return;
    const queued = [...this.pendingCandidates];
    this.pendingCandidates = [];
    for (const cand of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {
        // ignore invalid or duplicate candidate
      }
    }
  }

  private syncRemoteStreamFromPc(pc: RTCPeerConnection, fallbackStream?: MediaStream): void {
    const receiverTracks = pc
      .getReceivers()
      .map(r => r.track)
      .filter((t): t is MediaStreamTrack => Boolean(t && t.readyState === 'live'));

    if (fallbackStream) {
      fallbackStream.getTracks().forEach(t => {
        if (t.readyState === 'live' && !receiverTracks.some(rt => rt.id === t.id)) {
          receiverTracks.push(t);
        }
      });
    }

    const nextStream = new MediaStream(receiverTracks);
    this.remoteStream = nextStream;
    this.updateSnapshot({ remoteStream: nextStream }, false);
    void this.tryPlayRemoteAudio();
  }

  private attachPeerTrackListeners(pc: RTCPeerConnection, inboundStream: MediaStream): void {
    pc.ontrack = event => {
      if (event.streams && event.streams[0]) {
        event.streams[0].getTracks().forEach(track => {
          inboundStream.addTrack(track);
          track.onunmute = () => this.syncRemoteStreamFromPc(pc, inboundStream);
          track.onmute = () => this.syncRemoteStreamFromPc(pc, inboundStream);
          track.onended = () => this.syncRemoteStreamFromPc(pc, inboundStream);
        });
      } else if (event.track) {
        inboundStream.addTrack(event.track);
        event.track.onunmute = () => this.syncRemoteStreamFromPc(pc, inboundStream);
        event.track.onmute = () => this.syncRemoteStreamFromPc(pc, inboundStream);
        event.track.onended = () => this.syncRemoteStreamFromPc(pc, inboundStream);
      }
      this.syncRemoteStreamFromPc(pc, inboundStream);
    };
  }

  private async setOutgoingVideoTrack(
    pc: RTCPeerConnection,
    newVideoTrack: MediaStreamTrack | null,
    streamForAddTrack?: MediaStream
  ): Promise<boolean> {
    let needsRenegotiation = false;
    const videoTransceiver = pc
      .getTransceivers()
      .find(t => t.receiver.track?.kind === 'video' || t.sender.track?.kind === 'video');
    const existingVideoSender =
      pc.getSenders().find(s => s.track?.kind === 'video') || videoTransceiver?.sender;

    if (existingVideoSender) {
      await existingVideoSender.replaceTrack(newVideoTrack);
      if (videoTransceiver && newVideoTrack && videoTransceiver.direction !== 'sendrecv') {
        videoTransceiver.direction = 'sendrecv';
        needsRenegotiation = true;
      }
    } else if (newVideoTrack) {
      const targetStream =
        streamForAddTrack || this.localStream || new MediaStream([newVideoTrack]);
      pc.addTrack(newVideoTrack, targetStream);
      needsRenegotiation = true;
    }

    return needsRenegotiation;
  }

  private async setOutgoingAudioTrack(
    pc: RTCPeerConnection,
    newAudioTrack: MediaStreamTrack | null,
    streamForAddTrack?: MediaStream
  ): Promise<boolean> {
    let needsRenegotiation = false;
    const audioTransceiver = pc
      .getTransceivers()
      .find(t => t.receiver.track?.kind === 'audio' || t.sender.track?.kind === 'audio');
    const existingAudioSender =
      pc.getSenders().find(s => s.track?.kind === 'audio') || audioTransceiver?.sender;

    if (existingAudioSender) {
      try {
        await existingAudioSender.replaceTrack(newAudioTrack);
      } catch {
        // ignore replaceTrack error
      }
      if (audioTransceiver && newAudioTrack && audioTransceiver.direction !== 'sendrecv') {
        audioTransceiver.direction = 'sendrecv';
        needsRenegotiation = true;
      }
    } else if (newAudioTrack) {
      const targetStream =
        streamForAddTrack || this.localStream || new MediaStream([newAudioTrack]);
      pc.addTrack(newAudioTrack, targetStream);
      needsRenegotiation = true;
    }
    return needsRenegotiation;
  }

  private async updateCallSignalingState(
    call: CallSession,
    options: {
      forceRenegotiate?: boolean;
      iceRestart?: boolean;
      videoEnabled?: boolean;
      audioMuted?: boolean;
      screenSharing?: boolean;
      screenSurface?: 'monitor' | 'window' | 'browser';
    }
  ): Promise<void> {
    const myUid = this.runtime.uid;
    if (!myUid) return;
    const isCaller = call.callerId === myUid;
    const pc = this.peerConnection;

    const nextCallerVideo = isCaller
      ? options.videoEnabled ?? !this.snapshot.isVideoMuted
      : call.callerVideoEnabled ?? call.type === 'video';
    const nextCalleeVideo = !isCaller
      ? options.videoEnabled ?? !this.snapshot.isVideoMuted
      : call.calleeVideoEnabled ?? false;

    const nextCallerAudioMuted = isCaller
      ? options.audioMuted ?? this.snapshot.isAudioMuted
      : call.callerAudioMuted ?? false;
    const nextCalleeAudioMuted = !isCaller
      ? options.audioMuted ?? this.snapshot.isAudioMuted
      : call.calleeAudioMuted ?? false;

    const nextCallerScreen = isCaller
      ? options.screenSharing ?? this.snapshot.isScreenSharing
      : call.callerScreenSharing ?? false;
    const nextCalleeScreen = !isCaller
      ? options.screenSharing ?? this.snapshot.isScreenSharing
      : call.calleeScreenSharing ?? false;

    const anyScreenSharing = Boolean(nextCallerScreen || nextCalleeScreen);

    let didRenegotiate = false;
    let nextOfferSdp = '';
    let nextOfferType = '';
    let nextOfferSenderId = '';

    if (options.forceRenegotiate && pc && pc.signalingState !== 'closed') {
      if (pc.signalingState === 'stable') {
        try {
          const videoTransceiver = pc
            .getTransceivers()
            .find(t => t.receiver.track?.kind === 'video' || t.sender.track?.kind === 'video');
          if (videoTransceiver && videoTransceiver.direction !== 'sendrecv') {
            videoTransceiver.direction = 'sendrecv';
          }
          const offer = await pc.createOffer({
            iceRestart: Boolean(options.iceRestart),
            offerToReceiveAudio: true,
            offerToReceiveVideo: true,
          });
          await pc.setLocalDescription(offer);
          nextOfferSdp = (offer.sdp || '').slice(0, 30000);
          nextOfferType = offer.type;
          nextOfferSenderId = myUid;
          this.lastHandledOfferSdp = nextOfferSdp;
          this.lastHandledAnswerSdp = '';
          this.pendingRenegotiation = false;
          didRenegotiate = true;
        } catch (err) {
          console.error('Error creating renegotiation offer:', err);
          this.pendingRenegotiation = true;
        }
      } else {
        this.pendingRenegotiation = true;
      }
    }

    const updatePayload: Record<string, any> = {
      isScreenSharing: anyScreenSharing,
      callerVideoEnabled: nextCallerVideo,
      calleeVideoEnabled: nextCalleeVideo,
      callerAudioMuted: nextCallerAudioMuted,
      calleeAudioMuted: nextCalleeAudioMuted,
      callerScreenSharing: nextCallerScreen,
      calleeScreenSharing: nextCalleeScreen,
      updatedAt: serverTimestamp(),
    };

    if (didRenegotiate && nextOfferSdp) {
      updatePayload.offerSenderId = nextOfferSenderId;
      updatePayload.offerSdp = nextOfferSdp;
      updatePayload.offerType = nextOfferType || 'offer';
      updatePayload.answerSdp = '';
      updatePayload.answerType = '';
    }

    if (options.screenSurface) {
      updatePayload.screenShareSurface = options.screenSurface;
    }

    try {
      await updateDoc(doc(db, 'calls', call.callId), updatePayload);
    } catch {
      // ignore transient firestore update race
    }
  }

  private scheduleAutoReconnectRetry(pc: RTCPeerConnection): void {
    if (this.reconnectRetryTimer !== null) {
      window.clearTimeout(this.reconnectRetryTimer);
      this.reconnectRetryTimer = null;
    }
    if (!this.hasActiveCall() || !this.runtime.isOnline) return;

    const attemptIdx = this.reconnectAttemptCount;
    if (attemptIdx >= RECONNECT_BACKOFF_MS.length) {
      if (pc.connectionState === 'failed' || pc.iceConnectionState === 'failed') {
        // Do NOT end the call automatically; allow manual retry or automatic recovery when network changes
        this.updateSnapshot({ callConnectionState: 'failed' });
      }
      return;
    }

    const waitMs = RECONNECT_BACKOFF_MS[attemptIdx];
    this.reconnectRetryTimer = window.setTimeout(() => {
      this.reconnectRetryTimer = null;
      if (!this.hasActiveCall() || this.peerConnection !== pc) return;
      const curState = pc.connectionState || pc.iceConnectionState;
      if (curState === 'connected' || pc.iceConnectionState === 'completed') return;
      this.reconnectAttemptCount += 1;
      void this.reconnectCall(true);
    }, waitMs);
  }

  private bindCallRealtimeSignaling(
    callId: string,
    myUid: string,
    pc: RTCPeerConnection,
    inboundStream: MediaStream,
    initialOfferSdp: string
  ): void {
    this.lastHandledOfferSdp = initialOfferSdp;
    this.lastHandledAnswerSdp = '';

    this.callUnsub = onSnapshot(
      doc(db, 'calls', callId),
      async snap => {
        if (!snap.exists()) return;
        const data = snap.data() as CallSession;

        const nextParticipants = this.snapshot.groupCallParticipants.map(item =>
          item.callId === callId ? { ...item, status: data.status } : item
        );

        const nextConnectedAt =
          data.status === 'connected' && !this.snapshot.callConnectedAtMs
            ? Date.now()
            : this.snapshot.callConnectedAtMs;

        this.updateSnapshot({
          activeCall: data,
          groupCallParticipants: nextParticipants,
          callConnectedAtMs: nextConnectedAt,
        });

        if (data.status === 'ended') {
          this.cleanupCallResources();
          return;
        }

        const offerSender = data.offerSenderId || data.callerId;

        if (
          data.offerSdp &&
          data.offerSdp !== this.lastHandledOfferSdp &&
          offerSender !== myUid &&
          !data.answerSdp
        ) {
          this.lastHandledOfferSdp = data.offerSdp;
          try {
            if (pc.signalingState !== 'stable') {
              await pc.setLocalDescription({ type: 'rollback' } as RTCSessionDescriptionInit);
            }
            await pc.setRemoteDescription(
              new RTCSessionDescription({ type: 'offer', sdp: data.offerSdp })
            );
            await this.flushPendingIceCandidates(pc);

            const videoTransceiver = pc
              .getTransceivers()
              .find(
                t => t.receiver.track?.kind === 'video' || t.sender.track?.kind === 'video'
              );
            if (videoTransceiver && videoTransceiver.direction !== 'sendrecv') {
              videoTransceiver.direction = 'sendrecv';
            }

            const newAnswer = await pc.createAnswer();
            await pc.setLocalDescription(newAnswer);
            this.lastHandledAnswerSdp = newAnswer.sdp || '';

            this.syncRemoteStreamFromPc(pc, inboundStream);

            // Answer-only update so unrelated mute/video/screen flags toggled concurrently are never overwritten
            await updateDoc(doc(db, 'calls', callId), {
              answerSdp: (newAnswer.sdp || '').slice(0, 30000),
              answerType: newAnswer.type,
              updatedAt: serverTimestamp(),
            });
          } catch (err) {
            console.error('Error handling renegotiation offer:', err);
          }
        }

        if (
          data.answerSdp &&
          data.answerSdp !== this.lastHandledAnswerSdp &&
          offerSender === myUid &&
          pc.signalingState === 'have-local-offer'
        ) {
          this.lastHandledAnswerSdp = data.answerSdp;
          try {
            await pc.setRemoteDescription(
              new RTCSessionDescription({ type: 'answer', sdp: data.answerSdp })
            );
            await this.flushPendingIceCandidates(pc);
            this.syncRemoteStreamFromPc(pc, inboundStream);
          } catch (err) {
            console.error('Error setting remote answer SDP:', err);
          }
        }

        this.syncRemoteStreamFromPc(pc, inboundStream);
      },
      () => {}
    );

    const candQuery = query(
      collection(db, 'calls', callId, 'candidates'),
      where('callId', '==', callId),
      where('recipientId', '==', myUid)
    );
    this.candidatesUnsub = onSnapshot(
      candQuery,
      snap => {
        snap.docChanges().forEach(change => {
          if (change.type === 'added') {
            const candData = change.doc.data() as IceCandidateDoc;
            if (candData.senderId !== myUid) {
              const candidateInit: RTCIceCandidateInit = {
                candidate: candData.candidate,
                sdpMid: candData.sdpMid,
                sdpMLineIndex: candData.sdpMLineIndex,
              };
              if (pc.remoteDescription) {
                pc.addIceCandidate(new RTCIceCandidate(candidateInit)).catch(() => {});
              } else {
                this.pendingCandidates.push(candidateInit);
              }
            }
          }
        });
      },
      () => {}
    );

    pc.onsignalingstatechange = () => {
      if (pc.signalingState === 'stable') {
        this.syncRemoteStreamFromPc(pc, inboundStream);
        if (this.pendingRenegotiation && this.snapshot.activeCall?.status === 'connected') {
          this.pendingRenegotiation = false;
          void this.updateCallSignalingState(this.snapshot.activeCall, {
            forceRenegotiate: true,
          });
        }
      }
    };

    const syncConnectionState = () => {
      const cState = pc.connectionState || pc.iceConnectionState;
      if (cState === 'connected' || pc.iceConnectionState === 'completed') {
        if (this.reconnectRetryTimer !== null) {
          window.clearTimeout(this.reconnectRetryTimer);
          this.reconnectRetryTimer = null;
        }
        this.reconnectAttemptCount = 0;
        this.iceRestartAttempted = false;
        const connectedAt = this.snapshot.callConnectedAtMs || Date.now();
        this.syncRemoteStreamFromPc(pc, inboundStream);
        this.updateSnapshot({
          callConnectionState: 'connected',
          callConnectedAtMs: connectedAt,
        });
      } else if (cState === 'connecting' || pc.iceConnectionState === 'checking' || cState === 'new') {
        this.updateSnapshot({ callConnectionState: 'connecting' });
      } else if (cState === 'disconnected') {
        this.updateSnapshot({ callConnectionState: 'reconnecting' });
        if (!this.iceRestartAttempted && this.hasActiveCall()) {
          this.iceRestartAttempted = true;
          if (this.runtime.isOnline) {
            void this.reconnectCall(true);
          }
        }
        this.scheduleAutoReconnectRetry(pc);
      } else if (cState === 'failed') {
        if (this.runtime.isOnline && this.reconnectAttemptCount < RECONNECT_BACKOFF_MS.length) {
          this.updateSnapshot({ callConnectionState: 'reconnecting' });
          this.scheduleAutoReconnectRetry(pc);
        } else {
          this.updateSnapshot({ callConnectionState: 'failed' });
        }
      } else if (cState === 'closed') {
        this.updateSnapshot({ callConnectionState: 'idle' });
      }
    };

    pc.onconnectionstatechange = syncConnectionState;
    pc.oniceconnectionstatechange = syncConnectionState;
    this.updateSnapshot({ callConnectionState: 'connecting' });
  }

  public startCall = async (params: {
    type: 'audio' | 'video';
    chat: Chat;
    activeChatMembers?: ChatMember[];
  }): Promise<void> => {
    const { uid: myUid, profile, hasCloudAuth, usersDirectory } = this.runtime;
    if (!myUid || !profile) return;
    if (!hasCloudAuth) {
      throw new Error(
        'Для онлайн-звонков войдите через Google в Настройках или подключите облачную синхронизацию.'
      );
    }

    const { type, chat, activeChatMembers = [] } = params;
    if (!chat) {
      throw new Error('Выберите чат или собеседника для начала звонка');
    }

    // Hard duplicate-call guard: never destroy or replace an active call
    const existing = this.snapshot.activeCall;
    if (existing && existing.status !== 'ended') {
      const sameChat = existing.chatId && existing.chatId === chat.chatId;
      const samePeer =
        chat.peerUserId &&
        (existing.calleeId === chat.peerUserId || existing.callerId === chat.peerUserId);
      if (sameChat || samePeer) {
        this.setIsCallMinimized(false);
        return;
      }
      this.setIsCallMinimized(false);
      throw new Error('У вас уже идёт активный звонок. Сначала завершите текущий разговор.');
    }

    if (this.isStartingCall || this.isAcceptingCall) {
      throw new Error('Звонок уже устанавливается...');
    }
    this.isStartingCall = true;

    try {
      this.ensureGlobalListeners();
      this.ensurePersistentAudioElement();
      unlockCallAudioPlayback();

      const isGroupOrChannel = chat.type === 'group' || chat.type === 'channel';
      let groupPeerMembers: ChatMember[] = activeChatMembers.filter(m => m.userId !== myUid);

      if (isGroupOrChannel && groupPeerMembers.length === 0 && hasCloudAuth && !chat.chatId.startsWith('local_')) {
        try {
          const memSnap = await getDocs(
            query(
              collection(db, 'chats', chat.chatId, 'members'),
              where('chatId', '==', chat.chatId),
              limit(50)
            )
          );
          groupPeerMembers = memSnap.docs
            .map(d => d.data() as ChatMember)
            .filter(m => m.userId && m.userId !== myUid);
        } catch {
          // ignore if restricted member list
        }
      }

      let primaryCalleeId = '';
      if (isGroupOrChannel && groupPeerMembers.length > 0) {
        primaryCalleeId = groupPeerMembers[0].userId;
      } else {
        if (chat.peerUserId && chat.peerUserId !== myUid) {
          primaryCalleeId = chat.peerUserId;
        } else if (chat.ownerId && chat.ownerId !== myUid) {
          primaryCalleeId = chat.ownerId;
        } else {
          const otherMember = activeChatMembers.find(m => m.userId && m.userId !== myUid);
          if (otherMember?.userId) primaryCalleeId = otherMember.userId;
        }
        if (!primaryCalleeId && chat.chatId.startsWith('dm_')) {
          const parts = chat.chatId.slice(3).split('_');
          if (parts.length >= 2) {
            const matchedUser = usersDirectory.find(
              u => (u.uid.startsWith(parts[0]) || u.uid.startsWith(parts[1])) && u.uid !== myUid
            );
            if (matchedUser) primaryCalleeId = matchedUser.uid;
          }
        }
      }

      if (!primaryCalleeId || primaryCalleeId === myUid) {
        throw new Error(
          'Не удалось определить собеседника для звонка. Выберите контакт другого пользователя.'
        );
      }

      const callId = sanitizeId(`call_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);

      await requestNativeCallPermissions(type === 'video');
      const stream = await this.acquireMediaStreamSafe(
        type === 'video',
        this.snapshot.cameraFacingMode,
        this.snapshot.selectedCameraId || undefined
      );
      this.localStream = stream;
      this.cameraStream = stream;

      const hasInitialVideo = type === 'video' && stream.getVideoTracks().length > 0;
      this.updateSnapshot(
        {
          localStream: stream,
          localCameraStream: stream,
          isCallMinimized: false,
          isAudioMuted: false,
          isVideoMuted: !hasInitialVideo,
        },
        false
      );
      void syncNativeSpeakerphone(this.snapshot.isSpeakerOn);

      const rtcConfig = await getDynamicRtcConfig();
      const pc = new RTCPeerConnection(rtcConfig);
      this.peerConnection = pc;

      const inboundStream = new MediaStream();
      this.remoteStream = inboundStream;
      this.updateSnapshot({ remoteStream: inboundStream }, false);
      this.attachPeerTrackListeners(pc, inboundStream);

      stream.getTracks().forEach(track => {
        pc.addTrack(track, stream);
      });

      if (stream.getAudioTracks().length === 0) {
        pc.addTransceiver('audio', { direction: 'sendrecv' });
      }
      if (stream.getVideoTracks().length === 0) {
        pc.addTransceiver('video', { direction: 'sendrecv' });
      }

      let callDocCreated = false;
      const queuedOutgoingCandidates: Array<{
        candidateId: string;
        callId: string;
        senderId: string;
        recipientId: string;
        candidate: string;
        sdpMid: string;
        sdpMLineIndex: number;
      }> = [];

      const writeOutgoingCandidate = async (payload: {
        candidateId: string;
        callId: string;
        senderId: string;
        recipientId: string;
        candidate: string;
        sdpMid: string;
        sdpMLineIndex: number;
      }) => {
        try {
          await setDoc(doc(db, 'calls', callId, 'candidates', payload.candidateId), {
            ...payload,
            createdAt: serverTimestamp(),
          });
        } catch {
          await new Promise(resolve => window.setTimeout(resolve, 450));
          await setDoc(doc(db, 'calls', callId, 'candidates', payload.candidateId), {
            ...payload,
            createdAt: serverTimestamp(),
          }).catch(() => {});
        }
      };

      pc.onicecandidate = event => {
        if (event.candidate && event.candidate.candidate) {
          const candId = sanitizeId(`cand_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
          const payload = {
            candidateId: candId,
            callId,
            senderId: myUid,
            recipientId: primaryCalleeId,
            candidate: event.candidate.candidate.slice(0, 2000),
            sdpMid: (event.candidate.sdpMid || '0').slice(0, 64),
            sdpMLineIndex: event.candidate.sdpMLineIndex ?? 0,
          };
          if (!callDocCreated) {
            queuedOutgoingCandidates.push(payload);
          } else {
            void writeOutgoingCandidate(payload);
          }
        }
      };

      const offer = await pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: true,
      });
      await pc.setLocalDescription(offer);

      const isGroupOrChannelChat = chat.type === 'group' || chat.type === 'channel';
      const callerTitle = isGroupOrChannelChat
        ? `${profile.displayName} (${chat.name})`.slice(0, 80)
        : profile.displayName.slice(0, 80);

      const callDoc: CallSession = {
        callId,
        chatId: chat.chatId,
        callerId: myUid,
        callerName: callerTitle,
        callerAvatar: (isGroupOrChannelChat ? chat.avatarUrl || profile.avatarUrl : profile.avatarUrl).slice(0, 2000),
        calleeId: primaryCalleeId,
        type,
        status: 'ringing',
        isScreenSharing: false,
        callerVideoEnabled: hasInitialVideo,
        calleeVideoEnabled: false,
        callerAudioMuted: false,
        calleeAudioMuted: false,
        callerScreenSharing: false,
        calleeScreenSharing: false,
        offerSenderId: myUid,
        offerSdp: (offer.sdp || '').slice(0, 30000),
        offerType: offer.type,
        answerSdp: '',
        answerType: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      try {
        await setDoc(doc(db, 'calls', callId), callDoc);
        callDocCreated = true;
        if (queuedOutgoingCandidates.length > 0) {
          const toFlush = queuedOutgoingCandidates.splice(0, queuedOutgoingCandidates.length);
          void Promise.allSettled(toFlush.map(item => writeOutgoingCandidate(item)));
        }
        this.updateSnapshot({ activeCall: callDoc });
      } catch (err) {
        this.cleanupCallResources();
        handleFirestoreError(err, OperationType.CREATE, `calls/${callId}`);
      }

      if (isGroupOrChannelChat && groupPeerMembers.length > 0) {
        const initialParticipants: GroupCallParticipant[] = groupPeerMembers.map((m, idx) => ({
          uid: m.userId,
          displayName: m.displayName,
          avatarUrl: m.avatarUrl,
          status: 'ringing',
          callId: idx === 0 ? callId : sanitizeId(`${callId}_${idx}`),
        }));
        this.updateSnapshot({ groupCallParticipants: initialParticipants }, false);

        for (let i = 1; i < initialParticipants.length; i++) {
          const p = initialParticipants[i];
          const extraDoc: CallSession = {
            ...callDoc,
            callId: p.callId,
            calleeId: p.uid,
          };
          setDoc(doc(db, 'calls', p.callId), extraDoc).catch(() => {});
          const unsubExtra = onSnapshot(
            doc(db, 'calls', p.callId),
            snap => {
              if (!snap.exists()) return;
              const d = snap.data() as CallSession;
              this.updateSnapshot(
                {
                  groupCallParticipants: this.snapshot.groupCallParticipants.map(item =>
                    item.callId === p.callId ? { ...item, status: d.status } : item
                  ),
                },
                false
              );
            },
            () => {}
          );
          this.groupCallUnsubs.push(unsubExtra);
        }
      }

      this.bindCallRealtimeSignaling(callId, myUid, pc, inboundStream, offer.sdp || '');
    } finally {
      this.isStartingCall = false;
    }
  };

  public acceptIncomingCall = async (incomingCall: CallSession): Promise<void> => {
    const myUid = this.runtime.uid;
    if (!myUid || !incomingCall) return;

    // Duplicate-call guard: never replace an active call with a second incoming call
    if (this.hasActiveCall() && this.snapshot.activeCall?.callId !== incomingCall.callId) {
      this.setIsCallMinimized(false);
      throw new Error('У вас уже идёт активный звонок. Сначала завершите текущий разговор.');
    }
    if (this.isAcceptingCall || this.isStartingCall) return;
    this.isAcceptingCall = true;

    const callId = incomingCall.callId;
    try {
      this.ensureGlobalListeners();
      this.ensurePersistentAudioElement();
      unlockCallAudioPlayback();

      await requestNativeCallPermissions(incomingCall.type === 'video');
      const stream = await this.acquireMediaStreamSafe(
        incomingCall.type === 'video',
        this.snapshot.cameraFacingMode,
        this.snapshot.selectedCameraId || undefined
      );
      this.localStream = stream;
      this.cameraStream = stream;

      const hasInitialVideo = incomingCall.type === 'video' && stream.getVideoTracks().length > 0;
      this.updateSnapshot(
        {
          localStream: stream,
          localCameraStream: stream,
          isCallMinimized: false,
          callConnectedAtMs: Date.now(),
          isAudioMuted: false,
          isVideoMuted: !hasInitialVideo,
        },
        false
      );
      void syncNativeSpeakerphone(this.snapshot.isSpeakerOn);

      const rtcConfig = await getDynamicRtcConfig();
      const pc = new RTCPeerConnection(rtcConfig);
      this.peerConnection = pc;

      const inboundStream = new MediaStream();
      this.remoteStream = inboundStream;
      this.updateSnapshot({ remoteStream: inboundStream }, false);
      this.attachPeerTrackListeners(pc, inboundStream);

      stream.getTracks().forEach(track => {
        pc.addTrack(track, stream);
      });

      pc.onicecandidate = async event => {
        if (event.candidate && event.candidate.candidate) {
          const candId = sanitizeId(`cand_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
          const payload = {
            candidateId: candId,
            callId,
            senderId: myUid,
            recipientId: incomingCall.callerId,
            candidate: event.candidate.candidate.slice(0, 2000),
            sdpMid: (event.candidate.sdpMid || '0').slice(0, 64),
            sdpMLineIndex: event.candidate.sdpMLineIndex ?? 0,
          };
          try {
            await setDoc(doc(db, 'calls', callId, 'candidates', candId), {
              ...payload,
              createdAt: serverTimestamp(),
            });
          } catch {
            await new Promise(resolve => window.setTimeout(resolve, 450));
            await setDoc(doc(db, 'calls', callId, 'candidates', candId), {
              ...payload,
              createdAt: serverTimestamp(),
            }).catch(() => {});
          }
        }
      };

      await pc.setRemoteDescription(
        new RTCSessionDescription({ type: 'offer', sdp: incomingCall.offerSdp })
      );
      await this.flushPendingIceCandidates(pc);

      const audioTransceiver = pc
        .getTransceivers()
        .find(t => t.receiver.track?.kind === 'audio' || t.sender.track?.kind === 'audio');
      if (audioTransceiver) {
        const myAudioTrack = stream.getAudioTracks()[0];
        if (myAudioTrack && audioTransceiver.sender.track?.id !== myAudioTrack.id) {
          await audioTransceiver.sender.replaceTrack(myAudioTrack).catch(() => {});
        }
        audioTransceiver.direction = 'sendrecv';
      }

      const videoTransceiver = pc
        .getTransceivers()
        .find(t => t.receiver.track?.kind === 'video' || t.sender.track?.kind === 'video');
      if (videoTransceiver) {
        const myVideoTrack = stream.getVideoTracks()[0];
        if (myVideoTrack && videoTransceiver.sender.track?.id !== myVideoTrack.id) {
          await videoTransceiver.sender.replaceTrack(myVideoTrack);
        }
        videoTransceiver.direction = 'sendrecv';
      }

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      this.syncRemoteStreamFromPc(pc, inboundStream);

      try {
        const updatedCall: CallSession = {
          ...incomingCall,
          status: 'connected',
          callerVideoEnabled: incomingCall.callerVideoEnabled ?? incomingCall.type === 'video',
          calleeVideoEnabled: hasInitialVideo,
          callerAudioMuted: incomingCall.callerAudioMuted ?? false,
          calleeAudioMuted: false,
          callerScreenSharing: incomingCall.callerScreenSharing ?? incomingCall.isScreenSharing,
          calleeScreenSharing: false,
          offerSenderId: incomingCall.offerSenderId || incomingCall.callerId,
          answerSdp: (answer.sdp || '').slice(0, 30000),
          answerType: answer.type,
        };
        await updateDoc(doc(db, 'calls', callId), {
          answerSdp: updatedCall.answerSdp,
          answerType: updatedCall.answerType,
          status: 'connected',
          callerVideoEnabled: updatedCall.callerVideoEnabled,
          calleeVideoEnabled: updatedCall.calleeVideoEnabled,
          callerAudioMuted: updatedCall.callerAudioMuted,
          calleeAudioMuted: updatedCall.calleeAudioMuted,
          callerScreenSharing: updatedCall.callerScreenSharing,
          calleeScreenSharing: updatedCall.calleeScreenSharing,
          offerSenderId: updatedCall.offerSenderId,
          updatedAt: serverTimestamp(),
        });
        this.onClearIncomingCall?.();
        this.updateSnapshot({ activeCall: updatedCall });
      } catch (err) {
        this.cleanupCallResources();
        handleFirestoreError(err, OperationType.UPDATE, `calls/${callId}`);
      }

      this.bindCallRealtimeSignaling(callId, myUid, pc, inboundStream, incomingCall.offerSdp);
    } catch (err) {
      this.cleanupCallResources();
      throw err;
    } finally {
      this.isAcceptingCall = false;
    }
  };

  public declineOrEndCall = async (explicitTarget?: CallSession | null): Promise<void> => {
    const targetCall =
      explicitTarget || this.snapshot.activeCall || this.lastIncomingCallForDecline;
    if (targetCall && targetCall.status !== 'ended') {
      try {
        await updateDoc(doc(db, 'calls', targetCall.callId), {
          status: 'ended',
          isScreenSharing: false,
          callerScreenSharing: false,
          calleeScreenSharing: false,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // ignore
      }
    }
    for (const p of this.snapshot.groupCallParticipants) {
      if (p.callId !== targetCall?.callId && p.status !== 'ended') {
        updateDoc(doc(db, 'calls', p.callId), {
          status: 'ended',
          isScreenSharing: false,
          callerScreenSharing: false,
          calleeScreenSharing: false,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    }
    this.onClearIncomingCall?.();
    this.lastIncomingCallForDecline = null;
    this.cleanupCallResources();
  };

  private async applyLocalAudioMuteState(targetMuted: boolean, syncToFirestore: boolean): Promise<void> {
    const pc = this.peerConnection;
    const currentCall = this.snapshot.activeCall;

    const hasLiveScreenMixer =
      Boolean(this.screenMixedAudioTrack) &&
      this.screenMixedAudioTrack?.readyState === 'live';

    const micAudioTracks = this.getActiveMicAudioTracks();
    const allLocalAudioTracks = hasLiveScreenMixer
      ? micAudioTracks
      : [
          ...(this.localStream?.getAudioTracks() || []),
          ...(this.cameraStream?.getAudioTracks() || []),
          ...(this.screenStream?.getAudioTracks() || []),
        ];

    allLocalAudioTracks.forEach(track => {
      track.enabled = !targetMuted;
    });

    if (pc) {
      if (hasLiveScreenMixer && this.screenMixedAudioTrack) {
        this.screenMixedAudioTrack.enabled = true;
      } else {
        pc.getSenders().forEach(sender => {
          if (sender.track && sender.track.kind === 'audio') {
            sender.track.enabled = !targetMuted;
          }
        });
      }

      const primaryAudioTrack = hasLiveScreenMixer
        ? this.screenMixedAudioTrack
        : allLocalAudioTracks.find(t => t.readyState === 'live') || null;
      const audioSender = pc.getSenders().find(s => s.track?.kind === 'audio');
      if (
        !targetMuted &&
        primaryAudioTrack &&
        (!audioSender ||
          audioSender.track?.readyState !== 'live' ||
          audioSender.track?.id !== primaryAudioTrack.id)
      ) {
        const needsRenegotiation = await this.setOutgoingAudioTrack(pc, primaryAudioTrack);
        if (needsRenegotiation && currentCall) {
          await this.updateCallSignalingState(currentCall, {
            forceRenegotiate: true,
            audioMuted: false,
          });
        }
      }
    }

    this.updateSnapshot({ isAudioMuted: targetMuted });

    if (syncToFirestore && currentCall) {
      await this.updateCallSignalingState(currentCall, {
        forceRenegotiate: false,
        audioMuted: targetMuted,
      });
    }
  }

  public toggleMuteAudio = (): void => {
    const nextMuted = !this.snapshot.isAudioMuted;
    this.applyLocalAudioMuteState(nextMuted, true).catch(() => {});
  };

  public toggleMuteVideo = async (): Promise<void> => {
    const currentCall = this.snapshot.activeCall;
    const pc = this.peerConnection;

    if (!this.snapshot.isVideoMuted) {
      if (this.cameraStream) {
        this.cameraStream.getVideoTracks().forEach(track => {
          track.enabled = false;
          track.stop();
          this.cameraStream?.removeTrack(track);
        });
        this.updateSnapshot({ localCameraStream: new MediaStream(this.cameraStream.getTracks()) }, false);
      }

      if (!this.snapshot.isScreenSharing) {
        if (this.localStream) {
          this.localStream.getVideoTracks().forEach(track => {
            track.enabled = false;
            track.stop();
            this.localStream?.removeTrack(track);
          });
          this.updateSnapshot({ localStream: new MediaStream(this.localStream.getTracks()) }, false);
        }
        if (pc) {
          await this.setOutgoingVideoTrack(pc, null);
        }
      }

      this.updateSnapshot({ isVideoMuted: true });

      if (currentCall) {
        await this.updateCallSignalingState(currentCall, {
          forceRenegotiate: false,
          videoEnabled: false,
          audioMuted: this.snapshot.isAudioMuted,
        });
      }
      return;
    }

    try {
      if (!navigator.mediaDevices?.getUserMedia) return;
      const videoConstraints: MediaTrackConstraints = this.snapshot.selectedCameraId
        ? {
            deviceId: { exact: this.snapshot.selectedCameraId },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
          }
        : {
            facingMode: { ideal: this.snapshot.cameraFacingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
          };

      const camVideoOnly = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints,
        audio: false,
      });
      const newVideoTrack = camVideoOnly.getVideoTracks()[0];
      if (!newVideoTrack) return;

      const existingAudioTracks = this.getActiveMicAudioTracks();
      const updatedCameraStream = new MediaStream([...existingAudioTracks, newVideoTrack]);
      this.cameraStream = updatedCameraStream;

      await this.refreshAvailableCameras();

      if (!this.snapshot.isScreenSharing) {
        this.localStream = updatedCameraStream;
        this.updateSnapshot({
          localCameraStream: updatedCameraStream,
          localStream: updatedCameraStream,
          isVideoMuted: false,
        });
        if (pc) {
          await this.setOutgoingVideoTrack(pc, newVideoTrack, updatedCameraStream);
        }
        if (currentCall) {
          await this.updateCallSignalingState(currentCall, {
            forceRenegotiate: true,
            videoEnabled: true,
            audioMuted: this.snapshot.isAudioMuted,
          });
        }
      } else {
        this.updateSnapshot({
          localCameraStream: updatedCameraStream,
          isVideoMuted: false,
        });
        if (currentCall) {
          await this.updateCallSignalingState(currentCall, {
            forceRenegotiate: false,
            videoEnabled: true,
            audioMuted: this.snapshot.isAudioMuted,
          });
        }
      }
    } catch {
      try {
        const fallbackStream = await this.acquireMediaStreamSafe(true, this.snapshot.cameraFacingMode);
        const newVideoTrack = fallbackStream.getVideoTracks()[0];
        if (!newVideoTrack) return;
        const existingAudioTracks = this.getActiveMicAudioTracks();
        if (existingAudioTracks.length > 0) {
          fallbackStream.getAudioTracks().forEach(t => t.stop());
        }
        const merged = new MediaStream([
          ...(existingAudioTracks.length > 0
            ? existingAudioTracks
            : fallbackStream.getAudioTracks().map(t => {
                t.enabled = !this.snapshot.isAudioMuted;
                return t;
              })),
          newVideoTrack,
        ]);
        this.cameraStream = merged;
        if (!this.snapshot.isScreenSharing) {
          this.localStream = merged;
          if (pc) {
            await this.setOutgoingVideoTrack(pc, newVideoTrack, merged);
          }
          this.updateSnapshot({
            localCameraStream: merged,
            localStream: merged,
            isVideoMuted: false,
          });
        } else {
          this.updateSnapshot({
            localCameraStream: merged,
            isVideoMuted: false,
          });
        }
        if (currentCall) {
          await this.updateCallSignalingState(currentCall, {
            forceRenegotiate: true,
            videoEnabled: true,
            audioMuted: this.snapshot.isAudioMuted,
          });
        }
      } catch {
        // ignore if camera hardware unavailable
      }
    }
  };

  public switchCamera = async (targetDeviceId?: string): Promise<void> => {
    const currentCall = this.snapshot.activeCall;
    if (!currentCall || !navigator.mediaDevices?.getUserMedia) return;

    const nextFacingMode: 'user' | 'environment' =
      this.snapshot.cameraFacingMode === 'user' ? 'environment' : 'user';
    if (!targetDeviceId) {
      this.updateSnapshot({ cameraFacingMode: nextFacingMode }, false);
    }

    try {
      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      const videoInputs = devices.filter(d => d.kind === 'videoinput');
      this.updateSnapshot({ availableCameras: videoInputs }, false);

      const currentVideoTrack = this.cameraStream?.getVideoTracks()[0];
      const currentDeviceId =
        currentVideoTrack?.getSettings?.().deviceId || this.snapshot.selectedCameraId;

      let chosenDeviceId = targetDeviceId || '';
      if (!chosenDeviceId && videoInputs.length > 1 && currentDeviceId) {
        const idx = videoInputs.findIndex(d => d.deviceId === currentDeviceId);
        const nextDevice = videoInputs[(idx + 1) % videoInputs.length];
        if (nextDevice?.deviceId) chosenDeviceId = nextDevice.deviceId;
      }

      const buildConstraints = (useExactDevice: boolean): MediaTrackConstraints =>
        useExactDevice && chosenDeviceId
          ? {
              deviceId: { exact: chosenDeviceId },
              width: { ideal: 1280 },
              height: { ideal: 720 },
              frameRate: { ideal: 30 },
            }
          : {
              facingMode: { ideal: nextFacingMode },
              width: { ideal: 1280 },
              height: { ideal: 720 },
              frameRate: { ideal: 30 },
            };

      let newVideoStream: MediaStream;
      try {
        newVideoStream = await navigator.mediaDevices.getUserMedia({
          video: buildConstraints(Boolean(chosenDeviceId)),
          audio: false,
        });
      } catch {
        newVideoStream = await navigator.mediaDevices.getUserMedia({
          video: buildConstraints(false),
          audio: false,
        });
      }

      const newVideoTrack = newVideoStream.getVideoTracks()[0];
      if (!newVideoTrack) return;

      const resolvedSettings = newVideoTrack.getSettings?.();
      const patch: Partial<CallManagerSnapshot> = { isVideoMuted: false };
      if (resolvedSettings?.deviceId) patch.selectedCameraId = resolvedSettings.deviceId;
      if (resolvedSettings?.facingMode === 'environment' || resolvedSettings?.facingMode === 'user') {
        patch.cameraFacingMode = resolvedSettings.facingMode;
      }

      if (this.cameraStream) {
        this.cameraStream.getVideoTracks().forEach(t => {
          t.stop();
          this.cameraStream?.removeTrack(t);
        });
      }

      const existingAudioTracks = this.getActiveMicAudioTracks();
      const updatedCameraStream = new MediaStream([...existingAudioTracks, newVideoTrack]);
      this.cameraStream = updatedCameraStream;
      patch.localCameraStream = updatedCameraStream;

      const pc = this.peerConnection;
      if (!this.snapshot.isScreenSharing) {
        this.localStream = updatedCameraStream;
        patch.localStream = updatedCameraStream;
        this.updateSnapshot(patch);
        if (pc) {
          await this.setOutgoingVideoTrack(pc, newVideoTrack, updatedCameraStream);
        }
        await this.updateCallSignalingState(currentCall, {
          forceRenegotiate: true,
          videoEnabled: true,
        });
      } else {
        this.updateSnapshot(patch);
        await this.updateCallSignalingState(currentCall, {
          forceRenegotiate: false,
          videoEnabled: true,
        });
      }
    } catch {
      // Fallback on single-camera device
    }
  };

  public switchMicrophone = async (targetDeviceId?: string): Promise<void> => {
    const currentCall = this.snapshot.activeCall;
    if (!currentCall || !navigator.mediaDevices?.getUserMedia) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      const audioInputs = devices.filter(d => d.kind === 'audioinput');
      this.updateSnapshot({ availableMics: audioInputs }, false);

      let chosenId = targetDeviceId || '';
      if (!chosenId && audioInputs.length > 1) {
        const currentAudioTrack =
          this.cameraStream?.getAudioTracks()[0] || this.localStream?.getAudioTracks()[0];
        const currentId =
          currentAudioTrack?.getSettings?.().deviceId || this.snapshot.selectedMicId;
        const idx = audioInputs.findIndex(d => d.deviceId === currentId);
        chosenId = audioInputs[(idx + 1) % audioInputs.length]?.deviceId || '';
      }

      const audioStream = await navigator.mediaDevices.getUserMedia({
        audio: chosenId
          ? {
              deviceId: { exact: chosenId },
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            }
          : {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
        video: false,
      });

      const newAudioTrack = audioStream.getAudioTracks()[0];
      if (!newAudioTrack) return;
      newAudioTrack.enabled = !this.snapshot.isAudioMuted;

      const resolvedId = newAudioTrack.getSettings?.().deviceId || chosenId;
      const patch: Partial<CallManagerSnapshot> = { callMicError: null };
      if (resolvedId) patch.selectedMicId = resolvedId;

      if (this.cameraStream) {
        this.cameraStream.getAudioTracks().forEach(t => {
          t.stop();
          this.cameraStream?.removeTrack(t);
        });
        this.cameraStream.addTrack(newAudioTrack);
        patch.localCameraStream = new MediaStream(this.cameraStream.getTracks());
      }
      if (this.localStream) {
        this.localStream.getAudioTracks().forEach(t => {
          if (t.id !== newAudioTrack.id) {
            t.stop();
            this.localStream?.removeTrack(t);
          }
        });
        if (!this.localStream.getAudioTracks().some(t => t.id === newAudioTrack.id)) {
          this.localStream.addTrack(newAudioTrack);
        }
        patch.localStream = new MediaStream(this.localStream.getTracks());
      }
      this.updateSnapshot(patch, false);

      const pc = this.peerConnection;
      if (pc) {
        const needsRenegotiation = await this.setOutgoingAudioTrack(pc, newAudioTrack);
        if (needsRenegotiation) {
          await this.updateCallSignalingState(currentCall, {
            forceRenegotiate: true,
            audioMuted: this.snapshot.isAudioMuted,
          });
        }
      }
      await this.refreshAvailableMics();
    } catch {
      // ignore unavailable microphone switch
    }
  };

  public retryMicrophoneAccess = async (): Promise<boolean> => {
    const currentCall = this.snapshot.activeCall;
    if (!currentCall || !navigator.mediaDevices?.getUserMedia) return false;
    try {
      await requestNativeCallPermissions(!this.snapshot.isVideoMuted);
      const audioStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      const newAudioTrack = audioStream.getAudioTracks()[0];
      if (!newAudioTrack) return false;
      newAudioTrack.enabled = !this.snapshot.isAudioMuted;
      const resolvedId = newAudioTrack.getSettings?.().deviceId;
      const patch: Partial<CallManagerSnapshot> = { callMicError: null };
      if (resolvedId) patch.selectedMicId = resolvedId;

      if (this.cameraStream) {
        this.cameraStream.getAudioTracks().forEach(t => {
          t.stop();
          this.cameraStream?.removeTrack(t);
        });
        this.cameraStream.addTrack(newAudioTrack);
        patch.localCameraStream = new MediaStream(this.cameraStream.getTracks());
      }
      if (this.localStream) {
        this.localStream.getAudioTracks().forEach(t => {
          if (t.id !== newAudioTrack.id) {
            t.stop();
            this.localStream?.removeTrack(t);
          }
        });
        if (!this.localStream.getAudioTracks().some(t => t.id === newAudioTrack.id)) {
          this.localStream.addTrack(newAudioTrack);
        }
        patch.localStream = new MediaStream(this.localStream.getTracks());
      } else {
        const fresh = new MediaStream([newAudioTrack]);
        this.localStream = fresh;
        patch.localStream = fresh;
      }
      this.updateSnapshot(patch, false);

      const pc = this.peerConnection;
      if (pc) {
        const needsRenegotiation = await this.setOutgoingAudioTrack(pc, newAudioTrack);
        if (needsRenegotiation) {
          await this.updateCallSignalingState(currentCall, {
            forceRenegotiate: true,
            audioMuted: this.snapshot.isAudioMuted,
          });
        }
      }
      await this.refreshAvailableMics();
      return true;
    } catch {
      this.updateSnapshot(
        {
          callMicError:
            'Нет доступа к микрофону — разрешите доступ к микрофону в настройках браузера или устройства.',
        },
        false
      );
      return false;
    }
  };

  public reconnectCall = async (forceIceRestart = true): Promise<void> => {
    const pc = this.peerConnection;
    const currentCall = this.snapshot.activeCall;
    if (!pc || !currentCall || currentCall.status === 'ended') return;
    this.updateSnapshot({ callConnectionState: 'reconnecting' });
    this.iceRestartAttempted = true;
    try {
      const freshConfig = await getDynamicRtcConfig();
      if (typeof pc.setConfiguration === 'function') {
        try {
          pc.setConfiguration(freshConfig);
        } catch {
          // ignore if ICE server update unsupported mid-session
        }
      }
      pc.restartIce?.();
      await this.updateCallSignalingState(currentCall, {
        forceRenegotiate: true,
        iceRestart: forceIceRestart,
      });
    } catch {
      // ignore transient ICE restart race
    }
  };

  public handleNetworkOnline = (): void => {
    const pc = this.peerConnection;
    if (!this.hasActiveCall() || !pc) return;
    const cState = pc.connectionState;
    const iState = pc.iceConnectionState;
    if (cState !== 'connected' && iState !== 'connected' && iState !== 'completed') {
      this.iceRestartAttempted = false;
      this.reconnectAttemptCount = 0;
      window.setTimeout(() => {
        if (this.hasActiveCall() && this.peerConnection === pc && this.runtime.isOnline) {
          void this.reconnectCall(true);
        }
      }, 400);
    }
  };

  public toggleSpeakerphone = (): void => {
    const nextSpeaker = !this.snapshot.isSpeakerOn;
    this.updateSnapshot({ isSpeakerOn: nextSpeaker });
    void syncNativeSpeakerphone(nextSpeaker);
    void this.tryPlayRemoteAudio();
  };

  public stopScreenShare = async (): Promise<void> => {
    const currentCall = this.snapshot.activeCall;
    const pc = this.peerConnection;

    this.teardownScreenAudioMixer();

    if (this.screenStream) {
      this.screenStream.getTracks().forEach(t => {
        t.onended = null;
        t.stop();
      });
      this.screenStream = null;
    }

    const camVideoTrack = !this.snapshot.isVideoMuted
      ? this.cameraStream?.getVideoTracks().find(t => t.readyState === 'live') || null
      : null;

    const audioTracks = this.getActiveMicAudioTracks();
    const restoredAudioTrack = audioTracks[0] || null;
    if (restoredAudioTrack) {
      restoredAudioTrack.enabled = !this.snapshot.isAudioMuted;
    }

    let needsRenegotiation = false;

    if (camVideoTrack) {
      const restoredStream = new MediaStream([...audioTracks, camVideoTrack]);
      this.localStream = restoredStream;
      this.updateSnapshot({
        localScreenStream: null,
        isScreenSharing: false,
        callScreenShareError: null,
        localStream: restoredStream,
      });
      if (pc) {
        if (restoredAudioTrack) {
          needsRenegotiation =
            (await this.setOutgoingAudioTrack(pc, restoredAudioTrack, restoredStream)) ||
            needsRenegotiation;
        }
        needsRenegotiation =
          (await this.setOutgoingVideoTrack(pc, camVideoTrack, restoredStream)) ||
          needsRenegotiation;
      }
    } else {
      const audioOnlyStream = new MediaStream([...audioTracks]);
      this.localStream = audioOnlyStream;
      this.updateSnapshot({
        localScreenStream: null,
        isScreenSharing: false,
        callScreenShareError: null,
        localStream: audioOnlyStream,
      });
      if (pc) {
        if (restoredAudioTrack) {
          needsRenegotiation =
            (await this.setOutgoingAudioTrack(pc, restoredAudioTrack, audioOnlyStream)) ||
            needsRenegotiation;
        }
        needsRenegotiation =
          (await this.setOutgoingVideoTrack(pc, null)) || needsRenegotiation;
      }
    }

    if (currentCall) {
      await this.updateCallSignalingState(currentCall, {
        forceRenegotiate: currentCall.status === 'connected' || needsRenegotiation,
        screenSharing: false,
        videoEnabled: Boolean(camVideoTrack),
      });
    }
  };

  public startScreenShare = async (options?: ScreenShareOptions): Promise<boolean> => {
    const currentCall = this.snapshot.activeCall;
    if (!currentCall) return false;
    const pc = this.peerConnection;
    this.updateSnapshot({ callScreenShareError: null }, false);

    if (!navigator.mediaDevices?.getDisplayMedia) {
      this.updateSnapshot(
        {
          callScreenShareError:
            'Демонстрация экрана не поддерживается в этом браузере или Android WebView. Используйте Chrome/Edge на компьютере или Mender Desktop.',
        },
        false
      );
      return false;
    }

    const targetWidth = options?.resolution === '720p' ? 1280 : 1920;
    const targetHeight = options?.resolution === '720p' ? 720 : 1080;
    const targetFps = options?.fps || 30;
    const surface = options?.surface || 'monitor';
    const wantSystemAudio = options?.includeSystemAudio !== false;

    const attempts: DisplayMediaStreamOptions[] = [
      {
        video: {
          displaySurface: surface,
          width: { ideal: targetWidth, max: 1920 },
          height: { ideal: targetHeight, max: 1080 },
          frameRate: { ideal: targetFps, max: 60 },
        } as MediaTrackConstraints,
        audio: wantSystemAudio,
      },
      {
        video: {
          width: { ideal: targetWidth },
          height: { ideal: targetHeight },
          frameRate: { ideal: targetFps },
        },
        audio: wantSystemAudio,
      },
    ];
    attempts.push({ video: true, audio: false });

    let displayStream: MediaStream | null = null;
    let lastError: any = null;

    for (const constraints of attempts) {
      try {
        displayStream = await navigator.mediaDevices.getDisplayMedia(constraints);
        break;
      } catch (err: any) {
        lastError = err;
        const name = String(err?.name || '');
        // User explicitly cancelled the picker — do not re-open the prompt
        if (name === 'NotAllowedError' || name === 'AbortError') {
          break;
        }
      }
    }

    if (!displayStream) {
      const errName = String(lastError?.name || '');
      if (errName === 'NotAllowedError' || errName === 'AbortError') {
        // Cancelled or denied by user/system
        this.updateSnapshot(
          {
            callScreenShareError:
              errName === 'NotAllowedError'
                ? 'Доступ к экрану не предоставлен. Разрешите показ экрана и попробуйте снова.'
                : null,
          },
          false
        );
      } else {
        this.updateSnapshot(
          {
            callScreenShareError:
              errName === 'NotFoundError'
                ? 'Не найден экран или окно для демонстрации.'
                : errName === 'NotReadableError' || errName === 'TrackStartError'
                ? 'Не удалось захватить экран — возможно, его использует другое приложение.'
                : 'Не удалось запустить демонстрацию экрана. Попробуйте выбрать другой режим (Весь экран / Окно / Вкладка).',
          },
          false
        );
      }
      return false;
    }

    const screenTrack = displayStream.getVideoTracks()[0];
    if (!screenTrack) {
      displayStream.getTracks().forEach(t => t.stop());
      this.updateSnapshot(
        { callScreenShareError: 'Выбранный источник не передаёт видеопоток.' },
        false
      );
      return false;
    }

    if ('contentHint' in screenTrack) {
      try {
        screenTrack.contentHint = targetFps >= 60 ? 'motion' : 'detail';
      } catch {
        // ignore
      }
    }

    // Stop previous screen share tracks only after the new source is successfully acquired
    this.teardownScreenAudioMixer();
    if (this.screenStream) {
      this.screenStream.getTracks().forEach(t => {
        t.onended = null;
        t.stop();
      });
    }

    this.screenStream = displayStream;

    const micAudioTracks = this.getActiveMicAudioTracks();
    const systemAudioTracks = wantSystemAudio
      ? displayStream.getAudioTracks().filter(t => t.readyState === 'live')
      : [];

    let outgoingAudioTrack: MediaStreamTrack | null = micAudioTracks[0] || null;

    if (systemAudioTracks.length > 0) {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const mixCtx = new AudioCtx();
        const dest = mixCtx.createMediaStreamDestination();
        if (micAudioTracks.length > 0) {
          const micSource = mixCtx.createMediaStreamSource(new MediaStream([micAudioTracks[0]]));
          micSource.connect(dest);
        }
        const sysSource = mixCtx.createMediaStreamSource(new MediaStream([systemAudioTracks[0]]));
        sysSource.connect(dest);
        const mixedTrack = dest.stream.getAudioTracks()[0] || null;
        if (mixedTrack) {
          this.screenMixAudioCtx = mixCtx;
          this.screenMixedAudioTrack = mixedTrack;
          outgoingAudioTrack = mixedTrack;
          if (mixCtx.state === 'suspended') {
            mixCtx.resume().catch(() => {});
          }
        } else {
          void mixCtx.close().catch(() => {});
        }
      } catch {
        // Graceful fallback: keep microphone audio active
        outgoingAudioTrack = micAudioTracks[0] || systemAudioTracks[0] || null;
      }
    }

    const combinedStream = new MediaStream([
      ...(outgoingAudioTrack ? [outgoingAudioTrack] : []),
      screenTrack,
    ]);
    this.localStream = combinedStream;

    try {
      let needsRenegotiation = false;
      if (pc) {
        needsRenegotiation =
          (await this.setOutgoingVideoTrack(pc, screenTrack, combinedStream)) ||
          needsRenegotiation;
        if (outgoingAudioTrack) {
          needsRenegotiation =
            (await this.setOutgoingAudioTrack(pc, outgoingAudioTrack, combinedStream)) ||
            needsRenegotiation;
        }
      }

      screenTrack.onended = () => {
        this.stopScreenShare().catch(() => {});
      };

      this.updateSnapshot({
        localScreenStream: displayStream,
        localStream: combinedStream,
        isScreenSharing: true,
        callScreenShareError: null,
      });

      await this.updateCallSignalingState(currentCall, {
        forceRenegotiate: currentCall.status === 'connected' || needsRenegotiation,
        screenSharing: true,
        screenSurface: surface,
      });

      return true;
    } catch (err) {
      console.error('Error applying screen share track:', err);
      this.teardownScreenAudioMixer();
      displayStream.getTracks().forEach(t => {
        t.onended = null;
        t.stop();
      });
      this.screenStream = null;
      this.updateSnapshot({
        localScreenStream: null,
        isScreenSharing: false,
        callScreenShareError: 'Не удалось передать поток экрана собеседнику. Попробуйте ещё раз.',
      });
      return false;
    }
  };

  public toggleScreenShare = async (options?: ScreenShareOptions): Promise<boolean> => {
    if (!this.snapshot.isScreenSharing || options) {
      return await this.startScreenShare(options);
    }
    await this.stopScreenShare();
    return false;
  };

  private async recoverAudioAndConnectionOnResume(): Promise<void> {
    const pc = this.peerConnection;
    if (!this.hasActiveCall()) return;

    if (!this.snapshot.isAudioMuted && navigator.mediaDevices?.getUserMedia) {
      const currentTracks = [
        ...(this.localStream?.getAudioTracks() || []),
        ...(this.cameraStream?.getAudioTracks() || []),
      ];
      const hasLiveAudio = currentTracks.some(t => t.readyState === 'live');
      if (!hasLiveAudio) {
        try {
          const recovered = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
            video: false,
          });
          const newTrack = recovered.getAudioTracks()[0];
          if (newTrack) {
            newTrack.enabled = !this.snapshot.isAudioMuted;
            const patch: Partial<CallManagerSnapshot> = {};
            if (this.localStream) {
              this.localStream.getAudioTracks().forEach(t => {
                try {
                  t.stop();
                } catch {
                  // ignore
                }
                this.localStream?.removeTrack(t);
              });
              this.localStream.addTrack(newTrack);
              patch.localStream = new MediaStream(this.localStream.getTracks());
            }
            if (this.cameraStream) {
              this.cameraStream.getAudioTracks().forEach(t => {
                try {
                  t.stop();
                } catch {
                  // ignore
                }
                this.cameraStream?.removeTrack(t);
              });
              this.cameraStream.addTrack(newTrack);
              patch.localCameraStream = new MediaStream(this.cameraStream.getTracks());
            }
            this.updateSnapshot(patch, false);
            if (pc) {
              await this.setOutgoingAudioTrack(pc, newTrack);
            }
          }
        } catch {
          // ignore if hardware temporarily busy
        }
      }
    }

    void this.tryPlayRemoteAudio();
    window.dispatchEvent(new CustomEvent('mender:call-foreground-resume'));
    void syncNativeSpeakerphone(this.snapshot.isSpeakerOn);

    const onlineNow = await (this.runtime.checkNetworkNow?.() ??
      Promise.resolve(this.runtime.isOnline));
    if (onlineNow && pc) {
      const cState = pc.connectionState;
      const iState = pc.iceConnectionState;
      if (
        cState === 'disconnected' ||
        cState === 'failed' ||
        iState === 'disconnected' ||
        iState === 'failed'
      ) {
        this.iceRestartAttempted = false;
        this.reconnectAttemptCount = 0;
        void this.reconnectCall(true);
      }
    }
  }
}

export const callManager = new MenderCallManager();
