export type Cinema3DRoomType = 'cinema' | 'cabin' | 'rooftop' | 'campfire';
export type Cinema3DTheme = 'newyear' | 'night' | 'space';
export type Cinema3DQuality = 'low' | 'high';
export type Cinema3DFps = 30 | 60;
export type Cinema3DCameraMode = 'first' | 'third';
export type Cinema3DGender = 'male' | 'female';
export type Cinema3DSkinTone = 1 | 2 | 3;
export type Cinema3DHairStyle = 'short' | 'spiky' | 'long' | 'ponytail' | 'bun';
export type Cinema3DOutfitStyle = 'tshirt' | 'hoodie' | 'jacket' | 'sweater';
export type Cinema3DAccessory = 'none' | 'glasses' | 'headphones' | 'cap';

export type Cinema3DPoseId =
  | 'sit_chill'
  | 'lie_back'
  | 'lie_side_left'
  | 'lie_side_right'
  | 'lie_stomach'
  | 'cuddle_spoon'
  | 'head_on_chest'
  | 'hold_hands'
  | 'under_blanket'
  | 'kiss_lying';

export interface Cinema3DRoomMeta {
  id: Cinema3DRoomType;
  emoji: string;
  name: string;
  shortName: string;
  description: string;
  maxSeats: number;
  themes: Cinema3DTheme[];
  defaultTheme: Cinema3DTheme;
  accent: 'fuchsia' | 'rose' | 'sky' | 'amber';
  hasBedPoses?: boolean;
}

export const CINEMA_3D_THEME_LABELS: Record<Cinema3DTheme, { emoji: string; label: string }> = {
  newyear: { emoji: '🎄', label: 'Новогодняя' },
  night: { emoji: '🌙', label: 'Ночь' },
  space: { emoji: '🌌', label: 'Космос' },
};

export const CINEMA_3D_ROOMS: Cinema3DRoomMeta[] = [
  {
    id: 'cabin',
    emoji: '🏡',
    name: 'Уютный домик для парочек',
    shortName: 'Домик',
    description: 'Тёплая спальня, кровать и ТВ. Строго 2 места с выбором парных и раздельных поз.',
    maxSeats: 2,
    themes: ['newyear', 'night'],
    defaultTheme: 'newyear',
    accent: 'rose',
    hasBedPoses: true,
  },
  {
    id: 'rooftop',
    emoji: '🌃',
    name: 'Кинотеатр на крыше',
    shortName: 'Крыша',
    description: 'Терраса над ночным городом, кресла-мешки, гирлянды и открытое небо.',
    maxSeats: 12,
    themes: ['newyear', 'night'],
    defaultTheme: 'night',
    accent: 'sky',
  },
  {
    id: 'campfire',
    emoji: '🔥',
    name: 'Ночной костёр на природе',
    shortName: 'Костёр',
    description: 'Брёвна и пледы вокруг живого костра, палатка и экран между соснами.',
    maxSeats: 8,
    themes: ['newyear', 'night'],
    defaultTheme: 'night',
    accent: 'amber',
  },
  {
    id: 'cinema',
    emoji: '🎬',
    name: 'Большой кинозал',
    shortName: 'Кинозал',
    description: 'Классический амфитеатр на 50 мест с большим экраном и центральным проходом.',
    maxSeats: 50,
    themes: ['newyear', 'space'],
    defaultTheme: 'newyear',
    accent: 'fuchsia',
  },
];

export interface Cinema3DRoomSession {
  roomType: Cinema3DRoomType;
  theme: Cinema3DTheme;
  createdBy: string;
  createdByNickname: string;
  createdAt: number;
}

export interface Cinema3DPoseMeta {
  id: Cinema3DPoseId;
  emoji: string;
  label: string;
  mode: 'solo' | 'pair';
}

export const CINEMA_3D_POSES: Cinema3DPoseMeta[] = [
  // Solo poses (available anytime on the bed)
  { id: 'sit_chill', emoji: '🛋️', label: 'Полулёжа', mode: 'solo' },
  { id: 'lie_back', emoji: '😌', label: 'На спине', mode: 'solo' },
  { id: 'lie_side_left', emoji: '↩️', label: 'На боку (лево)', mode: 'solo' },
  { id: 'lie_side_right', emoji: '↪️', label: 'На боку (право)', mode: 'solo' },
  { id: 'lie_stomach', emoji: '🧸', label: 'На животе', mode: 'solo' },
  // Paired poses (synced on both occupants when 2 people are on the bed)
  { id: 'cuddle_spoon', emoji: '🫂', label: 'Ложечкой', mode: 'pair' },
  { id: 'head_on_chest', emoji: '🥰', label: 'На плече', mode: 'pair' },
  { id: 'hold_hands', emoji: '🤝', label: 'За руки', mode: 'pair' },
  { id: 'under_blanket', emoji: '🧣', label: 'Под пледом', mode: 'pair' },
  { id: 'kiss_lying', emoji: '💋', label: 'Поцелуй лёжа', mode: 'pair' },
];

export const CINEMA_3D_ALLOWED_ROOM_TYPES = new Set<Cinema3DRoomType>(
  CINEMA_3D_ROOMS.map((r) => r.id)
);

export const CINEMA_3D_ALLOWED_POSES = new Set<Cinema3DPoseId>(
  CINEMA_3D_POSES.map((p) => p.id)
);

export function getCinema3DRoomMeta(roomType: Cinema3DRoomType): Cinema3DRoomMeta {
  return CINEMA_3D_ROOMS.find((r) => r.id === roomType) || CINEMA_3D_ROOMS[3];
}

export function getCinema3DMaxSeats(roomType: Cinema3DRoomType): number {
  return getCinema3DRoomMeta(roomType).maxSeats;
}

export function sanitizeCinema3DTheme(
  roomType: Cinema3DRoomType,
  rawTheme: unknown
): Cinema3DTheme {
  const meta = getCinema3DRoomMeta(roomType);
  if (typeof rawTheme === 'string' && meta.themes.includes(rawTheme as Cinema3DTheme)) {
    return rawTheme as Cinema3DTheme;
  }
  return meta.defaultTheme;
}

export type Cinema3DActionId =
  | 'kiss'
  | 'hug'
  | 'wave'
  | 'clap'
  | 'laugh'
  | 'sleep'
  | 'angry'
  | 'facepalm'
  | 'heart'
  | 'dance'
  | 'popcorn';

export interface Cinema3DAvatarConfig {
  gender: Cinema3DGender;
  skinTone: Cinema3DSkinTone;
  hairStyle: Cinema3DHairStyle;
  hairColor: string;
  outfitStyle: Cinema3DOutfitStyle;
  topColor: string;
  pantsColor: string;
  accessory: Cinema3DAccessory;
}

export interface Cinema3DParticipant {
  userId: string;
  seatIndex: number;
  avatar: Cinema3DAvatarConfig;
  headYaw: number;
  headPitch: number;
  pose?: Cinema3DPoseId;
}

export interface Cinema3DActionEvent {
  id: string;
  fromUserId: string;
  fromNickname: string;
  targetUserId?: string;
  targetNickname?: string;
  action: Cinema3DActionId;
  isNeighbor: boolean;
  timestamp: number;
}

export const CINEMA_3D_ROWS = 5;
export const CINEMA_3D_COLS = 10;
export const CINEMA_3D_TOTAL_SEATS = CINEMA_3D_ROWS * CINEMA_3D_COLS; // 50 seats

export const CINEMA_3D_SKIN_HEX: Record<Cinema3DSkinTone, string> = {
  1: '#f6d5be',
  2: '#dfb08a',
  3: '#9e6b4a',
};

export const CINEMA_3D_HAIR_COLORS = [
  '#221c18',
  '#5c3a21',
  '#b5834a',
  '#d8b878',
  '#9e342d',
  '#6f42c1',
  '#38bdf8',
  '#f472b6',
  '#e2e8f0',
];

export const CINEMA_3D_CLOTHES_COLORS = [
  '#e11d48',
  '#2563eb',
  '#059669',
  '#7c3aed',
  '#d97706',
  '#0891b2',
  '#ec4899',
  '#334155',
  '#f8fafc',
  '#171717',
];

export const CINEMA_3D_PANTS_COLORS = [
  '#1e293b',
  '#1d4ed8',
  '#27272a',
  '#44403c',
  '#3f6212',
  '#581c87',
  '#9f1239',
];

export const DEFAULT_CINEMA_3D_AVATAR: Cinema3DAvatarConfig = {
  gender: 'male',
  skinTone: 1,
  hairStyle: 'short',
  hairColor: '#3a271c',
  outfitStyle: 'hoodie',
  topColor: '#2563eb',
  pantsColor: '#1e293b',
  accessory: 'none',
};

export interface Cinema3DActionMeta {
  id: Cinema3DActionId;
  emoji: string;
  label: string;
  chatWord: string;
  needsTarget: boolean;
  durationMs: number;
}

export const CINEMA_3D_ACTIONS: Cinema3DActionMeta[] = [
  { id: 'kiss', emoji: '💋', label: 'Поцеловать', chatWord: 'поцеловать', needsTarget: true, durationMs: 2800 },
  { id: 'hug', emoji: '🤗', label: 'Обнять', chatWord: 'обнять', needsTarget: true, durationMs: 3000 },
  { id: 'wave', emoji: '👋', label: 'Помахать', chatWord: 'помахать', needsTarget: false, durationMs: 2500 },
  { id: 'clap', emoji: '👏', label: 'Похлопать', chatWord: 'похлопать', needsTarget: false, durationMs: 2800 },
  { id: 'laugh', emoji: '😂', label: 'Смеяться', chatWord: 'смеяться', needsTarget: false, durationMs: 2800 },
  { id: 'heart', emoji: '❤️', label: 'Сердечко', chatWord: 'люблю', needsTarget: false, durationMs: 2800 },
  { id: 'dance', emoji: '💃', label: 'Танец', chatWord: 'танец', needsTarget: false, durationMs: 3800 },
  { id: 'popcorn', emoji: '🍿', label: 'Попкорн', chatWord: 'попкорн', needsTarget: false, durationMs: 3200 },
  { id: 'sleep', emoji: '😴', label: 'Уснуть', chatWord: 'уснуть', needsTarget: false, durationMs: 4200 },
  { id: 'facepalm', emoji: '🤦', label: 'Фейспалм', chatWord: 'фейспалм', needsTarget: false, durationMs: 2600 },
  { id: 'angry', emoji: '😠', label: 'Злиться', chatWord: 'злиться', needsTarget: false, durationMs: 2500 },
];

export function getSeatRowCol(seatIndex: number): { row: number; col: number } {
  const safe = Math.max(0, Math.min(CINEMA_3D_TOTAL_SEATS - 1, Math.floor(seatIndex)));
  return {
    row: Math.floor(safe / CINEMA_3D_COLS),
    col: safe % CINEMA_3D_COLS,
  };
}

/** Rule for adjacent seat in the same row, aware of room geometry. */
export function isSameRowNeighbor(
  seatA: number,
  seatB: number,
  roomType: Cinema3DRoomType = 'cinema'
): boolean {
  if (seatA === seatB) return false;
  if (roomType === 'cabin') {
    return Math.min(seatA, seatB) === 0 && Math.max(seatA, seatB) === 1;
  }
  if (roomType === 'rooftop') {
    const rowA = Math.floor(seatA / 6);
    const colA = seatA % 6;
    const rowB = Math.floor(seatB / 6);
    const colB = seatB % 6;
    return rowA === rowB && Math.abs(colA - colB) === 1;
  }
  if (roomType === 'campfire') {
    return Math.abs(seatA - seatB) === 1;
  }
  const a = getSeatRowCol(seatA);
  const b = getSeatRowCol(seatB);
  return a.row === b.row && Math.abs(a.col - b.col) === 1;
}

export interface AdjacentSeats {
  leftSeatIndex: number | null;
  rightSeatIndex: number | null;
  leftAcrossAisle: boolean;
  rightAcrossAisle: boolean;
}

/** Returns seat indices immediately to the viewer's left and right when facing the screen. */
export function getAdjacentSeats(
  seatIndex: number,
  roomType: Cinema3DRoomType = 'cinema'
): AdjacentSeats {
  if (roomType === 'cabin') {
    return {
      leftSeatIndex: seatIndex === 1 ? 0 : null,
      rightSeatIndex: seatIndex === 0 ? 1 : null,
      leftAcrossAisle: false,
      rightAcrossAisle: false,
    };
  }
  if (roomType === 'rooftop') {
    const row = Math.floor(seatIndex / 6);
    const col = seatIndex % 6;
    return {
      leftSeatIndex: col > 0 ? row * 6 + (col - 1) : null,
      rightSeatIndex: col < 5 ? row * 6 + (col + 1) : null,
      leftAcrossAisle: col === 3,
      rightAcrossAisle: col === 2,
    };
  }
  if (roomType === 'campfire') {
    return {
      leftSeatIndex: seatIndex > 0 ? seatIndex - 1 : null,
      rightSeatIndex: seatIndex < 7 ? seatIndex + 1 : null,
      leftAcrossAisle: false,
      rightAcrossAisle: false,
    };
  }
  const { row, col } = getSeatRowCol(seatIndex);
  const leftSeatIndex = col > 0 ? row * CINEMA_3D_COLS + (col - 1) : null;
  const rightSeatIndex = col < CINEMA_3D_COLS - 1 ? row * CINEMA_3D_COLS + (col + 1) : null;
  return {
    leftSeatIndex,
    rightSeatIndex,
    leftAcrossAisle: col === 5,
    rightAcrossAisle: col === 4,
  };
}

const ACTION_KEYWORD_RULES: Array<{ id: Cinema3DActionId; re: RegExp }> = [
  { id: 'kiss', re: /(^|[^\p{L}])(поцел[а-яё]*|чмок[а-яё]*|целу[а-яё]*|kiss)([^\p{L}]|$)/iu },
  { id: 'hug', re: /(^|[^\p{L}])(обня[а-яё]*|обним[а-яё]*|объя[а-яё]*|hug)([^\p{L}]|$)/iu },
  { id: 'wave', re: /(^|[^\p{L}])(помах[а-яё]*|махн[а-яё]*|привет|хай|салют|wave)([^\p{L}]|$)/iu },
  { id: 'clap', re: /(^|[^\p{L}])(похлоп[а-яё]*|хлопа[а-яё]*|аплод[а-яё]*|браво|clap)([^\p{L}]|$)/iu },
  { id: 'laugh', re: /(^|[^\p{L}])(сме[яю][а-яё]*|хаха+|ахах+|лол|ору|ржу|laugh)([^\p{L}]|$)/iu },
  { id: 'sleep', re: /(^|[^\p{L}])(усну[а-яё]*|засну[а-яё]*|спать|сплю|дрыхн[а-яё]*|сонн[а-яё]*|zzz)([^\p{L}]|$)/iu },
  { id: 'angry', re: /(^|[^\p{L}])(зл[ию][а-яё]*|бесит|зол|ярост[а-яё]*|angry)([^\p{L}]|$)/iu },
  { id: 'facepalm', re: /(^|[^\p{L}])(фейспалм|рукалицо|мда+|facepalm)([^\p{L}]|$)/iu },
  { id: 'dance', re: /(^|[^\p{L}])(танц[а-яё]*|танцу[а-яё]*|dance)([^\p{L}]|$)/iu },
  { id: 'popcorn', re: /(^|[^\p{L}])(попкорн|кукуруз[а-яё]*|popcorn)([^\p{L}]|$)/iu },
  { id: 'heart', re: /(^|[^\p{L}])(любл[а-яё]*|сердеч[а-яё]*|обожа[а-яё]*|❤️|💖|💕|heart)([^\p{L}]|$)/iu },
];

export function detectCinema3DActionFromText(text: string): Cinema3DActionId | null {
  const clean = text.trim();
  if (!clean) return null;
  for (const rule of ACTION_KEYWORD_RULES) {
    if (rule.re.test(clean)) return rule.id;
  }
  return null;
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function sanitizeCinema3DAvatar(raw: Partial<Cinema3DAvatarConfig> | null | undefined): Cinema3DAvatarConfig {
  const d = DEFAULT_CINEMA_3D_AVATAR;
  if (!raw || typeof raw !== 'object') return { ...d };

  const gender: Cinema3DGender = raw.gender === 'female' ? 'female' : 'male';
  const skinTone: Cinema3DSkinTone =
    raw.skinTone === 2 ? 2 : raw.skinTone === 3 ? 3 : 1;

  const allowedHair: Cinema3DHairStyle[] = ['short', 'spiky', 'long', 'ponytail', 'bun'];
  const hairStyle: Cinema3DHairStyle = allowedHair.includes(raw.hairStyle as Cinema3DHairStyle)
    ? (raw.hairStyle as Cinema3DHairStyle)
    : gender === 'female'
    ? 'long'
    : 'short';

  const allowedOutfit: Cinema3DOutfitStyle[] = ['tshirt', 'hoodie', 'jacket', 'sweater'];
  const outfitStyle: Cinema3DOutfitStyle = allowedOutfit.includes(raw.outfitStyle as Cinema3DOutfitStyle)
    ? (raw.outfitStyle as Cinema3DOutfitStyle)
    : d.outfitStyle;

  const allowedAcc: Cinema3DAccessory[] = ['none', 'glasses', 'headphones', 'cap'];
  const accessory: Cinema3DAccessory = allowedAcc.includes(raw.accessory as Cinema3DAccessory)
    ? (raw.accessory as Cinema3DAccessory)
    : 'none';

  return {
    gender,
    skinTone,
    hairStyle,
    hairColor: typeof raw.hairColor === 'string' && HEX_COLOR_RE.test(raw.hairColor) ? raw.hairColor : d.hairColor,
    outfitStyle,
    topColor: typeof raw.topColor === 'string' && HEX_COLOR_RE.test(raw.topColor) ? raw.topColor : d.topColor,
    pantsColor: typeof raw.pantsColor === 'string' && HEX_COLOR_RE.test(raw.pantsColor) ? raw.pantsColor : d.pantsColor,
    accessory,
  };
}
