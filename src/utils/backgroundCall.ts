import { Capacitor, registerPlugin } from '@capacitor/core';
import { getMenderDesktop } from './electron';

export type NativeCallAction =
  | 'toggle_mute'
  | 'toggle_speaker'
  | 'toggle_camera'
  | 'end_call'
  | 'open_call'
  | 'app_quitting';

export type DesktopPowerEvent = 'lock-screen' | 'unlock-screen' | 'suspend' | 'resume';

export interface ActiveBackgroundCallPayload {
  callId: string;
  peerName: string;
  peerAvatar?: string;
  callType: 'audio' | 'video';
  status: string;
  statusText: string;
  isAudioMuted: boolean;
  isVideoMuted: boolean;
  isSpeakerOn: boolean;
  isScreenSharing: boolean;
  startedAtMs: number;
}

interface MenderCallServicePlugin {
  requestCallPermissions(options: { video: boolean }): Promise<{
    microphone?: boolean;
    camera?: boolean;
    notifications?: boolean;
  }>;
  startCallService(options: {
    callId: string;
    peerName: string;
    callType: 'audio' | 'video';
    statusText: string;
    isMuted: boolean;
    isVideoMuted?: boolean;
    isSpeakerOn: boolean;
    startedAtMs: number;
  }): Promise<{ started?: boolean }>;
  updateCallService(options: {
    peerName?: string;
    callType?: 'audio' | 'video';
    statusText?: string;
    isMuted?: boolean;
    isVideoMuted?: boolean;
    isSpeakerOn?: boolean;
    startedAtMs?: number;
  }): Promise<void>;
  stopCallService(): Promise<void>;
  setSpeakerphone(options: { enabled: boolean }): Promise<void>;
  addListener(
    eventName: 'callAction',
    listenerFunc: (data: { action?: NativeCallAction }) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: 'taskRemoved',
    listenerFunc: (data: { reason?: string }) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

const NativeCallPlugin = registerPlugin<MenderCallServicePlugin>('MenderCallService');

function isNativeAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

let activeScreenWakeLock: { release: () => Promise<void> } | null = null;
let callServiceRunning = false;
let currentStartedCallId = '';

export async function requestNativeCallPermissions(wantVideo: boolean): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await NativeCallPlugin.requestCallPermissions({ video: wantVideo });
  } catch {
    // WebView getUserMedia prompt acts as fallback
  }
}

export async function syncNativeSpeakerphone(enabled: boolean): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await NativeCallPlugin.setSpeakerphone({ enabled });
  } catch {
    // ignore if native audio routing unavailable
  }
}

export async function syncCallScreenWakeLock(shouldKeepScreenAwake: boolean): Promise<void> {
  if (typeof navigator === 'undefined') return;
  const wakeLockApi = (
    navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    }
  ).wakeLock;
  if (!wakeLockApi) return;

  if (shouldKeepScreenAwake && typeof document !== 'undefined' && !document.hidden) {
    if (!activeScreenWakeLock) {
      try {
        activeScreenWakeLock = await wakeLockApi.request('screen');
      } catch {
        activeScreenWakeLock = null;
      }
    }
  } else if (activeScreenWakeLock) {
    try {
      await activeScreenWakeLock.release();
    } catch {
      // ignore
    }
    activeScreenWakeLock = null;
  }
}

export function updateCallMediaSession(
  payload: ActiveBackgroundCallPayload | null,
  handlers?: {
    onToggleMute?: () => void;
    onToggleCamera?: () => void;
    onEndCall?: () => void;
  }
): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;

  const ms = navigator.mediaSession as MediaSession & {
    setActionHandler: (action: string, handler: (() => void) | null) => void;
  };

  if (!payload) {
    try {
      ms.playbackState = 'none';
      ms.metadata = null;
      for (const act of ['play', 'pause', 'stop', 'togglemicrophone', 'togglecamera', 'hangup']) {
        try {
          ms.setActionHandler(act, null);
        } catch {
          // unsupported MediaSession action
        }
      }
    } catch {
      // ignore
    }
    return;
  }

  try {
    const typeLabel = payload.callType === 'video' ? 'Видеозвонок' : 'Аудиозвонок';
    const muteLabel = payload.isAudioMuted ? ' · Микрофон выкл.' : '';
    ms.metadata = new MediaMetadata({
      title: payload.peerName || 'Собеседник',
      artist: `Mender · ${typeLabel}${muteLabel}`,
      album: payload.statusText || 'Активный звонок',
      artwork: [
        {
          src: payload.peerAvatar || '/pwa-512.png',
          sizes: '512x512',
          type: 'image/png',
        },
      ],
    });
    ms.playbackState = 'playing';

    const bindAction = (actionName: string, fn?: () => void) => {
      try {
        ms.setActionHandler(actionName, fn || null);
      } catch {
        // Not all Chromium/WebView builds support call-specific MediaSession actions
      }
    };

    bindAction('play', () => handlers?.onToggleMute?.());
    bindAction('pause', () => handlers?.onToggleMute?.());
    bindAction('stop', () => handlers?.onEndCall?.());
    bindAction('togglemicrophone', () => handlers?.onToggleMute?.());
    bindAction('togglecamera', () => handlers?.onToggleCamera?.());
    bindAction('hangup', () => handlers?.onEndCall?.());
  } catch {
    // ignore MediaSession errors
  }
}

export async function syncBackgroundCallPlatforms(
  payload: ActiveBackgroundCallPayload | null,
  handlers?: {
    onToggleMute?: () => void;
    onToggleCamera?: () => void;
    onEndCall?: () => void;
  }
): Promise<void> {
  if (!payload) {
    callServiceRunning = false;
    currentStartedCallId = '';
    updateCallMediaSession(null);
    await syncCallScreenWakeLock(false);

    const desktop = getMenderDesktop();
    if (desktop?.clearCallState) {
      desktop.clearCallState().catch(() => {});
    }
    if (isNativeAndroid()) {
      NativeCallPlugin.stopCallService().catch(() => {});
    }
    return;
  }

  updateCallMediaSession(payload, handlers);
  await syncCallScreenWakeLock(!payload.isVideoMuted || payload.isScreenSharing);

  const desktop = getMenderDesktop();
  if (desktop?.updateCallState) {
    desktop
      .updateCallState({
        active: true,
        callId: payload.callId,
        peerName: payload.peerName,
        callType: payload.callType,
        status: payload.status,
        statusText: payload.statusText,
        isAudioMuted: payload.isAudioMuted,
        isVideoMuted: payload.isVideoMuted,
        isSpeakerOn: payload.isSpeakerOn,
        isScreenSharing: payload.isScreenSharing,
        startedAtMs: payload.startedAtMs,
      })
      .catch(() => {});
  }

  if (isNativeAndroid()) {
    try {
      if (!callServiceRunning || currentStartedCallId !== payload.callId) {
        callServiceRunning = true;
        currentStartedCallId = payload.callId;
        await NativeCallPlugin.startCallService({
          callId: payload.callId,
          peerName: payload.peerName,
          callType: payload.callType,
          statusText: payload.statusText,
          isMuted: payload.isAudioMuted,
          isVideoMuted: payload.isVideoMuted,
          isSpeakerOn: payload.isSpeakerOn,
          startedAtMs: payload.startedAtMs,
        });
      } else {
        await NativeCallPlugin.updateCallService({
          peerName: payload.peerName,
          callType: payload.callType,
          statusText: payload.statusText,
          isMuted: payload.isAudioMuted,
          isVideoMuted: payload.isVideoMuted,
          isSpeakerOn: payload.isSpeakerOn,
          startedAtMs: payload.startedAtMs,
        });
      }
    } catch {
      // ignore if Android plugin unavailable in web browser
    }
  }
}

export function subscribeNativeCallPlatformEvents(callbacks: {
  onCallAction: (action: NativeCallAction) => void;
  onPowerEvent?: (event: DesktopPowerEvent) => void;
  onTaskRemoved?: () => void;
}): () => void {
  const cleanups: Array<() => void> = [];

  const desktop = getMenderDesktop();
  if (desktop?.onCallAction) {
    const unsubAction = desktop.onCallAction(payload => {
      if (payload?.action) {
        callbacks.onCallAction(payload.action);
      }
    });
    cleanups.push(unsubAction);
  }
  if (desktop?.onPowerEvent && callbacks.onPowerEvent) {
    const unsubPower = desktop.onPowerEvent(payload => {
      if (payload?.event) {
        callbacks.onPowerEvent?.(payload.event);
      }
    });
    cleanups.push(unsubPower);
  }

  if (isNativeAndroid()) {
    let actionHandle: { remove: () => Promise<void> } | null = null;
    let taskHandle: { remove: () => Promise<void> } | null = null;

    NativeCallPlugin.addListener('callAction', data => {
      if (data?.action) {
        callbacks.onCallAction(data.action);
      }
    })
      .then(h => {
        actionHandle = h;
      })
      .catch(() => {});

    NativeCallPlugin.addListener('taskRemoved', () => {
      callbacks.onTaskRemoved?.();
    })
      .then(h => {
        taskHandle = h;
      })
      .catch(() => {});

    cleanups.push(() => {
      actionHandle?.remove().catch(() => {});
      taskHandle?.remove().catch(() => {});
    });
  }

  return () => {
    cleanups.forEach(fn => {
      try {
        fn();
      } catch {
        // ignore
      }
    });
  };
}
