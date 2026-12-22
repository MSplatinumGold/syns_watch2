export type UiThemeId =
  | 'newyear'
  | 'aurora'
  | 'rain'
  | 'space'
  | 'sakura'
  | 'default'
  | 'vk2014'
  | 'telegram'
  | 'discord'
  | 'steam2005'
  | 'ps2'
  | 'minecraft'
  | 'gtasa'
  | 'witcher'
  | 'amoled'
  | 'imax';

export interface UiThemeMeta {
  id: UiThemeId;
  name: string;
  description: string;
  swatches: [string, string, string];
  isLight?: boolean;
  isAnimated?: boolean;
}

export const ANIMATED_THEME_IDS: ReadonlySet<UiThemeId> = new Set<UiThemeId>([
  'newyear',
  'aurora',
  'rain',
  'space',
  'sakura',
]);

export const UI_THEMES: UiThemeMeta[] = [
  {
    id: 'newyear',
    name: 'Новогодняя ночь',
    description: 'Анимированный снегопад, мерцающая гирлянда на шапке и тёплое золото',
    swatches: ['#091224', '#e11d48', '#facc15'],
    isAnimated: true,
  },
  {
    id: 'aurora',
    name: 'Северное сияние',
    description: 'Плавные волны изумрудного, бирюзового и фиолетового сияния',
    swatches: ['#050b16', '#10b981', '#8b5cf6'],
    isAnimated: true,
  },
  {
    id: 'rain',
    name: 'Дождь (Ночь)',
    description: 'Диагональные капли ночного дождя и мягкие отблески огней',
    swatches: ['#080f1a', '#38bdf8', '#64748b'],
    isAnimated: true,
  },
  {
    id: 'space',
    name: 'Космос',
    description: 'Мерцающие звёзды с параллаксом и редкие падающие кометы',
    swatches: ['#04050f', '#6366f1', '#22d3ee'],
    isAnimated: true,
  },
  {
    id: 'sakura',
    name: 'Сакура',
    description: 'Сумеречное небо и плавно кружащие розовые лепестки',
    swatches: ['#12091c', '#f472b6', '#c084fc'],
    isAnimated: true,
  },
  {
    id: 'default',
    name: 'Кинозал',
    description: 'Классический тёмный (по умолчанию)',
    swatches: ['#0a0a0a', '#e11d48', '#f59e0b'],
  },
  {
    id: 'vk2014',
    name: 'VK 2014',
    description: 'ВКонтакте до редизайна: стальной синий и плоские карточки',
    swatches: ['#edeef0', '#4a76a8', '#2a5885'],
    isLight: true,
  },
  {
    id: 'telegram',
    name: 'Telegram Night',
    description: 'Графитово-синий ночной интерфейс и голубые акценты',
    swatches: ['#0e1621', '#2b5278', '#5288c1'],
  },
  {
    id: 'discord',
    name: 'Discord Classic',
    description: 'Угольно-серый #36393f и фирменный Blurple',
    swatches: ['#2f3136', '#5865f2', '#3ba55d'],
  },
  {
    id: 'steam2005',
    name: 'Steam 2005',
    description: 'Легендарный оливково-болотный металл и золотой акцент',
    swatches: ['#3e4637', '#c4b550', '#7e8f66'],
  },
  {
    id: 'ps2',
    name: 'PlayStation 2',
    description: 'Глубокая синяя бездна и парящие сапфировые огни',
    swatches: ['#020617', '#1d4ed8', '#38bdf8'],
  },
  {
    id: 'minecraft',
    name: 'Minecraft',
    description: 'Камень, дёрн, жёсткие пиксельные рамки и объёмные тени',
    swatches: ['#1f1f1f', '#55aa33', '#d9a441'],
  },
  {
    id: 'gtasa',
    name: 'GTA San Andreas',
    description: 'Grove Street зелёный, закатный оранж и строгий контраст',
    swatches: ['#0c0d0c', '#2e8b57', '#f08a24'],
  },
  {
    id: 'witcher',
    name: 'Ведьмак',
    description: 'Тёмное фэнтези: обугленная кожа, серебро и янтарный огонь',
    swatches: ['#120e0b', '#c97a2b', '#b8c0c8'],
  },
  {
    id: 'amoled',
    name: 'AMOLED Black',
    description: 'Абсолютно чёрный #000000 для OLED-экранов',
    swatches: ['#000000', '#e11d48', '#22d3ee'],
  },
  {
    id: 'imax',
    name: 'IMAX',
    description: 'Чёрный бархат, сапфировая подсветка проходов и алый акцент',
    swatches: ['#03050a', '#2563eb', '#e11d48'],
  },
];

const THEME_STORAGE_KEY = 'watchparty_ui_theme';
const VALID_THEME_IDS = new Set<UiThemeId>(UI_THEMES.map((t) => t.id));

export function getSavedUiTheme(): UiThemeId {
  if (typeof window === 'undefined') return 'default';
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY) as UiThemeId | null;
    if (raw && VALID_THEME_IDS.has(raw)) {
      return raw;
    }
  } catch {}
  return 'default';
}

export function applyUiTheme(themeId: UiThemeId): void {
  if (typeof document === 'undefined') return;
  const safeTheme: UiThemeId = VALID_THEME_IDS.has(themeId) ? themeId : 'default';

  if (safeTheme === 'default') {
    document.documentElement.removeAttribute('data-theme');
  } else {
    document.documentElement.setAttribute('data-theme', safeTheme);
  }

  try {
    localStorage.setItem(THEME_STORAGE_KEY, safeTheme);
  } catch {}
}

export type NewYearBubbleStyle = 'snowcap' | 'festive';

export const NEWYEAR_BUBBLE_STYLES: ReadonlyArray<{
  id: NewYearBubbleStyle;
  name: string;
  description: string;
}> = [
  {
    id: 'snowcap',
    name: 'Снежная шапка',
    description: 'Пышный сугроб снега на верхнем краю каждого сообщения',
  },
  {
    id: 'festive',
    name: 'Гирлянда',
    description: 'Мерцающие огоньки и праздничная леденцовая кайма',
  },
];

const NY_BUBBLE_STORAGE_KEY = 'watchparty_newyear_bubble_type';

export function getSavedNewYearBubbleStyle(): NewYearBubbleStyle {
  if (typeof window === 'undefined') return 'snowcap';
  try {
    const raw = localStorage.getItem(NY_BUBBLE_STORAGE_KEY);
    if (raw === 'festive' || raw === 'snowcap') return raw;
  } catch {}
  return 'snowcap';
}

export function applyNewYearBubbleStyle(style: NewYearBubbleStyle): void {
  if (typeof document === 'undefined') return;
  const safe: NewYearBubbleStyle = style === 'festive' ? 'festive' : 'snowcap';
  document.documentElement.setAttribute('data-ny-bubble', safe);
  try {
    localStorage.setItem(NY_BUBBLE_STORAGE_KEY, safe);
  } catch {}
}
