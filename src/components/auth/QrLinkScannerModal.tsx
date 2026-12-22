import React, { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import jsQR from 'jsqr';
import {
  QrCode,
  Camera,
  Upload,
  CheckCircle2,
  AlertCircle,
  X,
  Laptop,
  ShieldCheck,
  Loader2,
  Keyboard,
  RefreshCw,
  Clock,
  Copy,
  Check,
  KeyRound,
} from 'lucide-react';
import { useAuth, QrLinkInspectResult, QrLinkConfirmResult } from '../../context/AuthContext';
import { extractInviteCodeFromInput } from '../../utils/chatInvites';

interface QrLinkScannerModalProps {
  onClose: () => void;
  onLinked?: (result: QrLinkConfirmResult) => void;
  onInviteCodeDetected?: (inviteCode: string) => void;
  mode?: 'auto' | 'invite' | 'login';
}

type ScannerStep = 'scanning' | 'inspecting' | 'confirm' | 'confirming' | 'success' | 'error';

function normalizeScannedQrPayload(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('mender://link')) return trimmed;
  if (trimmed.includes('mender://link?')) {
    return trimmed.slice(trimmed.indexOf('mender://link?'));
  }
  return trimmed;
}

function isLikelyMenderLoginQrPayload(raw: string): boolean {
  const value = normalizeScannedQrPayload(raw);
  if (value.startsWith('mender://link?token=')) return true;
  // Also allow raw signed token (header.hmac or payload.sig) pasted manually
  if (/^[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}$/.test(value)) return true;
  return false;
}

function formatRemainingTime(expiresAt: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.ceil((expiresAt - nowMs) / 1000));
  const min = Math.floor(diffSec / 60);
  const sec = diffSec % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export const QrLinkScannerModal: React.FC<QrLinkScannerModalProps> = ({
  onClose,
  onLinked,
  onInviteCodeDetected,
  mode = 'auto',
}) => {
  const {
    profile,
    isCloudSession,
    inspectQrLinkPayload,
    confirmQrLinkPayload,
    cancelQrLinkByMobile,
  } = useAuth();

  const [step, setStep] = useState<ScannerStep>('scanning');
  const [cameraState, setCameraState] = useState<'starting' | 'active' | 'unavailable'>('starting');
  const [cameraMessage, setCameraMessage] = useState<string | null>(null);
  const [showManualInput, setShowManualInput] = useState(false);
  const [manualInput, setManualInput] = useState('');

  const [scannedPayload, setScannedPayload] = useState('');
  const [inspectResult, setInspectResult] = useState<QrLinkInspectResult | null>(null);
  const [confirmResult, setConfirmResult] = useState<QrLinkConfirmResult | null>(null);
  const [codeCopied, setCodeCopied] = useState(false);
  const [linkedDeviceName, setLinkedDeviceName] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);
  const isHandlingDetectionRef = useRef(false);

  const stopCamera = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.srcObject = null;
      } catch {
        // ignore
      }
    }
  }, []);

  const handleDetectedQrPayload = useCallback(
    async (rawText: string) => {
      if (isHandlingDetectionRef.current) return;
      const normalized = normalizeScannedQrPayload(rawText);
      if (!normalized) return;

      const isLoginQr = isLikelyMenderLoginQrPayload(normalized);
      const inviteCode = !isLoginQr ? extractInviteCodeFromInput(normalized) : '';

      if (inviteCode) {
        isHandlingDetectionRef.current = true;
        stopCamera();
        onClose();
        if (onInviteCodeDetected) {
          onInviteCodeDetected(inviteCode);
        } else {
          window.dispatchEvent(
            new CustomEvent('mender:open-invite', { detail: { code: inviteCode } })
          );
        }
        isHandlingDetectionRef.current = false;
        return;
      }

      if (!isLoginQr) {
        isHandlingDetectionRef.current = true;
        stopCamera();
        setErrorText(
          'Этот QR-код или ссылка не относятся к входу в Mender или приглашению в чат.'
        );
        setStep('error');
        isHandlingDetectionRef.current = false;
        return;
      }

      isHandlingDetectionRef.current = true;
      stopCamera();
      setErrorText(null);
      setScannedPayload(normalized);
      setStep('inspecting');

      try {
        const result = await inspectQrLinkPayload(normalized);
        if (!isMountedRef.current) return;
        setInspectResult(result);
        setNowMs(Date.now());
        setStep('confirm');
      } catch (err: any) {
        if (!isMountedRef.current) return;
        setErrorText(err?.message || 'Не удалось проверить QR-код. Попробуйте ещё раз.');
        setStep('error');
      } finally {
        isHandlingDetectionRef.current = false;
      }
    },
    [inspectQrLinkPayload, onClose, onInviteCodeDetected, stopCamera]
  );

  // Manage camera lifecycle only while on 'scanning' step
  useEffect(() => {
    isMountedRef.current = true;
    if (step !== 'scanning') {
      stopCamera();
      return;
    }

    let cancelled = false;

    const startCamera = async () => {
      setCameraState('starting');
      setCameraMessage(null);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraState('unavailable');
        setCameraMessage(
          'Камера недоступна в текущем браузере/режиме. Вы можете загрузить фото QR-кода или вставить ссылку.'
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });

        if (cancelled || !isMountedRef.current) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => {});
        }
        setCameraState('active');

        const BarcodeDetectorCtor = (window as any).BarcodeDetector;
        const nativeDetector =
          typeof BarcodeDetectorCtor === 'function'
            ? (() => {
                try {
                  return new BarcodeDetectorCtor({ formats: ['qr_code'] });
                } catch {
                  return null;
                }
              })()
            : null;

        let tickBusy = false;
        scanTimerRef.current = window.setInterval(async () => {
          if (
            cancelled ||
            tickBusy ||
            isHandlingDetectionRef.current ||
            !videoRef.current ||
            videoRef.current.readyState < 2
          ) {
            return;
          }
          tickBusy = true;
          try {
            const vid = videoRef.current;
            const width = vid.videoWidth;
            const height = vid.videoHeight;
            if (!width || !height) return;

            if (nativeDetector) {
              try {
                const detected = await nativeDetector.detect(vid);
                const firstRaw = detected?.[0]?.rawValue;
                if (typeof firstRaw === 'string' && firstRaw.trim()) {
                  await handleDetectedQrPayload(firstRaw);
                  return;
                }
              } catch {
                // fallback to jsQR below
              }
            }

            const canvas = canvasRef.current;
            if (!canvas) return;
            const maxDim = 640;
            const scale = Math.min(1, maxDim / Math.max(width, height));
            const targetW = Math.max(1, Math.round(width * scale));
            const targetH = Math.max(1, Math.round(height * scale));
            if (canvas.width !== targetW) canvas.width = targetW;
            if (canvas.height !== targetH) canvas.height = targetH;

            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (!ctx) return;
            ctx.drawImage(vid, 0, 0, targetW, targetH);
            const imageData = ctx.getImageData(0, 0, targetW, targetH);
            const decoded = jsQR(imageData.data, targetW, targetH, {
              inversionAttempts: 'dontInvert',
            });
            if (decoded?.data) {
              await handleDetectedQrPayload(decoded.data);
            }
          } finally {
            tickBusy = false;
          }
        }, 160);
      } catch (err: any) {
        if (cancelled || !isMountedRef.current) return;
        setCameraState('unavailable');
        const name = String(err?.name || '');
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraMessage(
            'Доступ к камере отклонён. Разрешите камеру в настройках приложения или выберите фото QR-кода ниже.'
          );
        } else {
          setCameraMessage(
            'Камера не найдена или занята другим приложением. Загрузите фото QR-кода или вставьте код вручную.'
          );
        }
      }
    };

    startCamera();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [step, handleDetectedQrPayload, stopCamera]);

  useEffect(() => {
    return () => {
      isMountedRef.current = false;
      stopCamera();
    };
  }, [stopCamera]);

  // Countdown timer while awaiting user confirmation
  useEffect(() => {
    if (step !== 'confirm' || !inspectResult) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= inspectResult.expiresAt) {
        setErrorText('Срок действия QR-кода истёк. Нажмите «Обновить QR-код» на компьютере.');
        setStep('error');
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [step, inspectResult]);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (e.target) e.target.value = '';
    if (!file) return;

    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Не удалось прочитать изображение'));
        el.src = objectUrl;
      });

      const canvas = document.createElement('canvas');
      const maxDim = 1200;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Ошибка чтения изображения');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);

      const decoded = jsQR(imageData.data, canvas.width, canvas.height, {
        inversionAttempts: 'attemptBoth',
      });
      if (!decoded?.data) {
        setErrorText('На выбранном изображении не удалось распознать QR-код. Попробуйте более чёткое фото.');
        setStep('error');
        return;
      }

      await handleDetectedQrPayload(decoded.data);
    } catch (err: any) {
      setErrorText(err?.message || 'Ошибка при обработке изображения QR-кода');
      setStep('error');
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualInput.trim()) return;
    await handleDetectedQrPayload(manualInput);
  };

  const handleConfirmLink = async () => {
    if (!scannedPayload) return;
    setStep('confirming');
    setErrorText(null);
    try {
      const result = await confirmQrLinkPayload(scannedPayload);
      if (!isMountedRef.current) return;
      setConfirmResult(result);
      setCodeCopied(false);
      setLinkedDeviceName(result.deviceName);
      setStep('success');
      onLinked?.(result);
    } catch (err: any) {
      if (!isMountedRef.current) return;
      setErrorText(err?.message || 'Не удалось подтвердить привязку устройства');
      setStep('error');
    }
  };

  const handleCancelLink = async () => {
    if (scannedPayload) {
      await cancelQrLinkByMobile(scannedPayload);
    }
    stopCamera();
    onClose();
  };

  const handleResetToScan = () => {
    setErrorText(null);
    setScannedPayload('');
    setInspectResult(null);
    setConfirmResult(null);
    setCodeCopied(false);
    setManualInput('');
    setStep('scanning');
  };

  const handleCloseModal = () => {
    if ((step === 'confirm' || step === 'inspecting') && scannedPayload) {
      cancelQrLinkByMobile(scannedPayload).catch(() => {});
    }
    stopCamera();
    onClose();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[60] bg-black/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 select-none overflow-y-auto"
      onClick={handleCloseModal}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-full max-w-md bg-white rounded-3xl border border-[#E1E3E6] shadow-2xl overflow-hidden text-[#19191A] max-h-[90dvh] flex flex-col my-auto"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[#E1E3E6] flex items-center justify-between gap-3 bg-[#F7F8FA] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#0077FF]/12 text-[#0077FF] flex items-center justify-center shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[#19191A] truncate">
                {mode === 'invite'
                  ? 'Вход по QR-коду или ссылке'
                  : 'Сканер QR и приглашений'}
              </h3>
              <p className="text-[11px] text-[#626D7A] truncate">
                {mode === 'invite'
                  ? 'Отсканируйте QR-код чата, группы или канала, либо вставьте ссылку'
                  : 'QR-код личного чата, группы, канала или входа на ПК'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleCloseModal}
            className="p-1.5 rounded-xl hover:bg-[#EAECEF] text-[#626D7A] hover:text-[#19191A] cursor-pointer shrink-0"
            title="Закрыть"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 flex-1 min-h-0 overflow-y-auto overscroll-contain">
          {!isCloudSession && mode !== 'invite' && step === 'scanning' && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Вы используете локальный офлайн-профиль. Чтобы связать компьютер с этим аккаунтом, войдите в облако (Email/пароль, Google или SMS).
              </span>
            </div>
          )}

          {/* STEP 1: SCANNING */}
          {step === 'scanning' && (
            <div className="space-y-3.5">
              <div className="relative rounded-2xl overflow-hidden bg-[#111827] aspect-[16/10] sm:aspect-[4/3] max-h-56 w-full border border-[#E1E3E6] flex items-center justify-center">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  className={`w-full h-full object-cover ${
                    cameraState === 'active' ? 'opacity-100' : 'opacity-0'
                  }`}
                />
                <canvas ref={canvasRef} className="hidden" />

                {cameraState === 'active' && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="w-48 h-48 rounded-2xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.42)] relative">
                      <span className="absolute -top-0.5 -left-0.5 w-6 h-6 border-t-4 border-l-4 border-[#0077FF] rounded-tl-xl" />
                      <span className="absolute -top-0.5 -right-0.5 w-6 h-6 border-t-4 border-r-4 border-[#0077FF] rounded-tr-xl" />
                      <span className="absolute -bottom-0.5 -left-0.5 w-6 h-6 border-b-4 border-l-4 border-[#0077FF] rounded-bl-xl" />
                      <span className="absolute -bottom-0.5 -right-0.5 w-6 h-6 border-b-4 border-r-4 border-[#0077FF] rounded-br-xl" />
                    </div>
                  </div>
                )}

                {cameraState === 'starting' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/90 px-4 text-center">
                    <Loader2 className="w-7 h-7 animate-spin text-[#0077FF]" />
                    <span className="text-xs font-medium">Запуск камеры...</span>
                  </div>
                )}

                {cameraState === 'unavailable' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 text-white/90 px-5 text-center">
                    <Camera className="w-8 h-8 text-[#94A3B8]" />
                    <p className="text-xs leading-relaxed text-[#CBD5E1]">
                      {cameraMessage || 'Камера недоступна'}
                    </p>
                  </div>
                )}
              </div>

              <p className="text-xs text-[#626D7A] text-center leading-relaxed">
                {mode === 'invite'
                  ? 'Наведите камеру на QR-код личного чата, группы или канала, либо вставьте ссылку/код вручную ниже.'
                  : 'Наведите камеру на QR-код личного чата, группы/канала или окна входа на компьютере.'}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="v7-btn-secondary justify-center text-xs py-2"
                >
                  <Upload className="w-4 h-4 text-[#0077FF] shrink-0" />
                  <span>Фото QR-кода</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowManualInput(v => !v)}
                  className="v7-btn-secondary justify-center text-xs py-2"
                >
                  <Keyboard className="w-4 h-4 text-[#0077FF] shrink-0" />
                  <span>Вставить ссылку / код</span>
                </button>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleImageUpload}
                className="hidden"
              />

              {(showManualInput || mode === 'invite') && (
                <form onSubmit={handleManualSubmit} className="space-y-2 pt-1">
                  <input
                    type="text"
                    value={manualInput}
                    onChange={e => setManualInput(e.target.value)}
                    placeholder="Вставьте ссылку ?invite=..., код inv_... или mender://link"
                    className="v7-input text-xs font-mono"
                  />
                  <button
                    type="submit"
                    disabled={!manualInput.trim()}
                    className="v7-btn justify-center text-xs py-2"
                  >
                    <QrCode className="w-4 h-4 shrink-0" />
                    <span>Проверить код</span>
                  </button>
                </form>
              )}
            </div>
          )}

          {/* STEP 2: INSPECTING */}
          {step === 'inspecting' && (
            <div className="py-10 flex flex-col items-center justify-center gap-3 text-center">
              <Loader2 className="w-9 h-9 animate-spin text-[#0077FF]" />
              <div className="text-sm font-bold text-[#19191A]">Проверка одноразового токена...</div>
              <p className="text-xs text-[#626D7A]">
                Сверяется криптографическая подпись и срок действия запроса
              </p>
            </div>
          )}

          {/* STEP 3: EXPLICIT CONFIRMATION */}
          {(step === 'confirm' || step === 'confirming') && inspectResult && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] space-y-3">
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-[#0077FF] text-white flex items-center justify-center shrink-0">
                    <Laptop className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[#0077FF]">
                      Запрос на вход с устройства
                    </div>
                    <div className="text-sm font-bold text-[#19191A] break-words mt-0.5">
                      {inspectResult.deviceName}
                    </div>
                    <div className="flex items-center gap-1.5 text-xs text-[#626D7A] mt-1">
                      <Clock className="w-3.5 h-3.5 text-[#0077FF]" />
                      <span>
                        Действителен ещё:{' '}
                        <strong className="font-mono text-[#19191A]">
                          {formatRemainingTime(inspectResult.expiresAt, nowMs)}
                        </strong>
                      </span>
                    </div>
                  </div>
                </div>

                {profile && (
                  <div className="pt-3 border-t border-[#E1E3E6] flex items-center gap-2.5">
                    <img
                      src={profile.avatarUrl}
                      alt={profile.displayName}
                      className="w-8 h-8 rounded-full object-cover border border-[#E1E3E6] shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#19191A] truncate">
                        Аккаунт: {profile.displayName}
                      </div>
                      <div className="text-[11px] text-[#626D7A] truncate">@{profile.username}</div>
                    </div>
                  </div>
                )}
              </div>

              <div className="p-3 rounded-xl bg-[#EBF3FF] border border-[#B8D9FF] text-xs text-[#19191A] flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-[#0077FF] shrink-0 mt-0.5" />
                <span>
                  Подтверждайте вход только если вы сами открыли Mender на этом компьютере. Токен одноразовый.
                </span>
              </div>

              <div className="v7-btn-list pt-1">
                <button
                  type="button"
                  disabled={step === 'confirming'}
                  onClick={handleConfirmLink}
                  className="v7-btn justify-center py-2.5"
                >
                  {step === 'confirming' ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                      <span>Привязка устройства...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>Подтвердить привязку</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={step === 'confirming'}
                  onClick={handleCancelLink}
                  className="v7-btn-danger justify-center py-2"
                >
                  <X className="w-4 h-4 shrink-0" />
                  <span>Отменить</span>
                </button>
              </div>
            </div>
          )}

          {/* STEP 4: SUCCESS */}
          {step === 'success' && (
            <div className="py-4 text-center space-y-3.5">
              {confirmResult?.requires6DigitCode && confirmResult.verificationCode ? (
                <>
                  <div className="w-14 h-14 rounded-2xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center mx-auto">
                    <KeyRound className="w-7 h-7" />
                  </div>
                  <div className="space-y-1">
                    <h4 className="text-base font-bold text-[#19191A]">
                      Введите 6-код на компьютере
                    </h4>
                    <p className="text-xs text-[#626D7A] leading-relaxed">
                      Для завершения входа на <strong className="text-[#19191A]">{linkedDeviceName}</strong> введите этот одноразовый код:
                    </p>
                  </div>
                  <div className="p-4 rounded-2xl bg-[#F7F9FC] border border-[#B8D9FF] space-y-2">
                    <div className="text-3xl font-mono font-extrabold tracking-[0.25em] text-[#0077FF] select-all">
                      {confirmResult.verificationCode.slice(0, 3)} {confirmResult.verificationCode.slice(3)}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(confirmResult.verificationCode || '').catch(() => {});
                        setCodeCopied(true);
                        setTimeout(() => setCodeCopied(false), 2000);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#E1E3E6] text-xs font-semibold text-[#0077FF] cursor-pointer hover:bg-[#F0F6FF]"
                    >
                      {codeCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{codeCopied ? 'Код скопирован' : 'Скопировать код'}</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-[#818C99]">
                    Никому не передавайте этот код. Аккаунт на ПК откроется сразу после ввода кода.
                  </p>
                </>
              ) : (
                <>
                  <div className="w-14 h-14 rounded-2xl bg-[#E8F8E8] text-[#4BB34B] flex items-center justify-center mx-auto">
                    <CheckCircle2 className="w-8 h-8" />
                  </div>
                  <div className="space-y-1">
                    <h4 className="text-base font-bold text-[#19191A]">Устройство привязано!</h4>
                    <p className="text-xs text-[#626D7A] leading-relaxed">
                      Компьютер <strong className="text-[#19191A]">{linkedDeviceName}</strong> получил одноразовое разрешение и выполняет вход в ваш аккаунт.
                    </p>
                  </div>
                </>
              )}
              {confirmResult?.authMode === 'session_relay' && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11.5px] text-left leading-relaxed">
                  <strong>Локальный режим:</strong> ПК получил данные профиля напрямую без облачного токена. Для полной синхронизации чатов с телефоном войдите на ПК через Google или Email + пароль.
                </div>
              )}
              <button
                type="button"
                onClick={onClose}
                className="v7-btn justify-center py-2.5 mt-2"
              >
                <span>Готово</span>
              </button>
            </div>
          )}

          {/* STEP 5: ERROR */}
          {step === 'error' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-[#FFEAEA] border border-[#E64646]/30 text-[#E64646] text-xs font-medium flex items-start gap-2.5">
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-bold text-sm">Ошибка привязки по QR-коду</div>
                  <p className="leading-relaxed">{errorText || 'Не удалось обработать QR-код'}</p>
                </div>
              </div>
              <div className="v7-btn-list">
                <button
                  type="button"
                  onClick={handleResetToScan}
                  className="v7-btn justify-center py-2.5"
                >
                  <RefreshCw className="w-4 h-4 shrink-0" />
                  <span>Сканировать снова</span>
                </button>
                <button
                  type="button"
                  onClick={handleCloseModal}
                  className="v7-btn-secondary justify-center py-2"
                >
                  <span>Закрыть</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
