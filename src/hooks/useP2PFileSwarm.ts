import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import type {
  ClientToServerEvents,
  P2PSignalPayload,
  PlaylistItem,
  ServerToClientEvents,
  User,
} from '../types/watchparty.ts';

export const P2P_PIECE_SIZE = 256 * 1024; // 256 KB logical piece
const P2P_FRAME_SIZE = 16 * 1024; // 16 KB WebRTC DataChannel frame (universally safe across browsers)
const MAX_IN_FLIGHT_PER_PEER = 3; // Pipelined requests per peer for high-RTT links
const DC_HIGH_WATERMARK = 384 * 1024;
const DC_LOW_THRESHOLD = 128 * 1024;
const PIECE_TIMEOUT_MS = 12000;

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
};

export interface P2PDownloadState {
  trackId: string;
  fileName: string;
  totalBytes: number;
  downloadedBytes: number;
  totalPieces: number;
  completedPieces: number;
  speedBps: number;
  etaSeconds: number;
  activePeers: number;
  status: 'connecting' | 'downloading' | 'paused' | 'error';
  errorMessage?: string;
}

interface ActiveDownloadTask {
  track: PlaylistItem;
  totalPieces: number;
  pieces: Array<Uint8Array | null>;
  completedCount: number;
  completedBytes: number;
  paused: boolean;
  inFlight: Map<
    number,
    {
      peerId: string;
      requestedAt: number;
      pieceLength: number;
      receivedBytes: number;
      frames: Map<number, Uint8Array>;
    }
  >;
  speedSamples: Array<{ time: number; bytes: number }>;
  speedBps: number;
}

interface PeerEntry {
  peerId: string;
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  makingOffer: boolean;
  ignoreOffer: boolean;
  pendingCandidates: RTCIceCandidateInit[];
  peerHave: Map<string, Set<number>>;
  peerFullSeed: Set<string>;
  sendQueue: Array<{ trackId: string; pieceIndex: number }>;
  isSending: boolean;
  inFlightCount: number;
}

type ControlMessage =
  | {
      t: 'hello';
      seeds: Array<{
        id: string;
        total: number;
        full?: boolean;
        bitset?: string;
      }>;
    }
  | { t: 'seed'; trackId: string; total: number }
  | { t: 'have'; trackId: string; i: number }
  | { t: 'req'; trackId: string; i: number }
  | { t: 'err'; trackId: string; i: number };

function encodeBitset(indices: Set<number>, totalPieces: number): string {
  const byteLen = Math.ceil(totalPieces / 8);
  const bytes = new Uint8Array(byteLen);
  indices.forEach((idx) => {
    if (idx >= 0 && idx < totalPieces) {
      bytes[idx >> 3] |= 1 << (idx & 7);
    }
  });
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function decodeBitset(b64: string, totalPieces: number): Set<number> {
  const result = new Set<number>();
  try {
    const binary = atob(b64);
    const maxBytes = Math.min(binary.length, Math.ceil(totalPieces / 8));
    for (let byteIdx = 0; byteIdx < maxBytes; byteIdx++) {
      const byteVal = binary.charCodeAt(byteIdx);
      if (byteVal === 0) continue;
      for (let bit = 0; bit < 8; bit++) {
        if ((byteVal & (1 << bit)) !== 0) {
          const pieceIdx = byteIdx * 8 + bit;
          if (pieceIdx < totalPieces) result.add(pieceIdx);
        }
      }
    }
  } catch {}
  return result;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function encodeBinaryFrame(
  trackId: string,
  pieceIndex: number,
  frameOffset: number,
  pieceLength: number,
  payload: Uint8Array
): ArrayBuffer {
  const idBytes = textEncoder.encode(trackId.slice(0, 64));
  const headerLen = 1 + idBytes.length + 12;
  const out = new Uint8Array(headerLen + payload.length);
  out[0] = idBytes.length;
  out.set(idBytes, 1);
  const view = new DataView(out.buffer);
  const metaOffset = 1 + idBytes.length;
  view.setUint32(metaOffset, pieceIndex, true);
  view.setUint32(metaOffset + 4, frameOffset, true);
  view.setUint32(metaOffset + 8, pieceLength, true);
  out.set(payload, headerLen);
  return out.buffer;
}

function decodeBinaryFrame(buf: ArrayBuffer): {
  trackId: string;
  pieceIndex: number;
  frameOffset: number;
  pieceLength: number;
  payload: Uint8Array;
} | null {
  if (buf.byteLength < 14) return null;
  const bytes = new Uint8Array(buf);
  const idLen = bytes[0];
  if (idLen <= 0 || idLen > 64 || 1 + idLen + 12 > bytes.length) return null;
  const trackId = textDecoder.decode(bytes.subarray(1, 1 + idLen));
  const view = new DataView(buf);
  const metaOffset = 1 + idLen;
  const pieceIndex = view.getUint32(metaOffset, true);
  const frameOffset = view.getUint32(metaOffset + 4, true);
  const pieceLength = view.getUint32(metaOffset + 8, true);
  const payload = bytes.subarray(metaOffset + 12);
  return { trackId, pieceIndex, frameOffset, pieceLength, payload };
}

interface UseP2PFileSwarmOptions {
  socketRef: React.MutableRefObject<Socket<ServerToClientEvents, ClientToServerEvents> | null>;
  isConnected: boolean;
  socketId: string;
  users: Record<string, User>;
  playlist: PlaylistItem[];
  onTrackCompleted: (track: PlaylistItem, file: File) => void;
}

export function useP2PFileSwarm({
  socketRef,
  isConnected,
  socketId,
  users,
  playlist,
  onTrackCompleted,
}: UseP2PFileSwarmOptions) {
  const [downloads, setDownloads] = useState<Record<string, P2PDownloadState>>({});
  const [seededTrackIdsState, setSeededTrackIdsState] = useState<string[]>([]);

  // Complete local/downloaded File references (read lazily via file.slice on demand)
  const sourceFilesRef = useRef<Map<string, File>>(new Map());
  // Active P2P download tasks (holding received pieces, which are also seeded to swarm!)
  const downloadsRef = useRef<Map<string, ActiveDownloadTask>>(new Map());
  // Active WebRTC peer connections by remote socket ID
  const peersRef = useRef<Map<string, PeerEntry>>(new Map());

  const socketIdRef = useRef(socketId);
  socketIdRef.current = socketId;
  const usersRef = useRef(users);
  usersRef.current = users;
  const playlistRef = useRef(playlist);
  playlistRef.current = playlist;
  const onTrackCompletedRef = useRef(onTrackCompleted);
  onTrackCompletedRef.current = onTrackCompleted;

  const lastSeedSyncRef = useRef<string>('');
  const lastUiSyncAtRef = useRef<number>(0);
  const scheduleAllRef = useRef<() => void>(() => {});

  const syncUiDownloads = useCallback((force = false) => {
    const now = Date.now();
    if (!force && now - lastUiSyncAtRef.current < 220) return;
    lastUiSyncAtRef.current = now;

    const next: Record<string, P2PDownloadState> = {};
    downloadsRef.current.forEach((task, trackId) => {
      let activePeersForTrack = 0;
      peersRef.current.forEach((peer) => {
        if (peer.dc?.readyState !== 'open') return;
        const hasAny =
          peer.peerFullSeed.has(trackId) || (peer.peerHave.get(trackId)?.size || 0) > 0;
        if (hasAny) activePeersForTrack++;
      });

      const remainingBytes = Math.max(0, task.track.size - task.completedBytes);
      const etaSeconds =
        task.speedBps > 0 ? Math.ceil(remainingBytes / task.speedBps) : 0;

      next[trackId] = {
        trackId,
        fileName: task.track.originalName,
        totalBytes: task.track.size,
        downloadedBytes: Math.min(task.track.size, task.completedBytes),
        totalPieces: task.totalPieces,
        completedPieces: task.completedCount,
        speedBps: task.paused ? 0 : task.speedBps,
        etaSeconds: task.paused ? 0 : etaSeconds,
        activePeers: activePeersForTrack,
        status: task.paused
          ? 'paused'
          : activePeersForTrack > 0 || task.completedCount > 0
          ? 'downloading'
          : 'connecting',
      };
    });

    setDownloads((prev) =>
      Object.keys(prev).length === 0 && Object.keys(next).length === 0 ? prev : next
    );
  }, []);

  const refreshSeedSummary = useCallback(() => {
    const playlistIds = new Set(playlistRef.current.map((t) => t.id));
    const seedIds = new Set<string>();

    sourceFilesRef.current.forEach((_, trackId) => {
      if (playlistIds.has(trackId)) seedIds.add(trackId);
    });
    downloadsRef.current.forEach((task, trackId) => {
      if (playlistIds.has(trackId) && task.completedCount > 0) {
        seedIds.add(trackId);
      }
    });

    const sorted = Array.from(seedIds).sort();
    setSeededTrackIdsState((prev) =>
      prev.length === sorted.length && prev.every((id, idx) => id === sorted[idx])
        ? prev
        : sorted
    );

    if (!isConnected || !socketRef.current) return;
    const serialized = sorted.join(',');
    if (serialized === lastSeedSyncRef.current) return;
    lastSeedSyncRef.current = serialized;
    socketRef.current.emit('client:p2p_seed_state', { seedTrackIds: sorted });
  }, [isConnected, socketRef]);

  const sendControl = useCallback((peer: PeerEntry, msg: ControlMessage) => {
    if (!peer.dc || peer.dc.readyState !== 'open') return;
    try {
      peer.dc.send(JSON.stringify(msg));
    } catch {}
  }, []);

  const broadcastControl = useCallback(
    (msg: ControlMessage) => {
      peersRef.current.forEach((peer) => {
        if (peer.dc?.readyState === 'open') {
          sendControl(peer, msg);
        }
      });
    },
    [sendControl]
  );

  const buildHelloSeeds = useCallback((): ControlMessage => {
    const seeds: Array<{ id: string; total: number; full?: boolean; bitset?: string }> = [];
    sourceFilesRef.current.forEach((file, id) => {
      const total = Math.max(1, Math.ceil(file.size / P2P_PIECE_SIZE));
      seeds.push({ id, total, full: true });
    });
    downloadsRef.current.forEach((task, id) => {
      if (sourceFilesRef.current.has(id) || task.completedCount === 0) return;
      const haveSet = new Set<number>();
      for (let i = 0; i < task.pieces.length; i++) {
        if (task.pieces[i]) haveSet.add(i);
      }
      seeds.push({
        id,
        total: task.totalPieces,
        bitset: encodeBitset(haveSet, task.totalPieces),
      });
    });
    return { t: 'hello', seeds };
  }, []);

  const readPieceBytes = useCallback(
    async (trackId: string, pieceIndex: number): Promise<Uint8Array | null> => {
      const fullFile = sourceFilesRef.current.get(trackId);
      if (fullFile) {
        const start = pieceIndex * P2P_PIECE_SIZE;
        if (start >= fullFile.size) return null;
        const end = Math.min(fullFile.size, start + P2P_PIECE_SIZE);
        const buf = await fullFile.slice(start, end).arrayBuffer();
        return new Uint8Array(buf);
      }

      const task = downloadsRef.current.get(trackId);
      if (task && pieceIndex >= 0 && pieceIndex < task.pieces.length) {
        return task.pieces[pieceIndex];
      }

      return null;
    },
    []
  );

  const pumpPeerSendQueue = useCallback(
    async (peer: PeerEntry) => {
      if (peer.isSending || !peer.dc || peer.dc.readyState !== 'open') return;
      peer.isSending = true;

      try {
        while (peer.sendQueue.length > 0 && peer.dc && peer.dc.readyState === 'open') {
          const req = peer.sendQueue.shift()!;
          const pieceBytes = await readPieceBytes(req.trackId, req.pieceIndex);
          if (!pieceBytes) {
            sendControl(peer, { t: 'err', trackId: req.trackId, i: req.pieceIndex });
            continue;
          }

          const dc = peer.dc;
          if (!dc || dc.readyState !== 'open') break;

          for (let off = 0; off < pieceBytes.length; off += P2P_FRAME_SIZE) {
            if (dc.readyState !== 'open') break;

            if (dc.bufferedAmount > DC_HIGH_WATERMARK) {
              await new Promise<void>((resolve) => {
                let done = false;
                const finish = () => {
                  if (done) return;
                  done = true;
                  dc.removeEventListener('bufferedamountlow', finish);
                  dc.removeEventListener('close', finish);
                  clearTimeout(timer);
                  resolve();
                };
                const timer = setTimeout(finish, 250);
                dc.addEventListener('bufferedamountlow', finish);
                dc.addEventListener('close', finish);
              });
            }

            if (dc.readyState !== 'open') break;
            const end = Math.min(pieceBytes.length, off + P2P_FRAME_SIZE);
            const frameBuf = encodeBinaryFrame(
              req.trackId,
              req.pieceIndex,
              off,
              pieceBytes.length,
              pieceBytes.subarray(off, end)
            );
            try {
              dc.send(frameBuf);
            } catch {
              break;
            }
          }
        }
      } finally {
        peer.isSending = false;
      }
    },
    [readPieceBytes, sendControl]
  );

  const handleCompletePiece = useCallback(
    (task: ActiveDownloadTask, pieceIndex: number, pieceBytes: Uint8Array, peerId: string) => {
      const peer = peersRef.current.get(peerId);
      if (peer && peer.inFlightCount > 0) {
        peer.inFlightCount = Math.max(0, peer.inFlightCount - 1);
      }

      if (!task.pieces[pieceIndex]) {
        task.pieces[pieceIndex] = pieceBytes;
        task.completedCount++;
        task.completedBytes += pieceBytes.length;

        const now = Date.now();
        task.speedSamples.push({ time: now, bytes: task.completedBytes });
        while (task.speedSamples.length > 2 && now - task.speedSamples[0].time > 3000) {
          task.speedSamples.shift();
        }
        const first = task.speedSamples[0];
        const last = task.speedSamples[task.speedSamples.length - 1];
        const dt = first && last ? (last.time - first.time) / 1000 : 0;
        if (dt >= 0.25) {
          task.speedBps = Math.max(0, Math.round((last.bytes - first.bytes) / dt));
        }

        // Immediately announce new piece to all peers in the room swarm!
        broadcastControl({ t: 'have', trackId: task.track.id, i: pieceIndex });
        if (task.completedCount === 1) {
          refreshSeedSummary();
        }
      }

      task.inFlight.delete(pieceIndex);

      if (task.completedCount >= task.totalPieces) {
        // Assemble complete File from received pieces & transition to zero-overhead File seeding!
        const orderedParts = task.pieces.map((p) => (p ? new Uint8Array(p) : new Uint8Array(0)));
        const assembled = new File(orderedParts, task.track.originalName, {
          type: task.track.mimeType || 'video/mp4',
          lastModified: Date.now(),
        });
        downloadsRef.current.delete(task.track.id);
        sourceFilesRef.current.set(task.track.id, assembled);
        broadcastControl({
          t: 'seed',
          trackId: task.track.id,
          total: task.totalPieces,
        });
        refreshSeedSummary();
        syncUiDownloads(true);
        onTrackCompletedRef.current(task.track, assembled);
      } else {
        syncUiDownloads(false);
        scheduleAllRef.current();
      }
    },
    [broadcastControl, refreshSeedSummary, syncUiDownloads]
  );

  const handleDataChannelMessage = useCallback(
    (peer: PeerEntry, data: unknown) => {
      if (typeof data === 'string') {
        let msg: ControlMessage | null = null;
        try {
          msg = JSON.parse(data) as ControlMessage;
        } catch {
          return;
        }
        if (!msg || typeof msg !== 'object') return;

        if (msg.t === 'hello' && Array.isArray(msg.seeds)) {
          for (const seed of msg.seeds) {
            if (!seed || typeof seed.id !== 'string') continue;
            if (seed.full) {
              peer.peerFullSeed.add(seed.id);
              peer.peerHave.delete(seed.id);
            } else if (typeof seed.bitset === 'string' && typeof seed.total === 'number') {
              peer.peerHave.set(seed.id, decodeBitset(seed.bitset, seed.total));
            }
          }
          syncUiDownloads(true);
          scheduleAllRef.current();
        } else if (msg.t === 'seed' && typeof msg.trackId === 'string') {
          peer.peerFullSeed.add(msg.trackId);
          peer.peerHave.delete(msg.trackId);
          syncUiDownloads(true);
          scheduleAllRef.current();
        } else if (
          msg.t === 'have' &&
          typeof msg.trackId === 'string' &&
          typeof msg.i === 'number'
        ) {
          if (!peer.peerFullSeed.has(msg.trackId)) {
            let set = peer.peerHave.get(msg.trackId);
            if (!set) {
              set = new Set<number>();
              peer.peerHave.set(msg.trackId, set);
            }
            set.add(msg.i);
          }
          scheduleAllRef.current();
        } else if (
          msg.t === 'req' &&
          typeof msg.trackId === 'string' &&
          typeof msg.i === 'number'
        ) {
          if (peer.sendQueue.length < 32) {
            peer.sendQueue.push({ trackId: msg.trackId, pieceIndex: msg.i });
            void pumpPeerSendQueue(peer);
          }
        } else if (
          msg.t === 'err' &&
          typeof msg.trackId === 'string' &&
          typeof msg.i === 'number'
        ) {
          const task = downloadsRef.current.get(msg.trackId);
          const inflight = task?.inFlight.get(msg.i);
          if (task && inflight && inflight.peerId === peer.peerId) {
            task.inFlight.delete(msg.i);
            peer.inFlightCount = Math.max(0, peer.inFlightCount - 1);
            scheduleAllRef.current();
          }
        }
        return;
      }

      if (data instanceof ArrayBuffer) {
        const frame = decodeBinaryFrame(data);
        if (!frame) return;
        const task = downloadsRef.current.get(frame.trackId);
        if (!task) return;

        let inflight = task.inFlight.get(frame.pieceIndex);
        if (!inflight) {
          if (task.pieces[frame.pieceIndex]) return;
          inflight = {
            peerId: peer.peerId,
            requestedAt: Date.now(),
            pieceLength: frame.pieceLength,
            receivedBytes: 0,
            frames: new Map(),
          };
          task.inFlight.set(frame.pieceIndex, inflight);
        }

        inflight.requestedAt = Date.now();
        if (!inflight.frames.has(frame.frameOffset)) {
          inflight.frames.set(frame.frameOffset, new Uint8Array(frame.payload));
          inflight.receivedBytes += frame.payload.length;
        }

        if (inflight.receivedBytes >= inflight.pieceLength && inflight.pieceLength > 0) {
          const assembledPiece = new Uint8Array(inflight.pieceLength);
          inflight.frames.forEach((chunkBytes, offset) => {
            if (offset + chunkBytes.length <= assembledPiece.length) {
              assembledPiece.set(chunkBytes, offset);
            }
          });
          handleCompletePiece(task, frame.pieceIndex, assembledPiece, inflight.peerId);
        }
      }
    },
    [handleCompletePiece, pumpPeerSendQueue, syncUiDownloads]
  );

  const attachDataChannel = useCallback(
    (peer: PeerEntry, dc: RTCDataChannel) => {
      dc.binaryType = 'arraybuffer';
      dc.bufferedAmountLowThreshold = DC_LOW_THRESHOLD;
      peer.dc = dc;

      dc.onopen = () => {
        sendControl(peer, buildHelloSeeds());
        syncUiDownloads(true);
        scheduleAllRef.current();
      };

      dc.onmessage = (ev) => {
        handleDataChannelMessage(peer, ev.data);
      };

      dc.onclose = () => {
        peer.dc = null;
        peer.inFlightCount = 0;
        // Release any in-flight pieces assigned to this peer so another peer takes over
        downloadsRef.current.forEach((task) => {
          task.inFlight.forEach((entry, idx) => {
            if (entry.peerId === peer.peerId) {
              task.inFlight.delete(idx);
            }
          });
        });
        syncUiDownloads(true);
        scheduleAllRef.current();
      };
    },
    [buildHelloSeeds, handleDataChannelMessage, sendControl, syncUiDownloads]
  );

  const ensurePeerConnection = useCallback(
    (remoteUserId: string, initiateOffer: boolean): PeerEntry | null => {
      if (!remoteUserId || remoteUserId === socketIdRef.current) return null;
      const existing = peersRef.current.get(remoteUserId);
      if (existing) {
        if (
          initiateOffer &&
          !existing.dc &&
          existing.pc.signalingState === 'stable' &&
          !existing.makingOffer
        ) {
          const dc = existing.pc.createDataChannel('p2p-file', { ordered: true });
          attachDataChannel(existing, dc);
        }
        return existing;
      }

      const pc = new RTCPeerConnection(RTC_CONFIG);
      const entry: PeerEntry = {
        peerId: remoteUserId,
        pc,
        dc: null,
        makingOffer: false,
        ignoreOffer: false,
        pendingCandidates: [],
        peerHave: new Map(),
        peerFullSeed: new Set(),
        sendQueue: [],
        isSending: false,
        inFlightCount: 0,
      };
      peersRef.current.set(remoteUserId, entry);

      pc.ondatachannel = (ev) => {
        attachDataChannel(entry, ev.channel);
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate && socketRef.current) {
          socketRef.current.emit('p2p:signal', {
            targetUserId: remoteUserId,
            type: 'ice-candidate',
            candidate: ev.candidate.toJSON(),
          });
        }
      };

      pc.onnegotiationneeded = async () => {
        try {
          entry.makingOffer = true;
          await pc.setLocalDescription();
          if (pc.localDescription && socketRef.current) {
            socketRef.current.emit('p2p:signal', {
              targetUserId: remoteUserId,
              type: 'offer',
              sdp: pc.localDescription.toJSON(),
            });
          }
        } catch {
        } finally {
          entry.makingOffer = false;
        }
      };

      pc.onconnectionstatechange = () => {
        if (
          pc.connectionState === 'failed' ||
          pc.connectionState === 'closed'
        ) {
          try {
            pc.close();
          } catch {}
          peersRef.current.delete(remoteUserId);
          downloadsRef.current.forEach((task) => {
            task.inFlight.forEach((req, idx) => {
              if (req.peerId === remoteUserId) task.inFlight.delete(idx);
            });
          });
          syncUiDownloads(true);
        }
      };

      if (initiateOffer) {
        const dc = pc.createDataChannel('p2p-file', { ordered: true });
        attachDataChannel(entry, dc);
      }

      return entry;
    },
    [attachDataChannel, socketRef, syncUiDownloads]
  );

  // Rarest-first swarm scheduler across all active P2P downloads
  const scheduleAllDownloads = useCallback(() => {
    const now = Date.now();

    downloadsRef.current.forEach((task) => {
      if (task.paused) return;

      // Clear timed-out piece requests
      task.inFlight.forEach((entry, idx) => {
        if (now - entry.requestedAt > PIECE_TIMEOUT_MS) {
          const p = peersRef.current.get(entry.peerId);
          if (p) p.inFlightCount = Math.max(0, p.inFlightCount - 1);
          task.inFlight.delete(idx);
        }
      });

      // Collect peers able to send and having spare pipeline capacity
      const readyPeers: PeerEntry[] = [];
      peersRef.current.forEach((peer) => {
        if (peer.dc?.readyState !== 'open') return;
        if (peer.inFlightCount >= MAX_IN_FLIGHT_PER_PEER) return;
        const canServe =
          peer.peerFullSeed.has(task.track.id) ||
          (peer.peerHave.get(task.track.id)?.size || 0) > 0;
        if (canServe) readyPeers.push(peer);
      });

      if (readyPeers.length === 0) return;

      const maxNeededSlots = readyPeers.reduce(
        (sum, p) => sum + Math.max(0, MAX_IN_FLIGHT_PER_PEER - p.inFlightCount),
        0
      );
      if (maxNeededSlots === 0) return;

      // Build candidate pieces weighted by rarity (rarest-first among swarm peers!)
      const candidates: Array<{ idx: number; owners: PeerEntry[] }> = [];
      for (let i = 0; i < task.totalPieces; i++) {
        if (task.pieces[i] || task.inFlight.has(i)) continue;
        const owners = readyPeers.filter(
          (p) =>
            p.peerFullSeed.has(task.track.id) ||
            Boolean(p.peerHave.get(task.track.id)?.has(i))
        );
        if (owners.length > 0) {
          candidates.push({ idx: i, owners });
        }
        if (candidates.length >= maxNeededSlots * 4) break;
      }

      if (candidates.length === 0) return;

      // Sort by owner count (rarest first) with small random shuffle so simultaneous peers pick distinct pieces
      candidates.sort((a, b) => a.owners.length - b.owners.length || Math.random() - 0.5);

      for (const cand of candidates) {
        const availableOwners = cand.owners
          .filter((p) => p.inFlightCount < MAX_IN_FLIGHT_PER_PEER)
          .sort((a, b) => a.inFlightCount - b.inFlightCount);
        if (availableOwners.length === 0) continue;

        const chosenPeer = availableOwners[0];
        const expectedLen = Math.min(
          P2P_PIECE_SIZE,
          Math.max(1, task.track.size - cand.idx * P2P_PIECE_SIZE)
        );
        task.inFlight.set(cand.idx, {
          peerId: chosenPeer.peerId,
          requestedAt: now,
          pieceLength: expectedLen,
          receivedBytes: 0,
          frames: new Map(),
        });
        chosenPeer.inFlightCount++;
        sendControl(chosenPeer, { t: 'req', trackId: task.track.id, i: cand.idx });
      }
    });
  }, [sendControl]);

  scheduleAllRef.current = scheduleAllDownloads;

  // Periodic timeout sweep for stalled P2P piece requests
  useEffect(() => {
    const timer = setInterval(() => {
      if (downloadsRef.current.size > 0) {
        scheduleAllRef.current();
      }
    }, 2000);
    return () => clearInterval(timer);
  }, []);

  // Connect to swarm peers when we have an active download
  useEffect(() => {
    if (!isConnected || !socketId) return;
    const activeTrackIds = Array.from(downloadsRef.current.keys());
    if (activeTrackIds.length === 0) return;

    Object.values(users).forEach((u) => {
      if (u.id === socketId) return;
      const seedsAnyWanted = activeTrackIds.some((id) =>
        u.p2pSeedTrackIds?.includes(id)
      );
      if (seedsAnyWanted) {
        ensurePeerConnection(u.id, true);
      }
    });
  }, [isConnected, socketId, users, downloads, ensurePeerConnection]);

  // Clean up peers that left the room
  useEffect(() => {
    const validIds = new Set(Object.keys(users));
    peersRef.current.forEach((peer, peerId) => {
      if (!validIds.has(peerId)) {
        try {
          peer.dc?.close();
          peer.pc.close();
        } catch {}
        peersRef.current.delete(peerId);
        downloadsRef.current.forEach((task) => {
          task.inFlight.forEach((req, idx) => {
            if (req.peerId === peerId) task.inFlight.delete(idx);
          });
        });
      }
    });
    if (downloadsRef.current.size > 0) {
      syncUiDownloads(true);
      scheduleAllRef.current();
    }
  }, [users, syncUiDownloads]);

  // Listen for incoming WebRTC P2P signaling messages
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || !isConnected) return;

    const handleSignal = async (
      payload: P2PSignalPayload & { fromUserId: string }
    ) => {
      const { fromUserId, type, sdp, candidate } = payload;
      const entry = ensurePeerConnection(fromUserId, false);
      if (!entry) return;
      const pc = entry.pc;
      const polite = socketIdRef.current < fromUserId;

      try {
        if (type === 'offer' && sdp) {
          const offerCollision =
            entry.makingOffer || pc.signalingState !== 'stable';
          entry.ignoreOffer = !polite && offerCollision;
          if (entry.ignoreOffer) return;

          await pc.setRemoteDescription(new RTCSessionDescription(sdp));
          for (const c of entry.pendingCandidates) {
            await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
          }
          entry.pendingCandidates = [];

          await pc.setLocalDescription();
          if (pc.localDescription && socketRef.current) {
            socketRef.current.emit('p2p:signal', {
              targetUserId: fromUserId,
              type: 'answer',
              sdp: pc.localDescription.toJSON(),
            });
          }
        } else if (type === 'answer' && sdp) {
          await pc.setRemoteDescription(new RTCSessionDescription(sdp));
          for (const c of entry.pendingCandidates) {
            await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
          }
          entry.pendingCandidates = [];
        } else if (type === 'ice-candidate' && candidate) {
          if (pc.remoteDescription) {
            await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
          } else {
            entry.pendingCandidates.push(candidate);
          }
        }
      } catch {}
    };

    socket.on('p2p:signal', handleSignal);
    return () => {
      socket.off('p2p:signal', handleSignal);
    };
  }, [socketRef, isConnected, ensurePeerConnection]);

  // Re-sync seed state when playlist or connection status changes
  useEffect(() => {
    if (!isConnected) {
      lastSeedSyncRef.current = '';
      return;
    }
    refreshSeedSummary();
  }, [isConnected, playlist, refreshSeedSummary]);

  const registerSourceFile = useCallback(
    (trackId: string, file: File) => {
      sourceFilesRef.current.set(trackId, file);
      if (downloadsRef.current.has(trackId)) {
        downloadsRef.current.delete(trackId);
        syncUiDownloads(true);
      }
      const total = Math.max(1, Math.ceil(file.size / P2P_PIECE_SIZE));
      broadcastControl({ t: 'seed', trackId, total });
      refreshSeedSummary();
      scheduleAllRef.current();
    },
    [broadcastControl, refreshSeedSummary, syncUiDownloads]
  );

  const unregisterSourceFile = useCallback(
    (trackId: string) => {
      sourceFilesRef.current.delete(trackId);
      if (downloadsRef.current.delete(trackId)) {
        syncUiDownloads(true);
      }
      refreshSeedSummary();
    },
    [refreshSeedSummary, syncUiDownloads]
  );

  const startDownload = useCallback(
    (track: PlaylistItem) => {
      if (!track || track.size <= 0) return;
      if (sourceFilesRef.current.has(track.id)) return;

      const existing = downloadsRef.current.get(track.id);
      if (existing) {
        existing.paused = false;
        syncUiDownloads(true);
        scheduleAllRef.current();
        return;
      }

      const totalPieces = Math.max(1, Math.ceil(track.size / P2P_PIECE_SIZE));
      const task: ActiveDownloadTask = {
        track,
        totalPieces,
        pieces: new Array<Uint8Array | null>(totalPieces).fill(null),
        completedCount: 0,
        completedBytes: 0,
        paused: false,
        inFlight: new Map(),
        speedSamples: [{ time: Date.now(), bytes: 0 }],
        speedBps: 0,
      };
      downloadsRef.current.set(track.id, task);

      // Connect to peers that already seed this track
      Object.values(usersRef.current).forEach((u) => {
        if (u.id === socketIdRef.current) return;
        if (u.p2pSeedTrackIds?.includes(track.id)) {
          ensurePeerConnection(u.id, true);
        }
      });

      syncUiDownloads(true);
      scheduleAllRef.current();
    },
    [ensurePeerConnection, syncUiDownloads]
  );

  const togglePauseDownload = useCallback(
    (trackId: string) => {
      const task = downloadsRef.current.get(trackId);
      if (!task) return;
      task.paused = !task.paused;
      syncUiDownloads(true);
      if (!task.paused) {
        scheduleAllRef.current();
      }
    },
    [syncUiDownloads]
  );

  const cancelDownload = useCallback(
    (trackId: string) => {
      const task = downloadsRef.current.get(trackId);
      if (!task) return;
      task.inFlight.forEach((req) => {
        const peer = peersRef.current.get(req.peerId);
        if (peer) peer.inFlightCount = Math.max(0, peer.inFlightCount - 1);
      });
      downloadsRef.current.delete(trackId);
      refreshSeedSummary();
      syncUiDownloads(true);
    },
    [refreshSeedSummary, syncUiDownloads]
  );

  const getSourceFile = useCallback((trackId: string): File | undefined => {
    return sourceFilesRef.current.get(trackId);
  }, []);

  const resetAll = useCallback(() => {
    peersRef.current.forEach((peer) => {
      try {
        peer.dc?.close();
        peer.pc.close();
      } catch {}
    });
    peersRef.current.clear();
    downloadsRef.current.clear();
    sourceFilesRef.current.clear();
    lastSeedSyncRef.current = '';
    setSeededTrackIdsState([]);
    setDownloads({});
  }, []);

  return {
    downloads,
    seededTrackIds: seededTrackIdsState,
    registerSourceFile,
    unregisterSourceFile,
    startDownload,
    togglePauseDownload,
    cancelDownload,
    getSourceFile,
    resetAll,
  };
}
