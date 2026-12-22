export interface StickerItem {
  id: string;
  url: string;
  animated?: boolean;
  version?: string;
  builtin?: boolean;
}

export interface StickerPack {
  id: string;
  name: string;
  count: number;
  stickers: StickerItem[];
}

function makePack(
  id: string,
  name: string,
  count: number,
  tgsStartIndex?: number
): StickerPack {
  const stickers: StickerItem[] = Array.from({ length: count }, (_, i) => {
    const num = i + 1;
    const stickerId = `${id}_${String(num).padStart(2, '0')}`;
    const isTgs = tgsStartIndex !== undefined && num >= tgsStartIndex;
    const ext = isTgs ? 'tgs' : 'webp';
    return {
      id: stickerId,
      url: `/stickers/${id}/${stickerId}.${ext}`,
      animated: isTgs,
      builtin: true,
    };
  });
  return { id, name, count, stickers };
}

export const STICKER_PACKS: StickerPack[] = [
  makePack('persik', 'Персик', 11),
  makePack('nutri1', 'Нутри', 13),
  makePack('nutri2', 'Нутри 2', 8),
  makePack('spotti', 'Спотти', 6, 3),
  makePack('gelya', 'Иное', 5),
  makePack('tenerezze', 'Нежность', 2),
  makePack('hamster', 'Хомяк', 2),
  makePack('hamster_pack', 'Хомячок', 11),
  makePack('puppy_pack', 'Щенок', 8),
];

export const BUILTIN_STICKER_IDS = new Set<string>();
const STICKER_URL_MAP = new Map<string, string>();
for (const pack of STICKER_PACKS) {
  for (const st of pack.stickers) {
    BUILTIN_STICKER_IDS.add(st.id);
    STICKER_URL_MAP.set(st.id, st.url);
  }
}

export function resolveStickerUrl(stickerId: unknown): string | null {
  if (typeof stickerId !== 'string') return null;
  return STICKER_URL_MAP.get(stickerId) || null;
}
