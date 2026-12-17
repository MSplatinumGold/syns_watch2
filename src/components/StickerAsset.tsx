import React, { useEffect, useRef, useState } from 'react';
import type { AnimationItem } from 'lottie-web';
import { getStickerMetaByUrl, isBuiltinStickerUrl } from '../utils/stickers.ts';
import { getCachedStickerSync, resolveStickerMediaUrl } from '../utils/stickerCache.ts';

interface StickerAssetProps {
  src: string;
  alt: string;
  className?: string;
  version?: string;
}

const tgsDataCache = new Map<string, Promise<object>>();

async function loadTgsDeps() {
  const [{ default: lottie }, { gunzipSync }] = await Promise.all([
    import('lottie-web/build/player/lottie_light'),
    import('fflate'),
  ]);
  return { lottie, gunzipSync };
}

function loadTgsAnimationData(fetchUrl: string, cacheKey: string): Promise<object> {
  const existing = tgsDataCache.get(cacheKey);
  if (existing) return existing;

  const promise = Promise.all([
    fetch(fetchUrl).then((res) => {
      if (!res.ok) throw new Error(`Failed to load sticker: ${res.status}`);
      return res.arrayBuffer();
    }),
    loadTgsDeps(),
  ])
    .then(([buf, { gunzipSync }]) => {
      const decompressed = gunzipSync(new Uint8Array(buf));
      const jsonStr = new TextDecoder('utf-8').decode(decompressed);
      return JSON.parse(jsonStr) as object;
    })
    .catch((err) => {
      tgsDataCache.delete(cacheKey);
      throw err;
    });

  tgsDataCache.set(cacheKey, promise);
  return promise;
}

export const StickerAsset: React.FC<StickerAssetProps> = ({
  src,
  alt,
  className = '',
  version,
}) => {
  const isTgs = src.toLowerCase().endsWith('.tgs');
  const meta = getStickerMetaByUrl(src);
  const effectiveVersion = version || meta?.version;
  const isBuiltin = meta ? Boolean(meta.builtin) : isBuiltinStickerUrl(src);

  const containerRef = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState(!isTgs);
  const [resolvedImgSrc, setResolvedImgSrc] = useState<string>(() => {
    const syncHit = getCachedStickerSync(src, effectiveVersion);
    if (syncHit) return syncHit;
    return isBuiltin ? src : '';
  });

  useEffect(() => {
    if (isTgs) return;

    const syncHit = getCachedStickerSync(src, effectiveVersion);
    if (syncHit) {
      setResolvedImgSrc(syncHit);
      return;
    }

    if (isBuiltin) {
      setResolvedImgSrc(src);
      return;
    }

    let cancelled = false;
    setResolvedImgSrc('');
    resolveStickerMediaUrl(src, { version: effectiveVersion, isBuiltin: false })
      .then((localUrl) => {
        if (!cancelled) {
          setResolvedImgSrc(localUrl);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [src, isTgs, effectiveVersion, isBuiltin]);

  useEffect(() => {
    if (!isTgs) return;

    let cancelled = false;
    let anim: AnimationItem | null = null;
    setLoaded(false);

    (async () => {
      const fetchUrl = isBuiltin
        ? src
        : await resolveStickerMediaUrl(src, { version: effectiveVersion, isBuiltin: false });
      const cacheKey = `${src}::${effectiveVersion || '1'}`;
      const [animationData, { lottie }] = await Promise.all([
        loadTgsAnimationData(fetchUrl, cacheKey),
        loadTgsDeps(),
      ]);
      if (cancelled || !containerRef.current) return;
      containerRef.current.innerHTML = '';
      anim = lottie.loadAnimation({
        container: containerRef.current,
        renderer: 'svg',
        loop: true,
        autoplay: true,
        animationData,
        rendererSettings: {
          preserveAspectRatio: 'xMidYMid meet',
        },
      });
      setLoaded(true);
    })().catch(() => {
      if (!cancelled) setLoaded(true);
    });

    return () => {
      cancelled = true;
      if (anim) {
        anim.destroy();
        anim = null;
      }
    };
  }, [src, isTgs, effectiveVersion, isBuiltin]);

  if (!isTgs) {
    if (!resolvedImgSrc) {
      return (
        <div
          role="img"
          aria-label={alt}
          className={`${className} bg-neutral-800/40 rounded-xl animate-pulse`}
        />
      );
    }
    return (
      <img
        src={resolvedImgSrc}
        alt={alt}
        loading="lazy"
        draggable={false}
        className={className}
      />
    );
  }

  return (
    <div
      ref={containerRef}
      role="img"
      aria-label={alt}
      className={`${className} flex items-center justify-center [&>svg]:!w-full [&>svg]:!h-full ${
        loaded ? '' : 'bg-neutral-800/40 rounded-xl animate-pulse'
      }`}
    />
  );
};
