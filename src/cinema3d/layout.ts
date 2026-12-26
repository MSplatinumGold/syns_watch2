import {
  CINEMA_3D_COLS,
  CINEMA_3D_ROWS,
  CINEMA_3D_TOTAL_SEATS,
  getSeatRowCol,
} from '../types/cinema3d.ts';

export const SCREEN_CENTER_X = 0;
export const SCREEN_CENTER_Y = 4.45;
export const SCREEN_CENTER_Z = -9.6;
export const SCREEN_WIDTH = 13.4;
export const SCREEN_HEIGHT = 7.54; // 16:9 fixed cinema frame

export interface SeatTransform {
  seatIndex: number;
  row: number;
  col: number;
  floorY: number;
  x: number;
  z: number;
  /** Y rotation so avatar local +Z faces away from seat (or -Z toward screen — avatars built facing -Z!). */
  rotationY: number;
}

export interface RowPlatformSpec {
  row: number;
  floorY: number;
  zStart: number;
  depth: number;
  width: number;
}

const SEAT_TRANSFORMS: SeatTransform[] = [];
const ROW_PLATFORMS: RowPlatformSpec[] = [];

const FIRST_ROW_Z = -1.6;
const ROW_SPACING = 2.15;
const STEP_HEIGHT = 0.56;
const SEAT_SPACING_X = 1.18;
const AISLE_HALF_GAP = 0.62; // central walkway between col 4 and col 5
const CURVE_DEPTH = 0.042; // subtle amphitheater arc wrapping around screen

for (let row = 0; row < CINEMA_3D_ROWS; row++) {
  const floorY = row * STEP_HEIGHT;
  const baseZ = FIRST_ROW_Z + row * ROW_SPACING;

  ROW_PLATFORMS.push({
    row,
    floorY,
    zStart: baseZ - 1.12,
    depth: ROW_SPACING + 0.08,
    width: 15.8,
  });

  for (let col = 0; col < CINEMA_3D_COLS; col++) {
    const seatIndex = row * CINEMA_3D_COLS + col;
    const centered = col - (CINEMA_3D_COLS - 1) / 2; // -4.5 .. +4.5
    const aisleOffset = col < 5 ? -AISLE_HALF_GAP : AISLE_HALF_GAP;
    const x = centered * SEAT_SPACING_X + aisleOffset;
    // Slight inward arc so outer seats feel closer and angled toward screen
    const z = baseZ - (x * x) * CURVE_DEPTH;

    // Avatar's forward direction is local -Z, so rotate slightly around Y to look at screen center
    const dx = SCREEN_CENTER_X - x;
    const dz = SCREEN_CENTER_Z - z;
    const rotationY = Math.atan2(-dx, -dz);

    SEAT_TRANSFORMS.push({
      seatIndex,
      row,
      col,
      floorY,
      x,
      z,
      rotationY,
    });
  }
}

export function getSeatTransform(seatIndex: number): SeatTransform {
  const safe = Math.max(0, Math.min(CINEMA_3D_TOTAL_SEATS - 1, Math.floor(seatIndex)));
  return SEAT_TRANSFORMS[safe];
}

export function getAllSeatTransforms(): readonly SeatTransform[] {
  return SEAT_TRANSFORMS;
}

export function getRowPlatforms(): readonly RowPlatformSpec[] {
  return ROW_PLATFORMS;
}

export function formatSeatLabel(seatIndex: number): string {
  const { row, col } = getSeatRowCol(seatIndex);
  return `Ряд ${row + 1}, место ${col + 1}`;
}

export const HALL_BOUNDS = {
  width: 16.4,
  depth: 22.8,
  backZ: 10.6,
  frontZ: -11.4,
  height: 10.2,
};
