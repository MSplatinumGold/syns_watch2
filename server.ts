import 'dotenv/config';
import express from 'express';
import http from 'http';
import { Server as SocketIOServer } from 'socket.io';
import path from 'path';
import fs from 'fs';
import fsPromises from 'fs/promises';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import { registerYouTubeAuthAndBrowseRoutes } from './server/youtubeAuth.ts';
import { registerYouTubeProxyRoutes } from './server/youtubeProxy.ts';
import type {
  AppRoomTab,
  AppUserPresence,
  NetworkConnectionMode,
  RoomState,
  User,
  PlaylistItem,
  ChatMessage,
  ChatReplyRef,
  ClientToServerEvents,
  ServerToClientEvents,
  ServerTrafficStats,
  TrafficCategoryStats,
  AdWaitUser,
  BetaVideoProvider,
  YouTubePlaybackState,
  YouTubeRoomState,
  YouTubeTrack,
} from './src/types/watchparty.ts';
import {
  STICKER_PACKS,
  BUILTIN_STICKER_IDS,
  type StickerItem,
  type StickerPack,
} from './src/utils/stickerPackData.ts';
import {
  CINEMA_3D_ALLOWED_POSES,
  CINEMA_3D_ALLOWED_ROOM_TYPES,
  CINEMA_3D_POSES,
  CINEMA_3D_THEME_LABELS,
  CINEMA_3D_ACTIONS,
  getCinema3DMaxSeats,
  getCinema3DRoomMeta,
  isSameRowNeighbor,
  sanitizeCinema3DAvatar,
  sanitizeCinema3DTheme,
  type Cinema3DActionId,
  type Cinema3DParticipant,
  type Cinema3DPoseId,
  type Cinema3DRoomSession,
  type Cinema3DRoomType,
} from './src/types/cinema3d.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const STORAGE_BASE_DIR = path.join(process.cwd(), 'storage', 'rooms');
const GLOBAL_CHAT_MEDIA_DIR = path.join(process.cwd(), 'storage', 'global_chat_media');
const P2P_RELAY_DIR = path.join(process.cwd(), 'storage', 'p2p_relay');
const STORAGE_STICKERS_DIR = path.join(process.cwd(), 'storage', 'stickers');
const PUBLIC_STICKERS_DIR = path.join(process.cwd(), 'public', 'stickers');
const DIST_STICKERS_DIR = path.join(process.cwd(), 'dist', 'stickers');

// Ensure base storage directories exist
if (!fs.existsSync(STORAGE_BASE_DIR)) {
  fs.mkdirSync(STORAGE_BASE_DIR, { recursive: true });
}
if (!fs.existsSync(GLOBAL_CHAT_MEDIA_DIR)) {
  fs.mkdirSync(GLOBAL_CHAT_MEDIA_DIR, { recursive: true });
}
if (!fs.existsSync(P2P_RELAY_DIR)) {
  fs.mkdirSync(P2P_RELAY_DIR, { recursive: true });
}
if (!fs.existsSync(STORAGE_STICKERS_DIR)) {
  fs.mkdirSync(STORAGE_STICKERS_DIR, { recursive: true });
}

// -----------------------------------------------------------------------------
// Dynamic Server Sticker Discovery (auto-discovers built-in + newly added packs)
// -----------------------------------------------------------------------------
const SAFE_STICKER_PACK_RE = /^[a-zA-Z0-9_-]{1,48}$/;
const SAFE_STICKER_FILE_RE = /^[a-zA-Z0-9._-]{1,96}\.(webp|tgs|png|gif|apng)$/i;
const STICKER_CATALOG_TTL_MS = 15_000;

const BUILTIN_PACK_NAMES = new Map<string, string>(
  STICKER_PACKS.map((p) => [p.id, p.name])
);
const BUILTIN_PACK_ORDER = new Map<string, number>(
  STICKER_PACKS.map((p, idx) => [p.id, idx])
);

let cachedStickerPacks: StickerPack[] = STICKER_PACKS;
let cachedStickerUrlMap = new Map<string, string>();
let lastStickerScanAt = 0;

function formatFallbackPackName(packId: string): string {
  return packId
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase()) || packId;
}

function getStickerRoots(): string[] {
  // Ordered lowest -> highest priority so storage/stickers overrides public/dist
  return [DIST_STICKERS_DIR, PUBLIC_STICKERS_DIR, STORAGE_STICKERS_DIR];
}

function scanDynamicStickerCatalog(): {
  packs: StickerPack[];
  urlMap: Map<string, string>;
} {
  const packsMap = new Map<
    string,
    { id: string; name: string; items: Map<string, StickerItem> }
  >();

  for (const rootDir of getStickerRoots()) {
    const resolvedRoot = path.resolve(rootDir);
    if (!fs.existsSync(resolvedRoot)) continue;

    let dirEntries: fs.Dirent[];
    try {
      dirEntries = fs.readdirSync(resolvedRoot, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of dirEntries) {
      if (!entry.isDirectory() || !SAFE_STICKER_PACK_RE.test(entry.name)) continue;
      const packId = entry.name;
      const packDir = path.resolve(resolvedRoot, packId);
      if (!packDir.startsWith(resolvedRoot + path.sep)) continue;

      let packName = BUILTIN_PACK_NAMES.get(packId) || formatFallbackPackName(packId);
      const metaPath = path.resolve(packDir, 'meta.json');
      if (metaPath.startsWith(packDir + path.sep) && fs.existsSync(metaPath)) {
        try {
          const parsedMeta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as {
            name?: unknown;
          };
          if (typeof parsedMeta?.name === 'string' && parsedMeta.name.trim()) {
            packName = parsedMeta.name.trim().slice(0, 48);
          }
        } catch {}
      }

      let packObj = packsMap.get(packId);
      if (!packObj) {
        packObj = { id: packId, name: packName, items: new Map<string, StickerItem>() };
        packsMap.set(packId, packObj);
      } else {
        packObj.name = packName;
      }

      let fileNames: string[];
      try {
        fileNames = fs.readdirSync(packDir);
      } catch {
        continue;
      }

      for (const fileName of fileNames) {
        if (!SAFE_STICKER_FILE_RE.test(fileName)) continue;
        const filePath = path.resolve(packDir, fileName);
        if (!filePath.startsWith(packDir + path.sep)) continue;

        let stat: fs.Stats;
        try {
          stat = fs.statSync(filePath);
          if (!stat.isFile() || stat.size <= 0) continue;
        } catch {
          continue;
        }

        const ext = path.extname(fileName).toLowerCase();
        const base = path.basename(fileName, path.extname(fileName));
        const stickerId =
          BUILTIN_STICKER_IDS.has(base) || base.startsWith(`${packId}_`)
            ? base
            : `${packId}__${base}`;

        packObj.items.set(stickerId, {
          id: stickerId,
          url: `/stickers/${packId}/${fileName}`,
          animated: ext === '.tgs',
          version: `${stat.size}-${Math.floor(stat.mtimeMs)}`,
          builtin: BUILTIN_STICKER_IDS.has(stickerId),
        });
      }
    }
  }

  // Fallback to compiled list if no sticker directories found on disk
  if (packsMap.size === 0) {
    const fallbackMap = new Map<string, string>();
    for (const p of STICKER_PACKS) {
      for (const s of p.stickers) fallbackMap.set(s.id, s.url);
    }
    return { packs: STICKER_PACKS, urlMap: fallbackMap };
  }

  const orderedPacks = Array.from(packsMap.values())
    .filter((p) => p.items.size > 0)
    .sort((a, b) => {
      const aOrder = BUILTIN_PACK_ORDER.get(a.id) ?? 9999;
      const bOrder = BUILTIN_PACK_ORDER.get(b.id) ?? 9999;
      if (aOrder !== bOrder) return aOrder - bOrder;
      return a.name.localeCompare(b.name, 'ru');
    })
    .map((p) => {
      const stickers = Array.from(p.items.values()).sort((a, b) =>
        a.id.localeCompare(b.id, undefined, { numeric: true })
      );
      return {
        id: p.id,
        name: p.name,
        count: stickers.length,
        stickers,
      } satisfies StickerPack;
    });

  const urlMap = new Map<string, string>();
  for (const pack of orderedPacks) {
    for (const st of pack.stickers) {
      urlMap.set(st.id, st.url);
    }
  }

  return { packs: orderedPacks, urlMap };
}

function getDynamicStickerCatalog(force = false): StickerPack[] {
  const now = Date.now();
  if (force || lastStickerScanAt === 0 || now - lastStickerScanAt >= STICKER_CATALOG_TTL_MS) {
    const scanned = scanDynamicStickerCatalog();
    cachedStickerPacks = scanned.packs;
    cachedStickerUrlMap = scanned.urlMap;
    lastStickerScanAt = now;
  }
  return cachedStickerPacks;
}

function resolveDynamicStickerUrl(stickerId: unknown): string | null {
  if (typeof stickerId !== 'string' || !stickerId) return null;
  getDynamicStickerCatalog(false);
  let found = cachedStickerUrlMap.get(stickerId);
  if (!found && Date.now() - lastStickerScanAt >= 1000) {
    getDynamicStickerCatalog(true);
    found = cachedStickerUrlMap.get(stickerId);
  }
  return found || null;
}

function getStickerMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.tgs') return 'application/gzip';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.png') return 'image/png';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.apng') return 'image/apng';
  return 'application/octet-stream';
}

// -----------------------------------------------------------------------------
// Lightweight In-Memory Server Traffic Telemetry (Zero disk I/O, O(1) per packet)
// -----------------------------------------------------------------------------
const TRAFFIC_STARTED_AT = Date.now();
const trafficCategories: {
  videoUpload: TrafficCategoryStats;
  videoStream: TrafficCategoryStats;
  chatMedia: TrafficCategoryStats;
  p2pRelay: TrafficCategoryStats;
  socketIo: TrafficCategoryStats;
  apiAndStatic: TrafficCategoryStats;
} = {
  videoUpload: { inBytes: 0, outBytes: 0, requests: 0 },
  videoStream: { inBytes: 0, outBytes: 0, requests: 0 },
  chatMedia: { inBytes: 0, outBytes: 0, requests: 0 },
  p2pRelay: { inBytes: 0, outBytes: 0, requests: 0 },
  socketIo: { inBytes: 0, outBytes: 0, requests: 0 },
  apiAndStatic: { inBytes: 0, outBytes: 0, requests: 0 },
};

let activeStreamCount = 0;
let currentInBps = 0;
let currentOutBps = 0;
let peakInBps = 0;
let peakOutBps = 0;
let prevSampleIn = 0;
let prevSampleOut = 0;
let prevSampleAt = Date.now();

function getTotalTrafficIn(): number {
  return (
    trafficCategories.videoUpload.inBytes +
    trafficCategories.videoStream.inBytes +
    trafficCategories.chatMedia.inBytes +
    trafficCategories.p2pRelay.inBytes +
    trafficCategories.socketIo.inBytes +
    trafficCategories.apiAndStatic.inBytes
  );
}

function getTotalTrafficOut(): number {
  return (
    trafficCategories.videoUpload.outBytes +
    trafficCategories.videoStream.outBytes +
    trafficCategories.chatMedia.outBytes +
    trafficCategories.p2pRelay.outBytes +
    trafficCategories.socketIo.outBytes +
    trafficCategories.apiAndStatic.outBytes
  );
}

setInterval(() => {
  const now = Date.now();
  const elapsedSec = Math.max(0.25, (now - prevSampleAt) / 1000);
  const nowIn = getTotalTrafficIn();
  const nowOut = getTotalTrafficOut();
  currentInBps = Math.max(0, Math.round((nowIn - prevSampleIn) / elapsedSec));
  currentOutBps = Math.max(0, Math.round((nowOut - prevSampleOut) / elapsedSec));
  if (currentInBps > peakInBps) peakInBps = currentInBps;
  if (currentOutBps > peakOutBps) peakOutBps = currentOutBps;
  prevSampleIn = nowIn;
  prevSampleOut = nowOut;
  prevSampleAt = now;
}, 2000);

const LAN_HASH_SALT = crypto.randomBytes(16).toString('hex');

function computeLanGroupHash(rawIp: string | undefined): string {
  let ip = (rawIp || 'unknown').split(',')[0].trim();
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip === '::1' || ip === '127.0.0.1' || ip === 'localhost') {
    ip = 'lan:local';
  } else {
    const privateMatch = ip.match(/^(192\.168\.\d{1,3}|10\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3})\.\d{1,3}$/);
    if (privateMatch?.[1]) {
      ip = `lan:${privateMatch[1]}`;
    }
  }
  return crypto
    .createHash('sha256')
    .update(`${LAN_HASH_SALT}:${ip}`)
    .digest('hex')
    .slice(0, 12);
}

interface ChatMediaEntry {
  id: string;
  filename: string;
  filePath: string;
  size: number;
  createdAt: number;
}

interface ServerRoomState extends RoomState {
  hostToken: string;
  creatorIp?: string;
  chatMediaFiles: ChatMediaEntry[];
  chatMediaTotalBytes: number;
  lastActivityAt: number;
  cinema3dRoom: Cinema3DRoomSession | null;
  cinema3dParticipants: Record<string, Cinema3DParticipant>;
}

function toPublicRoomState(room: ServerRoomState): RoomState {
  return {
    roomId: room.roomId,
    hostId: room.hostId,
    users: room.users,
    playlist: room.playlist,
    currentTrackIndex: room.currentTrackIndex,
    playbackState: room.playbackState,
    activeUpload: room.activeUpload ?? null,
    readyCheck: room.readyCheck ?? null,
    pinnedMessage: room.pinnedMessage ?? null,
    cinema3dRoom: room.cinema3dRoom ?? null,
  };
}

const MAX_CHAT_MEDIA_FILE_SIZE = 10 * 1024 * 1024; // 10 MB per file
const MAX_CHAT_MEDIA_ROOM_TOTAL = 100 * 1024 * 1024; // 100 MB total per room
const MAX_PLAYLIST_FILE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB max per video
const MAX_ROOM_PLAYLIST_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB total playlist quota per room
const NEVER_JOINED_ROOM_TTL_MS = 5 * 60 * 1000; // 5 min TTL if room created but never joined
const ROOM_IDLE_TTL_MS = 3 * 60 * 60 * 1000; // 3 hours idle TTL

const SAFE_ROOM_ID_RE = /^[a-z0-9_-]{3,24}$/;
const SAFE_FILE_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const FOUR_DIGIT_CODE_RE = /^\d{4}$/;

function generate4DigitCode(isTaken: (code: string) => boolean): string {
  for (let i = 0; i < 60; i++) {
    const candidate = String(Math.floor(1000 + Math.random() * 9000));
    if (!isTaken(candidate)) return candidate;
  }
  const base = Math.floor(1000 + Math.random() * 9000);
  for (let offset = 0; offset < 9000; offset++) {
    const candidate = String(1000 + ((base - 1000 + offset) % 9000));
    if (!isTaken(candidate)) return candidate;
  }
  return String(Math.floor(1000 + Math.random() * 9000));
}

function isValidRoomId(roomId: unknown): roomId is string {
  return typeof roomId === 'string' && SAFE_ROOM_ID_RE.test(roomId);
}

function isValidFileId(fileId: unknown): fileId is string {
  return typeof fileId === 'string' && SAFE_FILE_ID_RE.test(fileId);
}

function getRoomPlaylistBytes(room: ServerRoomState): number {
  return room.playlist.reduce(
    (sum, item) =>
      sum + (item.sourceMode === 'local' || item.sourceMode === 'p2p' ? 0 : Number(item.size) || 0),
    0
  );
}

// In-memory room store
const rooms = new Map<string, ServerRoomState>();

// Helper to get or create room storage directory safely
function getRoomStorageDir(roomId: string): string {
  const baseResolved = path.resolve(STORAGE_BASE_DIR);
  const safeId = path.basename(roomId);
  const dir = path.resolve(baseResolved, safeId);
  if (!dir.startsWith(baseResolved + path.sep)) {
    throw new Error('Invalid room storage path');
  }
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function getRoomChatMediaDir(roomId: string): string {
  const roomDir = getRoomStorageDir(roomId);
  const dir = path.join(roomDir, 'chat_media');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

// Fix Busboy/Multer latin1 mojibake for UTF-8 Cyrillic/Unicode filenames
function decodeOriginalName(rawName: string): string {
  if (!rawName) return 'file';
  try {
    if (/[\u0080-\u00ff]/.test(rawName)) {
      const decoded = Buffer.from(rawName, 'latin1').toString('utf8');
      if (!decoded.includes('\uFFFD')) {
        return decoded;
      }
    }
  } catch {}
  return rawName;
}

// Track recent chat message ownership per room for safe deletion & media cleanup (capped at 300 entries)
const chatMessageRegistry = new Map<string, Map<string, { userId: string; mediaId?: string }>>();
// Track active floating emojis per room (hard limit: 5 concurrent active emojis per room)
const roomFloatingEmojis = new Map<string, number[]>();
const MAX_ROOM_FLOATING_EMOJIS = 5;
const FLOATING_EMOJI_TTL_MS = 2400;

function registerChatMessage(roomId: string, messageId: string, userId: string, mediaId?: string) {
  let roomMsgs = chatMessageRegistry.get(roomId);
  if (!roomMsgs) {
    roomMsgs = new Map();
    chatMessageRegistry.set(roomId, roomMsgs);
  }
  roomMsgs.set(messageId, { userId, mediaId });
  if (roomMsgs.size > 300) {
    const oldestKey = roomMsgs.keys().next().value;
    if (oldestKey) roomMsgs.delete(oldestKey);
  }
}

function sanitizeReplyTo(raw: unknown): ChatReplyRef | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || typeof r.nickname !== 'string') return undefined;
  const mediaKind =
    r.mediaKind === 'image' || r.mediaKind === 'video' || r.mediaKind === 'audio'
      ? r.mediaKind
      : undefined;
  return {
    id: r.id.slice(0, 64),
    userId: typeof r.userId === 'string' ? r.userId.slice(0, 64) : '',
    nickname: r.nickname.trim().slice(0, 24) || 'Участник',
    text: typeof r.text === 'string' ? r.text.slice(0, 120) : '',
    hasMedia: Boolean(r.hasMedia),
    mediaKind,
    isSticker: Boolean(r.isSticker),
  };
}

const REPLY_ACTION_TEMPLATES: Record<string, (actor: string, target: string, tail?: string) => string> = {
  // Романтика, забота и нежность
  поцеловать: (a, t, tail) => (tail ? `💋 ${a} поцеловал ${t} ${tail}` : `💋 ${a} поцеловал ${t}`),
  поцелуй: (a, t, tail) => (tail ? `💋 ${a} поцеловал ${t} ${tail}` : `💋 ${a} поцеловал ${t}`),
  чмок: (a, t, tail) => (tail ? `💋 ${a} чмокнул ${t} ${tail}` : `💋 ${a} чмокнул ${t}`),
  чмокнуть: (a, t, tail) => (tail ? `💋 ${a} чмокнул ${t} ${tail}` : `💋 ${a} чмокнул ${t}`),
  'воздушный поцелуй': (a, t, tail) =>
    tail ? `😘 ${a} послал воздушный поцелуй ${t} ${tail}` : `😘 ${a} послал воздушный поцелуй ${t}`,
  обнять: (a, t, tail) => (tail ? `🫂 ${a} обнял ${t} ${tail}` : `🫂 ${a} обнял ${t}`),
  обними: (a, t, tail) => (tail ? `🫂 ${a} обнял ${t} ${tail}` : `🫂 ${a} обнял ${t}`),
  обнимаю: (a, t, tail) => (tail ? `🫂 ${a} обнял ${t} ${tail}` : `🫂 ${a} обнял ${t}`),
  обнимашки: (a, t, tail) => (tail ? `🫂 ${a} крепко обнял ${t} ${tail}` : `🫂 ${a} крепко обнял ${t}`),
  прижать: (a, t, tail) => (tail ? `🫶 ${a} прижал ${t} ${tail}` : `🫶 ${a} крепко прижал к себе ${t}`),
  прижми: (a, t, tail) => (tail ? `🫶 ${a} прижал ${t} ${tail}` : `🫶 ${a} крепко прижал к себе ${t}`),
  приласкать: (a, t, tail) => (tail ? `🥰 ${a} приласкал ${t} ${tail}` : `🥰 ${a} приласкал ${t}`),
  погладить: (a, t, tail) => (tail ? `🥹 ${a} погладил ${t} ${tail}` : `🥹 ${a} погладил по голове ${t}`),
  погладь: (a, t, tail) => (tail ? `🥹 ${a} погладил ${t} ${tail}` : `🥹 ${a} погладил по голове ${t}`),
  глажу: (a, t, tail) => (tail ? `🥹 ${a} погладил ${t} ${tail}` : `🥹 ${a} погладил по голове ${t}`),
  укрыть: (a, t, tail) => (tail ? `🧣 ${a} укрыл ${t} ${tail}` : `🧣 ${a} заботливо укрыл пледом ${t}`),
  укрой: (a, t, tail) => (tail ? `🧣 ${a} укрыл ${t} ${tail}` : `🧣 ${a} заботливо укрыл пледом ${t}`),
  'взять за руку': (a, t, tail) => (tail ? `🤝 ${a} взял за руку ${t} ${tail}` : `🤝 ${a} взял за руку ${t}`),
  'держать за руку': (a, t, tail) => (tail ? `🤝 ${a} держит за руку ${t} ${tail}` : `🤝 ${a} держит за руку ${t}`),
  почесать: (a, t, tail) => (tail ? `🐱 ${a} почесал ${t} ${tail}` : `🐱 ${a} почесал за ушком ${t}`),
  почеши: (a, t, tail) => (tail ? `🐱 ${a} почесал ${t} ${tail}` : `🐱 ${a} почесал за ушком ${t}`),
  потрепать: (a, t, tail) => (tail ? `🐾 ${a} потрепал ${t} ${tail}` : `🐾 ${a} потрепал по волосам ${t}`),
  помассировать: (a, t, tail) => (tail ? `💆 ${a} сделал массаж ${t} ${tail}` : `💆 ${a} сделал массаж ${t}`),
  массаж: (a, t, tail) => (tail ? `💆 ${a} сделал массаж ${t} ${tail}` : `💆 ${a} сделал массаж ${t}`),
  убаюкать: (a, t, tail) => (tail ? `😴 ${a} убаюкал ${t} ${tail}` : `😴 ${a} убаюкал ${t}`),
  люблю: (a, t) => `❤️ ${a} признался в любви ${t}`,

  // Игривые и шуточные
  пощекотать: (a, t, tail) => (tail ? `🤭 ${a} пощекотал ${t} ${tail}` : `🤭 ${a} пощекотал ${t}`),
  щекотать: (a, t, tail) => (tail ? `🤭 ${a} пощекотал ${t} ${tail}` : `🤭 ${a} пощекотал ${t}`),
  щекотка: (a, t, tail) => (tail ? `🤭 ${a} пощекотал ${t} ${tail}` : `🤭 ${a} пощекотал ${t}`),
  ткнуть: (a, t, tail) => (tail ? `👉 ${a} ткнул ${t} ${tail}` : `👉 ${a} ткнул ${t}`),
  тык: (a, t, tail) => (tail ? `👉 ${a} сделал тык ${t} ${tail}` : `👉 ${a} сделал тык ${t}`),
  буп: (a, t, tail) => (tail ? `👃 ${a} сделал буп ${t} ${tail}` : `👃 ${a} сделал буп в носик ${t}`),
  ущипнуть: (a, t, tail) => (tail ? `🤏 ${a} ущипнул ${t} ${tail}` : `🤏 ${a} ущипнул ${t}`),
  щипнуть: (a, t, tail) => (tail ? `🤏 ${a} ущипнул ${t} ${tail}` : `🤏 ${a} ущипнул ${t}`),
  понюхать: (a, t, tail) => (tail ? `👃 ${a} понюхал ${t} ${tail}` : `👃 ${a} понюхал ${t}`),
  утащить: (a, t, tail) => (tail ? `🐾 ${a} утащил ${t} ${tail}` : `🐾 ${a} утащил ${t} в пледик`),
  спрятать: (a, t, tail) => (tail ? `🫣 ${a} спрятал ${t} ${tail}` : `🫣 ${a} спрятал ${t}`),
  закидать: (a, t, tail) => (tail ? `🛋️ ${a} закидал ${t} ${tail}` : `🛋️ ${a} закидал подушками ${t}`),
  рассмешить: (a, t, tail) => (tail ? `😂 ${a} рассмешил ${t} ${tail}` : `😂 ${a} рассмешил ${t}`),
  ударить: (a, t, tail) => (tail ? `💥 ${a} ударил ${t} ${tail}` : `💥 ${a} ударил ${t}`),
  стукнуть: (a, t, tail) => (tail ? `💥 ${a} стукнул ${t} ${tail}` : `💥 ${a} стукнул ${t}`),
  треснуть: (a, t, tail) => (tail ? `💥 ${a} треснул ${t} ${tail}` : `💥 ${a} треснул ${t}`),
  бонк: (a, t, tail) => (tail ? `🔨 ${a} бонкнул ${t} ${tail}` : `🔨 ${a} бонкнул ${t}`),
  пнуть: (a, t, tail) => (tail ? `🦶 ${a} пнул ${t} ${tail}` : `🦶 ${a} пнул ${t}`),
  пинок: (a, t, tail) => (tail ? `🦶 ${a} пнул ${t} ${tail}` : `🦶 ${a} пнул ${t}`),
  шлепнуть: (a, t, tail) => (tail ? `👋 ${a} шлёпнул ${t} ${tail}` : `👋 ${a} шлёпнул ${t}`),
  укусить: (a, t, tail) => (tail ? `🦷 ${a} укусил ${t} ${tail}` : `🦷 ${a} укусил ${t}`),
  кусь: (a, t, tail) => (tail ? `🦷 ${a} сделал кусь ${t} ${tail}` : `🦷 ${a} сделал кусь ${t}`),
  куснуть: (a, t, tail) => (tail ? `🦷 ${a} укусил ${t} ${tail}` : `🦷 ${a} укусил ${t}`),
  лизнуть: (a, t, tail) => (tail ? `👅 ${a} лизнул ${t} ${tail}` : `👅 ${a} лизнул ${t}`),
  лизь: (a, t, tail) => (tail ? `👅 ${a} лизнул ${t} ${tail}` : `👅 ${a} лизнул ${t}`),

  // Еда, напитки и подарки
  покормить: (a, t, tail) => (tail ? `🍿 ${a} покормил ${t} ${tail}` : `🍿 ${a} покормил ${t}`),
  покорми: (a, t, tail) => (tail ? `🍿 ${a} покормил ${t} ${tail}` : `🍿 ${a} покормил ${t}`),
  угостить: (a, t, tail) => (tail ? `🍪 ${a} угостил ${t} ${tail}` : `🍪 ${a} угостил вкусняшкой ${t}`),
  угости: (a, t, tail) => (tail ? `🍪 ${a} угостил ${t} ${tail}` : `🍪 ${a} угостил вкусняшкой ${t}`),
  напоить: (a, t, tail) => (tail ? `☕ ${a} напоил ${t} ${tail}` : `☕ ${a} напоил чаем ${t}`),
  чай: (a, t, tail) => (tail ? `☕ ${a} налил чай для ${t} ${tail}` : `☕ ${a} налил чай для ${t}`),
  налить: (a, t, tail) => (tail ? `☕ ${a} налил ${t} ${tail}` : `☕ ${a} налил чаю ${t}`),
  налей: (a, t, tail) => (tail ? `☕ ${a} налил ${t} ${tail}` : `☕ ${a} налил чаю ${t}`),
  насыпать: (a, t, tail) => (tail ? `🍿 ${a} насыпал ${t} ${tail}` : `🍿 ${a} насыпал попкорна ${t}`),
  насыпь: (a, t, tail) => (tail ? `🍿 ${a} насыпал ${t} ${tail}` : `🍿 ${a} насыпал попкорна ${t}`),
  чокнуться: (a, t, tail) => (tail ? `🥂 ${a} чокнулся с ${t} ${tail}` : `🥂 ${a} чокнулся с ${t}`),
  выпить: (a, t, tail) => (tail ? `🥂 ${a} выпил с ${t} ${tail}` : `🥂 ${a} выпил с ${t}`),
  'подарить цветы': (a, t, tail) => (tail ? `💐 ${a} подарил цветы ${t} ${tail}` : `💐 ${a} подарил цветы ${t}`),
  цветы: (a, t, tail) => (tail ? `💐 ${a} подарил цветы ${t} ${tail}` : `💐 ${a} подарил цветы ${t}`),
  подарить: (a, t, tail) => (tail ? `🎁 ${a} подарил ${t} ${tail}` : `🎁 ${a} сделал подарок ${t}`),
  дать: (a, t, tail) => (tail ? `🎁 ${a} дал ${t} ${tail}` : `🎁 ${a} дал что-то ${t}`),
  дай: (a, t, tail) => (tail ? `🎁 ${a} дал ${t} ${tail}` : `🎁 ${a} дал что-то ${t}`),
  даю: (a, t, tail) => (tail ? `🎁 ${a} дал ${t} ${tail}` : `🎁 ${a} дал что-то ${t}`),
  передать: (a, t, tail) => (tail ? `📩 ${a} передал ${t} ${tail}` : `📩 ${a} передал привет ${t}`),
  передай: (a, t, tail) => (tail ? `📩 ${a} передал ${t} ${tail}` : `📩 ${a} передал привет ${t}`),
  отдать: (a, t, tail) => (tail ? `🎁 ${a} отдал ${t} ${tail}` : `🎁 ${a} отдал подарок ${t}`),
  отдай: (a, t, tail) => (tail ? `🎁 ${a} отдал ${t} ${tail}` : `🎁 ${a} отдал подарок ${t}`),
  вручить: (a, t, tail) => (tail ? `🏆 ${a} вручил ${t} ${tail}` : `🏆 ${a} вручил награду ${t}`),
  вручи: (a, t, tail) => (tail ? `🏆 ${a} вручил ${t} ${tail}` : `🏆 ${a} вручил награду ${t}`),
  принести: (a, t, tail) => (tail ? `🍽️ ${a} принёс ${t} ${tail}` : `🍽️ ${a} принёс вкусняшку ${t}`),
  принеси: (a, t, tail) => (tail ? `🍽️ ${a} принёс ${t} ${tail}` : `🍽️ ${a} принёс вкусняшку ${t}`),
  купить: (a, t, tail) => (tail ? `🛍️ ${a} купил ${t} ${tail}` : `🛍️ ${a} купил подарок ${t}`),
  купи: (a, t, tail) => (tail ? `🛍️ ${a} купил ${t} ${tail}` : `🛍️ ${a} купил подарок ${t}`),
  показать: (a, t, tail) => (tail ? `👀 ${a} показал ${t} ${tail}` : `👀 ${a} показал кое-что ${t}`),
  покажи: (a, t, tail) => (tail ? `👀 ${a} показал ${t} ${tail}` : `👀 ${a} показал кое-что ${t}`),
  сделать: (a, t, tail) => (tail ? `✨ ${a} сделал ${t} ${tail}` : `✨ ${a} сделал приятное ${t}`),
  сделай: (a, t, tail) => (tail ? `✨ ${a} сделал ${t} ${tail}` : `✨ ${a} сделал приятное ${t}`),
  надеть: (a, t, tail) => (tail ? `🧢 ${a} надел на ${t} ${tail}` : `🧢 ${a} надел корону на ${t}`),
  надень: (a, t, tail) => (tail ? `🧢 ${a} надел на ${t} ${tail}` : `🧢 ${a} надел корону на ${t}`),
  кинуть: (a, t, tail) => (tail ? `🎯 ${a} кинул в ${t} ${tail}` : `🎯 ${a} кинул подушку в ${t}`),
  бросить: (a, t, tail) => (tail ? `🎯 ${a} бросил в ${t} ${tail}` : `🎯 ${a} бросил подушку в ${t}`),
  шепнуть: (a, t, tail) => (tail ? `🤫 ${a} шепнул ${t} ${tail}` : `🤫 ${a} что-то шепнул ${t}`),
  прошептать: (a, t, tail) => (tail ? `🤫 ${a} прошептал ${t} ${tail}` : `🤫 ${a} что-то прошептал ${t}`),

  // Эмоции, общение и поддержка
  'дать пять': (a, t, tail) => (tail ? `🙌 ${a} дал пять ${t} ${tail}` : `🙌 ${a} дал пять ${t}`),
  'дай пять': (a, t, tail) => (tail ? `🙌 ${a} дал пять ${t} ${tail}` : `🙌 ${a} дал пять ${t}`),
  пятюня: (a, t, tail) => (tail ? `🙌 ${a} дал пять ${t} ${tail}` : `🙌 ${a} дал пять ${t}`),
  'пожать руку': (a, t, tail) => (tail ? `🤝 ${a} пожал руку ${t} ${tail}` : `🤝 ${a} пожал руку ${t}`),
  'жму руку': (a, t, tail) => (tail ? `🤝 ${a} пожал руку ${t} ${tail}` : `🤝 ${a} пожал руку ${t}`),
  помахать: (a, t, tail) => (tail ? `👋 ${a} помахал ${t} ${tail}` : `👋 ${a} помахал ${t}`),
  подмигнуть: (a, t, tail) => (tail ? `😉 ${a} подмигнул ${t} ${tail}` : `😉 ${a} подмигнул ${t}`),
  улыбнуться: (a, t, tail) => (tail ? `😊 ${a} улыбнулся ${t} ${tail}` : `😊 ${a} улыбнулся ${t}`),
  потанцевать: (a, t, tail) => (tail ? `💃 ${a} позвал танцевать ${t} ${tail}` : `💃 ${a} позвал танцевать ${t}`),
  танцевать: (a, t, tail) => (tail ? `💃 ${a} позвал танцевать ${t} ${tail}` : `💃 ${a} позвал танцевать ${t}`),
  похлопать: (a, t, tail) => (tail ? `👏 ${a} похлопал ${t} ${tail}` : `👏 ${a} похлопал ${t}`),
  аплодисменты: (a, t, tail) => (tail ? `👏 ${a} поаплодировал ${t} ${tail}` : `👏 ${a} поаплодировал ${t}`),
  похвалить: (a, t, tail) => (tail ? `🌟 ${a} похвалил ${t} ${tail}` : `🌟 ${a} похвалил ${t}`),
  молодец: (a, t, tail) => (tail ? `🌟 ${a} похвалил ${t} ${tail}` : `🌟 ${a} похвалил ${t}`),
  восхититься: (a, t, tail) => (tail ? `🤩 ${a} восхитился ${t} ${tail}` : `🤩 ${a} восхитился ${t}`),
  милота: (a, t, tail) => (tail ? `🎀 ${a} умилился с ${t} ${tail}` : `🎀 ${a} умилился с ${t}`),
  поддержать: (a, t, tail) => (tail ? `💪 ${a} поддержал ${t} ${tail}` : `💪 ${a} поддержал ${t}`),
  подбодрить: (a, t, tail) => (tail ? `✨ ${a} подбодрил ${t} ${tail}` : `✨ ${a} подбодрил ${t}`),
  утешить: (a, t, tail) => (tail ? `❤️‍🩹 ${a} утешил ${t} ${tail}` : `❤️‍🩹 ${a} утешил ${t}`),
  пожалеть: (a, t, tail) => (tail ? `❤️‍🩹 ${a} пожалел ${t} ${tail}` : `❤️‍🩹 ${a} пожалел ${t}`),
  поблагодарить: (a, t, tail) => (tail ? `🙏 ${a} поблагодарил ${t} ${tail}` : `🙏 ${a} поблагодарил ${t}`),
  спасибо: (a, t, tail) => (tail ? `🙏 ${a} поблагодарил ${t} ${tail}` : `🙏 ${a} поблагодарил ${t}`),
  поздравить: (a, t, tail) => (tail ? `🎉 ${a} поздравил ${t} ${tail}` : `🎉 ${a} поздравил ${t}`),
  поздравляю: (a, t, tail) => (tail ? `🎉 ${a} поздравил ${t} ${tail}` : `🎉 ${a} поздравил ${t}`),
  извиниться: (a, t, tail) => (tail ? `🙇 ${a} извинился перед ${t} ${tail}` : `🙇 ${a} извинился перед ${t}`),
  прости: (a, t, tail) => (tail ? `🙇 ${a} попросил прощения у ${t} ${tail}` : `🙇 ${a} попросил прощения у ${t}`),
  извини: (a, t, tail) => (tail ? `🙇 ${a} извинился перед ${t} ${tail}` : `🙇 ${a} извинился перед ${t}`),
  разбудить: (a, t, tail) => (tail ? `⏰ ${a} разбудил ${t} ${tail}` : `⏰ ${a} разбудил ${t}`),
  проснись: (a, t, tail) => (tail ? `⏰ ${a} разбудил ${t} ${tail}` : `⏰ ${a} разбудил ${t}`),
  'спокойной ночи': (a, t, tail) =>
    tail ? `🌙 ${a} пожелал спокойной ночи ${t} ${tail}` : `🌙 ${a} пожелал спокойной ночи ${t}`,
  'пожелать спокойной ночи': (a, t, tail) =>
    tail ? `🌙 ${a} пожелал спокойной ночи ${t} ${tail}` : `🌙 ${a} пожелал спокойной ночи ${t}`,
};

const PREFIX_ONLY_ACTION_KEYS = new Set([
  'дать',
  'дай',
  'даю',
  'передать',
  'передай',
  'отдать',
  'отдай',
  'вручить',
  'вручи',
  'принести',
  'принеси',
  'купить',
  'купи',
  'налить',
  'налей',
  'насыпать',
  'насыпь',
  'показать',
  'покажи',
  'сделать',
  'сделай',
  'надеть',
  'надень',
  'кинуть',
  'бросить',
  'шепнуть',
  'прошептать',
]);

function sanitizeActionTail(rawTail: string): string | undefined {
  let clean = rawTail
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.,!?;:()\s]+|[.,!?;:\s]+$/g, '')
    .trim();
  clean = clean.replace(/^(?:тебя|тебе|вас|вам)(?:\s+|$)/i, '').trim();
  if (!clean) return undefined;
  const words = clean.split(' ');
  if (words.length > 6) return undefined;
  return clean.slice(0, 60);
}

function buildReplyActionText(actorNick: string, targetNick: string, text: string): string | null {
  const rawClean = text.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  const norm = rawClean
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[.,!?;:()\[\]"'«»~*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return null;

  const exactBuilder = REPLY_ACTION_TEMPLATES[norm];
  if (exactBuilder) {
    return exactBuilder(actorNick, targetNick);
  }

  // Match prefix trigger + arbitrary continuation (e.g., "поцеловать в щеку", "дать печеньку")
  const rawTokens = rawClean.split(' ');
  const normTokens = rawTokens.map((tok) =>
    tok
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/^[.,!?;:()\[\]"'«»~*]+|[.,!?;:()\[\]"'«»~*]+$/g, '')
  );

  if (rawTokens.length <= 8) {
    if (normTokens.length >= 3) {
      const trigramPrefix = `${normTokens[0]} ${normTokens[1]} ${normTokens[2]}`;
      const trigramBuilder = REPLY_ACTION_TEMPLATES[trigramPrefix];
      if (trigramBuilder) {
        const tail = sanitizeActionTail(rawTokens.slice(3).join(' '));
        return trigramBuilder(actorNick, targetNick, tail);
      }
    }
    if (normTokens.length >= 2) {
      const bigramPrefix = `${normTokens[0]} ${normTokens[1]}`;
      const bigramBuilder = REPLY_ACTION_TEMPLATES[bigramPrefix];
      if (bigramBuilder) {
        const tail = sanitizeActionTail(rawTokens.slice(2).join(' '));
        return bigramBuilder(actorNick, targetNick, tail);
      }
    }
    const singlePrefixBuilder = REPLY_ACTION_TEMPLATES[normTokens[0]];
    if (singlePrefixBuilder) {
      const tail = sanitizeActionTail(rawTokens.slice(1).join(' '));
      return singlePrefixBuilder(actorNick, targetNick, tail);
    }
  }

  const words = norm.split(' ');
  if (words.length <= 5) {
    for (let i = 0; i < words.length - 2; i++) {
      const trigram = `${words[i]} ${words[i + 1]} ${words[i + 2]}`;
      const trigramBuilder = !PREFIX_ONLY_ACTION_KEYS.has(trigram)
        ? REPLY_ACTION_TEMPLATES[trigram]
        : undefined;
      if (trigramBuilder) return trigramBuilder(actorNick, targetNick);
    }
    for (let i = 0; i < words.length - 1; i++) {
      const bigram = `${words[i]} ${words[i + 1]}`;
      const bigramBuilder = !PREFIX_ONLY_ACTION_KEYS.has(bigram)
        ? REPLY_ACTION_TEMPLATES[bigram]
        : undefined;
      if (bigramBuilder) return bigramBuilder(actorNick, targetNick);
    }
    for (const w of words) {
      const wordBuilder = !PREFIX_ONLY_ACTION_KEYS.has(w) ? REPLY_ACTION_TEMPLATES[w] : undefined;
      if (wordBuilder) return wordBuilder(actorNick, targetNick);
    }
  }

  return null;
}

// Configure multer storage
const storage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const roomId = req.params.roomId;
    if (!isValidRoomId(roomId)) {
      cb(new Error('Некорректный ID комнаты'), '');
      return;
    }
    const roomDir = getRoomStorageDir(roomId);
    cb(null, roomDir);
  },
  filename: (_req, file, cb) => {
    const fileId = uuidv4();
    const ext = path.extname(file.originalname).toLowerCase() || '.mp4';
    cb(null, `${fileId}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_PLAYLIST_FILE_BYTES, // 2 GB limit per file
  },
});

const chatMediaStorage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const roomId = req.params.roomId;
    if (!isValidRoomId(roomId)) {
      cb(new Error('Некорректный ID комнаты'), '');
      return;
    }
    const mediaDir = getRoomChatMediaDir(roomId);
    cb(null, mediaDir);
  },
  filename: (_req, file, cb) => {
    const mediaId = uuidv4();
    const ext = path.extname(file.originalname).toLowerCase() || '';
    cb(null, `${mediaId}${ext}`);
  },
});

const chatMediaUpload = multer({
  storage: chatMediaStorage,
  limits: {
    fileSize: MAX_CHAT_MEDIA_FILE_SIZE,
  },
  fileFilter: (_req, file, cb) => {
    const isAllowed =
      (file.mimetype.startsWith('image/') && file.mimetype !== 'image/svg+xml') ||
      file.mimetype.startsWith('video/') ||
      file.mimetype.startsWith('audio/');
    if (!isAllowed) {
      cb(new Error('Разрешены только изображения (PNG/JPG/GIF/WebP), видео и аудиофайлы'));
      return;
    }
    cb(null, true);
  },
});

const globalChatMediaStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    if (!fs.existsSync(GLOBAL_CHAT_MEDIA_DIR)) {
      fs.mkdirSync(GLOBAL_CHAT_MEDIA_DIR, { recursive: true });
    }
    cb(null, GLOBAL_CHAT_MEDIA_DIR);
  },
  filename: (_req, file, cb) => {
    const mediaId = uuidv4();
    const ext = path.extname(file.originalname).toLowerCase() || '';
    cb(null, `${mediaId}${ext}`);
  },
});

const globalChatMediaUpload = multer({
  storage: globalChatMediaStorage,
  limits: {
    fileSize: MAX_CHAT_MEDIA_FILE_SIZE,
  },
  fileFilter: (_req, file, cb) => {
    const isAllowed =
      (file.mimetype.startsWith('image/') && file.mimetype !== 'image/svg+xml') ||
      file.mimetype.startsWith('video/') ||
      file.mimetype.startsWith('audio/');
    if (!isAllowed) {
      cb(new Error('Разрешены только изображения (PNG/JPG/GIF/WebP), видео и аудиофайлы'));
      return;
    }
    cb(null, true);
  },
});

const MAX_RELAY_TOTAL_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB global relay FIFO pool
const RELAY_TTL_MS = 15 * 60 * 1000; // 15 min TTL

interface RelayFileEntry {
  id: string;
  roomKey: string;
  filename: string;
  originalName: string;
  mimeType: string;
  filePath: string;
  size: number;
  createdAt: number;
}

const relayFilesMap = new Map<string, RelayFileEntry>();
let relayTotalBytes = 0;

function removeRelayFileEntry(id: string) {
  const entry = relayFilesMap.get(id);
  if (!entry) return;
  relayFilesMap.delete(id);
  relayTotalBytes = Math.max(0, relayTotalBytes - entry.size);
  fsPromises.unlink(entry.filePath).catch(() => {});
}

function purgeRelayFilesForRoom(roomKey: string) {
  for (const [id, entry] of relayFilesMap.entries()) {
    if (entry.roomKey === roomKey) {
      removeRelayFileEntry(id);
    }
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [id, entry] of relayFilesMap.entries()) {
    if (now - entry.createdAt > RELAY_TTL_MS) {
      removeRelayFileEntry(id);
    }
  }
}, 60 * 1000);

const p2pRelayStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    if (!fs.existsSync(P2P_RELAY_DIR)) {
      fs.mkdirSync(P2P_RELAY_DIR, { recursive: true });
    }
    cb(null, P2P_RELAY_DIR);
  },
  filename: (_req, file, cb) => {
    const relayId = uuidv4();
    const ext = path.extname(file.originalname).toLowerCase().slice(0, 12) || '';
    cb(null, `${relayId}${ext}`);
  },
});

// No per-file size limit for server relay; streamed directly to disk via diskStorage
const p2pRelayUpload = multer({
  storage: p2pRelayStorage,
});

const app = express();
app.set('trust proxy', true);

const server = http.createServer(app);
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.requestTimeout = 0; // Allow large slow uploads/streams without Node 5-min timeout

const io = new SocketIOServer<ClientToServerEvents, ServerToClientEvents>(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
  transports: ['websocket', 'polling'],
  perMessageDeflate: false, // Save 0.1 vCPU from compressing small JSON sync packets
});

// Enable CORS for Android APK (Capacitor WebView) and external mirror origins
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, HEAD');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, Range, X-Requested-With, x-host-token, x-socket-id, x-file-id, x-file-name, x-file-size, x-chunk-offset, x-chunk-index, x-total-chunks'
  );
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Content-Range, Accept-Ranges, Content-Length, Content-Type'
  );
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

// O(1) Traffic Accounting Middleware (tracks HTTP IN/OUT per feature category without buffering or blocking streams)
function classifyHttpTrafficCategory(urlPath: string): TrafficCategoryStats {
  if (urlPath.startsWith('/api/rooms/') && urlPath.includes('/upload')) {
    return trafficCategories.videoUpload;
  }
  if (
    (urlPath.startsWith('/api/rooms/') && urlPath.includes('/stream/')) ||
    urlPath.startsWith('/api/youtube/stream') ||
    urlPath.startsWith('/api/youtube/hls/')
  ) {
    return trafficCategories.videoStream;
  }
  if (urlPath.startsWith('/api/global-chat/') || (urlPath.startsWith('/api/rooms/') && urlPath.includes('/chat/'))) {
    return trafficCategories.chatMedia;
  }
  if (urlPath.startsWith('/api/p2p-relay')) {
    return trafficCategories.p2pRelay;
  }
  return trafficCategories.apiAndStatic;
}

app.use((req, res, next) => {
  if (req.path.startsWith('/socket.io/')) {
    return next();
  }
  const cat = classifyHttpTrafficCategory(req.path);
  cat.requests += 1;

  const startBytesRead = req.socket?.bytesRead ?? 0;
  const declaredContentLen = Number(req.headers['content-length'] || '0');
  let inRecorded = false;
  const recordIncomingBytes = () => {
    if (inRecorded) return;
    inRecorded = true;
    const endBytesRead = req.socket?.bytesRead ?? startBytesRead;
    const sockDelta = Math.max(0, endBytesRead - startBytesRead);
    const estHeader = req.method === 'GET' || req.method === 'HEAD' ? 280 : 0;
    const measured = Math.max(sockDelta, Number.isFinite(declaredContentLen) ? declaredContentLen : 0, estHeader);
    cat.inBytes += measured;
  };

  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);

  const countChunk = (chunk: unknown, encoding?: unknown): number => {
    if (!chunk) return 0;
    if (typeof chunk === 'string') {
      return Buffer.byteLength(chunk, (typeof encoding === 'string' ? encoding : 'utf8') as BufferEncoding);
    }
    if (Buffer.isBuffer(chunk) || ArrayBuffer.isView(chunk)) {
      return (chunk as ArrayBufferView).byteLength;
    }
    return 0;
  };

  res.write = function (chunk: any, encoding?: any, cb?: any): boolean {
    cat.outBytes += countChunk(chunk, encoding);
    return origWrite(chunk, encoding, cb);
  } as typeof res.write;

  res.end = function (chunk?: any, encoding?: any, cb?: any): typeof res {
    cat.outBytes += countChunk(chunk, encoding);
    recordIncomingBytes();
    return origEnd(chunk, encoding, cb);
  } as typeof res.end;

  res.once('close', recordIncomingBytes);
  res.once('finish', recordIncomingBytes);
  next();
});

app.use(express.json());
registerYouTubeAuthAndBrowseRoutes(app);
registerYouTubeProxyRoutes(app);

// Track rooms per creator IP (FIFO limit: max 10 rooms per IP)
const ipToRooms = new Map<string, string[]>();

// In-memory upload sessions for concurrent chunked upload
interface ChunkUploadSession {
  fileId: string;
  roomId: string;
  totalChunks: number;
  totalSize: number;
  fileName: string;
  completedChunks: Set<number>;
  lastActivity: number;
  activeWriters: number;
  isFinalizing: boolean;
  initPromise?: Promise<void>;
}

const uploadSessions = new Map<string, ChunkUploadSession>();

// Immediate Room Purge (cleans storage, clears upload sessions, updates IP limits, and notifies sockets)
function purgeRoom(roomId: string, reason = 'Комната закрыта. Все файлы и данные удалены.') {
  const room = rooms.get(roomId);
  if (room && room.emptyTimeoutId) {
    clearTimeout(room.emptyTimeoutId);
    room.emptyTimeoutId = null;
  }

  io.to(roomId).emit('room:closed', { reason });

  // Remove room from ipToRooms registry
  for (const [ip, roomIds] of ipToRooms.entries()) {
    const nextList = roomIds.filter((id) => id !== roomId);
    if (nextList.length === 0) {
      ipToRooms.delete(ip);
    } else {
      ipToRooms.set(ip, nextList);
    }
  }

  // Clean up any in-flight upload sessions for this room
  for (const [fId, sess] of uploadSessions.entries()) {
    if (sess.roomId === roomId) {
      uploadSessions.delete(fId);
    }
  }

  // Asynchronously purge room directory on disk without blocking the event loop
  const baseResolved = path.resolve(STORAGE_BASE_DIR);
  const roomDir = path.resolve(baseResolved, path.basename(roomId));
  if (roomDir.startsWith(baseResolved + path.sep)) {
    fsPromises
      .rm(roomDir, { recursive: true, force: true })
      .then(() => {
        console.log(`[WatchParty] Хранилище очищено для комнаты ${roomId}`);
      })
      .catch((err) => {
        console.error(`Ошибка при удалении хранилища комнаты ${roomId}:`, err);
      });
  }

  chatMessageRegistry.delete(roomId);
  roomFloatingEmojis.delete(roomId);
  rooms.delete(roomId);
}

// Auto-cleanup truly abandoned uploads older than 5 minutes (never deletes while chunks are actively streaming)
setInterval(async () => {
  const now = Date.now();
  const ABANDONED_TIMEOUT_MS = 5 * 60 * 1000;

  for (const [fileId, session] of uploadSessions.entries()) {
    if (
      !session.isFinalizing &&
      session.activeWriters === 0 &&
      now - session.lastActivity > ABANDONED_TIMEOUT_MS
    ) {
      console.log(
        `[Auto-Cleanup] Удалена заброшенная загрузка ${fileId} ("${session.fileName}") в комнате ${session.roomId}`
      );
      uploadSessions.delete(fileId);

      if (isValidRoomId(session.roomId) && isValidFileId(fileId)) {
        const roomDir = getRoomStorageDir(session.roomId);
        const partPath = path.join(roomDir, `${fileId}.part`);
        try {
          await fsPromises.unlink(partPath).catch(() => {});
        } catch (err) {
          console.error(`[Auto-Cleanup] Ошибка удаления файлов для ${fileId}:`, err);
        }
      }
    }
  }
}, 15000);

// Auto-cleanup forgotten idle rooms (3 hours without activity and no active upload)
setInterval(() => {
  const now = Date.now();
  for (const [rId, room] of rooms.entries()) {
    if (room.activeUpload) continue;
    if (now - room.lastActivityAt > ROOM_IDLE_TTL_MS) {
      console.log(`[Idle-Cleanup] Закрытие неактивной комнаты ${rId}`);
      purgeRoom(rId, 'Комната закрыта из-за длительного бездействия.');
    }
  }
}, 5 * 60 * 1000);

// -----------------------------------------------------------------------------
// REST API Endpoints
// -----------------------------------------------------------------------------

// Create a new room with 10-room FIFO limit per IP
app.post('/api/rooms/create', (req, res) => {
  const clientIp =
    req.ip ||
    (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
    req.socket.remoteAddress ||
    'unknown';

  const userRooms = ipToRooms.get(clientIp) || [];

  // FIFO rotation: if user already has 10 rooms, close the oldest one
  while (userRooms.length >= 10) {
    const oldestRoomId = userRooms.shift();
    if (oldestRoomId) {
      console.log(`[Limit] IP ${clientIp} превысил лимит 10 комнат. Закрытие старой комнаты ${oldestRoomId}`);
      purgeRoom(oldestRoomId, 'Лимит комнат (10) для вашего IP исчерпан. Старая комната закрыта.');
    }
  }

  const { nickname } = req.body;
  const rawNick = (nickname || 'Хост').toString().trim().slice(0, 30);
  const roomId = generate4DigitCode((code) => rooms.has(code));
  const hostToken = uuidv4();

  const newRoom: ServerRoomState = {
    roomId,
    hostId: '',
    hostToken,
    creatorIp: clientIp,
    users: {},
    playlist: [],
    currentTrackIndex: 0,
    playbackState: {
      isPlaying: false,
      currentTime: 0,
      lastUpdatedServerTime: Date.now(),
      isSystemPausedForBuffering: false,
    },
    emptyTimeoutId: null,
    activeUpload: null,
    readyCheck: null,
    pinnedMessage: null,
    chatMediaFiles: [],
    chatMediaTotalBytes: 0,
    lastActivityAt: Date.now(),
    cinema3dRoom: null,
    cinema3dParticipants: {},
  };

  // Auto-purge if creator never connects via WebSocket within 5 minutes
  newRoom.emptyTimeoutId = setTimeout(() => {
    const current = rooms.get(roomId);
    if (current && Object.keys(current.users).length === 0) {
      console.log(`[TTL] Удалена неактивированная комната ${roomId}`);
      purgeRoom(roomId, 'Время ожидания входа в комнату истекло.');
    }
  }, NEVER_JOINED_ROOM_TTL_MS);

  rooms.set(roomId, newRoom);
  getRoomStorageDir(roomId);

  userRooms.push(roomId);
  ipToRooms.set(clientIp, userRooms);

  res.json({
    roomId,
    hostToken,
    nickname: rawNick,
  });
});

// Room details
app.get('/api/rooms/:roomId', (req, res) => {
  const { roomId } = req.params;
  if (!isValidRoomId(roomId)) {
    res.status(400).json({ error: 'Некорректный ID комнаты' });
    return;
  }
  const room = rooms.get(roomId);
  if (!room) {
    res.status(404).json({ error: 'Комната не найдена' });
    return;
  }

  res.json({
    roomId: room.roomId,
    userCount: Object.keys(room.users).length,
    playlistCount: room.playlist.length,
    currentTrackIndex: room.currentTrackIndex,
    isPlaying: room.playbackState.isPlaying,
  });
});

// Upload video files to a room
app.post('/api/rooms/:roomId/upload', (req, res, next) => {
  const { roomId } = req.params;
  if (!isValidRoomId(roomId)) {
    res.status(400).json({ error: 'Некорректный ID комнаты' });
    return;
  }
  const room = rooms.get(roomId);
  if (!room) {
    res.status(404).json({ error: 'Комната не найдена' });
    return;
  }
  const token = req.headers['x-host-token'] || req.query.token;
  const socketId = req.headers['x-socket-id'] || req.query.socketId;
  const isAuthorized =
    (typeof socketId === 'string' && Boolean(room.users[socketId])) ||
    (token && token === room.hostToken);
  if (!isAuthorized) {
    res.status(403).json({ error: 'Только участники комнаты могут загружать видео' });
    return;
  }
  next();
}, upload.array('videos', 10), async (req, res) => {
  const { roomId } = req.params;
  const room = rooms.get(roomId);

  if (!room) {
    res.status(404).json({ error: 'Комната не найдена' });
    return;
  }

  const files = (req.files as Express.Multer.File[]) || [];
  if (files.length === 0) {
    res.status(400).json({ error: 'Файлы не были переданы' });
    return;
  }

  const incomingBytes = files.reduce((sum, f) => sum + f.size, 0);
  if (getRoomPlaylistBytes(room) + incomingBytes > MAX_ROOM_PLAYLIST_BYTES) {
    await Promise.all(files.map((f) => fsPromises.unlink(f.path).catch(() => {})));
    res.status(413).json({ error: 'Превышен общий лимит плейлиста комнаты (2 ГБ)' });
    return;
  }

  room.lastActivityAt = Date.now();

  const newItems: PlaylistItem[] = [];

  for (const file of files) {
    const decodedName = decodeOriginalName(file.originalname);
    const ext = path.extname(decodedName).toLowerCase();
    const isSupported = ['.mp4', '.webm', '.ogg', '.mov'].includes(ext);

    const item: PlaylistItem = {
      id: path.basename(file.filename, ext),
      originalName: decodedName,
      filename: file.filename,
      size: file.size,
      mimeType: file.mimetype || (ext === '.webm' ? 'video/webm' : 'video/mp4'),
      url: `/api/rooms/${roomId}/stream/${file.filename}`,
    };

    newItems.push(item);
    room.playlist.push(item);
  }

  // Broadcast playlist update via socket.io
  io.to(roomId).emit('playlist:updated', {
    playlist: room.playlist,
    currentTrackIndex: room.currentTrackIndex,
  });

  io.to(roomId).emit('chat:message', {
    id: uuidv4(),
    userId: 'system',
    nickname: 'Система',
    text: `Загружено файлов в плейлист: ${files.length} шт.`,
    timestamp: Date.now(),
    type: 'system',
  });

  res.json({
    success: true,
    added: newItems,
    playlist: room.playlist,
  });
});

// Check upload status of a file for concurrent chunked upload
app.get('/api/rooms/:roomId/upload/status/:fileId', async (req, res) => {
  const { roomId, fileId } = req.params;
  if (!isValidRoomId(roomId) || !isValidFileId(fileId)) {
    res.status(400).json({ error: 'Некорректные параметры запроса' });
    return;
  }
  const room = rooms.get(roomId);
  if (!room) {
    res.status(404).json({ error: 'Комната не найдена' });
    return;
  }

  const roomDir = getRoomStorageDir(roomId);
  const partPath = path.join(roomDir, `${fileId}.part`);

  // Check active in-memory session
  const session = uploadSessions.get(fileId);
  if (session) {
    session.lastActivity = Date.now();
    try {
      await fsPromises.access(partPath);
      res.json({
        exists: true,
        completed: session.isFinalizing,
        completedChunks: Array.from(session.completedChunks),
        totalChunks: session.totalChunks,
      });
      return;
    } catch {}
  }

  // Check if already completed and in playlist
  const existingItem = room.playlist.find((item) => item.id === fileId);
  if (existingItem) {
    res.json({
      exists: true,
      completed: true,
      uploadedBytes: existingItem.size,
      item: existingItem,
    });
    return;
  }

  // Check if finalized file exists on disk
  try {
    const files = await fsPromises.readdir(roomDir);
    const matched = files.find((f) => f.startsWith(fileId) && !f.endsWith('.part') && !f.endsWith('.info'));
    if (matched) {
      const stat = await fsPromises.stat(path.join(roomDir, matched));
      res.json({
        exists: true,
        completed: true,
        uploadedBytes: stat.size,
      });
      return;
    }
  } catch {}

  res.json({
    exists: false,
    completed: false,
    completedChunks: [],
    totalChunks: 0,
  });
});

// Concurrent Chunked Upload with fully async Zero-Copy streaming disk I/O and race condition protection
app.post('/api/rooms/:roomId/upload/chunk', async (req, res) => {
  const { roomId } = req.params;
  if (!isValidRoomId(roomId)) {
    res.status(400).json({ error: 'Некорректный ID комнаты' });
    return;
  }
  const room = rooms.get(roomId);
  if (!room) {
    res.status(404).json({ error: 'Комната не найдена' });
    return;
  }

  const token = (req.headers['x-host-token'] as string) || (req.query.token as string);
  const socketId = (req.headers['x-socket-id'] as string) || (req.query.socketId as string);

  const isAuthorized =
    (socketId && Boolean(room.users[socketId])) ||
    (token && token === room.hostToken);

  if (!isAuthorized) {
    res.status(403).json({ error: 'Только участники комнаты могут загружать видео' });
    return;
  }

  const fileId = req.headers['x-file-id'] as string;
  if (!isValidFileId(fileId)) {
    res.status(400).json({ error: 'Некорректный x-file-id' });
    return;
  }

  const rawFileName = (req.headers['x-file-name'] as string) || 'video.mp4';
  let fileName = 'video.mp4';
  try {
    fileName = path.basename(decodeURIComponent(rawFileName)).slice(0, 180) || 'video.mp4';
  } catch {
    fileName = 'video.mp4';
  }
  const totalSize = Number(req.headers['x-file-size'] || '0');
  const chunkOffset = Number(req.headers['x-chunk-offset'] || '0');
  const chunkIndex = Number(req.headers['x-chunk-index'] || '0');
  const totalChunks = Number(req.headers['x-total-chunks'] || '1');

  if (
    !Number.isInteger(totalSize) ||
    totalSize <= 0 ||
    totalSize > MAX_PLAYLIST_FILE_BYTES ||
    !Number.isInteger(totalChunks) ||
    totalChunks < 1 ||
    totalChunks > 5000 ||
    !Number.isInteger(chunkIndex) ||
    chunkIndex < 0 ||
    chunkIndex >= totalChunks ||
    !Number.isInteger(chunkOffset) ||
    chunkOffset < 0 ||
    chunkOffset >= totalSize
  ) {
    res.status(400).json({ error: 'Некорректные параметры чанка' });
    return;
  }

  if (getRoomPlaylistBytes(room) + totalSize > MAX_ROOM_PLAYLIST_BYTES) {
    res.status(413).json({ error: 'Превышен общий лимит плейлиста комнаты (2 ГБ)' });
    return;
  }

  room.lastActivityAt = Date.now();

  const roomDir = getRoomStorageDir(roomId);
  const partPath = path.join(roomDir, `${fileId}.part`);

  // Get or initialize active session in memory (zero per-chunk .info disk writes for higher I/O speed)
  let session = uploadSessions.get(fileId);
  if (!session) {
    session = {
      fileId,
      roomId,
      totalChunks,
      totalSize,
      fileName,
      completedChunks: new Set<number>(),
      lastActivity: Date.now(),
      activeWriters: 0,
      isFinalizing: false,
    };
    uploadSessions.set(fileId, session);
  }

  // Ensure .part exists exactly once per upload session using atomic 'wx' create
  if (!session.initPromise) {
    session.initPromise = (async () => {
      try {
        await fsPromises.access(partPath);
      } catch {
        try {
          const handle = await fsPromises.open(partPath, 'wx');
          await handle.close();
        } catch {}
      }
    })();
  }
  await session.initPromise;

  // Keep alive: update last activity timestamp
  session.lastActivity = Date.now();

  // If session is already finalizing from other completed chunks, ignore further writes
  if (session.isFinalizing) {
    res.json({ success: true, completed: true, alreadyFinalized: true });
    return;
  }

  // 1 MB write batching via FileHandle cuts disk/gVisor syscalls by ~30-60x compared to req.pipe(createWriteStream)
  const WRITE_BATCH_BYTES = 1024 * 1024;
  let fileHandle: fsPromises.FileHandle | null = null;
  let writeOffset = chunkOffset;
  let pendingChunks: Buffer[] = [];
  let pendingBytes = 0;

  session.activeWriters += 1;
  try {
    fileHandle = await fsPromises.open(partPath, 'r+');

    for await (const rawChunk of req) {
      const buf = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
      if (buf.length === 0) continue;
      session.lastActivity = Date.now();
      pendingChunks.push(buf);
      pendingBytes += buf.length;

      if (pendingBytes >= WRITE_BATCH_BYTES) {
        const combined =
          pendingChunks.length === 1 ? pendingChunks[0] : Buffer.concat(pendingChunks, pendingBytes);
        pendingChunks = [];
        pendingBytes = 0;
        await fileHandle.write(combined, 0, combined.length, writeOffset);
        writeOffset += combined.length;
      }
    }

    if (pendingBytes > 0) {
      const tail =
        pendingChunks.length === 1 ? pendingChunks[0] : Buffer.concat(pendingChunks, pendingBytes);
      pendingChunks = [];
      pendingBytes = 0;
      await fileHandle.write(tail, 0, tail.length, writeOffset);
      writeOffset += tail.length;
    }

    await fileHandle.close();
    fileHandle = null;

    if (!session || !rooms.has(roomId) || !uploadSessions.has(fileId)) {
      await fsPromises.unlink(partPath).catch(() => {});
      if (!res.headersSent) {
        res.status(409).json({ error: 'Загрузка была отменена или комната закрыта' });
      }
      return;
    }

    session.completedChunks.add(chunkIndex);
    session.lastActivity = Date.now();
    room.lastActivityAt = Date.now();

    // Finalize ONLY when every single chunk has completed, strictly guarded against race conditions
    const isAllCompleted = session.completedChunks.size === totalChunks;

    if (isAllCompleted) {
      if (session.isFinalizing) {
        if (!res.headersSent) {
          res.json({ success: true, completed: true, alreadyFinalized: true, chunkIndex });
        }
        return;
      }
      session.isFinalizing = true;

      if (totalSize > 0) {
        await fsPromises.truncate(partPath, totalSize).catch(() => {});
      }

      const ext = path.extname(fileName).toLowerCase() || '.mp4';
      const finalFilename = `${fileId}${ext}`;
      const finalPath = path.join(roomDir, finalFilename);

      // Fully async atomic rename .part -> permanent file
      await fsPromises.rename(partPath, finalPath);

      uploadSessions.delete(fileId);

      const finalStat = await fsPromises.stat(finalPath);
      const item: PlaylistItem = {
        id: fileId,
        originalName: fileName,
        filename: finalFilename,
        size: finalStat.size,
        mimeType: ext === '.webm' ? 'video/webm' : ext === '.ogg' ? 'video/ogg' : 'video/mp4',
        url: `/api/rooms/${roomId}/stream/${finalFilename}`,
      };

      room.playlist.push(item);
      room.activeUpload = null;

      // Clear upload badge & broadcast playlist update
      io.to(roomId).emit('upload:progress', null);
      io.to(roomId).emit('playlist:updated', {
        playlist: room.playlist,
        currentTrackIndex: room.currentTrackIndex,
      });

      io.to(roomId).emit('chat:message', {
        id: uuidv4(),
        userId: 'system',
        nickname: 'Система',
        text: `Загружен видеофайл: "${fileName}" (${(item.size / (1024 * 1024)).toFixed(1)} МБ)`,
        timestamp: Date.now(),
        type: 'system',
      });

      if (!res.headersSent) {
        res.json({
          success: true,
          completed: true,
          uploadedBytes: item.size,
          chunkIndex,
          completedCount: session.completedChunks.size,
          totalChunks,
          item,
          playlist: room.playlist,
        });
      }
    } else {
      if (!res.headersSent) {
        res.json({
          success: true,
          completed: false,
          chunkIndex,
          completedCount: session.completedChunks.size,
          totalChunks,
        });
      }
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    const msg = (err as Error | undefined)?.message;
    if (code !== 'ECONNRESET' && msg !== 'aborted') {
      console.error('Chunk upload write error:', err);
    }
    if (!res.headersSent) {
      res.status(500).json({ error: 'Ошибка передачи или записи чанка' });
    }
  } finally {
    session.activeWriters = Math.max(0, session.activeWriters - 1);
    if (fileHandle) {
      await fileHandle.close().catch(() => {});
    }
  }
});

// Cancel in-flight chunked upload and immediately delete .part files asynchronously
app.post('/api/rooms/:roomId/upload/cancel/:fileId', async (req, res) => {
  const { roomId, fileId } = req.params;
  if (!isValidRoomId(roomId) || !isValidFileId(fileId)) {
    res.status(400).json({ error: 'Некорректные параметры запроса' });
    return;
  }
  const room = rooms.get(roomId);
  if (!room) {
    res.status(404).json({ error: 'Комната не найдена' });
    return;
  }

  const token = (req.headers['x-host-token'] as string) || (req.query.token as string);
  const socketId = (req.headers['x-socket-id'] as string) || (req.query.socketId as string);

  const isAuthorized =
    (socketId && Boolean(room.users[socketId])) ||
    (token && token === room.hostToken);

  if (!isAuthorized) {
    res.status(403).json({ error: 'Только участники комнаты могут отменять загрузку' });
    return;
  }

  uploadSessions.delete(fileId);
  if (room.activeUpload?.fileId === fileId) {
    room.activeUpload = null;
    io.to(roomId).emit('upload:progress', null);
  }

  const roomDir = getRoomStorageDir(roomId);
  const partPath = path.join(roomDir, `${fileId}.part`);

  try {
    await fsPromises.unlink(partPath).catch(() => {});
  } catch (err) {
    console.error('Error removing .part on cancel:', err);
  }

  res.json({ success: true, cancelled: true });
});

// Upload chat media (10 MB per file limit, 100 MB FIFO room quota)
app.post('/api/rooms/:roomId/chat/upload', (req, res) => {
  const { roomId } = req.params;
  if (!isValidRoomId(roomId)) {
    res.status(400).json({ error: 'Некорректный ID комнаты' });
    return;
  }
  const room = rooms.get(roomId);
  if (!room) {
    res.status(404).json({ error: 'Комната не найдена' });
    return;
  }

  const socketId = (req.headers['x-socket-id'] as string) || '';
  const user = room.users[socketId];
  if (!user) {
    res.status(403).json({ error: 'Только участники комнаты могут отправлять медиа в чат' });
    return;
  }
  room.lastActivityAt = Date.now();

  chatMediaUpload.single('media')(req, res, async (err) => {
    if (err) {
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'Файл превышает лимит 10 МБ' });
        return;
      }
      res.status(400).json({ error: err.message || 'Ошибка загрузки медиафайла' });
      return;
    }

    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Файл не был передан' });
      return;
    }

    if (file.size > MAX_CHAT_MEDIA_FILE_SIZE) {
      await fsPromises.unlink(file.path).catch(() => {});
      res.status(413).json({ error: 'Файл превышает лимит 10 МБ' });
      return;
    }

    // FIFO cleanup if total chat media in room exceeds 100 MB
    const deletedMediaIds: string[] = [];
    while (
      room.chatMediaTotalBytes + file.size > MAX_CHAT_MEDIA_ROOM_TOTAL &&
      room.chatMediaFiles.length > 0
    ) {
      const oldest = room.chatMediaFiles.shift();
      if (oldest) {
        room.chatMediaTotalBytes = Math.max(0, room.chatMediaTotalBytes - oldest.size);
        deletedMediaIds.push(oldest.id);
        await fsPromises.unlink(oldest.filePath).catch(() => {});
      }
    }

    const mediaId = path.basename(file.filename, path.extname(file.filename));
    room.chatMediaFiles.push({
      id: mediaId,
      filename: file.filename,
      filePath: file.path,
      size: file.size,
      createdAt: Date.now(),
    });
    room.chatMediaTotalBytes += file.size;

    if (deletedMediaIds.length > 0) {
      io.to(roomId).emit('chat:media_pruned', { deletedMediaIds });
    }

    let mediaKind: 'image' | 'video' | 'audio' = 'image';
    if (file.mimetype.startsWith('video/')) mediaKind = 'video';
    else if (file.mimetype.startsWith('audio/')) mediaKind = 'audio';

    const captionText = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 500) : '';
    let parsedReplyTo: ChatReplyRef | undefined;
    if (typeof req.body?.replyTo === 'string' && req.body.replyTo.trim()) {
      try {
        parsedReplyTo = sanitizeReplyTo(JSON.parse(req.body.replyTo));
      } catch {}
    }

    const messageId = uuidv4();
    const message: ChatMessage = {
      id: messageId,
      userId: socketId,
      nickname: user.nickname,
      prefix: user.prefix,
      text: captionText,
      timestamp: Date.now(),
      type: 'message',
      media: {
        id: mediaId,
        url: `/api/rooms/${roomId}/chat/media/${file.filename}`,
        filename: file.filename,
        originalName: decodeOriginalName(file.originalname),
        mimeType: file.mimetype,
        size: file.size,
        mediaKind,
      },
      replyTo: parsedReplyTo,
    };

    registerChatMessage(roomId, messageId, socketId, mediaId);
    const senderSocket = io.sockets.sockets.get(socketId);
    if (senderSocket) {
      senderSocket.to(roomId).emit('chat:message', message);
    } else {
      io.to(roomId).emit('chat:message', message);
    }

    if (parsedReplyTo && captionText) {
      const targetNick = room.users[parsedReplyTo.userId]?.nickname || parsedReplyTo.nickname;
      const actionText = buildReplyActionText(user.nickname, targetNick, captionText);
      if (actionText) {
        io.to(roomId).emit('chat:message', {
          id: uuidv4(),
          userId: 'system',
          nickname: 'Реакция',
          text: actionText,
          timestamp: Date.now(),
          type: 'action',
        });
      }
    }

    res.json({
      success: true,
      message,
      roomMediaUsageBytes: room.chatMediaTotalBytes,
    });
  });
});

// Serve chat media with HTTP 206 support
app.get('/api/rooms/:roomId/chat/media/:filename', async (req, res) => {
  const { roomId, filename } = req.params;
  if (!isValidRoomId(roomId)) {
    res.status(400).send('Invalid room ID');
    return;
  }
  const safeFilename = path.basename(filename);
  const mediaDir = path.resolve(STORAGE_BASE_DIR, path.basename(roomId), 'chat_media');
  const filePath = path.resolve(mediaDir, safeFilename);

  if (!filePath.startsWith(mediaDir + path.sep)) {
    res.status(403).send('Forbidden');
    return;
  }

  let stat: fs.Stats;
  try {
    stat = await fsPromises.stat(filePath);
  } catch {
    res.status(404).send('Медиафайл удалён или не найден');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const mimeMap: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.ogg': 'audio/ogg',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.m4a': 'audio/mp4',
  };
  const mimeType = mimeMap[ext] || 'application/octet-stream';
  const fileSize = stat.size;
  const range = req.headers.range;

  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const rawEnd = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    const end = Math.min(isNaN(rawEnd) ? fileSize - 1 : rawEnd, fileSize - 1);

    if (isNaN(start) || start >= fileSize || end < start) {
      res.status(416).set('Content-Range', `bytes */${fileSize}`).send('Requested range not satisfiable');
      return;
    }

    const chunksize = end - start + 1;
    const fileStream = fs.createReadStream(filePath, {
      start,
      end,
      highWaterMark: 256 * 1024,
    });

    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunksize,
      'Content-Type': mimeType,
      'Cache-Control': 'public, max-age=86400, immutable, no-transform',
    });

    req.on('close', () => fileStream.destroy());
    fileStream.pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': fileSize,
      'Content-Type': mimeType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=86400, immutable, no-transform',
    });
    const fileStream = fs.createReadStream(filePath, { highWaterMark: 256 * 1024 });
    req.on('close', () => fileStream.destroy());
    fileStream.pipe(res);
  }
});

// Stream video via HTTP 206 Partial Content (async non-blocking stat + 256KB buffer)
app.get('/api/rooms/:roomId/stream/:fileId', async (req, res) => {
  const { roomId, fileId } = req.params;
  if (!isValidRoomId(roomId)) {
    res.status(400).send('Invalid room ID');
    return;
  }
  const roomDir = path.resolve(STORAGE_BASE_DIR, path.basename(roomId));
  let filePath = path.resolve(roomDir, path.basename(fileId));

  if (!filePath.startsWith(roomDir + path.sep)) {
    res.status(403).send('Forbidden');
    return;
  }

  let stat: fs.Stats | null = null;
  try {
    stat = await fsPromises.stat(filePath);
  } catch {
    try {
      const files = await fsPromises.readdir(roomDir);
      const matched = files.find((f) => f.startsWith(path.basename(fileId)));
      if (matched) {
        filePath = path.resolve(roomDir, matched);
        stat = await fsPromises.stat(filePath);
      }
    } catch {}
  }

  if (!stat) {
    res.status(404).send('Видео файл не найден');
    return;
  }

  const fileSize = stat.size;
  const ext = path.extname(filePath).toLowerCase();

  let mimeType = 'video/mp4';
  if (ext === '.webm') mimeType = 'video/webm';
  else if (ext === '.ogg') mimeType = 'video/ogg';
  else if (ext === '.mov') mimeType = 'video/quicktime';

  const range = req.headers.range;

  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const rawEnd = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    const end = Math.min(isNaN(rawEnd) ? fileSize - 1 : rawEnd, fileSize - 1);

    if (isNaN(start) || start >= fileSize || end < start) {
      res.status(416).set('Content-Range', `bytes */${fileSize}`).send('Requested range not satisfiable');
      return;
    }

    const chunksize = end - start + 1;
    const fileStream = fs.createReadStream(filePath, {
      start,
      end,
      highWaterMark: 512 * 1024, // 512 KB buffer cuts fs.read syscalls in half on 0.1 vCPU
    });

    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunksize,
      'Content-Type': mimeType,
      'Cache-Control': 'public, max-age=86400, no-transform',
      'X-Content-Type-Options': 'nosniff',
    });

    // Immediate resource cleanup hook: abort / seek / tab close
    activeStreamCount += 1;
    let streamClosed = false;
    const finishStream = () => {
      if (streamClosed) return;
      streamClosed = true;
      activeStreamCount = Math.max(0, activeStreamCount - 1);
    };
    req.on('close', () => {
      fileStream.destroy();
      finishStream();
    });
    fileStream.once('end', finishStream);
    fileStream.once('close', finishStream);
    fileStream.once('error', finishStream);

    fileStream.pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': fileSize,
      'Content-Type': mimeType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=86400, no-transform',
    });

    const fileStream = fs.createReadStream(filePath, { highWaterMark: 512 * 1024 });
    activeStreamCount += 1;
    let streamClosed = false;
    const finishStream = () => {
      if (streamClosed) return;
      streamClosed = true;
      activeStreamCount = Math.max(0, activeStreamCount - 1);
    };
    req.on('close', () => {
      fileStream.destroy();
      finishStream();
    });
    fileStream.once('end', finishStream);
    fileStream.once('close', finishStream);
    fileStream.once('error', finishStream);
    fileStream.pipe(res);
  }
});

// -----------------------------------------------------------------------------
// Scoped App Chat & P2P Share Rooms (4-digit code for Host, auto LAN without code)
// -----------------------------------------------------------------------------
const APP_LOBBY_ROOM = '__app_lobby__';
const MAX_GLOBAL_CHAT_MESSAGES = 100;
const MAX_GLOBAL_CHAT_MEDIA_BYTES = 50 * 1024 * 1024;
const CHAT_ROOM_EMPTY_TTL_MS = 5 * 60 * 1000;

interface ServerChatRoom {
  roomKey: string;
  code: string | null;
  isLan: boolean;
  messages: ChatMessage[];
  mediaFiles: ChatMediaEntry[];
  mediaTotalBytes: number;
  members: Set<string>;
  emptyTimer: NodeJS.Timeout | null;
}

interface ServerP2PRoom {
  roomKey: string;
  code: string | null;
  isLan: boolean;
  members: Set<string>;
}

interface ServerYouTubeRoom {
  code: string;
  members: Set<string>;
  playlist: YouTubeTrack[];
  currentTrackIndex: number;
  playbackState: YouTubePlaybackState;
  messages: ChatMessage[];
  emptyTimer: NodeJS.Timeout | null;
  adWaitMembers: Map<string, string>; // socketId -> nickname
  adWaitTimers: Map<string, NodeJS.Timeout>;
  resumeAfterAd: boolean;
}

const SAFE_YT_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const SAFE_RUTUBE_ID_RE = /^[a-fA-F0-9]{32}$/;
const AD_WAIT_SAFETY_TTL_MS = 90_000;
const MAX_YT_PLAYLIST = 50;
const MAX_YT_MESSAGES = 100;
const YT_ROOM_EMPTY_TTL_MS = 5 * 60 * 1000;

const onlineAppUsers = new Map<string, AppUserPresence>();
const chatRooms = new Map<string, ServerChatRoom>();
const socketChatRoom = new Map<string, string>(); // socketId -> chatRoomKey
const p2pRooms = new Map<string, ServerP2PRoom>();
const socketP2PRoom = new Map<string, string>(); // socketId -> p2pRoomKey
const ytRooms = new Map<string, ServerYouTubeRoom>();
const socketYtRoom = new Map<string, string>(); // socketId -> ytCode

function getOrCreateChatRoom(roomKey: string, code: string | null, isLan: boolean): ServerChatRoom {
  let room = chatRooms.get(roomKey);
  if (!room) {
    room = {
      roomKey,
      code,
      isLan,
      messages: [],
      mediaFiles: [],
      mediaTotalBytes: 0,
      members: new Set<string>(),
      emptyTimer: null,
    };
    chatRooms.set(roomKey, room);
  }
  return room;
}

function purgeChatRoom(roomKey: string) {
  const room = chatRooms.get(roomKey);
  if (!room) return;
  if (room.emptyTimer) {
    clearTimeout(room.emptyTimer);
    room.emptyTimer = null;
  }
  for (const entry of room.mediaFiles) {
    fsPromises.unlink(entry.filePath).catch(() => {});
  }
  room.mediaFiles = [];
  room.messages = [];
  chatRooms.delete(roomKey);
}

function getAdWaitUsers(room: ServerYouTubeRoom): AdWaitUser[] {
  const list: AdWaitUser[] = [];
  for (const [userId, nickname] of room.adWaitMembers.entries()) {
    list.push({ userId, nickname });
  }
  return list;
}

function broadcastYtAdWait(room: ServerYouTubeRoom) {
  io.to(`yt:${room.code}`).emit('yt_room:ad_wait_updated', {
    waitingUsers: getAdWaitUsers(room),
  });
}

function clearAllYtAdWaits(room: ServerYouTubeRoom, shouldBroadcast = true) {
  const hadWaiters = room.adWaitMembers.size > 0;
  for (const timer of room.adWaitTimers.values()) {
    clearTimeout(timer);
  }
  room.adWaitTimers.clear();
  room.adWaitMembers.clear();
  room.resumeAfterAd = false;
  if (hadWaiters && shouldBroadcast) {
    broadcastYtAdWait(room);
  }
}

function removeYtAdWaitMember(
  room: ServerYouTubeRoom,
  socketId: string,
  options?: { allowResume?: boolean; overrideTime?: number }
) {
  const timer = room.adWaitTimers.get(socketId);
  if (timer) {
    clearTimeout(timer);
    room.adWaitTimers.delete(socketId);
  }
  const removed = room.adWaitMembers.delete(socketId);
  if (!removed) return;

  broadcastYtAdWait(room);

  if (options?.allowResume && room.adWaitMembers.size === 0 && room.resumeAfterAd) {
    room.resumeAfterAd = false;
    const now = Date.now();
    const safeTime =
      typeof options.overrideTime === 'number' &&
      Number.isFinite(options.overrideTime) &&
      options.overrideTime >= 0 &&
      options.overrideTime < 864000
        ? options.overrideTime
        : room.playbackState.currentTime;
    room.playbackState = {
      isPlaying: true,
      currentTime: safeTime,
      lastUpdatedServerTime: now,
    };
    io.to(`yt:${room.code}`).emit('yt_room:sync_play', {
      currentTime: safeTime,
      serverTimestamp: now,
    });
  }
}

function purgeYtRoom(code: string) {
  const room = ytRooms.get(code);
  if (!room) return;
  if (room.emptyTimer) {
    clearTimeout(room.emptyTimer);
    room.emptyTimer = null;
  }
  clearAllYtAdWaits(room, false);
  room.playlist = [];
  room.messages = [];
  ytRooms.delete(code);
}

function getMembersPresence(memberIds: Set<string>): AppUserPresence[] {
  const list: AppUserPresence[] = [];
  for (const id of memberIds) {
    const u = onlineAppUsers.get(id);
    if (u) list.push(u);
  }
  return list;
}

function getYouTubePublicState(room: ServerYouTubeRoom): YouTubeRoomState {
  return {
    code: room.code,
    users: getMembersPresence(room.members),
    playlist: room.playlist,
    currentTrackIndex: room.currentTrackIndex,
    playbackState: room.playbackState,
    messages: room.messages,
    adWaitUsers: getAdWaitUsers(room),
  };
}

function broadcastChatRoomUsers(roomKey: string) {
  const room = chatRooms.get(roomKey);
  if (!room) return;
  io.to(`chat:${roomKey}`).emit('chat_room:users_updated', {
    users: getMembersPresence(room.members),
  });
}

function broadcastP2PRoomUsers(roomKey: string) {
  const room = p2pRooms.get(roomKey);
  if (!room) return;
  io.to(`p2p:${roomKey}`).emit('p2p_room:users_updated', {
    users: getMembersPresence(room.members),
  });
}

function broadcastYtRoomUsers(code: string) {
  const room = ytRooms.get(code);
  if (!room) return;
  io.to(`yt:${code}`).emit('yt_room:users_updated', {
    users: getMembersPresence(room.members),
  });
}

function pruneChatRoomMediaByIds(room: ServerChatRoom, mediaIds: string[]) {
  if (mediaIds.length === 0) return;
  const idSet = new Set(mediaIds);
  for (let i = room.mediaFiles.length - 1; i >= 0; i--) {
    const entry = room.mediaFiles[i];
    if (idSet.has(entry.id)) {
      room.mediaFiles.splice(i, 1);
      room.mediaTotalBytes = Math.max(0, room.mediaTotalBytes - entry.size);
      fsPromises.unlink(entry.filePath).catch(() => {});
    }
  }
  for (const m of room.messages) {
    if (m.media && idSet.has(m.media.id)) {
      m.media = { ...m.media, expired: true };
    }
  }
  io.to(`chat:${room.roomKey}`).emit('global_chat:media_pruned', { deletedMediaIds: mediaIds });
}

function pushChatRoomMessage(room: ServerChatRoom, msg: ChatMessage) {
  room.messages.push(msg);
  const evictedMediaIds: string[] = [];
  while (room.messages.length > MAX_GLOBAL_CHAT_MESSAGES) {
    const oldest = room.messages.shift();
    if (oldest?.media?.id) {
      evictedMediaIds.push(oldest.media.id);
    }
  }
  if (evictedMediaIds.length > 0) {
    pruneChatRoomMediaByIds(room, evictedMediaIds);
  }
}

function broadcastAppUsers() {
  io.to(APP_LOBBY_ROOM).emit('app:users_updated', {
    users: Array.from(onlineAppUsers.values()),
  });
}

app.post('/api/global-chat/upload', (req, res) => {
  const socketId = (req.headers['x-socket-id'] as string) || '';
  const appUser = onlineAppUsers.get(socketId);
  if (!appUser) {
    res.status(403).json({ error: 'Сначала подключитесь к приложению с никнеймом' });
    return;
  }
  const chatRoomKey = socketChatRoom.get(socketId);
  const chatRoom = chatRoomKey ? chatRooms.get(chatRoomKey) : undefined;
  if (!chatRoom) {
    res.status(403).json({ error: 'Сначала войдите в чат (по 4-значному коду или локальной сети)' });
    return;
  }

  globalChatMediaUpload.single('media')(req, res, async (err) => {
    if (err) {
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'Файл превышает лимит 10 МБ' });
        return;
      }
      res.status(400).json({ error: err.message || 'Ошибка загрузки медиафайла' });
      return;
    }

    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Файл не был передан' });
      return;
    }

    if (file.size > MAX_CHAT_MEDIA_FILE_SIZE) {
      await fsPromises.unlink(file.path).catch(() => {});
      res.status(413).json({ error: 'Файл превышает лимит 10 МБ' });
      return;
    }

    const deletedMediaIds: string[] = [];
    while (
      chatRoom.mediaTotalBytes + file.size > MAX_GLOBAL_CHAT_MEDIA_BYTES &&
      chatRoom.mediaFiles.length > 0
    ) {
      const oldest = chatRoom.mediaFiles.shift();
      if (oldest) {
        chatRoom.mediaTotalBytes = Math.max(0, chatRoom.mediaTotalBytes - oldest.size);
        deletedMediaIds.push(oldest.id);
        await fsPromises.unlink(oldest.filePath).catch(() => {});
      }
    }

    const mediaId = path.basename(file.filename, path.extname(file.filename));
    chatRoom.mediaFiles.push({
      id: mediaId,
      filename: file.filename,
      filePath: file.path,
      size: file.size,
      createdAt: Date.now(),
    });
    chatRoom.mediaTotalBytes += file.size;

    if (deletedMediaIds.length > 0) {
      const deletedSet = new Set(deletedMediaIds);
      for (const m of chatRoom.messages) {
        if (m.media && deletedSet.has(m.media.id)) {
          m.media = { ...m.media, expired: true };
        }
      }
      io.to(`chat:${chatRoom.roomKey}`).emit('global_chat:media_pruned', { deletedMediaIds });
    }

    let mediaKind: 'image' | 'video' | 'audio' = 'image';
    if (file.mimetype.startsWith('video/')) mediaKind = 'video';
    else if (file.mimetype.startsWith('audio/')) mediaKind = 'audio';

    const captionText = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 500) : '';
    let parsedReplyTo: ChatReplyRef | undefined;
    if (typeof req.body?.replyTo === 'string' && req.body.replyTo.trim()) {
      try {
        parsedReplyTo = sanitizeReplyTo(JSON.parse(req.body.replyTo));
      } catch {}
    }

    const message: ChatMessage = {
      id: uuidv4(),
      userId: socketId,
      nickname: appUser.nickname,
      text: captionText,
      timestamp: Date.now(),
      type: 'message',
      media: {
        id: mediaId,
        url: `/api/global-chat/media/${file.filename}`,
        filename: file.filename,
        originalName: decodeOriginalName(file.originalname),
        mimeType: file.mimetype,
        size: file.size,
        mediaKind,
      },
      replyTo: parsedReplyTo,
    };

    pushChatRoomMessage(chatRoom, message);
    const senderSocket = io.sockets.sockets.get(socketId);
    if (senderSocket) {
      senderSocket.to(`chat:${chatRoom.roomKey}`).emit('global_chat:message', message);
    } else {
      io.to(`chat:${chatRoom.roomKey}`).emit('global_chat:message', message);
    }

    res.json({
      success: true,
      message,
    });
  });
});

app.get('/api/global-chat/media/:filename', async (req, res) => {
  const safeFilename = path.basename(req.params.filename);
  const mediaDir = path.resolve(GLOBAL_CHAT_MEDIA_DIR);
  const filePath = path.resolve(mediaDir, safeFilename);

  if (!filePath.startsWith(mediaDir + path.sep)) {
    res.status(403).send('Forbidden');
    return;
  }

  let stat: fs.Stats;
  try {
    stat = await fsPromises.stat(filePath);
  } catch {
    res.status(404).send('Медиафайл удалён или не найден');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const mimeMap: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.ogg': 'audio/ogg',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.m4a': 'audio/mp4',
  };
  const mimeType = mimeMap[ext] || 'application/octet-stream';
  const fileSize = stat.size;
  const range = req.headers.range;

  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const rawEnd = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    const end = Math.min(isNaN(rawEnd) ? fileSize - 1 : rawEnd, fileSize - 1);

    if (isNaN(start) || start >= fileSize || end < start) {
      res.status(416).set('Content-Range', `bytes */${fileSize}`).send('Requested range not satisfiable');
      return;
    }

    const chunksize = end - start + 1;
    const fileStream = fs.createReadStream(filePath, {
      start,
      end,
      highWaterMark: 256 * 1024,
    });

    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunksize,
      'Content-Type': mimeType,
      'Cache-Control': 'public, max-age=86400, immutable, no-transform',
    });

    req.on('close', () => fileStream.destroy());
    fileStream.pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': fileSize,
      'Content-Type': mimeType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=86400, immutable, no-transform',
    });
    const fileStream = fs.createReadStream(filePath, { highWaterMark: 256 * 1024 });
    req.on('close', () => fileStream.destroy());
    fileStream.pipe(res);
  }
});

// -----------------------------------------------------------------------------
// Reliable Server Relay Fallback for Media Exchange (used when P2P checkbox is off)
// -----------------------------------------------------------------------------
app.post('/api/p2p-relay/upload', (req, res) => {
  const socketId = (req.headers['x-socket-id'] as string) || '';
  const appUser = onlineAppUsers.get(socketId);
  if (!appUser) {
    res.status(403).json({ error: 'Сначала подключитесь к приложению с никнеймом' });
    return;
  }
  const p2pRoomKey = socketP2PRoom.get(socketId);
  const p2pRoom = p2pRoomKey ? p2pRooms.get(p2pRoomKey) : undefined;
  if (!p2pRoom) {
    res.status(403).json({ error: 'Сначала войдите в комнату обмена (по коду или локальной сети)' });
    return;
  }

  p2pRelayUpload.single('file')(req, res, async (err) => {
    if (err) {
      res.status(400).json({ error: err.message || 'Ошибка загрузки файла' });
      return;
    }

    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Файл не передан' });
      return;
    }

    let targetIds: string[] = [];
    try {
      const rawTargets = typeof req.body?.targetUserIds === 'string' ? JSON.parse(req.body.targetUserIds) : [];
      if (Array.isArray(rawTargets)) {
        targetIds = rawTargets
          .filter((id): id is string => typeof id === 'string' && id !== socketId && p2pRoom.members.has(id));
      }
    } catch {}

    if (targetIds.length === 0) {
      await fsPromises.unlink(file.path).catch(() => {});
      res.status(400).json({ error: 'Не выбраны активные получатели в комнате' });
      return;
    }

    // FIFO cleanup if relay storage exceeds 150 MB
    while (relayTotalBytes + file.size > MAX_RELAY_TOTAL_BYTES && relayFilesMap.size > 0) {
      const oldestKey = relayFilesMap.keys().next().value;
      if (oldestKey) removeRelayFileEntry(oldestKey);
    }

    const relayId = path.basename(file.filename, path.extname(file.filename));
    const originalName = decodeOriginalName(file.originalname) || 'file';
    const mimeType = file.mimetype || 'application/octet-stream';

    relayFilesMap.set(relayId, {
      id: relayId,
      roomKey: p2pRoom.roomKey,
      filename: file.filename,
      originalName,
      mimeType,
      filePath: file.path,
      size: file.size,
      createdAt: Date.now(),
    });
    relayTotalBytes += file.size;

    const transferId =
      typeof req.body?.transferId === 'string' && req.body.transferId.trim()
        ? req.body.transferId.trim().slice(0, 64)
        : `relay_${relayId}`;
    const relayUrl = `/api/p2p-relay/${relayId}`;

    for (const targetId of targetIds) {
      io.to(targetId).emit('p2p_relay:incoming', {
        transferId,
        fromUserId: socketId,
        fromNickname: appUser.nickname,
        fileName: originalName,
        size: file.size,
        mimeType,
        relayUrl,
      });
    }

    res.json({
      success: true,
      relayId,
      relayUrl,
      deliveredCount: targetIds.length,
    });
  });
});

app.get('/api/p2p-relay/:relayId', async (req, res) => {
  const { relayId } = req.params;
  if (!isValidFileId(relayId)) {
    res.status(400).send('Invalid file ID');
    return;
  }
  const entry = relayFilesMap.get(relayId);
  if (!entry) {
    res.status(404).send('Файл удалён или срок хранения истёк');
    return;
  }

  let stat: fs.Stats;
  try {
    stat = await fsPromises.stat(entry.filePath);
  } catch {
    removeRelayFileEntry(relayId);
    res.status(404).send('Файл не найден');
    return;
  }

  const fileSize = stat.size;
  const range = req.headers.range;
  const safeDownloadName = encodeURIComponent(entry.originalName);

  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const rawEnd = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    const end = Math.min(isNaN(rawEnd) ? fileSize - 1 : rawEnd, fileSize - 1);
    if (isNaN(start) || start >= fileSize || end < start) {
      res.status(416).set('Content-Range', `bytes */${fileSize}`).send('Requested range not satisfiable');
      return;
    }
    const chunksize = end - start + 1;
    const fileStream = fs.createReadStream(entry.filePath, { start, end, highWaterMark: 256 * 1024 });
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunksize,
      'Content-Type': entry.mimeType,
      'Content-Disposition': `inline; filename*=UTF-8''${safeDownloadName}`,
      'Cache-Control': 'private, max-age=900, no-transform',
    });
    req.on('close', () => fileStream.destroy());
    fileStream.pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': fileSize,
      'Content-Type': entry.mimeType,
      'Accept-Ranges': 'bytes',
      'Content-Disposition': `inline; filename*=UTF-8''${safeDownloadName}`,
      'Cache-Control': 'private, max-age=900, no-transform',
    });
    const fileStream = fs.createReadStream(entry.filePath, { highWaterMark: 256 * 1024 });
    req.on('close', () => fileStream.destroy());
    fileStream.pipe(res);
  }
});

// -----------------------------------------------------------------------------
// Dynamic Stickers API & Runtime File Serving
// -----------------------------------------------------------------------------
app.get('/api/stickers', (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  const packs = getDynamicStickerCatalog(true);
  res.json({ packs, updatedAt: lastStickerScanAt });
});

app.get('/stickers/:packId/:filename', async (req, res) => {
  const { packId, filename } = req.params;
  if (!SAFE_STICKER_PACK_RE.test(packId) || !SAFE_STICKER_FILE_RE.test(filename)) {
    res.status(400).send('Invalid sticker path');
    return;
  }

  // Prefer runtime storage/stickers, then public/stickers, then dist/stickers
  const roots = [STORAGE_STICKERS_DIR, PUBLIC_STICKERS_DIR, DIST_STICKERS_DIR];
  for (const root of roots) {
    const resolvedRoot = path.resolve(root);
    const resolvedFile = path.resolve(resolvedRoot, packId, filename);
    if (!resolvedFile.startsWith(resolvedRoot + path.sep)) {
      continue;
    }
    try {
      const stat = await fsPromises.stat(resolvedFile);
      if (!stat.isFile()) continue;
      res.setHeader('Content-Type', getStickerMimeType(resolvedFile));
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      const stream = fs.createReadStream(resolvedFile);
      req.on('close', () => stream.destroy());
      stream.pipe(res);
      return;
    } catch {}
  }

  res.status(404).send('Sticker not found');
});

// -----------------------------------------------------------------------------
// Rutube Video Metadata Proxy (strict 32-hex ID validation, no SSRF)
// -----------------------------------------------------------------------------
app.get('/api/rutube/meta/:videoId', async (req, res) => {
  const rawId = typeof req.params.videoId === 'string' ? req.params.videoId.trim() : '';
  if (!SAFE_RUTUBE_ID_RE.test(rawId)) {
    res.status(400).json({ error: 'Invalid Rutube video ID' });
    return;
  }
  const cleanId = rawId.toLowerCase();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 4000);
  try {
    const upstream = await fetch(`https://rutube.ru/api/play/options/${cleanId}/?format=json`, {
      signal: ac.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (compatible; SyncWatch/1.0)',
      },
    });
    if (!upstream.ok) {
      res.status(upstream.status === 404 ? 404 : 502).json({ error: 'Rutube metadata unavailable' });
      return;
    }
    const data = (await upstream.json()) as Record<string, unknown>;
    const rawTitle = typeof data?.title === 'string' ? data.title.replace(/[\r\n]+/g, ' ').trim() : '';
    const title = rawTitle ? rawTitle.slice(0, 140) : `Rutube (${cleanId.slice(0, 8)})`;
    let author: string | undefined;
    if (data?.author && typeof data.author === 'object') {
      const aName = (data.author as Record<string, unknown>).name;
      if (typeof aName === 'string' && aName.trim()) {
        author = aName.replace(/[\r\n]+/g, ' ').trim().slice(0, 80);
      }
    }
    const rawThumb = typeof data?.thumbnail_url === 'string' ? data.thumbnail_url.trim() : '';
    const thumbnailUrl = rawThumb && /^https:\/\//i.test(rawThumb) ? rawThumb.slice(0, 300) : undefined;
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({ title, author, thumbnailUrl });
  } catch {
    res.status(502).json({ error: 'Failed to fetch Rutube metadata' });
  } finally {
    clearTimeout(timer);
  }
});

const rutubeSearchCache = new Map<
  string,
  { expiresAt: number; items: Array<Record<string, unknown>> }
>();

function formatDurationSeconds(raw: unknown): string | undefined {
  const sec = typeof raw === 'number' ? Math.floor(raw) : Number(raw);
  if (!Number.isFinite(sec) || sec <= 0) return undefined;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatCompactViews(raw: unknown): string | undefined {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')} млн`;
  if (n >= 1_000) return `${Math.round(n / 1_000)} тыс.`;
  return `${Math.floor(n)}`;
}

app.get('/api/rutube/search', async (req, res) => {
  const rawQuery = typeof req.query.q === 'string' ? req.query.q : '';
  const cleanQuery = rawQuery.replace(/[\r\n]+/g, ' ').trim().slice(0, 120);
  const effectiveQuery = cleanQuery || 'популярное';
  const cacheKey = effectiveQuery.toLowerCase();

  const cached = rutubeSearchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ items: cached.items });
    return;
  }

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 5000);
  try {
    const upstreamUrl = `https://rutube.ru/api/search/video/?query=${encodeURIComponent(
      effectiveQuery
    )}&format=json&page=1`;
    const upstream = await fetch(upstreamUrl, {
      signal: ac.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (compatible; SyncWatch/1.0)',
      },
    });
    if (!upstream.ok) {
      res.status(502).json({ error: 'Поиск Rutube временно недоступен' });
      return;
    }

    const data = (await upstream.json()) as { results?: unknown[] };
    const rawResults = Array.isArray(data?.results) ? data.results : [];
    const items: Array<Record<string, unknown>> = [];
    const seen = new Set<string>();

    for (const entry of rawResults) {
      if (items.length >= 24) break;
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      const rawId = typeof obj.id === 'string' ? obj.id.trim().toLowerCase() : '';
      if (!SAFE_RUTUBE_ID_RE.test(rawId) || seen.has(rawId)) continue;
      seen.add(rawId);

      const rawTitle = typeof obj.title === 'string' ? obj.title.replace(/[\r\n]+/g, ' ').trim() : '';
      const title = rawTitle ? rawTitle.slice(0, 140) : `Rutube (${rawId.slice(0, 8)})`;

      let author = 'Rutube';
      if (obj.author && typeof obj.author === 'object') {
        const aName = (obj.author as Record<string, unknown>).name;
        if (typeof aName === 'string' && aName.trim()) {
          author = aName.replace(/[\r\n]+/g, ' ').trim().slice(0, 80);
        }
      }

      const rawThumb =
        typeof obj.thumbnail_url === 'string'
          ? obj.thumbnail_url.trim()
          : typeof obj.picture_url === 'string'
          ? obj.picture_url.trim()
          : '';
      const thumbnailUrl = rawThumb && /^https:\/\//i.test(rawThumb) ? rawThumb.slice(0, 300) : '';

      items.push({
        videoId: rawId,
        provider: 'rutube',
        title,
        author,
        thumbnailUrl,
        durationText: formatDurationSeconds(obj.duration),
        viewCountText: formatCompactViews(obj.view_count ?? obj.hits),
      });
    }

    if (rutubeSearchCache.size >= 80) {
      const oldestKey = rutubeSearchCache.keys().next().value;
      if (oldestKey) rutubeSearchCache.delete(oldestKey);
    }
    rutubeSearchCache.set(cacheKey, { expiresAt: Date.now() + 60_000, items });

    res.setHeader('Cache-Control', 'no-store');
    res.json({ items });
  } catch {
    res.status(502).json({ error: 'Не удалось выполнить поиск на Rutube' });
  } finally {
    clearTimeout(timer);
  }
});

// -----------------------------------------------------------------------------
// Auto-Update Version Manifest (reads local version.json + optional GitHub Release)
// -----------------------------------------------------------------------------
const UPDATE_CACHE_TTL_MS = 5 * 60 * 1000;
const ALLOWED_UPDATE_HOSTS = new Set<string>([
  'github.com',
  'raw.githubusercontent.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

interface ServerVersionManifest {
  version: string;
  versionCode: number;
  minSupportedVersion: string;
  channel: string;
  notes: string;
  updatedAt: string;
  webBundleUrl?: string;
  webBundleSha256?: string;
  apkVersionCode?: number;
  apkUrl?: string;
  apkSha256?: string;
  source: 'local' | 'github' | 'manifest';
}

let cachedVersionManifest: { data: ServerVersionManifest; expiresAt: number } | null = null;

function sanitizeUpdateUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return undefined;
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_UPDATE_HOSTS.has(host)) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function sanitizeSha256(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const clean = raw.trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(clean) ? clean : undefined;
}

function readLocalVersionManifest(): ServerVersionManifest {
  try {
    const raw = fs.readFileSync(path.join(process.cwd(), 'version.json'), 'utf8');
    const obj = JSON.parse(raw) as Record<string, unknown>;
    return {
      version: typeof obj.version === 'string' && obj.version.trim() ? obj.version.trim() : '1.0.0',
      versionCode: Number.isFinite(Number(obj.versionCode)) ? Number(obj.versionCode) : 1,
      minSupportedVersion:
        typeof obj.minSupportedVersion === 'string' && obj.minSupportedVersion.trim()
          ? obj.minSupportedVersion.trim()
          : '1.0.0',
      channel: typeof obj.channel === 'string' && obj.channel.trim() ? obj.channel.trim() : 'Release',
      notes: typeof obj.notes === 'string' ? obj.notes.trim().slice(0, 400) : '',
      updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt.trim() : '',
      source: 'local',
    };
  } catch {
    return {
      version: '1.0.0',
      versionCode: 1,
      minSupportedVersion: '1.0.0',
      channel: 'Release',
      notes: '',
      updatedAt: '',
      source: 'local',
    };
  }
}

async function resolveLatestVersionManifest(): Promise<ServerVersionManifest> {
  const now = Date.now();
  if (cachedVersionManifest && cachedVersionManifest.expiresAt > now) {
    return cachedVersionManifest.data;
  }

  const localManifest = readLocalVersionManifest();
  const repoEnv = (process.env.GITHUB_REPO || '').trim();
  const explicitManifestUrl = sanitizeUpdateUrl(process.env.UPDATE_MANIFEST_URL || '');
  const isValidRepo = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(repoEnv);

  const remoteUrl =
    explicitManifestUrl ||
    (isValidRepo
      ? `https://github.com/${repoEnv}/releases/download/ota-latest/update-manifest.json`
      : '');

  let result: ServerVersionManifest = localManifest;

  if (remoteUrl) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4000);
      const response = await fetch(remoteUrl, {
        signal: controller.signal,
        headers: { Accept: 'application/json', 'User-Agent': 'SyncWatch-Server/1.0' },
      });
      clearTimeout(timeout);

      if (response.ok) {
        const ct = response.headers.get('content-type') || '';
        const text = await response.text();
        if (text.length <= 16384 && (ct.includes('json') || text.trim().startsWith('{'))) {
          const obj = JSON.parse(text) as Record<string, unknown>;
          if (typeof obj.version === 'string' && obj.version.trim()) {
            result = {
              version: obj.version.trim().slice(0, 32),
              versionCode: Number.isFinite(Number(obj.versionCode))
                ? Number(obj.versionCode)
                : localManifest.versionCode,
              minSupportedVersion:
                typeof obj.minSupportedVersion === 'string'
                  ? obj.minSupportedVersion.trim().slice(0, 32)
                  : localManifest.minSupportedVersion,
              channel:
                typeof obj.channel === 'string'
                  ? obj.channel.trim().slice(0, 24)
                  : localManifest.channel,
              notes: typeof obj.notes === 'string' ? obj.notes.trim().slice(0, 400) : '',
              updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt.trim().slice(0, 32) : '',
              webBundleUrl: sanitizeUpdateUrl(obj.webBundleUrl),
              webBundleSha256: sanitizeSha256(obj.webBundleSha256),
              apkVersionCode: Number.isFinite(Number(obj.apkVersionCode))
                ? Number(obj.apkVersionCode)
                : undefined,
              apkUrl: sanitizeUpdateUrl(obj.apkUrl),
              apkSha256: sanitizeSha256(obj.apkSha256),
              source: explicitManifestUrl ? 'manifest' : 'github',
            };
          }
        }
      }
    } catch {
      // Fallback cleanly to local version.json if GitHub is temporarily unreachable
    }
  }

  cachedVersionManifest = {
    data: result,
    expiresAt: now + UPDATE_CACHE_TTL_MS,
  };
  return result;
}

app.get('/api/version', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  const manifest = await resolveLatestVersionManifest();
  res.json(manifest);
});

// -----------------------------------------------------------------------------
// Health & Detailed Host Server Traffic Telemetry
// -----------------------------------------------------------------------------
app.get('/api/health', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.json({ ok: true, serverTime: Date.now() });
});

app.get('/api/speedtest/ping', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.json({ ok: true, serverTime: Date.now() });
});

app.get('/api/server/traffic', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  let videoRoomsBytes = 0;
  let chatMediaBytes = 0;
  for (const room of rooms.values()) {
    videoRoomsBytes += getRoomPlaylistBytes(room);
    chatMediaBytes += room.chatMediaTotalBytes;
  }

  let globalChatMediaBytes = 0;
  for (const cRoom of chatRooms.values()) {
    globalChatMediaBytes += cRoom.mediaTotalBytes;
  }

  const mem = process.memoryUsage();
  const payload: ServerTrafficStats = {
    startedAt: TRAFFIC_STARTED_AT,
    uptimeSeconds: Math.max(0, Math.floor((Date.now() - TRAFFIC_STARTED_AT) / 1000)),
    totalInBytes: getTotalTrafficIn(),
    totalOutBytes: getTotalTrafficOut(),
    currentInBps,
    currentOutBps,
    peakInBps,
    peakOutBps,
    categories: {
      videoUpload: { ...trafficCategories.videoUpload },
      videoStream: { ...trafficCategories.videoStream },
      chatMedia: { ...trafficCategories.chatMedia },
      p2pRelay: { ...trafficCategories.p2pRelay },
      socketIo: { ...trafficCategories.socketIo },
      apiAndStatic: { ...trafficCategories.apiAndStatic },
    },
    resources: {
      activeVideoRooms: rooms.size,
      activeChatRooms: chatRooms.size,
      activeP2PRooms: p2pRooms.size,
      onlineUsers: onlineAppUsers.size,
      activeStreams: activeStreamCount,
      activeUploads: uploadSessions.size,
      memoryRssMb: Math.round(mem.rss / (1024 * 1024)),
      heapUsedMb: Math.round(mem.heapUsed / (1024 * 1024)),
      storage: {
        videoRoomsBytes,
        chatMediaBytes,
        globalChatMediaBytes,
        p2pRelayBytes: relayTotalBytes,
        totalBytes: videoRoomsBytes + chatMediaBytes + globalChatMediaBytes + relayTotalBytes,
      },
    },
  };

  res.json(payload);
});

// -----------------------------------------------------------------------------
// Socket.io Real-Time Synchronizer
// -----------------------------------------------------------------------------

io.on('connection', (socket) => {
  // Lightweight per-packet Socket.IO / Engine.IO traffic telemetry
  socket.conn.on('packet', (packet: { data?: unknown }) => {
    trafficCategories.socketIo.requests += 1;
    if (typeof packet?.data === 'string') {
      trafficCategories.socketIo.inBytes += Buffer.byteLength(packet.data);
    } else if (Buffer.isBuffer(packet?.data) || ArrayBuffer.isView(packet?.data)) {
      trafficCategories.socketIo.inBytes += (packet.data as ArrayBufferView).byteLength;
    }
  });
  socket.conn.on('packetCreate', (packet: { data?: unknown }) => {
    if (typeof packet?.data === 'string') {
      trafficCategories.socketIo.outBytes += Buffer.byteLength(packet.data);
    } else if (Buffer.isBuffer(packet?.data) || ArrayBuffer.isView(packet?.data)) {
      trafficCategories.socketIo.outBytes += (packet.data as ArrayBufferView).byteLength;
    }
  });

  let currentRoomId: string | null = null;
  const forwarded = socket.handshake.headers['x-forwarded-for'];
  const rawSocketIp =
    (typeof forwarded === 'string' ? forwarded : Array.isArray(forwarded) ? forwarded[0] : '') ||
    socket.handshake.address;
  const lanGroupHash = computeLanGroupHash(rawSocketIp);

  const leaveCurrentVideoRoom = () => {
    if (!currentRoomId) return;
    const leavingRoomId = currentRoomId;
    currentRoomId = null;
    socket.leave(leavingRoomId);

    const appUser = onlineAppUsers.get(socket.id);
    if (appUser) {
      appUser.inVideoRoomId = null;
      broadcastAppUsers();
    }

    const room = rooms.get(leavingRoomId);
    if (!room) return;

    const user = room.users[socket.id];
    delete room.users[socket.id];
    if (room.cinema3dParticipants && room.cinema3dParticipants[socket.id]) {
      delete room.cinema3dParticipants[socket.id];
      io.to(leavingRoomId).emit('cinema3d:participant_left', { userId: socket.id });
    }
    const remainingUsers = Object.values(room.users);

    if (room.readyCheck && remainingUsers.length > 0) {
      const nextReady = room.readyCheck.readyUserIds.filter((id) => id !== socket.id);
      if (nextReady.length !== room.readyCheck.readyUserIds.length) {
        room.readyCheck.readyUserIds = nextReady;
        io.to(leavingRoomId).emit('room:ready_check_updated', room.readyCheck);
      }
    }

    if (room.hostId === socket.id) {
      if (remainingUsers.length > 0) {
        remainingUsers.sort((a, b) => a.joinedAt - b.joinedAt);
        const newHost = remainingUsers[0];
        newHost.isHost = true;
        room.hostId = newHost.id;
        if (room.activeUpload) {
          room.activeUpload = null;
          io.to(leavingRoomId).emit('upload:progress', null);
        }

        io.to(leavingRoomId).emit('room:host_changed', { hostId: newHost.id });
        io.to(leavingRoomId).emit('chat:message', {
          id: uuidv4(),
          userId: 'system',
          nickname: 'Система',
          text: `Пользователь ${user ? user.nickname : 'Хост'} отключился. Новый хост: ${newHost.nickname}`,
          timestamp: Date.now(),
          type: 'system',
        });
        io.to(leavingRoomId).emit('room:user_left', {
          userId: socket.id,
          newHostId: newHost.id,
        });
      } else {
        purgeRoom(leavingRoomId, 'Все участники вышли. Данные комнаты удалены.');
      }
    } else {
      if (user) {
        io.to(leavingRoomId).emit('room:user_left', { userId: socket.id });
        io.to(leavingRoomId).emit('chat:message', {
          id: uuidv4(),
          userId: 'system',
          nickname: 'Система',
          text: `${user.nickname} покинул комнату`,
          timestamp: Date.now(),
          type: 'system',
        });

        if (room.playbackState.isPlaying) {
          const elapsed = (Date.now() - room.playbackState.lastUpdatedServerTime) / 1000;
          room.playbackState.currentTime += elapsed;
          room.playbackState.isPlaying = false;
          room.playbackState.isSystemPausedForBuffering = true;
          room.playbackState.lastUpdatedServerTime = Date.now();

          io.to(leavingRoomId).emit('sync:buffering_wait', {
            waitingForUsers: [`${user.nickname} (потеря связи)`],
          });
          io.to(leavingRoomId).emit('sync:pause', {
            currentTime: room.playbackState.currentTime,
          });
          io.to(leavingRoomId).emit('chat:message', {
            id: uuidv4(),
            userId: 'system',
            nickname: 'Система',
            text: `⚠️ Пауза: проблемы со связью у ${user.nickname}. Нажмите "Force Play", чтобы продолжить без него.`,
            timestamp: Date.now(),
            type: 'system',
          });
        }
      }

      if (remainingUsers.length === 0) {
        purgeRoom(leavingRoomId, 'Все участники вышли. Данные комнаты удалены.');
      }
    }

    if (room.playbackState.isSystemPausedForBuffering) {
      const stillBuffering = Object.values(room.users).some((u) => u.isBuffering);
      if (!stillBuffering && remainingUsers.length > 0) {
        room.playbackState.isSystemPausedForBuffering = false;
        room.playbackState.isPlaying = true;
        room.playbackState.lastUpdatedServerTime = Date.now();

        io.to(leavingRoomId).emit('sync:buffering_resolved');
        io.to(leavingRoomId).emit('sync:play', {
          currentTime: room.playbackState.currentTime,
          serverTimestamp: Date.now(),
        });
      }
    }
  };

  const leaveP2PRoom = () => {
    const prevKey = socketP2PRoom.get(socket.id);
    if (!prevKey) return;
    socketP2PRoom.delete(socket.id);
    socket.leave(`p2p:${prevKey}`);
    const room = p2pRooms.get(prevKey);
    if (!room) return;
    room.members.delete(socket.id);
    if (room.members.size === 0) {
      p2pRooms.delete(prevKey);
      purgeRelayFilesForRoom(prevKey);
    } else {
      broadcastP2PRoomUsers(prevKey);
    }
  };

  const joinP2PRoom = (roomKey: string, code: string | null, isLan: boolean) => {
    if (!onlineAppUsers.has(socket.id)) return;
    const prevKey = socketP2PRoom.get(socket.id);
    if (prevKey && prevKey !== roomKey) {
      leaveP2PRoom();
    }
    let room = p2pRooms.get(roomKey);
    if (!room) {
      room = { roomKey, code, isLan, members: new Set<string>() };
      p2pRooms.set(roomKey, room);
    }
    room.members.add(socket.id);
    socketP2PRoom.set(socket.id, roomKey);
    socket.join(`p2p:${roomKey}`);

    const users = getMembersPresence(room.members);
    socket.emit('p2p_room:joined', {
      roomKey,
      code: room.code,
      isLan: room.isLan,
      users,
    });
    broadcastP2PRoomUsers(roomKey);
  };

  const leaveChatRoom = () => {
    const prevKey = socketChatRoom.get(socket.id);
    if (prevKey) {
      socketChatRoom.delete(socket.id);
      socket.leave(`chat:${prevKey}`);
      const room = chatRooms.get(prevKey);
      if (room) {
        room.members.delete(socket.id);
        if (room.members.size === 0) {
          if (room.messages.length === 0 && room.mediaFiles.length === 0) {
            purgeChatRoom(prevKey);
          } else if (!room.emptyTimer) {
            room.emptyTimer = setTimeout(() => {
              const latest = chatRooms.get(prevKey);
              if (latest && latest.members.size === 0) {
                purgeChatRoom(prevKey);
              }
            }, CHAT_ROOM_EMPTY_TTL_MS);
          }
        } else {
          broadcastChatRoomUsers(prevKey);
        }
      }
    }
    // Keep unified Chat+Media membership synced
    leaveP2PRoom();
  };

  const joinChatRoom = (roomKey: string, code: string | null, isLan: boolean) => {
    if (!onlineAppUsers.has(socket.id)) return;
    const prevKey = socketChatRoom.get(socket.id);
    if (prevKey && prevKey !== roomKey) {
      leaveChatRoom();
    }
    const room = getOrCreateChatRoom(roomKey, code, isLan);
    if (room.emptyTimer) {
      clearTimeout(room.emptyTimer);
      room.emptyTimer = null;
    }
    room.members.add(socket.id);
    socketChatRoom.set(socket.id, roomKey);
    socket.join(`chat:${roomKey}`);

    // Enroll automatically in unified P2P/Relay room under the exact same roomKey
    joinP2PRoom(roomKey, code, isLan);

    const users = getMembersPresence(room.members);
    socket.emit('chat_room:joined', {
      roomKey,
      code: room.code,
      isLan: room.isLan,
      history: room.messages,
      users,
    });
    broadcastChatRoomUsers(roomKey);
  };

  const leaveYtRoom = () => {
    const prevCode = socketYtRoom.get(socket.id);
    if (!prevCode) return;
    socketYtRoom.delete(socket.id);
    socket.leave(`yt:${prevCode}`);
    const room = ytRooms.get(prevCode);
    if (!room) return;
    room.members.delete(socket.id);
    if (room.members.size === 0) {
      clearAllYtAdWaits(room, false);
      if (room.playlist.length === 0 && room.messages.length === 0) {
        purgeYtRoom(prevCode);
      } else if (!room.emptyTimer) {
        room.emptyTimer = setTimeout(() => {
          const latest = ytRooms.get(prevCode);
          if (latest && latest.members.size === 0) {
            purgeYtRoom(prevCode);
          }
        }, YT_ROOM_EMPTY_TTL_MS);
      }
    } else {
      removeYtAdWaitMember(room, socket.id, { allowResume: true });
      broadcastYtRoomUsers(prevCode);
    }
  };

  const joinYtRoom = (code: string) => {
    if (!onlineAppUsers.has(socket.id)) return;
    const prevCode = socketYtRoom.get(socket.id);
    if (prevCode && prevCode !== code) {
      leaveYtRoom();
    }
    let room = ytRooms.get(code);
    if (!room) {
      room = {
        code,
        members: new Set<string>(),
        playlist: [],
        currentTrackIndex: 0,
        playbackState: {
          isPlaying: false,
          currentTime: 0,
          lastUpdatedServerTime: Date.now(),
        },
        messages: [],
        emptyTimer: null,
        adWaitMembers: new Map<string, string>(),
        adWaitTimers: new Map<string, NodeJS.Timeout>(),
        resumeAfterAd: false,
      };
      ytRooms.set(code, room);
    }
    if (room.emptyTimer) {
      clearTimeout(room.emptyTimer);
      room.emptyTimer = null;
    }
    room.members.add(socket.id);
    socketYtRoom.set(socket.id, code);
    socket.join(`yt:${code}`);

    socket.emit('yt_room:joined', { state: getYouTubePublicState(room) });
    broadcastYtRoomUsers(code);
  };

  // Register global app presence (allows LAN radar, unified Messenger, and Beta YouTube room)
  socket.on('app:register', ({ nickname, networkMode, activeTab }) => {
    const cleanNick = (typeof nickname === 'string' ? nickname : '').trim().slice(0, 24) || 'Участник';
    const cleanMode: NetworkConnectionMode = networkMode === 'lan' ? 'lan' : 'host';
    const cleanTab: AppRoomTab =
      activeTab === 'chat' || activeTab === 'beta' ? activeTab : 'video';

    socket.join(APP_LOBBY_ROOM);
    const existing = onlineAppUsers.get(socket.id);
    onlineAppUsers.set(socket.id, {
      id: socket.id,
      nickname: cleanNick,
      networkMode: cleanMode,
      lanGroupHash,
      activeTab: cleanTab,
      inVideoRoomId: currentRoomId ?? existing?.inVideoRoomId ?? null,
      joinedAt: existing?.joinedAt || Date.now(),
    });

    socket.emit('app:init', {
      users: Array.from(onlineAppUsers.values()),
      selfLanGroupHash: lanGroupHash,
      globalChatHistory: [],
    });

    void resolveLatestVersionManifest().then((manifest) => {
      socket.emit('app:version', manifest);
    });

    broadcastAppUsers();
  });

  socket.on('app:update_state', ({ nickname, networkMode, activeTab }) => {
    const user = onlineAppUsers.get(socket.id);
    if (!user) return;
    let changed = false;
    let nickChanged = false;

    if (typeof nickname === 'string') {
      const cleanNick = nickname.trim().slice(0, 24);
      if (cleanNick && cleanNick !== user.nickname) {
        user.nickname = cleanNick;
        changed = true;
        nickChanged = true;
      }
    }
    if (networkMode === 'host' || networkMode === 'lan') {
      if (user.networkMode !== networkMode) {
        user.networkMode = networkMode;
        changed = true;
      }
    }
    if (activeTab === 'video' || activeTab === 'chat' || activeTab === 'beta') {
      if (user.activeTab !== activeTab) {
        user.activeTab = activeTab;
        changed = true;
      }
    }

    if (changed) {
      broadcastAppUsers();
    }
    if (nickChanged) {
      const cKey = socketChatRoom.get(socket.id);
      if (cKey) broadcastChatRoomUsers(cKey);
      const pKey = socketP2PRoom.get(socket.id);
      if (pKey) broadcastP2PRoomUsers(pKey);
      const ytCode = socketYtRoom.get(socket.id);
      if (ytCode) broadcastYtRoomUsers(ytCode);
    }
  });

  const ensureAppUser = (fallbackTab: AppRoomTab = 'video'): AppUserPresence => {
    const existing = onlineAppUsers.get(socket.id);
    if (existing) return existing;
    socket.join(APP_LOBBY_ROOM);
    const created: AppUserPresence = {
      id: socket.id,
      nickname: 'Участник',
      networkMode: 'host',
      lanGroupHash,
      activeTab: fallbackTab,
      inVideoRoomId: currentRoomId ?? null,
      joinedAt: Date.now(),
    };
    onlineAppUsers.set(socket.id, created);
    broadcastAppUsers();
    return created;
  };

  socket.on('chat_room:create', () => {
    ensureAppUser('chat');
    const code = generate4DigitCode((c) => chatRooms.has(`code:${c}`) || p2pRooms.has(`code:${c}`));
    joinChatRoom(`code:${code}`, code, false);
  });

  socket.on('chat_room:join', ({ code }) => {
    ensureAppUser('chat');
    const cleanCode = typeof code === 'string' ? code.trim() : '';
    if (!FOUR_DIGIT_CODE_RE.test(cleanCode)) {
      socket.emit('error:notification', { message: 'Введите код комнаты из 4 цифр (например: 4829).' });
      return;
    }
    joinChatRoom(`code:${cleanCode}`, cleanCode, false);
  });

  socket.on('chat_room:join_lan', () => {
    ensureAppUser('chat');
    joinChatRoom(`lan:${lanGroupHash || 'local'}`, null, true);
  });

  socket.on('chat_room:leave', () => {
    leaveChatRoom();
    socket.emit('chat_room:left');
    socket.emit('p2p_room:left');
  });

  socket.on('p2p_room:create', () => {
    ensureAppUser('chat');
    const code = generate4DigitCode((c) => chatRooms.has(`code:${c}`) || p2pRooms.has(`code:${c}`));
    joinChatRoom(`code:${code}`, code, false);
  });

  socket.on('p2p_room:join', ({ code }) => {
    ensureAppUser('chat');
    const cleanCode = typeof code === 'string' ? code.trim() : '';
    if (!FOUR_DIGIT_CODE_RE.test(cleanCode)) {
      socket.emit('error:notification', { message: 'Введите код из 4 цифр (например: 7315).' });
      return;
    }
    joinChatRoom(`code:${cleanCode}`, cleanCode, false);
  });

  socket.on('p2p_room:join_lan', () => {
    ensureAppUser('chat');
    joinChatRoom(`lan:${lanGroupHash || 'local'}`, null, true);
  });

  socket.on('p2p_room:leave', () => {
    leaveChatRoom();
    socket.emit('chat_room:left');
    socket.emit('p2p_room:left');
  });

  // Beta Mode: YouTube Together Room handlers
  socket.on('yt_room:create', () => {
    ensureAppUser('beta');
    const code = generate4DigitCode((c) => ytRooms.has(c));
    joinYtRoom(code);
  });

  socket.on('yt_room:join', ({ code }) => {
    ensureAppUser('beta');
    const cleanCode = typeof code === 'string' ? code.trim() : '';
    if (!FOUR_DIGIT_CODE_RE.test(cleanCode)) {
      socket.emit('error:notification', { message: 'Введите код YouTube-комнаты из 4 цифр (например: 4829).' });
      return;
    }
    joinYtRoom(cleanCode);
  });

  socket.on('yt_room:leave', () => {
    leaveYtRoom();
    socket.emit('yt_room:left');
  });

  socket.on('yt_room:add_track', ({ videoId, provider, title, author, thumbnailUrl, playNow }) => {
    const user = onlineAppUsers.get(socket.id);
    const code = socketYtRoom.get(socket.id);
    const room = code ? ytRooms.get(code) : undefined;
    if (!user || !room) return;

    const cleanProvider: BetaVideoProvider = provider === 'rutube' ? 'rutube' : 'youtube';
    const rawVideoId = typeof videoId === 'string' ? videoId.trim() : '';
    const cleanVideoId = cleanProvider === 'rutube' ? rawVideoId.toLowerCase() : rawVideoId;

    if (cleanProvider === 'rutube') {
      if (!SAFE_RUTUBE_ID_RE.test(cleanVideoId)) {
        socket.emit('error:notification', { message: 'Некорректная ссылка или ID видео Rutube.' });
        return;
      }
    } else if (!SAFE_YT_ID_RE.test(cleanVideoId)) {
      socket.emit('error:notification', { message: 'Некорректная ссылка или ID видео YouTube.' });
      return;
    }

    if (room.playlist.length >= MAX_YT_PLAYLIST) {
      socket.emit('error:notification', { message: 'В плейлисте максимум 50 видео.' });
      return;
    }

    const defaultTitle =
      cleanProvider === 'rutube'
        ? `Rutube (${cleanVideoId.slice(0, 8)})`
        : `YouTube видео (${cleanVideoId})`;
    const cleanTitle =
      (typeof title === 'string' ? title : '').replace(/[\r\n]+/g, ' ').trim().slice(0, 140) ||
      defaultTitle;
    const cleanAuthor =
      typeof author === 'string'
        ? author.replace(/[\r\n]+/g, ' ').trim().slice(0, 80) || undefined
        : undefined;
    const cleanThumb =
      typeof thumbnailUrl === 'string' && /^https:\/\//i.test(thumbnailUrl.trim())
        ? thumbnailUrl.trim().slice(0, 300)
        : undefined;

    const wasEmpty = room.playlist.length === 0;
    const track: YouTubeTrack = {
      id: uuidv4(),
      provider: cleanProvider,
      videoId: cleanVideoId,
      title: cleanTitle,
      author: cleanAuthor,
      thumbnailUrl: cleanThumb,
      url:
        cleanProvider === 'rutube'
          ? `https://rutube.ru/video/${cleanVideoId}/`
          : `https://www.youtube.com/watch?v=${cleanVideoId}`,
      addedBy: user.nickname,
      addedAt: Date.now(),
    };
    room.playlist.push(track);

    const shouldPlayImmediately = wasEmpty || Boolean(playNow);
    const now = Date.now();
    if (shouldPlayImmediately) {
      clearAllYtAdWaits(room);
      room.currentTrackIndex = room.playlist.length - 1;
      room.playbackState = {
        isPlaying: true,
        currentTime: 0,
        lastUpdatedServerTime: now,
      };
    }

    io.to(`yt:${room.code}`).emit('yt_room:playlist_updated', {
      playlist: room.playlist,
      currentTrackIndex: room.currentTrackIndex,
    });
    if (shouldPlayImmediately) {
      if (!wasEmpty) {
        io.to(`yt:${room.code}`).emit('yt_room:sync_seek', {
          targetTime: 0,
          serverTimestamp: now,
        });
      }
      io.to(`yt:${room.code}`).emit('yt_room:sync_play', {
        currentTime: 0,
        serverTimestamp: now,
      });
    }
  });

  socket.on('yt_room:change_track', ({ trackIndex }) => {
    const code = socketYtRoom.get(socket.id);
    const room = code ? ytRooms.get(code) : undefined;
    if (!room || !room.members.has(socket.id)) return;
    if (!Number.isInteger(trackIndex) || trackIndex < 0 || trackIndex >= room.playlist.length) return;

    clearAllYtAdWaits(room);
    room.currentTrackIndex = trackIndex;
    const now = Date.now();
    room.playbackState = {
      isPlaying: true,
      currentTime: 0,
      lastUpdatedServerTime: now,
    };

    io.to(`yt:${room.code}`).emit('yt_room:playlist_updated', {
      playlist: room.playlist,
      currentTrackIndex: room.currentTrackIndex,
    });
    io.to(`yt:${room.code}`).emit('yt_room:sync_seek', {
      targetTime: 0,
      serverTimestamp: now,
    });
    io.to(`yt:${room.code}`).emit('yt_room:sync_play', {
      currentTime: 0,
      serverTimestamp: now,
    });
  });

  socket.on('yt_room:delete_track', ({ trackId }) => {
    const code = socketYtRoom.get(socket.id);
    const room = code ? ytRooms.get(code) : undefined;
    if (!room || !room.members.has(socket.id) || typeof trackId !== 'string') return;
    const idx = room.playlist.findIndex((t) => t.id === trackId);
    if (idx === -1) return;

    const wasActive = idx === room.currentTrackIndex;
    room.playlist.splice(idx, 1);
    if (room.playlist.length === 0) {
      clearAllYtAdWaits(room);
      room.currentTrackIndex = 0;
      room.playbackState = {
        isPlaying: false,
        currentTime: 0,
        lastUpdatedServerTime: Date.now(),
      };
    } else if (room.currentTrackIndex >= room.playlist.length) {
      room.currentTrackIndex = room.playlist.length - 1;
    } else if (idx < room.currentTrackIndex) {
      room.currentTrackIndex = Math.max(0, room.currentTrackIndex - 1);
    }

    io.to(`yt:${room.code}`).emit('yt_room:playlist_updated', {
      playlist: room.playlist,
      currentTrackIndex: room.currentTrackIndex,
    });
    if (wasActive && room.playlist.length > 0) {
      clearAllYtAdWaits(room);
      const now = Date.now();
      room.playbackState = {
        isPlaying: true,
        currentTime: 0,
        lastUpdatedServerTime: now,
      };
      io.to(`yt:${room.code}`).emit('yt_room:sync_seek', { targetTime: 0, serverTimestamp: now });
      io.to(`yt:${room.code}`).emit('yt_room:sync_play', { currentTime: 0, serverTimestamp: now });
    }
  });

  socket.on('yt_room:play', ({ currentTime }) => {
    const code = socketYtRoom.get(socket.id);
    const room = code ? ytRooms.get(code) : undefined;
    if (!room || !room.members.has(socket.id)) return;
    // Manual play overrides any pending ad-wait pause
    clearAllYtAdWaits(room);
    const safeTime = Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : 0;
    const now = Date.now();
    room.playbackState = {
      isPlaying: true,
      currentTime: safeTime,
      lastUpdatedServerTime: now,
    };
    io.to(`yt:${room.code}`).emit('yt_room:sync_play', {
      currentTime: safeTime,
      serverTimestamp: now,
    });
  });

  socket.on('yt_room:ad_state', ({ active, currentTime }) => {
    const user = onlineAppUsers.get(socket.id);
    const code = socketYtRoom.get(socket.id);
    const room = code ? ytRooms.get(code) : undefined;
    if (!user || !room || !room.members.has(socket.id)) return;

    const safeTime =
      typeof currentTime === 'number' && Number.isFinite(currentTime) && currentTime >= 0 && currentTime < 864000
        ? currentTime
        : undefined;

    if (active) {
      room.adWaitMembers.set(socket.id, user.nickname);

      const prevTimer = room.adWaitTimers.get(socket.id);
      if (prevTimer) clearTimeout(prevTimer);
      const roomCode = room.code;
      const waiterId = socket.id;
      room.adWaitTimers.set(
        waiterId,
        setTimeout(() => {
          const latest = ytRooms.get(roomCode);
          if (!latest) return;
          removeYtAdWaitMember(latest, waiterId, { allowResume: true });
        }, AD_WAIT_SAFETY_TTL_MS)
      );

      if (room.playbackState.isPlaying) {
        room.resumeAfterAd = true;
        const now = Date.now();
        const elapsed = Math.max(0, (now - room.playbackState.lastUpdatedServerTime) / 1000);
        const pauseAt = safeTime ?? room.playbackState.currentTime + elapsed;
        room.playbackState = {
          isPlaying: false,
          currentTime: pauseAt,
          lastUpdatedServerTime: now,
        };
        io.to(`yt:${room.code}`).emit('yt_room:sync_pause', {
          currentTime: pauseAt,
        });
      }

      broadcastYtAdWait(room);
    } else {
      removeYtAdWaitMember(room, socket.id, {
        allowResume: true,
        overrideTime: safeTime,
      });
    }
  });

  socket.on('yt_room:pause', ({ currentTime }) => {
    const code = socketYtRoom.get(socket.id);
    const room = code ? ytRooms.get(code) : undefined;
    if (!room || !room.members.has(socket.id)) return;
    const safeTime = Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : 0;
    room.playbackState = {
      isPlaying: false,
      currentTime: safeTime,
      lastUpdatedServerTime: Date.now(),
    };
    io.to(`yt:${room.code}`).emit('yt_room:sync_pause', {
      currentTime: safeTime,
    });
  });

  socket.on('yt_room:seek', ({ targetTime }) => {
    const code = socketYtRoom.get(socket.id);
    const room = code ? ytRooms.get(code) : undefined;
    if (!room || !room.members.has(socket.id)) return;
    const safeTime = Number.isFinite(targetTime) && targetTime >= 0 ? targetTime : 0;
    const now = Date.now();
    room.playbackState.currentTime = safeTime;
    room.playbackState.lastUpdatedServerTime = now;
    io.to(`yt:${room.code}`).emit('yt_room:sync_seek', {
      targetTime: safeTime,
      serverTimestamp: now,
    });
  });

  socket.on('yt_room:chat_send', ({ text, replyTo, stickerId }) => {
    const user = onlineAppUsers.get(socket.id);
    const code = socketYtRoom.get(socket.id);
    const room = code ? ytRooms.get(code) : undefined;
    if (!user || !room || !room.members.has(socket.id)) return;

    const cleanReplyTo = sanitizeReplyTo(replyTo);
    const stickerUrl = resolveDynamicStickerUrl(stickerId);
    let msg: ChatMessage | null = null;

    if (stickerUrl && typeof stickerId === 'string') {
      msg = {
        id: uuidv4(),
        userId: socket.id,
        nickname: user.nickname,
        text: '',
        timestamp: Date.now(),
        type: 'message',
        stickerId,
        stickerUrl,
        replyTo: cleanReplyTo,
      };
    } else {
      const cleanText = (text || '').trim().slice(0, 500);
      if (!cleanText) return;
      msg = {
        id: uuidv4(),
        userId: socket.id,
        nickname: user.nickname,
        text: cleanText,
        timestamp: Date.now(),
        type: 'message',
        replyTo: cleanReplyTo,
      };
    }

    room.messages.push(msg);
    if (room.messages.length > MAX_YT_MESSAGES) {
      room.messages.splice(0, room.messages.length - MAX_YT_MESSAGES);
    }
    io.to(`yt:${room.code}`).emit('yt_room:chat_message', msg);
  });

  socket.on('yt_room:chat_delete', ({ messageId }) => {
    const code = socketYtRoom.get(socket.id);
    const room = code ? ytRooms.get(code) : undefined;
    if (!room || !messageId) return;
    const idx = room.messages.findIndex((m) => m.id === messageId && m.userId === socket.id);
    if (idx === -1) return;
    room.messages.splice(idx, 1);
    io.to(`yt:${room.code}`).emit('yt_room:chat_deleted', { messageId });
  });

  socket.on('global_chat:send', ({ text, replyTo, stickerId }) => {
    const user = onlineAppUsers.get(socket.id);
    const chatRoomKey = socketChatRoom.get(socket.id);
    const chatRoom = chatRoomKey ? chatRooms.get(chatRoomKey) : undefined;
    if (!user || !chatRoom) return;

    const cleanReplyTo = sanitizeReplyTo(replyTo);
    const stickerUrl = resolveDynamicStickerUrl(stickerId);

    if (stickerUrl && typeof stickerId === 'string') {
      const stickerMsg: ChatMessage = {
        id: uuidv4(),
        userId: socket.id,
        nickname: user.nickname,
        text: '',
        timestamp: Date.now(),
        type: 'message',
        stickerId,
        stickerUrl,
        replyTo: cleanReplyTo,
      };
      pushChatRoomMessage(chatRoom, stickerMsg);
      io.to(`chat:${chatRoom.roomKey}`).emit('global_chat:message', stickerMsg);
      return;
    }

    const cleanText = (text || '').trim().slice(0, 500);
    if (!cleanText) return;

    const message: ChatMessage = {
      id: uuidv4(),
      userId: socket.id,
      nickname: user.nickname,
      text: cleanText,
      timestamp: Date.now(),
      type: 'message',
      replyTo: cleanReplyTo,
    };
    pushChatRoomMessage(chatRoom, message);
    io.to(`chat:${chatRoom.roomKey}`).emit('global_chat:message', message);
  });

  socket.on('global_chat:delete', ({ messageId }) => {
    const chatRoomKey = socketChatRoom.get(socket.id);
    const chatRoom = chatRoomKey ? chatRooms.get(chatRoomKey) : undefined;
    if (!messageId || !chatRoom) return;
    const idx = chatRoom.messages.findIndex((m) => m.id === messageId && m.userId === socket.id);
    if (idx === -1) return;
    const [removed] = chatRoom.messages.splice(idx, 1);
    if (removed.media?.id) {
      pruneChatRoomMediaByIds(chatRoom, [removed.media.id]);
    }
    io.to(`chat:${chatRoom.roomKey}`).emit('global_chat:deleted', { messageId });
  });

  socket.on('global_p2p:offer', (payload) => {
    const sender = onlineAppUsers.get(socket.id);
    const senderP2PKey = socketP2PRoom.get(socket.id);
    if (!sender || !senderP2PKey || !payload || typeof payload !== 'object') return;
    const { transferId, fileName, size, mimeType, targetUserIds } = payload;
    if (
      typeof transferId !== 'string' ||
      !transferId ||
      typeof fileName !== 'string' ||
      !Number.isFinite(size) ||
      size <= 0 ||
      !Array.isArray(targetUserIds)
    ) {
      return;
    }

    const cleanTargets = Array.from(
      new Set(
        targetUserIds.filter(
          (id): id is string =>
            typeof id === 'string' &&
            id !== socket.id &&
            onlineAppUsers.has(id) &&
            socketP2PRoom.get(id) === senderP2PKey
        )
      )
    ).slice(0, 25);

    for (const targetId of cleanTargets) {
      io.to(targetId).emit('global_p2p:offer', {
        transferId: transferId.slice(0, 64),
        fileName: fileName.replace(/[\r\n]+/g, ' ').trim().slice(0, 160) || 'file',
        size,
        mimeType: typeof mimeType === 'string' ? mimeType.slice(0, 120) : 'application/octet-stream',
        fromUserId: socket.id,
        fromNickname: sender.nickname,
      });
    }
  });

  socket.on('global_p2p:decision', (payload) => {
    if (!payload || typeof payload !== 'object') return;
    const { targetUserId, transferId, accepted, reason } = payload;
    if (
      typeof targetUserId !== 'string' ||
      targetUserId === socket.id ||
      !onlineAppUsers.has(targetUserId) ||
      typeof transferId !== 'string'
    ) {
      return;
    }
    io.to(targetUserId).emit('global_p2p:decision', {
      fromUserId: socket.id,
      transferId: transferId.slice(0, 64),
      accepted: Boolean(accepted),
      reason: typeof reason === 'string' ? reason.slice(0, 120) : undefined,
    });
  });

  socket.on('global_p2p:signal', (payload) => {
    if (!payload || typeof payload !== 'object') return;
    const { targetUserId, transferId, type, sdp, candidate } = payload;
    if (
      typeof targetUserId !== 'string' ||
      targetUserId === socket.id ||
      !onlineAppUsers.has(targetUserId) ||
      typeof transferId !== 'string'
    ) {
      return;
    }
    if (type !== 'offer' && type !== 'answer' && type !== 'ice-candidate') return;
    io.to(targetUserId).emit('global_p2p:signal', {
      fromUserId: socket.id,
      transferId: transferId.slice(0, 64),
      type,
      sdp,
      candidate,
    });
  });

  socket.on('room:leave', () => {
    leaveCurrentVideoRoom();
  });

  // NTP-style clock skew measurement so PC/mobile clients with unsynced system clocks never loop-seek
  socket.on('sync:time_ping', ({ clientSentAt }) => {
    socket.emit('sync:time_pong', {
      clientSentAt,
      serverTime: Date.now(),
    });
  });

  const joinVideoRoomInternal = (cleanRoomId: string, nickname: string, hostToken?: string) => {
    if (currentRoomId && currentRoomId !== cleanRoomId) {
      leaveCurrentVideoRoom();
    }
    currentRoomId = cleanRoomId;
    socket.join(cleanRoomId);
    const appUser = onlineAppUsers.get(socket.id);
    if (appUser) {
      appUser.inVideoRoomId = cleanRoomId;
      broadcastAppUsers();
    }

    let room = rooms.get(cleanRoomId);
    if (!room) {
      // Auto-create room if joining direct link or LAN Wi-Fi shared room
      room = {
        roomId: cleanRoomId,
        hostId: socket.id,
        hostToken: hostToken || uuidv4(),
        users: {},
        playlist: [],
        currentTrackIndex: 0,
        playbackState: {
          isPlaying: false,
          currentTime: 0,
          lastUpdatedServerTime: Date.now(),
          isSystemPausedForBuffering: false,
        },
        emptyTimeoutId: null,
        activeUpload: null,
        readyCheck: null,
        pinnedMessage: null,
        chatMediaFiles: [],
        chatMediaTotalBytes: 0,
        lastActivityAt: Date.now(),
        cinema3dRoom: null,
        cinema3dParticipants: {},
      };
      rooms.set(cleanRoomId, room);
      getRoomStorageDir(cleanRoomId);
    }

    // Cancel cleanup timer if active
    if (room.emptyTimeoutId) {
      clearTimeout(room.emptyTimeoutId);
      room.emptyTimeoutId = null;
    }
    room.lastActivityAt = Date.now();

    const isFirstUser = Object.keys(room.users).length === 0;
    const isTokenMatch = Boolean(hostToken && hostToken === room.hostToken);
    const shouldBeHost = isFirstUser || isTokenMatch || room.hostId === socket.id;

    if (shouldBeHost) {
      room.hostId = socket.id;
    }

    const cleanNick = (nickname || 'Зритель').trim().slice(0, 24);

    const newUser: User = {
      id: socket.id,
      nickname: cleanNick,
      isHost: room.hostId === socket.id,
      isBuffering: false,
      joinedAt: Date.now(),
    };

    room.users[socket.id] = newUser;

    // Send clean public state without private server fields (hostToken, creatorIp, etc.)
    socket.emit('room:init_state', toPublicRoomState(room));

    // Notify other users
    socket.to(cleanRoomId).emit('room:user_joined', newUser);

    io.to(cleanRoomId).emit('chat:message', {
      id: uuidv4(),
      userId: 'system',
      nickname: 'Система',
      text: `${cleanNick} присоединился к комнате`,
      timestamp: Date.now(),
      type: 'system',
    });
  };

  // Join Room by 4-digit code (Host mode)
  socket.on('room:join', ({ roomId, nickname, hostToken }) => {
    const cleanRoomId = typeof roomId === 'string' ? roomId.trim().toLowerCase() : '';
    if (!isValidRoomId(cleanRoomId)) {
      socket.emit('error:notification', {
        message: 'Некорректный код комнаты (используйте 4-значный код или ссылку-приглашение).',
      });
      return;
    }
    joinVideoRoomInternal(cleanRoomId, nickname, hostToken);
  });

  // Join shared Wi-Fi Room without code (LAN mode)
  socket.on('room:join_lan', ({ nickname, hostToken }) => {
    const lanRoomId = `lan-${lanGroupHash || 'local'}`;
    joinVideoRoomInternal(lanRoomId, nickname, hostToken);
  });

  // Change nickname directly in lobby without leaving room
  socket.on('user:change_nickname', ({ nickname }) => {
    const newNick = (nickname || '').trim().slice(0, 24);
    if (!newNick) return;

    const appUser = onlineAppUsers.get(socket.id);
    if (appUser && appUser.nickname !== newNick) {
      appUser.nickname = newNick;
      broadcastAppUsers();
      const cKey = socketChatRoom.get(socket.id);
      if (cKey) broadcastChatRoomUsers(cKey);
      const pKey = socketP2PRoom.get(socket.id);
      if (pKey) broadcastP2PRoomUsers(pKey);
      const ytCode = socketYtRoom.get(socket.id);
      if (ytCode) broadcastYtRoomUsers(ytCode);
    }

    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room) return;

    const user = room.users[socket.id];
    if (!user || newNick === user.nickname) return;

    const oldNick = user.nickname;
    user.nickname = newNick;

    io.to(currentRoomId).emit('room:user_updated', {
      userId: socket.id,
      nickname: newNick,
    });

    io.to(currentRoomId).emit('chat:message', {
      id: uuidv4(),
      userId: 'system',
      nickname: 'Система',
      text: `${oldNick} сменил(а) ник на ${newNick}`,
      timestamp: Date.now(),
      type: 'system',
    });
  });

  // Set or clear a prefix for any participant in the room (not restricted to host)
  socket.on('user:set_prefix', ({ targetUserId, prefix }) => {
    if (!currentRoomId || !targetUserId) return;
    const room = rooms.get(currentRoomId);
    if (!room) return;

    const actor = room.users[socket.id];
    const target = room.users[targetUserId];
    if (!actor || !target) return;

    const cleanPrefix = (prefix || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 18);
    if ((target.prefix || '') === cleanPrefix) return;

    target.prefix = cleanPrefix || undefined;

    io.to(currentRoomId).emit('room:user_prefix_updated', {
      userId: targetUserId,
      prefix: cleanPrefix,
    });

    const noticeText = cleanPrefix
      ? actor.id === target.id
        ? `🏷️ ${actor.nickname} установил(а) себе префикс [${cleanPrefix}]`
        : `🏷️ ${actor.nickname} выдал(а) префикс [${cleanPrefix}] для ${target.nickname}`
      : actor.id === target.id
      ? `🏷️ ${actor.nickname} убрал(а) свой префикс`
      : `🏷️ ${actor.nickname} убрал(а) префикс у ${target.nickname}`;

    io.to(currentRoomId).emit('chat:message', {
      id: uuidv4(),
      userId: 'system',
      nickname: 'Система',
      text: noticeText,
      timestamp: Date.now(),
      type: 'system',
    });
  });

  // Playback: Play (any room participant)
  socket.on('host:play', ({ currentTime }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || !room.users[socket.id]) return;

    room.lastActivityAt = Date.now();
    room.playbackState.isPlaying = true;
    room.playbackState.currentTime = currentTime;
    room.playbackState.lastUpdatedServerTime = Date.now();
    room.playbackState.isSystemPausedForBuffering = false;

    io.to(currentRoomId).emit('sync:play', {
      currentTime,
      serverTimestamp: room.playbackState.lastUpdatedServerTime,
    });

    if (room.readyCheck) {
      room.readyCheck = null;
      io.to(currentRoomId).emit('room:ready_check_updated', null);
    }
  });

  // Playback: Pause (any room participant)
  socket.on('host:pause', ({ currentTime }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || !room.users[socket.id]) return;

    room.lastActivityAt = Date.now();
    room.playbackState.isPlaying = false;
    room.playbackState.currentTime = currentTime;
    room.playbackState.lastUpdatedServerTime = Date.now();

    io.to(currentRoomId).emit('sync:pause', {
      currentTime,
    });
  });

  // Playback: Seek (any room participant)
  socket.on('host:seek', ({ targetTime }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || !room.users[socket.id]) return;

    room.lastActivityAt = Date.now();
    room.playbackState.currentTime = targetTime;
    room.playbackState.lastUpdatedServerTime = Date.now();

    io.to(currentRoomId).emit('sync:seek', {
      targetTime,
    });
  });

  // Playback: Force Play (any room participant can override viewer buffering locks)
  socket.on('host:force_play', () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    const actor = room?.users[socket.id];
    if (!room || !actor) return;

    room.playbackState.isSystemPausedForBuffering = false;
    room.playbackState.isPlaying = true;
    room.playbackState.lastUpdatedServerTime = Date.now();

    io.to(currentRoomId).emit('sync:buffering_resolved');
    io.to(currentRoomId).emit('sync:play', {
      currentTime: room.playbackState.currentTime,
      serverTimestamp: Date.now(),
    });

    io.to(currentRoomId).emit('chat:message', {
      id: uuidv4(),
      userId: 'system',
      nickname: 'Система',
      text: `⚡ ${actor.nickname} запустил воспроизведение принудительно`,
      timestamp: Date.now(),
      type: 'system',
    });

    if (room.readyCheck) {
      room.readyCheck = null;
      io.to(currentRoomId).emit('room:ready_check_updated', null);
    }
  });

  // Playlist: Change Track (any room participant)
  socket.on('host:change_track', ({ trackIndex }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || !room.users[socket.id]) return;

    if (trackIndex >= 0 && trackIndex < room.playlist.length) {
      room.currentTrackIndex = trackIndex;
      room.playbackState.currentTime = 0;
      room.playbackState.isPlaying = true;
      room.playbackState.lastUpdatedServerTime = Date.now();
      room.playbackState.isSystemPausedForBuffering = false;

      io.to(currentRoomId).emit('playlist:updated', {
        playlist: room.playlist,
        currentTrackIndex: room.currentTrackIndex,
      });

      io.to(currentRoomId).emit('sync:seek', { targetTime: 0 });
      io.to(currentRoomId).emit('sync:play', {
        currentTime: 0,
        serverTimestamp: Date.now(),
      });
    }
  });

  // Playlist: Add local-only or P2P-only tracks (any room participant)
  socket.on('host:add_local_tracks', ({ tracks, mode }) => {
    if (!currentRoomId || !Array.isArray(tracks) || tracks.length === 0) return;
    const room = rooms.get(currentRoomId);
    const actor = room?.users[socket.id];
    if (!room || !actor) return;

    const resolvedMode: 'local' | 'p2p' = mode === 'p2p' ? 'p2p' : 'local';
    room.lastActivityAt = Date.now();
    const addedItems: PlaylistItem[] = [];
    const batch = tracks.slice(0, 50);

    for (const raw of batch) {
      if (!raw || typeof raw !== 'object') continue;
      const cleanName =
        typeof raw.originalName === 'string'
          ? path.basename(raw.originalName).replace(/[\r\n]+/g, ' ').trim().slice(0, 180)
          : '';
      const size = Number(raw.size);
      if (!cleanName || !Number.isFinite(size) || size <= 0) continue;

      const ext = path.extname(cleanName).toLowerCase();
      const rawId = typeof raw.id === 'string' ? raw.id.trim() : '';
      const prefix = resolvedMode === 'p2p' ? 'p2p_' : 'loc_';
      const itemId = isValidFileId(rawId)
        ? rawId
        : `${prefix}${uuidv4().replace(/-/g, '').slice(0, 16)}`;
      if (room.playlist.some((p) => p.id === itemId)) continue;

      const mimeType =
        typeof raw.mimeType === 'string' && raw.mimeType.startsWith('video/')
          ? raw.mimeType.slice(0, 64)
          : ext === '.webm'
          ? 'video/webm'
          : ext === '.ogg' || ext === '.ogv'
          ? 'video/ogg'
          : 'video/mp4';

      const fingerprint =
        typeof raw.fingerprint === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(raw.fingerprint)
          ? raw.fingerprint
          : undefined;

      const duration =
        typeof raw.duration === 'number' && Number.isFinite(raw.duration) && raw.duration > 0
          ? raw.duration
          : undefined;

      const item: PlaylistItem = {
        id: itemId,
        originalName: cleanName,
        filename: '',
        size: Math.floor(size),
        mimeType,
        duration,
        sourceMode: resolvedMode,
        fingerprint,
      };
      room.playlist.push(item);
      addedItems.push(item);
    }

    if (addedItems.length === 0) return;

    io.to(currentRoomId).emit('playlist:updated', {
      playlist: room.playlist,
      currentTrackIndex: room.currentTrackIndex,
    });

    const adderName = actor.nickname || 'Участник';
    const noticeText =
      resolvedMode === 'p2p'
        ? addedItems.length === 1
          ? `📡 ${adderName} запустил P2P-раздачу (без загрузки на сервер): "${addedItems[0].originalName}"`
          : `📡 ${adderName} запустил P2P-раздачу видео (${addedItems.length} шт.) напрямую между участниками`
        : addedItems.length === 1
        ? `📁 ${adderName} добавил локальное видео (без загрузки на сервер): "${addedItems[0].originalName}"`
        : `📁 ${adderName} добавил локальных видео (без загрузки на сервер): ${addedItems.length} шт.`;

    io.to(currentRoomId).emit('chat:message', {
      id: uuidv4(),
      userId: 'system',
      nickname: 'Система',
      text: noticeText,
      timestamp: Date.now(),
      type: 'system',
    });
  });

  // Playlist: Reorder (any room participant)
  socket.on('host:reorder_playlist', ({ newOrderIds }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || !room.users[socket.id]) return;

    const currentTrack = room.playlist[room.currentTrackIndex];
    const itemMap = new Map(room.playlist.map((item) => [item.id, item]));
    const reordered: PlaylistItem[] = [];

    for (const id of newOrderIds) {
      const item = itemMap.get(id);
      if (item) {
        reordered.push(item);
      }
    }

    if (reordered.length === room.playlist.length) {
      room.playlist = reordered;
      if (currentTrack) {
        const newIndex = room.playlist.findIndex((item) => item.id === currentTrack.id);
        if (newIndex !== -1) room.currentTrackIndex = newIndex;
      }

      io.to(currentRoomId).emit('playlist:updated', {
        playlist: room.playlist,
        currentTrackIndex: room.currentTrackIndex,
      });
    }
  });

  // Playlist: Delete Track (any room participant)
  socket.on('host:delete_track', async ({ fileId }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || !room.users[socket.id]) return;

    const index = room.playlist.findIndex((item) => item.id === fileId);
    if (index === -1) return;

    const [deletedItem] = room.playlist.splice(index, 1);
    room.lastActivityAt = Date.now();

    // Asynchronously delete local file if present on server disk (skip for local/p2p tracks)
    if (deletedItem.sourceMode !== 'local' && deletedItem.sourceMode !== 'p2p' && deletedItem.filename) {
      const roomDir = getRoomStorageDir(currentRoomId);
      const filePath = path.resolve(roomDir, path.basename(deletedItem.filename));
      if (filePath.startsWith(roomDir + path.sep)) {
        await fsPromises.unlink(filePath).catch(() => {});
      }
    }

    // Adjust track index if needed
    if (room.currentTrackIndex >= room.playlist.length) {
      room.currentTrackIndex = Math.max(0, room.playlist.length - 1);
    }

    io.to(currentRoomId).emit('playlist:updated', {
      playlist: room.playlist,
      currentTrackIndex: room.currentTrackIndex,
    });

    io.to(currentRoomId).emit('chat:message', {
      id: uuidv4(),
      userId: 'system',
      nickname: 'Система',
      text: `Трек "${deletedItem.originalName}" удален из плейлиста`,
      timestamp: Date.now(),
      type: 'system',
    });
  });

  // Host: Transfer Host
  socket.on('host:transfer_host', ({ newHostUserId }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || room.hostId !== socket.id) return;

    const targetUser = room.users[newHostUserId];
    if (!targetUser) return;

    const oldHost = room.users[room.hostId];
    if (oldHost) oldHost.isHost = false;

    room.hostId = newHostUserId;
    targetUser.isHost = true;

    io.to(currentRoomId).emit('room:host_changed', { hostId: newHostUserId });
    io.to(currentRoomId).emit('chat:message', {
      id: uuidv4(),
      userId: 'system',
      nickname: 'Система',
      text: `👑 Хост передал права пользователю ${targetUser.nickname}`,
      timestamp: Date.now(),
      type: 'system',
    });
  });

  // Ready Check: Host start / cancel & Client confirm
  socket.on('host:start_ready_check', () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || room.hostId !== socket.id) return;

    const actor = room.users[socket.id];
    room.lastActivityAt = Date.now();
    room.readyCheck = {
      id: uuidv4(),
      startedBy: actor?.nickname || 'Хост',
      startedAt: Date.now(),
      readyUserIds: [socket.id],
    };

    io.to(currentRoomId).emit('room:ready_check_updated', room.readyCheck);
    io.to(currentRoomId).emit('chat:message', {
      id: uuidv4(),
      userId: 'system',
      nickname: 'Система',
      text: '🍿 Хост запустил проверку готовности «Все на месте?»',
      timestamp: Date.now(),
      type: 'system',
    });
  });

  socket.on('host:cancel_ready_check', () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || room.hostId !== socket.id || !room.readyCheck) return;

    room.readyCheck = null;
    io.to(currentRoomId).emit('room:ready_check_updated', null);
  });

  socket.on('client:ready_confirm', () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || !room.readyCheck || !room.users[socket.id]) return;

    if (!room.readyCheck.readyUserIds.includes(socket.id)) {
      room.readyCheck.readyUserIds.push(socket.id);
      room.lastActivityAt = Date.now();
      io.to(currentRoomId).emit('room:ready_check_updated', room.readyCheck);
    }
  });

  // Host: Pin / Unpin Chat Message
  socket.on('host:pin_message', ({ messageId, text, nickname, hasMedia, mediaKind, isSticker }) => {
    if (!currentRoomId || typeof messageId !== 'string' || !messageId) return;
    const room = rooms.get(currentRoomId);
    if (!room || room.hostId !== socket.id) return;

    const actor = room.users[socket.id];
    const safeText = (typeof text === 'string' ? text : '').replace(/[\r\n]+/g, ' ').trim().slice(0, 180);
    const safeNick = (typeof nickname === 'string' ? nickname : '').trim().slice(0, 24) || 'Участник';
    const validMediaKind =
      mediaKind === 'image' || mediaKind === 'video' || mediaKind === 'audio'
        ? mediaKind
        : undefined;

    room.lastActivityAt = Date.now();
    room.pinnedMessage = {
      id: messageId.slice(0, 64),
      nickname: safeNick,
      text: safeText,
      pinnedBy: actor?.nickname || 'Хост',
      pinnedAt: Date.now(),
      hasMedia: Boolean(hasMedia),
      mediaKind: validMediaKind,
      isSticker: Boolean(isSticker),
    };

    io.to(currentRoomId).emit('chat:pinned_updated', room.pinnedMessage);
    io.to(currentRoomId).emit('chat:message', {
      id: uuidv4(),
      userId: 'system',
      nickname: 'Система',
      text: `📌 Хост закрепил сообщение от ${safeNick}`,
      timestamp: Date.now(),
      type: 'system',
    });
  });

  socket.on('host:unpin_message', () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || room.hostId !== socket.id || !room.pinnedMessage) return;

    room.pinnedMessage = null;
    io.to(currentRoomId).emit('chat:pinned_updated', null);
  });

  // Smart Buffer Barrier: Client Buffering Start
  socket.on('client:buffering_start', () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room) return;

    const user = room.users[socket.id];
    if (!user) return;

    user.isBuffering = true;

    if (room.playbackState.isPlaying && !room.playbackState.isSystemPausedForBuffering) {
      // Calculate current playback time
      const elapsed = (Date.now() - room.playbackState.lastUpdatedServerTime) / 1000;
      room.playbackState.currentTime += elapsed;
      room.playbackState.isPlaying = false;
      room.playbackState.isSystemPausedForBuffering = true;
      room.playbackState.lastUpdatedServerTime = Date.now();

      const waitingForUsers = Object.values(room.users)
        .filter((u) => u.isBuffering)
        .map((u) => u.nickname);

      io.to(currentRoomId).emit('sync:buffering_wait', { waitingForUsers });
      io.to(currentRoomId).emit('sync:pause', {
        currentTime: room.playbackState.currentTime,
      });
    }
  });

  // Smart Buffer Barrier: Client Buffering End
  socket.on('client:buffering_end', () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room) return;

    const user = room.users[socket.id];
    if (!user) return;

    user.isBuffering = false;

    if (room.playbackState.isSystemPausedForBuffering) {
      const stillBuffering = Object.values(room.users).some((u) => u.isBuffering);
      if (!stillBuffering) {
        room.playbackState.isSystemPausedForBuffering = false;
        room.playbackState.isPlaying = true;
        room.playbackState.lastUpdatedServerTime = Date.now();

        io.to(currentRoomId).emit('sync:buffering_resolved');
        io.to(currentRoomId).emit('sync:play', {
          currentTime: room.playbackState.currentTime,
          serverTimestamp: Date.now(),
        });
      }
    }
  });

  // Track user playback progress (what second each user is watching)
  socket.on('client:progress', ({ currentTime }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room) return;

    const user = room.users[socket.id];
    if (user) {
      user.currentTime = currentTime;
      socket.to(currentRoomId).emit('users:progress', {
        userId: socket.id,
        currentTime,
      });
    }
  });

  // Track which playlist tracks each participant has attached locally (0 MB local copy mode)
  socket.on('client:local_ready_state', ({ readyTrackIds, mismatchTrackIds }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room) return;

    const user = room.users[socket.id];
    if (!user) return;

    const validTrackIds = new Set(room.playlist.map((t) => t.id));
    const cleanReady = Array.isArray(readyTrackIds)
      ? Array.from(
          new Set(
            readyTrackIds.filter(
              (id): id is string => typeof id === 'string' && validTrackIds.has(id)
            )
          )
        ).slice(0, 100)
      : [];
    const readySet = new Set(cleanReady);
    const cleanMismatch = Array.isArray(mismatchTrackIds)
      ? Array.from(
          new Set(
            mismatchTrackIds.filter(
              (id): id is string => typeof id === 'string' && readySet.has(id)
            )
          )
        ).slice(0, 100)
      : [];

    user.localReadyTrackIds = cleanReady;
    user.localMismatchTrackIds = cleanMismatch;

    io.to(currentRoomId).emit('room:user_local_state', {
      userId: socket.id,
      readyTrackIds: cleanReady,
      mismatchTrackIds: cleanMismatch,
    });
  });

  // Track which playlist items a peer can seed in the P2P swarm (full or partial chunks)
  socket.on('client:p2p_seed_state', ({ seedTrackIds }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room) return;

    const user = room.users[socket.id];
    if (!user) return;

    const validTrackIds = new Set(room.playlist.map((t) => t.id));
    const cleanSeeds = Array.isArray(seedTrackIds)
      ? Array.from(
          new Set(
            seedTrackIds.filter(
              (id): id is string => typeof id === 'string' && validTrackIds.has(id)
            )
          )
        ).slice(0, 100)
      : [];

    user.p2pSeedTrackIds = cleanSeeds;

    io.to(currentRoomId).emit('room:user_p2p_state', {
      userId: socket.id,
      seedTrackIds: cleanSeeds,
    });
  });

  // Relay WebRTC P2P DataChannel signaling (SDP offer/answer + ICE) within the same room
  socket.on('p2p:signal', (payload) => {
    if (!currentRoomId || !payload || typeof payload !== 'object') return;
    const room = rooms.get(currentRoomId);
    if (!room || !room.users[socket.id]) return;

    const { targetUserId, type, sdp, candidate } = payload;
    if (
      typeof targetUserId !== 'string' ||
      targetUserId === socket.id ||
      !room.users[targetUserId]
    ) {
      return;
    }
    if (type !== 'offer' && type !== 'answer' && type !== 'ice-candidate') return;

    io.to(targetUserId).emit('p2p:signal', {
      fromUserId: socket.id,
      type,
      sdp,
      candidate,
    });
  });

  // Pure relay for client-throttled collaborative video drawing batches (0 server canvas CPU)
  socket.on('draw:points', (payload) => {
    if (!currentRoomId || !payload || typeof payload !== 'object') return;
    const room = rooms.get(currentRoomId);
    if (!room) return;
    const user = room.users[socket.id];
    if (!user) return;

    const { strokeId, color, points } = payload;
    if (typeof strokeId !== 'string' || !strokeId || !Array.isArray(points) || points.length === 0) {
      return;
    }

    const safeColor =
      typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#f43f5e';
    const cleanPoints: Array<{ x: number; y: number }> = [];
    const limit = Math.min(points.length, 50);

    for (let i = 0; i < limit; i++) {
      const pt = points[i];
      if (!pt || typeof pt.x !== 'number' || typeof pt.y !== 'number') continue;
      if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
      cleanPoints.push({
        x: Math.max(0, Math.min(1, pt.x)),
        y: Math.max(0, Math.min(1, pt.y)),
      });
    }

    if (cleanPoints.length === 0) return;

    socket.to(currentRoomId).emit('draw:points', {
      strokeId: strokeId.slice(0, 48),
      userId: socket.id,
      nickname: user.nickname,
      color: safeColor,
      points: cleanPoints,
    });
  });

  // Host: Close Room (Immediate purge of all data and files)
  socket.on('host:close_room', () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || room.hostId !== socket.id) return;
    console.log(`[WatchParty] Host triggered room closure: ${currentRoomId}`);
    purgeRoom(currentRoomId, 'Хост закрыл комнату. Все видеофайлы и данные удалены.');
  });

  // Chat message
  socket.on('chat:send', ({ text, replyTo, stickerId }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room) return;

    const user = room.users[socket.id];
    if (!user) return;
    room.lastActivityAt = Date.now();

    const cleanReplyTo = sanitizeReplyTo(replyTo);

    // Handle Telegram-style instant sticker message (any valid sticker across all packs)
    const stickerUrl = resolveDynamicStickerUrl(stickerId);
    if (stickerUrl && typeof stickerId === 'string') {
      const messageId = uuidv4();
      const stickerMsg: ChatMessage = {
        id: messageId,
        userId: socket.id,
        nickname: user.nickname,
        prefix: user.prefix,
        text: '',
        timestamp: Date.now(),
        type: 'message',
        stickerId,
        stickerUrl,
        replyTo: cleanReplyTo,
      };
      registerChatMessage(currentRoomId, messageId, socket.id);
      io.to(currentRoomId).emit('chat:message', stickerMsg);
      return;
    }

    const cleanText = (text || '').trim().slice(0, 500);
    if (!cleanText) return;

    const messageId = uuidv4();
    const message: ChatMessage = {
      id: messageId,
      userId: socket.id,
      nickname: user.nickname,
      prefix: user.prefix,
      text: cleanText,
      timestamp: Date.now(),
      type: 'message',
      replyTo: cleanReplyTo,
    };

    registerChatMessage(currentRoomId, messageId, socket.id);
    io.to(currentRoomId).emit('chat:message', message);

    if (cleanReplyTo) {
      const targetNick = room.users[cleanReplyTo.userId]?.nickname || cleanReplyTo.nickname;
      const actionText = buildReplyActionText(user.nickname, targetNick, cleanText);
      if (actionText) {
        io.to(currentRoomId).emit('chat:message', {
          id: uuidv4(),
          userId: 'system',
          nickname: 'Реакция',
          text: actionText,
          timestamp: Date.now(),
          type: 'action',
        });
      }
    }
  });

  // Edit own chat message
  socket.on('chat:edit', ({ messageId, text }) => {
    if (!currentRoomId || !messageId) return;
    const room = rooms.get(currentRoomId);
    if (!room) return;

    const roomMsgs = chatMessageRegistry.get(currentRoomId);
    const entry = roomMsgs?.get(messageId);
    if (!entry || entry.userId !== socket.id) return;

    const cleanText = (typeof text === 'string' ? text : '').trim().slice(0, 500);
    if (!cleanText && !entry.mediaId) return;

    const editedAt = Date.now();
    io.to(currentRoomId).emit('chat:edited', {
      messageId,
      text: cleanText,
      editedAt,
    });

    if (room.pinnedMessage && room.pinnedMessage.id === messageId) {
      room.pinnedMessage.text = cleanText.replace(/[\r\n]+/g, ' ').slice(0, 180);
      io.to(currentRoomId).emit('chat:pinned_updated', room.pinnedMessage);
    }
  });

  // Delete own chat message
  socket.on('chat:delete', ({ messageId }) => {
    if (!currentRoomId || !messageId) return;
    const room = rooms.get(currentRoomId);
    if (!room) return;

    const roomMsgs = chatMessageRegistry.get(currentRoomId);
    const entry = roomMsgs?.get(messageId);
    if (!entry || entry.userId !== socket.id) return;

    roomMsgs!.delete(messageId);

    if (entry.mediaId) {
      const mediaIdx = room.chatMediaFiles.findIndex((m) => m.id === entry.mediaId);
      if (mediaIdx !== -1) {
        const [removed] = room.chatMediaFiles.splice(mediaIdx, 1);
        room.chatMediaTotalBytes = Math.max(0, room.chatMediaTotalBytes - removed.size);
        fsPromises.unlink(removed.filePath).catch(() => {});
      }
    }

    io.to(currentRoomId).emit('chat:deleted', { messageId });

    if (room.pinnedMessage && room.pinnedMessage.id === messageId) {
      room.pinnedMessage = null;
      io.to(currentRoomId).emit('chat:pinned_updated', null);
    }
  });

  // Upload progress broadcast (throttled on client, any room participant)
  socket.on('upload:progress', ({ fileId, fileName, percent, status }) => {
    if (!currentRoomId || !fileId) return;
    const room = rooms.get(currentRoomId);
    if (!room || !room.users[socket.id]) return;

    const user = room.users[socket.id];
    const validStatus =
      status === 'uploading' || status === 'retrying' || status === 'error' || status === 'completed'
        ? status
        : 'uploading';
    const clampedPercent = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
    const safeName = (typeof fileName === 'string' ? fileName : 'video')
      .replace(/[\r\n]+/g, ' ')
      .trim()
      .slice(0, 80);

    room.activeUpload = {
      fileId: String(fileId).slice(0, 64),
      fileName: safeName || 'Видео',
      percent: clampedPercent,
      status: validStatus,
      uploaderName: user?.nickname,
    };

    io.to(currentRoomId).emit('upload:progress', room.activeUpload);
  });

  socket.on('upload:clear', ({ fileId }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || !room.users[socket.id]) return;

    if (!fileId || room.activeUpload?.fileId === fileId) {
      room.activeUpload = null;
      io.to(currentRoomId).emit('upload:progress', null);
    }
  });

  // Typing indicator broadcast (excludes sender)
  socket.on('chat:typing', ({ isTyping }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room) return;
    const user = room.users[socket.id];
    if (!user) return;

    socket.to(currentRoomId).emit('chat:typing', {
      userId: socket.id,
      nickname: user.nickname,
      isTyping: Boolean(isTyping),
    });
  });

  // Floating small emoji over video (max 5 active per room)
  socket.on('chat:floating_emoji', ({ emoji }) => {
    if (!currentRoomId || typeof emoji !== 'string') return;
    const room = rooms.get(currentRoomId);
    if (!room) return;
    const user = room.users[socket.id];
    if (!user) return;

    const cleanEmoji = emoji.trim().slice(0, 12);
    if (!cleanEmoji) return;

    const now = Date.now();
    const active = (roomFloatingEmojis.get(currentRoomId) || []).filter((exp) => exp > now);
    if (active.length >= MAX_ROOM_FLOATING_EMOJIS) {
      roomFloatingEmojis.set(currentRoomId, active);
      return;
    }

    active.push(now + FLOATING_EMOJI_TTL_MS);
    roomFloatingEmojis.set(currentRoomId, active);

    io.to(currentRoomId).emit('chat:floating_emoji', {
      id: uuidv4(),
      emoji: cleanEmoji,
      nickname: user.nickname,
      xPercent: 72 + Math.random() * 20,
    });
  });

  // ---------------------------------------------------------------------------
  // 3D Cinema Room (seats, avatars, throttled head look, validated actions)
  // ---------------------------------------------------------------------------
  const CINEMA_3D_ALLOWED_ACTIONS = new Set<Cinema3DActionId>(
    CINEMA_3D_ACTIONS.map((a) => a.id)
  );
  const CINEMA_3D_PAIR_POSES = new Set<Cinema3DPoseId>(
    CINEMA_3D_POSES.filter((p) => p.mode === 'pair').map((p) => p.id)
  );
  let lastHeadLookEmitAt = 0;
  let lastCinemaActionAt = 0;

  const findFreeSeatForRoom = (
    roomType: Cinema3DRoomType,
    participants: Record<string, Cinema3DParticipant>
  ): number | null => {
    const maxSeats = getCinema3DMaxSeats(roomType);
    const taken = new Set<number>(Object.values(participants).map((p) => p.seatIndex));
    if (taken.size >= maxSeats) return null;

    let preferredOrder: number[];
    if (roomType === 'cabin') {
      preferredOrder = [0, 1];
    } else if (roomType === 'rooftop') {
      preferredOrder = [2, 3, 1, 4, 0, 5, 8, 9, 7, 10, 6, 11];
    } else if (roomType === 'campfire') {
      preferredOrder = [3, 4, 2, 5, 1, 6, 0, 7];
    } else {
      preferredOrder = [24, 25, 23, 26, 22, 27, 14, 15, 34, 35, 13, 16, 33, 36, 21, 28];
    }
    for (const idx of preferredOrder) {
      if (idx >= 0 && idx < maxSeats && !taken.has(idx)) return idx;
    }
    for (let i = 0; i < maxSeats; i++) {
      if (!taken.has(i)) return i;
    }
    return null;
  };

  socket.on('cinema3d:create_room', ({ roomType, theme }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || !room.users[socket.id]) return;
    if (room.hostId !== socket.id) {
      socket.emit('error:notification', { message: 'Только хост может создать 3D-комнату.' });
      return;
    }
    if (!CINEMA_3D_ALLOWED_ROOM_TYPES.has(roomType)) return;

    const cleanTheme = sanitizeCinema3DTheme(roomType, theme);
    const hostUser = room.users[socket.id];
    const meta = getCinema3DRoomMeta(roomType);
    const session: Cinema3DRoomSession = {
      roomType,
      theme: cleanTheme,
      createdBy: socket.id,
      createdByNickname: hostUser.nickname,
      createdAt: Date.now(),
    };
    room.cinema3dRoom = session;
    room.cinema3dParticipants = {};

    io.to(currentRoomId).emit('cinema3d:room_updated', {
      room: session,
      participants: room.cinema3dParticipants,
    });

    const themeInfo = CINEMA_3D_THEME_LABELS[cleanTheme];
    const inviteMsg: ChatMessage = {
      id: uuidv4(),
      userId: 'system',
      nickname: 'Система',
      text: `${meta.emoji} ${hostUser.nickname} создал(а) 3D-комнату «${meta.name}» (${themeInfo.emoji} ${themeInfo.label})`,
      timestamp: Date.now(),
      type: 'system',
      cinema3dInvite: {
        roomType,
        roomName: meta.name,
        roomEmoji: meta.emoji,
        theme: cleanTheme,
        maxSeats: meta.maxSeats,
        createdByNickname: hostUser.nickname,
      },
    };
    io.to(currentRoomId).emit('chat:message', inviteMsg);
  });

  socket.on('cinema3d:close_room', () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || !room.users[socket.id]) return;
    if (room.hostId !== socket.id) {
      socket.emit('error:notification', { message: 'Только хост может закрыть 3D-комнату.' });
      return;
    }
    if (!room.cinema3dRoom) return;

    const oldMeta = getCinema3DRoomMeta(room.cinema3dRoom.roomType);
    room.cinema3dRoom = null;
    room.cinema3dParticipants = {};
    io.to(currentRoomId).emit('cinema3d:room_updated', {
      room: null,
      participants: {},
    });
    io.to(currentRoomId).emit('chat:message', {
      id: uuidv4(),
      userId: 'system',
      nickname: 'Система',
      text: `Хост закрыл 3D-комнату «${oldMeta.name}».`,
      timestamp: Date.now(),
      type: 'system',
    });
  });

  socket.on('cinema3d:set_theme', ({ theme }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || !room.users[socket.id] || !room.cinema3dRoom) return;
    if (room.hostId !== socket.id) {
      socket.emit('error:notification', { message: 'Только хост может менять тему 3D-комнаты.' });
      return;
    }
    const cleanTheme = sanitizeCinema3DTheme(room.cinema3dRoom.roomType, theme);
    room.cinema3dRoom = { ...room.cinema3dRoom, theme: cleanTheme };
    io.to(currentRoomId).emit('cinema3d:room_updated', {
      room: room.cinema3dRoom,
      participants: room.cinema3dParticipants,
    });
  });

  socket.on('cinema3d:join', (payload) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || !room.users[socket.id]) return;
    if (!room.cinema3dParticipants) room.cinema3dParticipants = {};

    if (!room.cinema3dRoom) {
      socket.emit('cinema3d:state', { room: null, participants: {} });
      return;
    }

    const roomType = room.cinema3dRoom.roomType;
    const existing = room.cinema3dParticipants[socket.id];
    const cleanAvatar = sanitizeCinema3DAvatar(payload?.avatar || existing?.avatar);

    if (!existing) {
      const freeSeat = findFreeSeatForRoom(roomType, room.cinema3dParticipants);
      if (freeSeat === null) {
        const maxSeats = getCinema3DMaxSeats(roomType);
        socket.emit('cinema3d:room_full', { roomType, maxSeats });
        socket.emit('error:notification', {
          message: `3D-комната заполнена (макс. ${maxSeats} места).`,
        });
        socket.emit('cinema3d:state', {
          room: room.cinema3dRoom,
          participants: room.cinema3dParticipants,
        });
        return;
      }
      const participant: Cinema3DParticipant = {
        userId: socket.id,
        seatIndex: freeSeat,
        avatar: cleanAvatar,
        headYaw: 0,
        headPitch: 0,
        pose: roomType === 'cabin' ? 'sit_chill' : undefined,
      };
      room.cinema3dParticipants[socket.id] = participant;
      socket.emit('cinema3d:state', {
        room: room.cinema3dRoom,
        participants: room.cinema3dParticipants,
      });
      socket.to(currentRoomId).emit('cinema3d:participant_updated', {
        userId: socket.id,
        participant,
      });
    } else {
      const participant: Cinema3DParticipant = { ...existing, avatar: cleanAvatar };
      room.cinema3dParticipants[socket.id] = participant;
      socket.emit('cinema3d:state', {
        room: room.cinema3dRoom,
        participants: room.cinema3dParticipants,
      });
      socket.to(currentRoomId).emit('cinema3d:participant_updated', {
        userId: socket.id,
        participant,
      });
    }
  });

  socket.on('cinema3d:leave', () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room?.cinema3dParticipants?.[socket.id]) return;
    delete room.cinema3dParticipants[socket.id];
    io.to(currentRoomId).emit('cinema3d:participant_left', { userId: socket.id });
    // If remaining cabin occupant had a paired pose, gracefully reset them to solo lounge pose
    if (room.cinema3dRoom?.roomType === 'cabin') {
      const remaining = Object.values(room.cinema3dParticipants);
      if (remaining.length === 1 && remaining[0].pose && CINEMA_3D_PAIR_POSES.has(remaining[0].pose)) {
        remaining[0].pose = 'sit_chill';
        io.to(currentRoomId).emit('cinema3d:participant_updated', {
          userId: remaining[0].userId,
          participant: remaining[0],
        });
      }
    }
  });

  socket.on('cinema3d:select_seat', ({ seatIndex }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || !room.users[socket.id] || !room.cinema3dRoom) return;
    if (!room.cinema3dParticipants) room.cinema3dParticipants = {};

    const maxSeats = getCinema3DMaxSeats(room.cinema3dRoom.roomType);
    const idx = Math.floor(Number(seatIndex));
    if (!Number.isFinite(idx) || idx < 0 || idx >= maxSeats) return;

    const occupiedByOther = Object.values(room.cinema3dParticipants).some(
      (p) => p.userId !== socket.id && p.seatIndex === idx
    );
    if (occupiedByOther) {
      socket.emit('error:notification', { message: 'Это место уже занято.' });
      socket.emit('cinema3d:state', {
        room: room.cinema3dRoom,
        participants: room.cinema3dParticipants,
      });
      return;
    }

    let self = room.cinema3dParticipants[socket.id];
    if (!self) {
      if (Object.keys(room.cinema3dParticipants).length >= maxSeats) {
        socket.emit('cinema3d:room_full', { roomType: room.cinema3dRoom.roomType, maxSeats });
        return;
      }
      self = {
        userId: socket.id,
        seatIndex: idx,
        avatar: sanitizeCinema3DAvatar(null),
        headYaw: 0,
        headPitch: 0,
        pose: room.cinema3dRoom.roomType === 'cabin' ? 'sit_chill' : undefined,
      };
      room.cinema3dParticipants[socket.id] = self;
    } else {
      self.seatIndex = idx;
    }

    io.to(currentRoomId).emit('cinema3d:participant_updated', {
      userId: socket.id,
      participant: self,
    });
  });

  socket.on('cinema3d:set_pose', ({ pose }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || !room.users[socket.id] || !room.cinema3dRoom) return;
    if (room.cinema3dRoom.roomType !== 'cabin') return;
    if (!CINEMA_3D_ALLOWED_POSES.has(pose)) return;

    const self = room.cinema3dParticipants?.[socket.id];
    if (!self) return;

    const isPair = CINEMA_3D_PAIR_POSES.has(pose);
    const others = Object.values(room.cinema3dParticipants).filter((p) => p.userId !== socket.id);

    if (isPair) {
      if (others.length === 0) {
        socket.emit('error:notification', {
          message: 'Для парной позы нужно, чтобы второй участник зашёл в домик.',
        });
        return;
      }
      self.pose = pose;
      const partner = others[0];
      partner.pose = pose;
      io.to(currentRoomId).emit('cinema3d:participant_updated', {
        userId: self.userId,
        participant: self,
      });
      io.to(currentRoomId).emit('cinema3d:participant_updated', {
        userId: partner.userId,
        participant: partner,
      });
    } else {
      self.pose = pose;
      io.to(currentRoomId).emit('cinema3d:participant_updated', {
        userId: self.userId,
        participant: self,
      });
      // If partner was in a paired pose, switch them back to solo relaxed lounge pose
      for (const other of others) {
        if (other.pose && CINEMA_3D_PAIR_POSES.has(other.pose)) {
          other.pose = 'sit_chill';
          io.to(currentRoomId).emit('cinema3d:participant_updated', {
            userId: other.userId,
            participant: other,
          });
        }
      }
    }
  });

  socket.on('cinema3d:update_avatar', ({ avatar }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || !room.users[socket.id] || !room.cinema3dRoom) return;
    if (!room.cinema3dParticipants) room.cinema3dParticipants = {};

    const cleanAvatar = sanitizeCinema3DAvatar(avatar);
    let self = room.cinema3dParticipants[socket.id];
    if (!self) {
      const freeSeat = findFreeSeatForRoom(room.cinema3dRoom.roomType, room.cinema3dParticipants);
      if (freeSeat === null) return;
      self = {
        userId: socket.id,
        seatIndex: freeSeat,
        avatar: cleanAvatar,
        headYaw: 0,
        headPitch: 0,
        pose: room.cinema3dRoom.roomType === 'cabin' ? 'sit_chill' : undefined,
      };
      room.cinema3dParticipants[socket.id] = self;
    } else {
      self.avatar = cleanAvatar;
    }

    io.to(currentRoomId).emit('cinema3d:participant_updated', {
      userId: socket.id,
      participant: self,
    });
  });

  socket.on('cinema3d:head_look', ({ yaw, pitch }) => {
    if (!currentRoomId) return;
    const now = Date.now();
    if (now - lastHeadLookEmitAt < 90) return; // <= ~11 Hz rate limit
    lastHeadLookEmitAt = now;

    const room = rooms.get(currentRoomId);
    const self = room?.cinema3dParticipants?.[socket.id];
    if (!self) return;

    const safeYaw = Math.max(-1.45, Math.min(1.45, Number(yaw) || 0));
    const safePitch = Math.max(-0.85, Math.min(0.85, Number(pitch) || 0));
    self.headYaw = safeYaw;
    self.headPitch = safePitch;

    socket.to(currentRoomId).emit('cinema3d:head_look', {
      userId: socket.id,
      yaw: safeYaw,
      pitch: safePitch,
    });
  });

  socket.on('cinema3d:action', ({ action, targetUserId }) => {
    if (!currentRoomId) return;
    const now = Date.now();
    if (now - lastCinemaActionAt < 450) return;
    if (!CINEMA_3D_ALLOWED_ACTIONS.has(action)) return;

    const room = rooms.get(currentRoomId);
    if (!room || !room.users[socket.id] || !room.cinema3dParticipants || !room.cinema3dRoom) return;
    const fromP = room.cinema3dParticipants[socket.id];
    if (!fromP) return;

    lastCinemaActionAt = now;
    const targetP =
      targetUserId && targetUserId !== socket.id
        ? room.cinema3dParticipants[targetUserId]
        : undefined;
    const fromUser = room.users[socket.id];
    const targetUser = targetP ? room.users[targetP.userId] : undefined;

    const isNeighbor = targetP
      ? isSameRowNeighbor(fromP.seatIndex, targetP.seatIndex, room.cinema3dRoom.roomType)
      : false;

    io.to(currentRoomId).emit('cinema3d:action_event', {
      id: uuidv4(),
      fromUserId: socket.id,
      fromNickname: fromUser.nickname,
      targetUserId: targetP?.userId,
      targetNickname: targetUser?.nickname,
      action,
      isNeighbor,
      timestamp: now,
    });
  });

  // Disconnect & Auto Host Migration
  socket.on('disconnect', () => {
    leaveCurrentVideoRoom();
    leaveChatRoom();
    leaveP2PRoom();
    leaveYtRoom();
    if (onlineAppUsers.delete(socket.id)) {
      broadcastAppUsers();
    }
  });
});

// -----------------------------------------------------------------------------
// Vite Dev Server / Static Hosting Integration
// -----------------------------------------------------------------------------
async function startServer() {
  const isProduction = process.env.NODE_ENV === 'production' || process.argv.includes('--prod');

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    const indexHtmlPath = path.join(distPath, 'index.html');
    if (!fs.existsSync(indexHtmlPath)) {
      console.error(
        `[WatchParty Server] ОШИБКА: Файл ${indexHtmlPath} не найден! Убедитесь, что в Build Command выполняется "npm run build".`
      );
    }

    // Scan pre-compressed .br/.gz files once at startup (zero per-request fs.stat overhead on 0.1 vCPU)
    const precompressedFiles = new Set<string>();
    if (fs.existsSync(distPath)) {
      const scanDist = (dir: string, relBase = '') => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const rel = `${relBase}/${entry.name}`;
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            scanDist(full, rel);
          } else if (entry.name.endsWith('.br') || entry.name.endsWith('.gz')) {
            precompressedFiles.add(rel);
          }
        }
      };
      scanDist(distPath);
    }

    const staticMimeTypes: Record<string, string> = {
      '.js': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.html': 'text/html; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.json': 'application/json; charset=utf-8',
      '.tgs': 'application/gzip',
    };

    const getStaticCacheControl = (urlPath: string): string => {
      if (urlPath === '/index.html' || urlPath.endsWith('.html')) {
        return 'no-cache';
      }
      if (urlPath.startsWith('/assets/')) {
        return 'public, max-age=2592000, immutable';
      }
      if (urlPath.startsWith('/stickers/')) {
        return 'public, max-age=604800, immutable';
      }
      return 'public, max-age=86400';
    };

    // Serve pre-compressed .br / .gz assets with zero runtime CPU compression
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      const reqPath = req.path === '/' ? '/index.html' : req.path;
      if (reqPath.startsWith('/api/') || reqPath.startsWith('/socket.io/')) {
        return next();
      }

      const acceptEnc = String(req.headers['accept-encoding'] || '');
      let encoding: 'br' | 'gzip' | null = null;
      let compressedRel = '';

      if (acceptEnc.includes('br') && precompressedFiles.has(`${reqPath}.br`)) {
        encoding = 'br';
        compressedRel = `${reqPath}.br`;
      } else if (acceptEnc.includes('gzip') && precompressedFiles.has(`${reqPath}.gz`)) {
        encoding = 'gzip';
        compressedRel = `${reqPath}.gz`;
      }

      if (!encoding) return next();

      const resolvedPath = path.resolve(distPath, `.${compressedRel}`);
      if (!resolvedPath.startsWith(distPath + path.sep)) return next();

      const ext = path.extname(reqPath).toLowerCase();
      res.setHeader('Content-Encoding', encoding);
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Cache-Control', getStaticCacheControl(reqPath));
      if (staticMimeTypes[ext]) {
        res.setHeader('Content-Type', staticMimeTypes[ext]);
      }
      res.sendFile(resolvedPath);
    });

    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          const relUrl = '/' + path.relative(distPath, filePath).replace(/\\/g, '/');
          res.setHeader('Cache-Control', getStaticCacheControl(relUrl));
        },
      })
    );

    app.get('*', (req, res) => {
      const acceptEnc = String(req.headers['accept-encoding'] || '');
      if (acceptEnc.includes('br') && precompressedFiles.has('/index.html.br')) {
        res.setHeader('Content-Encoding', 'br');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(`${indexHtmlPath}.br`);
        return;
      }
      if (acceptEnc.includes('gzip') && precompressedFiles.has('/index.html.gz')) {
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(`${indexHtmlPath}.gz`);
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtmlPath);
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[WatchParty Server] Running on http://localhost:${PORT}`);
  });
}

startServer();
