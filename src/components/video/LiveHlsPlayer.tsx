import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { Loader2, RefreshCw, AlertCircle, Volume2, VolumeX, Maximize2 } from 'lucide-react';
import { isValidHlsUrl } from '../../utils/liveStream';

interface LiveHlsPlayerProps {
  hlsUrl: string;
  poster?: string;
  title?: string;
}

export const LiveHlsPlayer: React.FC<LiveHlsPlayerProps> = ({ hlsUrl, poster, title }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [status, setStatus] = useState<'loading' | 'live' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [muted, setMuted] = useState(false);
  const [statsText, setStatsText] = useState<string>('');
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    if (!isValidHlsUrl(hlsUrl)) {
      setStatus('error');
      setErrorMsg('Некорректный адрес HLS-потока (.m3u8). Нужен https:// или http://localhost.');
      return;
    }

    setStatus('loading');
    setErrorMsg('');
    setStatsText('');

    if (Hls.isSupported()) {
      const hls = new Hls({
        lowLatencyMode: true,
        enableWorker: true,
        backBufferLength: 30,
      });
      hlsRef.current = hls;

      hls.loadSource(hlsUrl.trim());
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
        const level = data.levels?.[0];
        if (level?.height) {
          const kbps = level.bitrate ? ` · ${Math.round(level.bitrate / 1000)} кбит/с` : '';
          setStatsText(`${level.height}p${kbps}`);
        }
        video.play().catch(() => {
          video.muted = true;
          setMuted(true);
          video.play().catch(() => {});
        });
      });

      hls.on(Hls.Events.FRAG_BUFFERED, () => {
        setStatus('live');
      });

      hls.on(Hls.Events.LEVEL_SWITCHED, (_evt, data) => {
        const lvl = hls.levels?.[data.level];
        if (lvl?.height) {
          const kbps = lvl.bitrate ? ` · ${Math.round(lvl.bitrate / 1000)} кбит/с` : '';
          setStatsText(`${lvl.height}p${kbps}`);
        }
      });

      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (data.fatal) {
          setStatus('error');
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            setErrorMsg(
              'Поток .m3u8 недоступен или ещё не запущен в OBS (проверьте адрес и CORS на сервере).'
            );
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            setErrorMsg('Ошибка декодирования видеопотока.');
          } else {
            setErrorMsg('Не удалось подключиться к HLS-трансляции.');
          }
          hls.destroy();
          hlsRef.current = null;
        }
      });

      return () => {
        hls.destroy();
        hlsRef.current = null;
      };
    }

    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = hlsUrl.trim();
      const onPlaying = () => setStatus('live');
      const onError = () => {
        setStatus('error');
        setErrorMsg('Поток .m3u8 недоступен или ещё не запущен в OBS.');
      };
      video.addEventListener('playing', onPlaying);
      video.addEventListener('error', onError);
      video.play().catch(() => {});
      return () => {
        video.removeEventListener('playing', onPlaying);
        video.removeEventListener('error', onError);
      };
    }

    setStatus('error');
    setErrorMsg('Ваш браузер не поддерживает воспроизведение HLS (.m3u8).');
  }, [hlsUrl, retryTick]);

  const handleFullscreen = () => {
    const el = videoRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      el.requestFullscreen?.().catch(() => {});
    }
  };

  return (
    <div className="relative w-full aspect-video bg-black rounded-2xl overflow-hidden border border-[#1E293B]">
      <video
        ref={videoRef}
        poster={poster || undefined}
        playsInline
        muted={muted}
        controls={status === 'live'}
        onPlaying={() => setStatus('live')}
        className="w-full h-full object-contain"
        aria-label={title || 'Прямой эфир HLS'}
      />

      {/* Real status pill */}
      <div className="absolute top-3 left-3 flex items-center gap-2 pointer-events-none">
        {status === 'live' ? (
          <span className="px-2.5 py-1 rounded-full bg-[#E64646] text-white text-[11px] font-bold flex items-center gap-1.5 shadow-lg">
            <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
            В ЭФИРЕ
          </span>
        ) : status === 'loading' ? (
          <span className="px-2.5 py-1 rounded-full bg-black/70 text-white text-[11px] font-semibold flex items-center gap-1.5">
            <Loader2 className="w-3 h-3 animate-spin" />
            Подключение к потоку...
          </span>
        ) : null}

        {statsText && status === 'live' && (
          <span className="px-2 py-1 rounded-full bg-black/65 text-white/90 text-[10px] font-semibold tabular-nums">
            HLS · {statsText}
          </span>
        )}
      </div>

      {/* Quick mute / fullscreen controls */}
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
            onClick={handleFullscreen}
            className="w-8 h-8 rounded-full bg-black/60 hover:bg-black/80 text-white flex items-center justify-center cursor-pointer"
            title="На весь экран"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Honest error overlay */}
      {status === 'error' && (
        <div className="absolute inset-0 bg-[#0B1120]/95 flex flex-col items-center justify-center p-6 text-center space-y-3">
          <AlertCircle className="w-9 h-9 text-amber-400" />
          <div className="text-sm font-bold text-white">Сигнал эфира не обнаружен</div>
          <p className="text-xs text-white/75 max-w-md leading-relaxed">{errorMsg}</p>
          <button
            type="button"
            onClick={() => setRetryTick(t => t + 1)}
            className="px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Повторить подключение</span>
          </button>
        </div>
      )}
    </div>
  );
};
