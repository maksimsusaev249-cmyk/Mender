import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  X,
  Upload,
  Paintbrush,
  Eraser,
  Sparkles,
  Check,
  Loader2,
  Trash2,
  Send,
  Type,
  Smile,
} from 'lucide-react';
import { useChat } from '../../context/ChatContext';
import { CustomSticker } from '../../types';
import { Toggle } from '../common/Toggle';

interface StickerStudioModalProps {
  onClose: () => void;
  onStickerCreatedAndSend?: (sticker: CustomSticker) => Promise<void> | void;
}

type StudioTab = 'photo' | 'draw';
type MaskShape = 'none' | 'circle' | 'rounded';
type DrawBgStyle = 'transparent' | 'blue_circle' | 'purple_circle' | 'dark_badge' | 'warm_badge';

const STICKER_STAMPS = ['🔥', '❤️', '😂', '😎', '👍', '🥳', '🤩', '😭', '🤯', '✨', '👀', '💯'];
const BRUSH_COLORS = [
  '#18191C',
  '#FFFFFF',
  '#0077FF',
  '#EF4444',
  '#10B981',
  '#F59E0B',
  '#8B5CF6',
  '#EC4899',
];

const CANVAS_SIZE = 384;

export const StickerStudioModal: React.FC<StickerStudioModalProps> = ({
  onClose,
  onStickerCreatedAndSend,
}) => {
  const { createCustomSticker } = useChat();

  const [tab, setTab] = useState<StudioTab>('photo');
  const [stickerName, setStickerName] = useState('Мой стикер');
  const [emojiTag, setEmojiTag] = useState('✨');
  const [packName, setPackName] = useState('Мои стикеры');

  // Photo / Image mode state
  const [sourceImage, setSourceImage] = useState<HTMLImageElement | null>(null);
  const [maskShape, setMaskShape] = useState<MaskShape>('rounded');
  const [removeLightBg, setRemoveLightBg] = useState(false);
  const [bgThreshold, setBgThreshold] = useState(235);
  const [whiteOutline, setWhiteOutline] = useState(true);
  const [overlayText, setOverlayText] = useState('');
  const [overlayTextColor, setOverlayTextColor] = useState('#FFFFFF');

  // Draw / Text mode state
  const [brushColor, setBrushColor] = useState('#0077FF');
  const [brushSize, setBrushSize] = useState(10);
  const [isEraser, setIsEraser] = useState(false);
  const [drawBgStyle, setDrawBgStyle] = useState<DrawBgStyle>('transparent');
  const [drawText, setDrawText] = useState('');
  const [drawStamp, setDrawStamp] = useState('');

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [modalPos, setModalPos] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ startX: number; startY: number; initX: number; initY: number } | null>(null);

  const handleHeaderMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initX: modalPos.x,
      initY: modalPos.y,
    };
    const onMouseMove = (ev: MouseEvent) => {
      if (!dragRef.current) return;
      const dx = ev.clientX - dragRef.current.startX;
      const dy = ev.clientY - dragRef.current.startY;
      setModalPos({
        x: dragRef.current.initX + dx,
        y: dragRef.current.initY + dy,
      });
    };
    const onMouseUp = () => {
      dragRef.current = null;
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  const fileInputRef = useRef<HTMLInputElement>(null);
  const photoPreviewCanvasRef = useRef<HTMLCanvasElement>(null);
  const drawLayerCanvasRef = useRef<HTMLCanvasElement>(null);
  const drawCompositeCanvasRef = useRef<HTMLCanvasElement>(null);
  const isDrawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);

  // Render Photo sticker preview
  const renderPhotoCanvas = useCallback(() => {
    const canvas = photoPreviewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    if (!sourceImage) return;

    const pad = whiteOutline ? 18 : 6;
    const targetBox = CANVAS_SIZE - pad * 2;
    const ratio = Math.min(targetBox / sourceImage.width, targetBox / sourceImage.height);
    const drawW = Math.round(sourceImage.width * ratio);
    const drawH = Math.round(sourceImage.height * ratio);
    const drawX = Math.round((CANVAS_SIZE - drawW) / 2);
    const drawY = Math.round((CANVAS_SIZE - drawH) / 2);

    // Offscreen processed cutout canvas
    const cutCanvas = document.createElement('canvas');
    cutCanvas.width = CANVAS_SIZE;
    cutCanvas.height = CANVAS_SIZE;
    const cutCtx = cutCanvas.getContext('2d');
    if (!cutCtx) return;

    cutCtx.save();
    if (maskShape === 'circle') {
      const r = Math.min(drawW, drawH) / 2;
      cutCtx.beginPath();
      cutCtx.arc(CANVAS_SIZE / 2, CANVAS_SIZE / 2, r, 0, Math.PI * 2);
      cutCtx.closePath();
      cutCtx.clip();
    } else if (maskShape === 'rounded') {
      const r = 36;
      cutCtx.beginPath();
      cutCtx.roundRect(drawX, drawY, drawW, drawH, r);
      cutCtx.closePath();
      cutCtx.clip();
    }
    cutCtx.drawImage(sourceImage, drawX, drawY, drawW, drawH);
    cutCtx.restore();

    // Optional light/white background removal
    if (removeLightBg) {
      const imgData = cutCtx.getImageData(0, 0, CANVAS_SIZE, CANVAS_SIZE);
      const data = imgData.data;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const minC = Math.min(r, g, b);
        const maxC = Math.max(r, g, b);
        if (minC >= bgThreshold && maxC - minC < 26) {
          data[i + 3] = 0;
        }
      }
      cutCtx.putImageData(imgData, 0, 0);
    }

    // White Telegram-style sticker outline around opaque pixels
    if (whiteOutline) {
      const outlineCanvas = document.createElement('canvas');
      outlineCanvas.width = CANVAS_SIZE;
      outlineCanvas.height = CANVAS_SIZE;
      const outCtx = outlineCanvas.getContext('2d');
      if (outCtx) {
        outCtx.fillStyle = '#FFFFFF';
        const steps = 12;
        const radius = 8;
        for (let i = 0; i < steps; i++) {
          const angle = (i / steps) * Math.PI * 2;
          outCtx.drawImage(
            cutCanvas,
            Math.cos(angle) * radius,
            Math.sin(angle) * radius
          );
        }
        outCtx.globalCompositeOperation = 'source-in';
        outCtx.fillStyle = '#FFFFFF';
        outCtx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

        ctx.save();
        ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetY = 3;
        ctx.drawImage(outlineCanvas, 0, 0);
        ctx.restore();
      }
    }

    ctx.drawImage(cutCanvas, 0, 0);

    // Optional caption text overlay
    if (overlayText.trim()) {
      ctx.save();
      ctx.font = '800 34px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 8;
      ctx.strokeStyle = '#111827';
      ctx.strokeText(overlayText.trim().slice(0, 28), CANVAS_SIZE / 2, CANVAS_SIZE - 18);
      ctx.fillStyle = overlayTextColor;
      ctx.fillText(overlayText.trim().slice(0, 28), CANVAS_SIZE / 2, CANVAS_SIZE - 18);
      ctx.restore();
    }
  }, [sourceImage, maskShape, removeLightBg, bgThreshold, whiteOutline, overlayText, overlayTextColor]);

  useEffect(() => {
    if (tab === 'photo') {
      renderPhotoCanvas();
    }
  }, [tab, renderPhotoCanvas]);

  // Render composite Draw/Text sticker preview
  const renderDrawComposite = useCallback(() => {
    const composite = drawCompositeCanvasRef.current;
    const drawLayer = drawLayerCanvasRef.current;
    if (!composite) return;
    const ctx = composite.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

    if (drawBgStyle === 'blue_circle') {
      const grad = ctx.createLinearGradient(0, 0, CANVAS_SIZE, CANVAS_SIZE);
      grad.addColorStop(0, '#38BDF8');
      grad.addColorStop(1, '#0077FF');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(CANVAS_SIZE / 2, CANVAS_SIZE / 2, CANVAS_SIZE / 2 - 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 10;
      ctx.strokeStyle = '#FFFFFF';
      ctx.stroke();
    } else if (drawBgStyle === 'purple_circle') {
      const grad = ctx.createLinearGradient(0, 0, CANVAS_SIZE, CANVAS_SIZE);
      grad.addColorStop(0, '#EC4899');
      grad.addColorStop(1, '#8B5CF6');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(CANVAS_SIZE / 2, CANVAS_SIZE / 2, CANVAS_SIZE / 2 - 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 10;
      ctx.strokeStyle = '#FFFFFF';
      ctx.stroke();
    } else if (drawBgStyle === 'dark_badge') {
      ctx.fillStyle = '#18191C';
      ctx.beginPath();
      ctx.roundRect(22, 22, CANVAS_SIZE - 44, CANVAS_SIZE - 44, 56);
      ctx.fill();
      ctx.lineWidth = 8;
      ctx.strokeStyle = '#FFFFFF';
      ctx.stroke();
    } else if (drawBgStyle === 'warm_badge') {
      const grad = ctx.createLinearGradient(0, 0, CANVAS_SIZE, CANVAS_SIZE);
      grad.addColorStop(0, '#FDE047');
      grad.addColorStop(1, '#F97316');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(22, 22, CANVAS_SIZE - 44, CANVAS_SIZE - 44, 56);
      ctx.fill();
      ctx.lineWidth = 8;
      ctx.strokeStyle = '#FFFFFF';
      ctx.stroke();
    }

    if (drawStamp) {
      ctx.save();
      ctx.font = '150px system-ui, Apple Color Emoji, Segoe UI Emoji, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(drawStamp, CANVAS_SIZE / 2, drawText.trim() ? CANVAS_SIZE / 2 - 28 : CANVAS_SIZE / 2);
      ctx.restore();
    }

    if (drawLayer) {
      ctx.drawImage(drawLayer, 0, 0);
    }

    if (drawText.trim()) {
      ctx.save();
      ctx.font = '800 38px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 9;
      ctx.strokeStyle = '#111827';
      ctx.strokeText(drawText.trim().slice(0, 24), CANVAS_SIZE / 2, CANVAS_SIZE - 26);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(drawText.trim().slice(0, 24), CANVAS_SIZE / 2, CANVAS_SIZE - 26);
      ctx.restore();
    }
  }, [drawBgStyle, drawStamp, drawText]);

  useEffect(() => {
    if (tab === 'draw') {
      renderDrawComposite();
    }
  }, [tab, renderDrawComposite]);

  const handleSelectPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    const baseName = file.name.replace(/\.[^/.]+$/, '').slice(0, 40);
    if (baseName) setStickerName(baseName);

    const img = new Image();
    const objUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objUrl);
      setSourceImage(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      setErrorMsg('Не удалось загрузить изображение.');
    };
    img.src = objUrl;
    e.target.value = '';
  };

  const getPointerCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = drawLayerCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * CANVAS_SIZE,
      y: ((e.clientY - rect.top) / rect.height) * CANVAS_SIZE,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    const pt = getPointerCoords(e);
    lastPointRef.current = pt;

    const ctx = drawLayerCanvasRef.current?.getContext('2d');
    if (ctx) {
      ctx.save();
      ctx.globalCompositeOperation = isEraser ? 'destination-out' : 'source-over';
      ctx.fillStyle = brushColor;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, brushSize / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      renderDrawComposite();
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    const pt = getPointerCoords(e);
    const prev = lastPointRef.current || pt;
    const ctx = drawLayerCanvasRef.current?.getContext('2d');
    if (ctx) {
      ctx.save();
      ctx.globalCompositeOperation = isEraser ? 'destination-out' : 'source-over';
      ctx.strokeStyle = brushColor;
      ctx.lineWidth = brushSize;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
      ctx.restore();
      lastPointRef.current = pt;
      renderDrawComposite();
    }
  };

  const handlePointerUp = () => {
    isDrawingRef.current = false;
    lastPointRef.current = null;
  };

  const clearDrawingLayer = () => {
    const canvas = drawLayerCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    }
    setDrawStamp('');
    setDrawText('');
    renderDrawComposite();
  };

  const handleSaveSticker = async (sendImmediately: boolean) => {
    setErrorMsg(null);
    if (tab === 'photo' && !sourceImage) {
      setErrorMsg('Сначала выберите фото или картинку для стикера.');
      return;
    }

    const activeCanvas =
      tab === 'photo' ? photoPreviewCanvasRef.current : drawCompositeCanvasRef.current;
    if (!activeCanvas) return;

    setSaving(true);
    try {
      const blob = await new Promise<Blob | null>(resolve =>
        activeCanvas.toBlob(b => resolve(b), 'image/webp', 0.9)
      );
      const fallbackBlob =
        blob ||
        (await new Promise<Blob | null>(resolve =>
          activeCanvas.toBlob(b => resolve(b), 'image/png')
        ));
      if (!fallbackBlob) {
        throw new Error('Не удалось сформировать файл стикера.');
      }

      const created = await createCustomSticker({
        name: stickerName.trim() || 'Мой стикер',
        emojiTag: emojiTag.trim() || '✨',
        packName: packName.trim() || 'Мои стикеры',
        imageBlobOrDataUrl: fallbackBlob,
      });

      if (sendImmediately && onStickerCreatedAndSend) {
        await onStickerCreatedAndSend(created);
      }
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Ошибка при сохранении стикера.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      onClick={() => !saving && onClose()}
      className="fixed inset-0 z-[10040] bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{ transform: `translate(${modalPos.x}px, ${modalPos.y}px)` }}
        className="w-full max-w-2xl bg-white rounded-t-3xl sm:rounded-3xl border border-[#ECEFF4] shadow-2xl overflow-hidden flex flex-col max-h-[92dvh] select-none transition-transform duration-75"
      >
        {/* Header */}
        <div
          onMouseDown={handleHeaderMouseDown}
          className="px-5 py-3.5 border-b border-[#ECEFF4] flex items-center justify-between gap-3 shrink-0 cursor-grab active:cursor-grabbing"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center">
              <Sparkles className="w-4.5 h-4.5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-[#18191C]">
                Мастерская стикеров Mender
              </h3>
              <p className="text-[11px] text-[#717B8C]">
                Создайте свой стикер из фото или нарисуйте с нуля — он сохранится в вашем аккаунте
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => !saving && onClose()}
            className="w-8 h-8 rounded-xl text-[#717B8C] hover:bg-[#F3F5F8] hover:text-[#18191C] flex items-center justify-center cursor-pointer"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        {/* Mode Switch */}
        <div className="px-5 pt-3 flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setTab('photo')}
            className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              tab === 'photo'
                ? 'bg-[#0077FF] text-white'
                : 'bg-[#F3F5F8] text-[#5C6470] hover:bg-[#E8ECF2]'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Из фото / картинки</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('draw')}
            className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              tab === 'draw'
                ? 'bg-[#0077FF] text-white'
                : 'bg-[#F3F5F8] text-[#5C6470] hover:bg-[#E8ECF2]'
            }`}
          >
            <Paintbrush className="w-3.5 h-3.5" />
            <span>Нарисовать / Эмодзи и текст</span>
          </button>
        </div>

        {/* Content */}
        <div className="p-5 overflow-y-auto grid grid-cols-1 md:grid-cols-[240px_1fr] gap-5 items-start">
          {/* Left Preview / Canvas */}
          <div className="space-y-2.5 flex flex-col items-center">
            <div
              className="relative w-[220px] h-[220px] rounded-2xl border border-[#ECEFF4] overflow-hidden shadow-inner flex items-center justify-center"
              style={{
                backgroundImage:
                  'linear-gradient(45deg, #F3F5F8 25%, transparent 25%), linear-gradient(-45deg, #F3F5F8 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #F3F5F8 75%), linear-gradient(-45deg, transparent 75%, #F3F5F8 75%)',
                backgroundSize: '20px 20px',
                backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0',
                backgroundColor: '#FFFFFF',
              }}
            >
              {tab === 'photo' ? (
                <>
                  <canvas
                    ref={photoPreviewCanvasRef}
                    width={CANVAS_SIZE}
                    height={CANVAS_SIZE}
                    className={`w-full h-full object-contain ${sourceImage ? 'block' : 'hidden'}`}
                  />
                  {!sourceImage && (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="flex flex-col items-center justify-center gap-2 text-center p-4 cursor-pointer text-[#717B8C] hover:text-[#0077FF] transition-colors"
                    >
                      <div className="w-12 h-12 rounded-2xl bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center">
                        <Upload className="w-5 h-5" />
                      </div>
                      <span className="text-xs font-semibold text-[#18191C]">
                        Выбрать фото или PNG
                      </span>
                      <span className="text-[10px] text-[#717B8C]">
                        JPG, PNG, WebP — обрежем и добавим обводку
                      </span>
                    </button>
                  )}
                </>
              ) : (
                <>
                  <canvas
                    ref={drawCompositeCanvasRef}
                    width={CANVAS_SIZE}
                    height={CANVAS_SIZE}
                    className="w-full h-full object-contain pointer-events-none"
                  />
                  <canvas
                    ref={drawLayerCanvasRef}
                    width={CANVAS_SIZE}
                    height={CANVAS_SIZE}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                    className="absolute inset-0 w-full h-full touch-none cursor-crosshair opacity-0"
                  />
                </>
              )}
            </div>

            {tab === 'photo' ? (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleSelectPhoto}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-[220px] py-2 px-3 rounded-xl bg-[#F3F5F8] hover:bg-[#E8ECF2] text-xs font-semibold text-[#18191C] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5 text-[#0077FF]" />
                  <span>{sourceImage ? 'Заменить картинку' : 'Загрузить картинку'}</span>
                </button>
              </>
            ) : (
              <div className="w-[220px] flex items-center justify-between gap-2">
                <span className="text-[11px] text-[#717B8C]">Рисуйте прямо по холсту</span>
                <button
                  type="button"
                  onClick={clearDrawingLayer}
                  className="px-2.5 py-1 rounded-lg bg-[#FFEAEA] hover:bg-[#FFD6D6] text-[#E64646] text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Очистить</span>
                </button>
              </div>
            )}
          </div>

          {/* Right Controls */}
          <div className="space-y-3.5">
            {tab === 'photo' ? (
              <div className="space-y-3 p-3.5 rounded-2xl bg-[#F7F9FC] border border-[#ECEFF4]">
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-[#18191C]">Форма стикера</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'none', label: 'Оригинал' },
                        { id: 'rounded', label: 'Закругл.' },
                        { id: 'circle', label: 'Круг' },
                      ] as const
                    ).map(opt => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setMaskShape(opt.id)}
                        className={`py-1.5 px-2 rounded-xl text-xs font-semibold cursor-pointer border ${
                          maskShape === opt.id
                            ? 'bg-[#0077FF] text-white border-[#0077FF]'
                            : 'bg-white text-[#5C6470] border-[#ECEFF4]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  <div
                    onClick={() => setWhiteOutline(prev => !prev)}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] text-xs font-medium text-[#18191C] cursor-pointer"
                  >
                    <span>Белая контурная обводка</span>
                    <div onClick={e => e.stopPropagation()}>
                      <Toggle
                        size="sm"
                        checked={whiteOutline}
                        ariaLabel="Белая контурная обводка"
                        onChange={setWhiteOutline}
                      />
                    </div>
                  </div>
                  <div
                    onClick={() => setRemoveLightBg(prev => !prev)}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] text-xs font-medium text-[#18191C] cursor-pointer"
                  >
                    <span>Убрать белый фон</span>
                    <div onClick={e => e.stopPropagation()}>
                      <Toggle
                        size="sm"
                        checked={removeLightBg}
                        ariaLabel="Убрать белый фон"
                        onChange={setRemoveLightBg}
                      />
                    </div>
                  </div>
                </div>

                {removeLightBg && (
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] text-[#717B8C]">
                      <span>Чувствительность вырезки фона</span>
                      <span>{bgThreshold}</span>
                    </div>
                    <input
                      type="range"
                      min={170}
                      max={250}
                      value={bgThreshold}
                      onChange={e => setBgThreshold(Number(e.target.value))}
                      className="w-full accent-[#0077FF]"
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-[#5C6470] flex items-center gap-1">
                    <Type className="w-3.5 h-3.5 text-[#0077FF]" />
                    <span>Надпись поверх стикера (необязательно)</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      maxLength={28}
                      value={overlayText}
                      onChange={e => setOverlayText(e.target.value)}
                      placeholder="Например: ТОП! или ГО..."
                      className="v7-input text-xs py-1.5 flex-1"
                    />
                    <input
                      type="color"
                      value={overlayTextColor}
                      onChange={e => setOverlayTextColor(e.target.value)}
                      className="w-8 h-8 rounded-lg cursor-pointer border border-[#ECEFF4] bg-white shrink-0"
                      title="Цвет текста"
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3 p-3.5 rounded-2xl bg-[#F7F9FC] border border-[#ECEFF4]">
                {/* Brush & colors */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#18191C]">Кисть и цвет</span>
                    <button
                      type="button"
                      onClick={() => setIsEraser(prev => !prev)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 cursor-pointer ${
                        isEraser
                          ? 'bg-[#0077FF] text-white'
                          : 'bg-white border border-[#ECEFF4] text-[#5C6470]'
                      }`}
                    >
                      <Eraser className="w-3 h-3" />
                      <span>Ластик</span>
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {BRUSH_COLORS.map(c => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => {
                          setIsEraser(false);
                          setBrushColor(c);
                        }}
                        className={`w-6 h-6 rounded-full border cursor-pointer transition-transform ${
                          !isEraser && brushColor === c
                            ? 'scale-115 ring-2 ring-[#0077FF]'
                            : 'border-[#DCE1E6]'
                        }`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                    <input
                      type="range"
                      min={3}
                      max={28}
                      value={brushSize}
                      onChange={e => setBrushSize(Number(e.target.value))}
                      className="w-24 ml-auto accent-[#0077FF]"
                      title="Толщина кисти"
                    />
                  </div>
                </div>

                {/* Background badge */}
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-[#18191C]">Фон стикера</div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {(
                      [
                        { id: 'transparent', label: 'Прозр.' },
                        { id: 'blue_circle', label: 'Синий' },
                        { id: 'purple_circle', label: 'Неон' },
                        { id: 'dark_badge', label: 'Тёмный' },
                        { id: 'warm_badge', label: 'Яркий' },
                      ] as const
                    ).map(bg => (
                      <button
                        key={bg.id}
                        type="button"
                        onClick={() => setDrawBgStyle(bg.id)}
                        className={`py-1.5 px-1 rounded-xl text-[11px] font-semibold cursor-pointer border truncate ${
                          drawBgStyle === bg.id
                            ? 'bg-[#0077FF] text-white border-[#0077FF]'
                            : 'bg-white text-[#5C6470] border-[#ECEFF4]'
                        }`}
                      >
                        {bg.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Big Emoji stamp */}
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-[#18191C] flex items-center gap-1">
                    <Smile className="w-3.5 h-3.5 text-[#0077FF]" />
                    <span>Большой эмодзи-штамп</span>
                  </div>
                  <div className="flex items-center gap-1 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setDrawStamp('')}
                      className={`px-2 py-1 rounded-lg text-[11px] cursor-pointer border ${
                        drawStamp === ''
                          ? 'bg-[#0077FF] text-white border-[#0077FF]'
                          : 'bg-white text-[#717B8C] border-[#ECEFF4]'
                      }`}
                    >
                      Нет
                    </button>
                    {STICKER_STAMPS.map(st => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => {
                          setDrawStamp(st);
                          setEmojiTag(st);
                        }}
                        className={`w-7 h-7 rounded-lg text-base flex items-center justify-center cursor-pointer ${
                          drawStamp === st ? 'bg-[#EBF3FF] ring-1 ring-[#0077FF]' : 'hover:bg-white'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-[#5C6470]">
                    Текст на стикере (необязательно)
                  </label>
                  <input
                    type="text"
                    maxLength={24}
                    value={drawText}
                    onChange={e => setDrawText(e.target.value)}
                    placeholder="Например: ПРИВЕТ!"
                    className="v7-input text-xs py-1.5"
                  />
                </div>
              </div>
            )}

            {/* Metadata */}
            <div className="grid grid-cols-[1fr_72px] gap-2">
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-[#5C6470]">Название</label>
                <input
                  type="text"
                  maxLength={60}
                  value={stickerName}
                  onChange={e => setStickerName(e.target.value)}
                  placeholder="Мой стикер"
                  className="v7-input text-xs py-1.5"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-[#5C6470]">Эмодзи</label>
                <input
                  type="text"
                  maxLength={8}
                  value={emojiTag}
                  onChange={e => setEmojiTag(e.target.value)}
                  placeholder="✨"
                  className="v7-input text-xs py-1.5 text-center"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-[#5C6470]">Набор (стикерпак)</label>
              <input
                type="text"
                maxLength={60}
                value={packName}
                onChange={e => setPackName(e.target.value)}
                placeholder="Мои стикеры"
                className="v7-input text-xs py-1.5"
              />
            </div>

            {errorMsg && (
              <div className="text-xs font-semibold text-[#E64646] bg-[#FFEAEA] border border-[#FFCCCC] rounded-xl px-3 py-2">
                {errorMsg}
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-[#ECEFF4] bg-[#F7F9FC] flex items-center justify-end gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-3.5 py-2 rounded-xl bg-white border border-[#ECEFF4] hover:bg-[#F2F4F8] text-xs font-semibold text-[#18191C] cursor-pointer"
          >
            Отмена
          </button>
          <button
            type="button"
            onClick={() => handleSaveSticker(false)}
            disabled={saving}
            className="px-4 py-2 rounded-xl bg-[#EBF3FF] hover:bg-[#DCEBFF] text-[#0077FF] text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
            <span>Сохранить в набор</span>
          </button>
          {onStickerCreatedAndSend && (
            <button
              type="button"
              onClick={() => handleSaveSticker(true)}
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              <span>Сохранить и отправить</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
