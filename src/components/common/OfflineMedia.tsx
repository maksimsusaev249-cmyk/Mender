import React, { useState, useEffect } from 'react';
import {
  getSyncCachedMediaUrl,
  resolvePlayableMediaUrl,
  cacheMediaUrlForOffline,
} from '../../utils/media';

interface OfflineMediaImageProps
  extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src' | 'onClick'> {
  src?: string | null;
  mediaId?: string;
  onClick?: (e: React.MouseEvent<HTMLImageElement>, resolvedUrl: string) => void;
}

export const OfflineMediaImage: React.FC<OfflineMediaImageProps> = ({
  src,
  mediaId,
  onClick,
  alt = 'Изображение',
  ...rest
}) => {
  const [resolvedSrc, setResolvedSrc] = useState<string>(() =>
    getSyncCachedMediaUrl(src, mediaId)
  );

  useEffect(() => {
    let active = true;
    setResolvedSrc(getSyncCachedMediaUrl(src, mediaId));

    resolvePlayableMediaUrl(src, mediaId).then(url => {
      if (active && url) {
        setResolvedSrc(url);
      }
    });

    if (
      src &&
      /^https?:\/\//i.test(src) &&
      (typeof navigator === 'undefined' || navigator.onLine)
    ) {
      cacheMediaUrlForOffline(src, mediaId, 'image/jpeg').then(cached => {
        if (active && cached && typeof navigator !== 'undefined' && !navigator.onLine) {
          setResolvedSrc(cached);
        }
      });
    }

    return () => {
      active = false;
    };
  }, [src, mediaId]);

  if (!resolvedSrc) {
    return (
      <div
        className={`${rest.className || ''} bg-black/5`}
        aria-hidden="true"
      />
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      onClick={onClick ? e => onClick(e, resolvedSrc) : undefined}
      {...rest}
    />
  );
};

interface OfflineMediaVideoProps
  extends Omit<React.VideoHTMLAttributes<HTMLVideoElement>, 'src'> {
  src?: string | null;
  mediaId?: string;
}

export const OfflineMediaVideo: React.FC<OfflineMediaVideoProps> = ({
  src,
  mediaId,
  poster: customPoster,
  className = '',
  ...rest
}) => {
  const extractedPoster =
    src && src.startsWith('idb://') && src.includes('|')
      ? src.slice(src.indexOf('|') + 1)
      : undefined;
  const effectivePoster = customPoster || extractedPoster || undefined;

  const [resolvedSrc, setResolvedSrc] = useState<string>(() => {
    const initial = getSyncCachedMediaUrl(src, mediaId);
    return initial && !initial.startsWith('data:image/') ? initial : '';
  });

  useEffect(() => {
    let active = true;
    const sync = getSyncCachedMediaUrl(src, mediaId);
    if (sync && !sync.startsWith('data:image/')) {
      setResolvedSrc(sync);
    }

    resolvePlayableMediaUrl(src, mediaId).then(url => {
      if (active && url && !url.startsWith('data:image/')) {
        setResolvedSrc(url);
      }
    });

    if (
      src &&
      /^https?:\/\//i.test(src) &&
      (typeof navigator === 'undefined' || navigator.onLine)
    ) {
      cacheMediaUrlForOffline(src, mediaId, 'video/mp4').catch(() => {});
    }

    return () => {
      active = false;
    };
  }, [src, mediaId]);

  return (
    <video
      src={resolvedSrc || undefined}
      poster={effectivePoster}
      controls
      playsInline
      preload="metadata"
      className={className}
      {...rest}
    >
      {resolvedSrc ? <source src={resolvedSrc} type="video/mp4" /> : null}
      Ваш браузер не поддерживает воспроизведение видео.
    </video>
  );
};
