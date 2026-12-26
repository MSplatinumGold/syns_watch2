import type { Cinema3DRoomType } from '../types/cinema3d.ts';
import {
  SCREEN_CENTER_X,
  SCREEN_CENTER_Y,
  SCREEN_CENTER_Z,
  SCREEN_HEIGHT,
  SCREEN_WIDTH,
  formatSeatLabel as formatCinemaSeatLabel,
  getAllSeatTransforms,
} from './layout.ts';

export interface UnifiedSeatTransform {
  seatIndex: number;
  row: number;
  col: number;
  floorY: number;
  x: number;
  z: number;
  /** Y rotation so avatar local -Z faces the screen/TV */
  rotationY: number;
  label: string;
  seatKind: 'armchair' | 'bed' | 'beanbag' | 'log' | 'blanket';
}

export interface RoomScreenSpec {
  centerX: number;
  centerY: number;
  centerZ: number;
  width: number;
  height: number;
}

export interface RoomCameraDefaults {
  firstEyeOffsetY: number;
  firstEyeForward: number;
  thirdRadius: number;
  thirdBaseY: number;
  thirdElevScale: number;
  thirdLookY: number;
  screenTiltFactor: number;
}

export interface UnifiedRoomLayout {
  roomType: Cinema3DRoomType;
  screen: RoomScreenSpec;
  seats: UnifiedSeatTransform[];
  camera: RoomCameraDefaults;
  isBedRoom: boolean;
}

// --- 1. CINEMA (50 seats, existing layout) ---
const CINEMA_LAYOUT: UnifiedRoomLayout = {
  roomType: 'cinema',
  screen: {
    centerX: SCREEN_CENTER_X,
    centerY: SCREEN_CENTER_Y,
    centerZ: SCREEN_CENTER_Z,
    width: SCREEN_WIDTH,
    height: SCREEN_HEIGHT,
  },
  seats: getAllSeatTransforms().map((s) => ({
    ...s,
    label: formatCinemaSeatLabel(s.seatIndex),
    seatKind: 'armchair' as const,
  })),
  camera: {
    firstEyeOffsetY: 1.56,
    firstEyeForward: 0.14,
    thirdRadius: 2.65,
    thirdBaseY: 1.65,
    thirdElevScale: 1.95,
    thirdLookY: 1.38,
    screenTiltFactor: 0.2,
  },
  isBedRoom: false,
};

// --- 2. CABIN (strictly 2 bed spots facing the TV) ---
export const CABIN_BED_TOP_Y = 0.62;
const CABIN_LAYOUT: UnifiedRoomLayout = {
  roomType: 'cabin',
  screen: {
    centerX: 0,
    centerY: 2.05,
    centerZ: -3.55,
    width: 4.8,
    height: 2.7,
  },
  seats: [
    {
      seatIndex: 0,
      row: 0,
      col: 0,
      floorY: CABIN_BED_TOP_Y,
      x: -0.5,
      z: 0.56,
      rotationY: 0,
      label: 'Кровать (слева)',
      seatKind: 'bed',
    },
    {
      seatIndex: 1,
      row: 0,
      col: 1,
      floorY: CABIN_BED_TOP_Y,
      x: 0.5,
      z: 0.56,
      rotationY: 0,
      label: 'Кровать (справа)',
      seatKind: 'bed',
    },
  ],
  camera: {
    firstEyeOffsetY: 1.04,
    firstEyeForward: 0.1,
    thirdRadius: 3.1,
    thirdBaseY: 1.45,
    thirdElevScale: 1.65,
    thirdLookY: 0.68,
    screenTiltFactor: 0.26,
  },
  isBedRoom: true,
};

// --- 3. ROOFTOP (12 cozy beanbags, 2 curved rows × 6) ---
const rooftopScreen: RoomScreenSpec = {
  centerX: 0,
  centerY: 3.45,
  centerZ: -7.8,
  width: 9.8,
  height: 5.51,
};
const rooftopSeats: UnifiedSeatTransform[] = [];
for (let row = 0; row < 2; row++) {
  const baseZ = row === 0 ? -1.4 : 1.05;
  for (let col = 0; col < 6; col++) {
    const idx = row * 6 + col;
    const centered = col - 2.5; // -2.5 .. +2.5
    const aisleGap = col < 3 ? -0.45 : 0.45;
    const x = centered * 1.42 + aisleGap;
    const z = baseZ - x * x * 0.032;
    const dx = rooftopScreen.centerX - x;
    const dz = rooftopScreen.centerZ - z;
    rooftopSeats.push({
      seatIndex: idx,
      row,
      col,
      floorY: row * 0.08, // gentle wooden deck riser on row 2
      x,
      z,
      rotationY: Math.atan2(-dx, -dz),
      label: `Ряд ${row + 1}, пуф ${col + 1}`,
      seatKind: 'beanbag',
    });
  }
}
const ROOFTOP_LAYOUT: UnifiedRoomLayout = {
  roomType: 'rooftop',
  screen: rooftopScreen,
  seats: rooftopSeats,
  camera: {
    firstEyeOffsetY: 1.48,
    firstEyeForward: 0.14,
    thirdRadius: 3.1,
    thirdBaseY: 1.75,
    thirdElevScale: 2.0,
    thirdLookY: 1.32,
    screenTiltFactor: 0.24,
  },
  isBedRoom: false,
};

// --- 4. CAMPFIRE (8 spots in semicircle around fire pit facing forest screen) ---
const campfireScreen: RoomScreenSpec = {
  centerX: 0,
  centerY: 3.35,
  centerZ: -7.6,
  width: 9.2,
  height: 5.18,
};
const campfireSeats: UnifiedSeatTransform[] = [];
const campfireAngles = [-1.05, -0.75, -0.44, -0.15, 0.15, 0.44, 0.75, 1.05];
for (let i = 0; i < 8; i++) {
  const angle = campfireAngles[i];
  const radius = 4.65;
  const x = Math.sin(angle) * radius * 1.15;
  const z = -1.6 + Math.cos(angle) * radius;
  const dx = campfireScreen.centerX - x;
  const dz = campfireScreen.centerZ - z;
  const isLog = i === 1 || i === 2 || i === 5 || i === 6;
  campfireSeats.push({
    seatIndex: i,
    row: 0,
    col: i,
    floorY: isLog ? 0.08 : 0.02,
    x,
    z,
    rotationY: Math.atan2(-dx, -dz),
    label: isLog ? `Бревно ${i + 1}` : `Плед ${i + 1}`,
    seatKind: isLog ? 'log' : 'blanket',
  });
}
const CAMPFIRE_LAYOUT: UnifiedRoomLayout = {
  roomType: 'campfire',
  screen: campfireScreen,
  seats: campfireSeats,
  camera: {
    firstEyeOffsetY: 1.48,
    firstEyeForward: 0.12,
    thirdRadius: 3.25,
    thirdBaseY: 1.8,
    thirdElevScale: 2.0,
    thirdLookY: 1.3,
    screenTiltFactor: 0.24,
  },
  isBedRoom: false,
};

const LAYOUT_MAP: Record<Cinema3DRoomType, UnifiedRoomLayout> = {
  cinema: CINEMA_LAYOUT,
  cabin: CABIN_LAYOUT,
  rooftop: ROOFTOP_LAYOUT,
  campfire: CAMPFIRE_LAYOUT,
};

export function getRoomLayout(roomType: Cinema3DRoomType): UnifiedRoomLayout {
  return LAYOUT_MAP[roomType] || CINEMA_LAYOUT;
}

export function getUnifiedSeatTransform(
  roomType: Cinema3DRoomType,
  seatIndex: number
): UnifiedSeatTransform {
  const layout = getRoomLayout(roomType);
  const safe = Math.max(0, Math.min(layout.seats.length - 1, Math.floor(seatIndex)));
  return layout.seats[safe];
}

export function formatUnifiedSeatLabel(roomType: Cinema3DRoomType, seatIndex: number): string {
  return getUnifiedSeatTransform(roomType, seatIndex).label;
}
