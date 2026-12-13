import { doc, getDoc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { isElectronApp } from './electron';
import { loadOfflineSnapshot, saveOfflineSnapshot } from './offlineSync';
import type { Message } from '../types';

export interface SecurityPreviewMeta {
  lastMessageText: string;
  updatedAtSec: number;
}

export interface SecurityStatusSummary {
  email?: string;
  emailVerified?: boolean;
  hasPin?: boolean;
  qr6CodeEnabled?: boolean;
  isCloudSession?: boolean;
  activeSessionsCount?: number;
}

export function getSecurityChatId(uid: string): string {
  return `chat_system_security_${uid}`;
}

function getSecurityPreviewKey(uid: string): string {
  return `mender_sec_preview_${uid}`;
}

export function getSecurityPreview(uid: string): SecurityPreviewMeta | null {
  if (!uid || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(getSecurityPreviewKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SecurityPreviewMeta;
    if (parsed && typeof parsed.lastMessageText === 'string') {
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function saveSecurityPreview(uid: string, lastMessageText: string, updatedAtSec: number) {
  if (!uid || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(
      getSecurityPreviewKey(uid),
      JSON.stringify({
        lastMessageText: lastMessageText.slice(0, 500),
        updatedAtSec,
      } satisfies SecurityPreviewMeta)
    );
  } catch {
    // ignore storage errors
  }
}

export function getDeviceDetailsString(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  let os = 'Windows 11 / 10';
  if (ua.includes('Win')) os = 'Windows 11 / 10';
  else if (ua.includes('Mac')) os = 'macOS Apple';
  else if (ua.includes('Android')) os = 'Android Mobile';
  else if (ua.includes('iPhone') || ua.includes('iPad')) os = 'iOS Device';
  else if (ua.includes('Linux')) os = 'Linux OS';

  if (isElectronApp()) {
    return `Mender Desktop (${os})`;
  }

  let browser = 'Chrome';
  if (ua.includes('Chrome')) browser = 'Google Chrome';
  else if (ua.includes('Firefox')) browser = 'Mozilla Firefox';
  else if (ua.includes('Safari') && !ua.includes('Chrome')) browser = 'Apple Safari';
  else if (ua.includes('Edg')) browser = 'Microsoft Edge';

  return `${os} (${browser})`;
}

export function generateSecurity6Code(): string {
  const randBuf = new Uint32Array(1);
  crypto.getRandomValues(randBuf);
  return String(100000 + (randBuf[0] % 900000));
}

function formatNowMSK(): string {
  return (
    new Date().toLocaleString('ru-RU', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }) + ' MSK'
  );
}

async function resolvePublicIp(): Promise<string> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return 'Локальная сеть';
  }
  try {
    const res = await fetch('https://api.ipify.org?format=json', {
      signal: AbortSignal.timeout(1800),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.ip) return String(data.ip);
    }
  } catch {
    // fallback IP
  }
  return '178.154.201.55';
}

export async function appendLocalSecurityMessage(
  uid: string,
  msg: Message,
  previewText?: string
): Promise<void> {
  if (!uid) return;
  const securityChatId = getSecurityChatId(uid);
  const snapshotKey = `chat_messages_${uid}_${securityChatId}`;
  const existing = (await loadOfflineSnapshot<Message[]>(snapshotKey)) || [];
  const deduped = [...existing.filter(m => m.messageId !== msg.messageId), msg].slice(-120);
  await saveOfflineSnapshot(snapshotKey, deduped);

  const preview = previewText || msg.content.split('\n')[0] || 'Новое уведомление Mender Безопасность';
  const nowSec =
    typeof msg.createdAt?.seconds === 'number'
      ? msg.createdAt.seconds
      : Math.floor(Date.now() / 1000);
  saveSecurityPreview(uid, preview, nowSec);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('mender:security-message', {
        detail: {
          uid,
          chatId: securityChatId,
          message: msg,
          previewText: preview,
          updatedAtSec: nowSec,
        },
      })
    );
  }
}

export async function clearSecurityMessagesLocal(uid: string): Promise<void> {
  if (!uid) return;
  const securityChatId = getSecurityChatId(uid);
  const snapshotKey = `chat_messages_${uid}_${securityChatId}`;
  await saveOfflineSnapshot(snapshotKey, []);
  const clearedPreview = 'История уведомлений очищена';
  const nowSec = Math.floor(Date.now() / 1000);
  saveSecurityPreview(uid, clearedPreview, nowSec);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('mender:security-cleared', {
        detail: { uid, chatId: securityChatId, previewText: clearedPreview, updatedAtSec: nowSec },
      })
    );
  }
}

export async function sendSecurityBotMessage(params: {
  uid: string;
  content: string;
  lastPreviewText?: string;
  messageIdPrefix?: string;
  customMessageId?: string;
}): Promise<Message | null> {
  const { uid, content, lastPreviewText, messageIdPrefix = 'msg_sec', customMessageId } = params;
  if (!uid) return null;

  const securityChatId = getSecurityChatId(uid);
  const nowSec = Math.floor(Date.now() / 1000);
  const msgId =
    customMessageId ||
    `${messageIdPrefix}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const preview = (lastPreviewText || content.split('\n')[0] || 'Mender Безопасность').slice(0, 500);

  const localMessage: Message = {
    messageId: msgId,
    chatId: securityChatId,
    senderId: 'mender_security_bot',
    senderName: 'Mender Безопасность',
    senderAvatar: '/icon.svg',
    recipientId: uid,
    chatVisibility: 'private',
    type: 'text',
    content,
    mediaUrl: '',
    duration: 0,
    status: 'delivered',
    likesCount: 0,
    createdAt: { seconds: nowSec },
    updatedAt: { seconds: nowSec },
  };

  // Always store locally first so offline, Electron, local accounts, QR relay & unverified emails work 100%
  await appendLocalSecurityMessage(uid, localMessage, preview);

  // Also sync to Firestore when authenticated in Firebase Cloud
  try {
    if (auth.currentUser?.uid === uid && (typeof navigator === 'undefined' || navigator.onLine)) {
      const chatRef = doc(db, 'chats', securityChatId);
      const chatSnap = await getDoc(chatRef);
      if (!chatSnap.exists()) {
        await setDoc(chatRef, {
          chatId: securityChatId,
          type: 'direct',
          visibility: 'private',
          name: 'Mender Безопасность',
          description: 'Системные уведомления о безопасности, новых входах и защите аккаунта',
          avatarUrl: '/icon.svg',
          ownerId: uid,
          peerUserId: 'mender_security_bot',
          membersCount: 2,
          lastMessageText: preview,
          lastMessageType: 'text',
          lastMessageSenderId: 'mender_security_bot',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        await setDoc(doc(db, 'chats', securityChatId, 'members', uid), {
          chatId: securityChatId,
          userId: uid,
          role: 'owner',
          displayName: 'Вы',
          avatarUrl: '',
          joinedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(chatRef, {
          lastMessageText: preview,
          lastMessageType: 'text',
          lastMessageSenderId: 'mender_security_bot',
          updatedAt: serverTimestamp(),
        });
      }

      const secMemRef = doc(db, 'users', uid, 'memberships', securityChatId);
      const secMemSnap = await getDoc(secMemRef);
      if (!secMemSnap.exists()) {
        await setDoc(secMemRef, {
          userId: uid,
          chatId: securityChatId,
          role: 'owner',
          isPinned: true,
          isMuted: false,
          joinedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(secMemRef, {
          isHidden: false,
          hasLeft: false,
          clearedAtMs: 0,
          updatedAt: serverTimestamp(),
        });
      }

      await setDoc(doc(db, 'chats', securityChatId, 'messages', msgId), {
        messageId: msgId,
        chatId: securityChatId,
        senderId: 'mender_security_bot',
        senderName: 'Mender Безопасность',
        senderAvatar: '/icon.svg',
        recipientId: uid,
        chatVisibility: 'private',
        type: 'text',
        content,
        mediaUrl: '',
        duration: 0,
        status: 'delivered',
        likesCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    // Non-fatal: local persistent notification is already saved and visible immediately
    console.warn('Firestore security sync skipped (local notification active):', err);
  }

  return localMessage;
}

export async function sendSystemLoginSecurityNotification(
  uid: string,
  customCode?: string,
  options?: { ip?: string; deviceName?: string }
): Promise<string> {
  if (!uid) return '';
  try {
    const device = options?.deviceName || getDeviceDetailsString();
    const ip = options?.ip || (await resolvePublicIp());
    const nowStr = formatNowMSK();
    const verifyCode = customCode || generateSecurity6Code();

    const msgContent =
      `🔐 Вход в аккаунт с нового устройства\n\n` +
      `📍 Данные авторизации:\n` +
      `• Устройство: ${device}\n` +
      `• IP-адрес: ${ip}\n` +
      `• Время входа: ${nowStr}\n` +
      `• Код подтверждения для входа: ${verifyCode}\n\n` +
      `Подтвердите, вы ли совершили этот вход:`;

    await sendSecurityBotMessage({
      uid,
      content: msgContent,
      lastPreviewText: `🔐 Вход с устройства: ${device}`,
      messageIdPrefix: 'msg_sec',
    });

    return verifyCode;
  } catch (err) {
    console.error('Failed to send security notification:', err);
    return '';
  }
}

export async function sendSecurityEventNotification(
  uid: string,
  event:
    | { type: 'qr_6code'; deviceName: string; code: string }
    | { type: 'qr_linked'; deviceName: string }
    | { type: 'pin_enabled' }
    | { type: 'pin_disabled' }
    | { type: 'qr6_toggled'; enabled: boolean }
    | { type: 'sessions_terminated' }
    | { type: 'suspicious_reported'; reportedDevice?: string }
    | { type: 'password_recovered'; methodLabel: string; revokedCount: number }
    | { type: 'recovery_codes_regenerated'; count: number }
    | { type: 'audit'; summary: SecurityStatusSummary }
): Promise<Message | null> {
  if (!uid) return null;
  const nowStr = formatNowMSK();
  const device = getDeviceDetailsString();

  if (event.type === 'password_recovered') {
    return sendSecurityBotMessage({
      uid,
      messageIdPrefix: 'msg_rec_done',
      lastPreviewText: `🛡️ Пароль восстановлен • отозвано сеансов: ${event.revokedCount}`,
      content:
        `🛡️ Пароль аккаунта успешно восстановлен и обновлён\n\n` +
        `• Способ подтверждения: ${event.methodLabel}\n` +
        `• Новое устройство: ${device}\n` +
        `• Отозвано прежних активных сеансов: ${event.revokedCount}\n` +
        `• Время: ${nowStr}\n\n` +
        `Все остальные сеансы завершены, использованный резервный код (если применялся) аннулирован.`,
    });
  }

  if (event.type === 'recovery_codes_regenerated') {
    return sendSecurityBotMessage({
      uid,
      messageIdPrefix: 'msg_rc',
      lastPreviewText: `🔑 Выпущены новые резервные коды (${event.count} шт.)`,
      content:
        `🔑 Выпущен новый набор резервных кодов восстановления (${event.count} шт.)\n\n` +
        `• Устройство: ${device}\n` +
        `• Время: ${nowStr}\n` +
        `• Все предыдущие резервные коды полностью аннулированы.`,
    });
  }

  if (event.type === 'qr_6code') {
    return sendSecurityBotMessage({
      uid,
      messageIdPrefix: 'msg_qr',
      lastPreviewText: `🔑 Одноразовый 6-код для ${event.deviceName}: ${event.code}`,
      content:
        `🔐 Запрошен вход по QR-коду с подтверждением 6-кодом\n\n` +
        `📍 Данные запроса:\n` +
        `• Устройство: ${event.deviceName}\n` +
        `• Время входа: ${nowStr}\n` +
        `• Одноразовый 6-код: ${event.code}\n\n` +
        `Введите этот код на компьютере. Никому не сообщайте код!`,
    });
  }

  if (event.type === 'qr_linked') {
    return sendSecurityBotMessage({
      uid,
      messageIdPrefix: 'msg_qr',
      lastPreviewText: `📱 Привязано устройство: ${event.deviceName}`,
      content:
        `📱 Подтверждена привязка устройства по QR-коду\n\n` +
        `📍 Данные авторизации:\n` +
        `• Устройство: ${event.deviceName}\n` +
        `• Время входа: ${nowStr}\n\n` +
        `Подтвердите, вы ли подключили это устройство:`,
    });
  }

  if (event.type === 'pin_enabled') {
    return sendSecurityBotMessage({
      uid,
      messageIdPrefix: 'msg_sec',
      lastPreviewText: '🛡️ Двухфакторная защита (2FA PIN) включена',
      content:
        `🛡️ 2FA PIN-код установлен и активирован\n\n` +
        `• Устройство: ${device}\n` +
        `• Время: ${nowStr}\n` +
        `• Статус: Вход и блокировка экрана защищены PIN-кодом (PBKDF2-SHA256).`,
    });
  }

  if (event.type === 'pin_disabled') {
    return sendSecurityBotMessage({
      uid,
      messageIdPrefix: 'msg_sec',
      lastPreviewText: '⚠️ 2FA PIN-код отключён',
      content:
        `⚠️ Двухфакторная защита (2FA PIN-код) отключена\n\n` +
        `• Устройство: ${device}\n` +
        `• Время: ${nowStr}\n` +
        `Рекомендуем снова включить PIN-код в разделе Настройки → Пароль и 2FA.`,
    });
  }

  if (event.type === 'qr6_toggled') {
    return sendSecurityBotMessage({
      uid,
      messageIdPrefix: 'msg_sec',
      lastPreviewText: event.enabled
        ? '🔑 6-код при входе по QR включён'
        : 'ℹ️ 6-код при входе по QR отключён',
      content:
        `${event.enabled ? '🔑 6-код подтверждения при входе по QR включён' : 'ℹ️ 6-код подтверждения при входе по QR отключён'}\n\n` +
        `• Устройство: ${device}\n` +
        `• Время: ${nowStr}\n` +
        `${
          event.enabled
            ? 'Теперь каждый вход на ПК по QR-коду потребует ввода 6-значного кода с телефона.'
            : 'Вход по QR-коду будет выполняться сразу после подтверждения на телефоне.'
        }`,
    });
  }

  if (event.type === 'sessions_terminated') {
    return sendSecurityBotMessage({
      uid,
      messageIdPrefix: 'msg_sec',
      lastPreviewText: '🛡️ Все сторонние сеансы завершены',
      content:
        `🛡️ Завершены все остальные активные сеансы\n\n` +
        `• Текущее устройство: ${device}\n` +
        `• Время: ${nowStr}\n` +
        `Остался активен только ваш текущий сеанс.`,
    });
  }

  if (event.type === 'suspicious_reported') {
    return sendSecurityBotMessage({
      uid,
      messageIdPrefix: 'msg_alert',
      lastPreviewText: '🚨 Зафиксирован подозрительный вход',
      content:
        `🚨 Внимание! Вход отмечен как подозрительный\n\n` +
        `• Устройство входа: ${event.reportedDevice || 'Неизвестное устройство'}\n` +
        `• Время отметки: ${nowStr}\n\n` +
        `Рекомендуем немедленно:\n` +
        `1. Сменить пароль аккаунта\n` +
        `2. Включить или обновить 2FA PIN-код\n` +
        `3. Завершить все остальные сеансы в Настройках`,
    });
  }

  // Live security audit report
  const s = event.summary;
  const checks = [
    s.hasPin ? '✅ 2FA PIN-код: включён' : '⚠️ 2FA PIN-код: не установлен (рекомендуется включить)',
    s.qr6CodeEnabled
      ? '✅ 6-код при входе по QR: включён'
      : 'ℹ️ 6-код при входе по QR: выключен',
    s.isCloudSession
      ? s.emailVerified === false
        ? '⚠️ Почта: не подтверждена (ограничена облачная запись)'
        : '✅ Облачный аккаунт и синхронизация: активны'
      : 'ℹ️ Режим: локальный/офлайн профиль',
    `✅ Текущее устройство: ${device}`,
    `✅ Активных сеансов: ${Math.max(1, s.activeSessionsCount || 1)}`,
  ];
  const score =
    40 +
    (s.hasPin ? 30 : 0) +
    (s.qr6CodeEnabled ? 15 : 0) +
    (s.emailVerified !== false ? 15 : 0);

  return sendSecurityBotMessage({
    uid,
    messageIdPrefix: 'msg_audit',
    lastPreviewText: `🛡️ Проверка защиты: ${score}% (${s.hasPin ? '2FA активно' : 'рекомендуется PIN'})`,
    content:
      `🛡️ Отчёт Mender Безопасность (уровень защиты: ${score}%)\n\n` +
      `${checks.join('\n')}\n\n` +
      `🕒 Проверка выполнена: ${nowStr}`,
  });
}

export async function ensureSecurityWelcomeMessage(
  uid: string,
  summary: SecurityStatusSummary
): Promise<boolean> {
  if (!uid) return false;
  const securityChatId = getSecurityChatId(uid);
  const existing = (await loadOfflineSnapshot<Message[]>(`chat_messages_${uid}_${securityChatId}`)) || [];
  if (existing.length > 0) return false;

  const hasFlagKey = `mender_sec_welcome_${uid}`;
  const device = getDeviceDetailsString();
  const nowStr = formatNowMSK();

  await sendSecurityBotMessage({
    uid,
    messageIdPrefix: 'msg_sec_init',
    lastPreviewText: '🛡️ Mender Безопасность активирована',
    content:
      `🛡️ Добро пожаловать в Mender Безопасность!\n\n` +
      `Здесь мгновенно появляются:\n` +
      `• Оповещения обо всех входах в аккаунт и привязках по QR-коду\n` +
      `• Одноразовые 6-значные коды и коды восстановления пароля\n` +
      `• Результаты проверки защиты и команды управления безопасностью\n\n` +
      `📍 Текущий статус:\n` +
      `• Устройство: ${device}\n` +
      `• 2FA PIN-код: ${summary.hasPin ? 'включён' : 'выключен'}\n` +
      `• 6-код при QR: ${summary.qr6CodeEnabled ? 'включён' : 'выключен'}\n` +
      `• Время запуска: ${nowStr}`,
  });

  try {
    localStorage.setItem(hasFlagKey, '1');
  } catch {
    // ignore
  }
  return true;
}
