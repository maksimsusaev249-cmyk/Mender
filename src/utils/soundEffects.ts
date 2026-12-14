export type CallRingtoneId = 'classic' | 'crystal' | 'pulse';
export type NotificationToneId = 'drop' | 'chime' | 'pop';

export interface SoundOption<T extends string> {
  id: T;
  name: string;
  description: string;
}

export const CALL_RINGTONES: SoundOption<CallRingtoneId>[] = [
  {
    id: 'classic',
    name: 'Классический перезвон',
    description: 'Тёплое двухтональное звучание звонка',
  },
  {
    id: 'crystal',
    name: 'Кристальная волна',
    description: 'Мелодичный восходящий аккорд',
  },
  {
    id: 'pulse',
    name: 'Мягкий импульс',
    description: 'Современный ритмичный двойной сигнал',
  },
];

export const NOTIFICATION_TONES: SoundOption<NotificationToneId>[] = [
  {
    id: 'drop',
    name: 'Капля Mender',
    description: 'Чистый плавный тон для сообщений',
  },
  {
    id: 'chime',
    name: 'Хрустальный дзинь',
    description: 'Лёгкий двухнотный звонкий отклик',
  },
  {
    id: 'pop',
    name: 'Мягкий поп',
    description: 'Короткий и деликатный звуковой сигнал',
  },
];

const DEFAULT_CALL_RINGTONE: CallRingtoneId = 'classic';
const DEFAULT_NOTIFICATION_TONE: NotificationToneId = 'drop';

export function normalizeCallRingtoneId(value?: string | null): CallRingtoneId {
  if (value === 'classic' || value === 'crystal' || value === 'pulse') return value;
  return DEFAULT_CALL_RINGTONE;
}

export function normalizeNotificationToneId(value?: string | null): NotificationToneId {
  if (value === 'drop' || value === 'chime' || value === 'pop') return value;
  return DEFAULT_NOTIFICATION_TONE;
}

export function getSavedCallRingtone(uid?: string | null): CallRingtoneId {
  try {
    const key = uid ? `mender_call_ringtone_${uid}` : 'mender_call_ringtone_global';
    const stored = localStorage.getItem(key) || localStorage.getItem('mender_call_ringtone_global');
    return normalizeCallRingtoneId(stored);
  } catch {
    return DEFAULT_CALL_RINGTONE;
  }
}

export function saveCallRingtone(id: CallRingtoneId, uid?: string | null): void {
  const safe = normalizeCallRingtoneId(id);
  try {
    localStorage.setItem('mender_call_ringtone_global', safe);
    if (uid) {
      localStorage.setItem(`mender_call_ringtone_${uid}`, safe);
    }
  } catch {
    // ignore storage quota errors
  }
}

export function getSavedNotificationTone(uid?: string | null): NotificationToneId {
  try {
    const key = uid ? `mender_notif_tone_${uid}` : 'mender_notif_tone_global';
    const stored = localStorage.getItem(key) || localStorage.getItem('mender_notif_tone_global');
    return normalizeNotificationToneId(stored);
  } catch {
    return DEFAULT_NOTIFICATION_TONE;
  }
}

export function saveNotificationTone(id: NotificationToneId, uid?: string | null): void {
  const safe = normalizeNotificationToneId(id);
  try {
    localStorage.setItem('mender_notif_tone_global', safe);
    if (uid) {
      localStorage.setItem(`mender_notif_tone_${uid}`, safe);
    }
  } catch {
    // ignore storage quota errors
  }
}

let sharedAudioCtx: AudioContext | null = null;
let activeRingtoneTimer: number | null = null;
let previewStopTimer: number | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export function unlockCallAudioPlayback(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    const buffer = ctx.createBuffer(1, 1, 22050);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(0);
  } catch {
    // ignore Web Audio unlock failures
  }
}

function scheduleTone(
  ctx: AudioContext,
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  options?: {
    type?: OscillatorType;
    gainPeak?: number;
    endFreq?: number;
  }
) {
  const now = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = options?.type || 'sine';
  osc.frequency.setValueAtTime(freq, now);
  if (options?.endFreq && options.endFreq !== freq) {
    osc.frequency.exponentialRampToValueAtTime(options.endFreq, now + durationSec);
  }

  const peak = options?.gainPeak ?? 0.14;
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(peak, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durationSec + 0.02);
}

export function playNotificationTone(toneId?: NotificationToneId, uid?: string | null): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const selected = normalizeNotificationToneId(toneId || getSavedNotificationTone(uid));
    if (selected === 'drop') {
      scheduleTone(ctx, 560, 0, 0.14, { type: 'sine', gainPeak: 0.15, endFreq: 880 });
      scheduleTone(ctx, 1120, 0.05, 0.12, { type: 'sine', gainPeak: 0.06, endFreq: 1320 });
    } else if (selected === 'chime') {
      scheduleTone(ctx, 784, 0, 0.18, { type: 'triangle', gainPeak: 0.14 });
      scheduleTone(ctx, 1046.5, 0.11, 0.28, { type: 'sine', gainPeak: 0.15 });
    } else {
      scheduleTone(ctx, 420, 0, 0.075, { type: 'sine', gainPeak: 0.16, endFreq: 690 });
      scheduleTone(ctx, 690, 0.07, 0.09, { type: 'triangle', gainPeak: 0.11, endFreq: 540 });
    }
  } catch {
    // ignore autoplay / audio context restrictions
  }
}

function playSingleRingtonePhrase(ringtoneId: CallRingtoneId): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ringtoneId === 'classic') {
      // Warm dual-chord telephone chime
      scheduleTone(ctx, 523.25, 0.0, 0.24, { type: 'sine', gainPeak: 0.13 });
      scheduleTone(ctx, 659.25, 0.0, 0.24, { type: 'triangle', gainPeak: 0.08 });
      scheduleTone(ctx, 659.25, 0.28, 0.24, { type: 'sine', gainPeak: 0.13 });
      scheduleTone(ctx, 783.99, 0.28, 0.24, { type: 'triangle', gainPeak: 0.08 });
      scheduleTone(ctx, 523.25, 0.68, 0.24, { type: 'sine', gainPeak: 0.13 });
      scheduleTone(ctx, 659.25, 0.68, 0.24, { type: 'triangle', gainPeak: 0.08 });
      scheduleTone(ctx, 783.99, 0.96, 0.36, { type: 'sine', gainPeak: 0.14 });
    } else if (ringtoneId === 'crystal') {
      // Bright harmonic arpeggio
      const notes = [587.33, 739.99, 880, 1174.66];
      notes.forEach((freq, idx) => {
        scheduleTone(ctx, freq, idx * 0.14, 0.34, { type: 'sine', gainPeak: 0.12 });
      });
      notes.forEach((freq, idx) => {
        scheduleTone(ctx, freq, 0.75 + idx * 0.12, 0.28, { type: 'triangle', gainPeak: 0.09 });
      });
    } else {
      // Gentle rhythmic double-pulse
      scheduleTone(ctx, 440, 0.0, 0.18, { type: 'sine', gainPeak: 0.14, endFreq: 554.37 });
      scheduleTone(ctx, 554.37, 0.2, 0.22, { type: 'sine', gainPeak: 0.15, endFreq: 659.25 });
      scheduleTone(ctx, 440, 0.65, 0.18, { type: 'sine', gainPeak: 0.14, endFreq: 554.37 });
      scheduleTone(ctx, 659.25, 0.85, 0.3, { type: 'sine', gainPeak: 0.15 });
    }
  } catch {
    // ignore audio restrictions
  }
}

export function stopIncomingCallRingtone(): void {
  if (activeRingtoneTimer !== null) {
    window.clearInterval(activeRingtoneTimer);
    activeRingtoneTimer = null;
  }
  if (previewStopTimer !== null) {
    window.clearTimeout(previewStopTimer);
    previewStopTimer = null;
  }
}

export function startIncomingCallRingtone(toneId?: CallRingtoneId, uid?: string | null): void {
  stopIncomingCallRingtone();
  const selected = normalizeCallRingtoneId(toneId || getSavedCallRingtone(uid));
  playSingleRingtonePhrase(selected);
  activeRingtoneTimer = window.setInterval(() => {
    playSingleRingtonePhrase(selected);
  }, 2400);
}

export function previewCallRingtone(toneId: CallRingtoneId): void {
  stopIncomingCallRingtone();
  const selected = normalizeCallRingtoneId(toneId);
  playSingleRingtonePhrase(selected);
  previewStopTimer = window.setTimeout(() => {
    previewStopTimer = null;
  }, 1500);
}
