import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import type {
  AppUserPresence,
  ClientToServerEvents,
  GlobalP2PIncomingOffer,
  P2PSignalPayload,
  P2PRelayIncomingPayload,
  ServerToClientEvents,
} from '../types/watchparty.ts';
import { resolveServerUrl } from '../utils/serverConfig.ts';

const MAX_RELAY_FILE_BYTES = 50 * 1024 * 1024; // 50 MB server relay cap

const CHUNK_SIZE = 32 * 1024; // 32 KB binary frame
const HIGH_WATERMARK = 512 * 1024;
const LOW_THRESHOLD = 128 * 1024;

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
};

export interface OutgoingP2PTransfer {
  key: string; // `${transferId}:${targetUserId}`
  transferId: string;
  targetUserId: string;
  targetNickname: string;
  fileName: string;
  size: number;
  mimeType: string;
  sentBytes: number;
  speedBps: number;
  status: 'waiting' | 'sending' | 'completed' | 'rejected' | 'cancelled' | 'error';
  viaServer?: boolean;
  errorMessage?: string;
}

export interface IncomingP2PTransfer {
  transferId: string;
  fromUserId: string;
  fromNickname: string;
  fileName: string;
  size: number;
  mimeType: string;
  receivedBytes: number;
  speedBps: number;
  status: 'pending' | 'receiving' | 'completed' | 'declined' | 'error';
  blobUrl?: string;
  viaServer?: boolean;
  errorMessage?: string;
}

interface OutgoingConnectionCtx {
  key: string;
  transferId: string;
  targetUserId: string;
  file: File;
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  pendingCandidates: RTCIceCandidateInit[];
  cancelled: boolean;
}

interface IncomingConnectionCtx {
  transferId: string;
  fromUserId: string;
  size: number;
  mimeType: string;
  pc: RTCPeerConnection;
  pendingCandidates: RTCIceCandidateInit[];
  chunks: ArrayBuffer[];
  receivedBytes: number;
  lastUiUpdateAt: number;
  lastSpeedBytes: number;
  lastSpeedTime: number;
  completed: boolean;
}

function createTransferId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `p2p_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function useGlobalP2PShare(
  socket: Socket<ServerToClientEvents, ClientToServerEvents> | null,
  isConnected: boolean
) {
  const [outgoingTransfers, setOutgoingTransfers] = useState<OutgoingP2PTransfer[]>([]);
  const [incomingTransfers, setIncomingTransfers] = useState<IncomingP2PTransfer[]>([]);

  const socketRef = useRef(socket);
  socketRef.current = socket;

  const outgoingFilesRef = useRef<Map<string, File>>(new Map());
  const outgoingCtxRef = useRef<Map<string, OutgoingConnectionCtx>>(new Map());
  const incomingCtxRef = useRef<Map<string, IncomingConnectionCtx>>(new Map());
  const incomingMetaRef = useRef<Map<string, IncomingP2PTransfer>>(new Map());
  const createdBlobUrlsRef = useRef<Set<string>>(new Set());
  const relayXhrRef = useRef<Map<string, XMLHttpRequest>>(new Map());

  const closeOutgoingCtx = useCallback((key: string) => {
    const ctx = outgoingCtxRef.current.get(key);
    if (!ctx) return;
    ctx.cancelled = true;
    try {
      ctx.dc?.close();
    } catch {}
    try {
      ctx.pc.close();
    } catch {}
    outgoingCtxRef.current.delete(key);
  }, []);

  const closeIncomingCtx = useCallback((transferId: string) => {
    const ctx = incomingCtxRef.current.get(transferId);
    if (!ctx) return;
    try {
      ctx.pc.close();
    } catch {}
    ctx.chunks = [];
    incomingCtxRef.current.delete(transferId);
  }, []);

  const pumpOutgoingFile = useCallback(async (ctx: OutgoingConnectionCtx, dc: RTCDataChannel) => {
    const file = ctx.file;
    const total = file.size;
    let offset = 0;
    let lastUiAt = 0;
    let lastSpeedAt = performance.now();
    let lastSpeedBytes = 0;
    let speedBps = 0;

    setOutgoingTransfers((prev) =>
      prev.map((item) =>
        item.key === ctx.key ? { ...item, status: 'sending', sentBytes: 0, speedBps: 0 } : item
      )
    );

    const waitBufferDrain = () =>
      new Promise<void>((resolve) => {
        if (ctx.cancelled || dc.readyState !== 'open' || dc.bufferedAmount <= LOW_THRESHOLD) {
          resolve();
          return;
        }
        const onLow = () => {
          dc.removeEventListener('bufferedamountlow', onLow);
          clearTimeout(fallbackTimer);
          resolve();
        };
        const fallbackTimer = setTimeout(() => {
          dc.removeEventListener('bufferedamountlow', onLow);
          resolve();
        }, 120);
        dc.addEventListener('bufferedamountlow', onLow);
      });

    try {
      while (offset < total && !ctx.cancelled) {
        if (dc.readyState !== 'open') {
          throw new Error('Канал передачи закрыт');
        }
        if (dc.bufferedAmount > HIGH_WATERMARK) {
          await waitBufferDrain();
          continue;
        }
        const end = Math.min(offset + CHUNK_SIZE, total);
        const buf = await file.slice(offset, end).arrayBuffer();
        if (ctx.cancelled || dc.readyState !== 'open') break;
        dc.send(buf);
        offset = end;

        const now = performance.now();
        if (now - lastSpeedAt >= 450) {
          const dt = (now - lastSpeedAt) / 1000;
          speedBps = Math.max(0, Math.round((offset - lastSpeedBytes) / Math.max(0.1, dt)));
          lastSpeedAt = now;
          lastSpeedBytes = offset;
        }

        if (now - lastUiAt >= 140 || offset === total) {
          lastUiAt = now;
          const sentSnap = offset;
          const speedSnap = speedBps;
          setOutgoingTransfers((prev) =>
            prev.map((item) =>
              item.key === ctx.key
                ? { ...item, sentBytes: sentSnap, speedBps: speedSnap }
                : item
            )
          );
        }
      }

      if (!ctx.cancelled && offset >= total && dc.readyState === 'open') {
        dc.send(JSON.stringify({ t: 'done', total }));
        setOutgoingTransfers((prev) =>
          prev.map((item) =>
            item.key === ctx.key
              ? { ...item, status: 'completed', sentBytes: total, speedBps: 0 }
              : item
          )
        );
      }
    } catch (err) {
      if (!ctx.cancelled) {
        const msg = err instanceof Error ? err.message : 'Ошибка P2P отправки';
        setOutgoingTransfers((prev) =>
          prev.map((item) =>
            item.key === ctx.key ? { ...item, status: 'error', errorMessage: msg } : item
          )
        );
      }
    }
  }, []);

  const startOutgoingConnection = useCallback(
    async (transferId: string, targetUserId: string) => {
      const sock = socketRef.current;
      const file = outgoingFilesRef.current.get(transferId);
      if (!sock || !file) return;

      const key = `${transferId}:${targetUserId}`;
      closeOutgoingCtx(key);

      const pc = new RTCPeerConnection(RTC_CONFIG);
      const dc = pc.createDataChannel('global-file-share', { ordered: true });
      dc.binaryType = 'arraybuffer';
      dc.bufferedAmountLowThreshold = LOW_THRESHOLD;

      const ctx: OutgoingConnectionCtx = {
        key,
        transferId,
        targetUserId,
        file,
        pc,
        dc,
        pendingCandidates: [],
        cancelled: false,
      };
      outgoingCtxRef.current.set(key, ctx);

      pc.onicecandidate = (ev) => {
        if (ev.candidate && socketRef.current?.connected) {
          socketRef.current.emit('global_p2p:signal', {
            targetUserId,
            transferId,
            type: 'ice-candidate',
            candidate: ev.candidate.toJSON(),
          });
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed') {
          setOutgoingTransfers((prev) =>
            prev.map((item) =>
              item.key === key && item.status !== 'completed'
                ? { ...item, status: 'error', errorMessage: 'Не удалось установить прямое соединение (NAT)' }
                : item
            )
          );
          closeOutgoingCtx(key);
        }
      };

      dc.onopen = () => {
        void pumpOutgoingFile(ctx, dc);
      };

      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        sock.emit('global_p2p:signal', {
          targetUserId,
          transferId,
          type: 'offer',
          sdp: pc.localDescription || offer,
        });
      } catch {
        setOutgoingTransfers((prev) =>
          prev.map((item) =>
            item.key === key ? { ...item, status: 'error', errorMessage: 'Ошибка создания WebRTC Offer' } : item
          )
        );
        closeOutgoingCtx(key);
      }
    },
    [closeOutgoingCtx, pumpOutgoingFile]
  );

  // Wire global_p2p socket listeners
  useEffect(() => {
    if (!socket || !isConnected) return;

    const onOffer = (offer: GlobalP2PIncomingOffer) => {
      const item: IncomingP2PTransfer = {
        transferId: offer.transferId,
        fromUserId: offer.fromUserId,
        fromNickname: offer.fromNickname,
        fileName: offer.fileName,
        size: offer.size,
        mimeType: offer.mimeType,
        receivedBytes: 0,
        speedBps: 0,
        status: 'pending',
      };
      incomingMetaRef.current.set(offer.transferId, item);
      setIncomingTransfers((prev) => [item, ...prev.filter((i) => i.transferId !== offer.transferId)]);
    };

    const onDecision = ({
      fromUserId,
      transferId,
      accepted,
    }: {
      fromUserId: string;
      transferId: string;
      accepted: boolean;
    }) => {
      const key = `${transferId}:${fromUserId}`;
      if (!accepted) {
        setOutgoingTransfers((prev) =>
          prev.map((item) =>
            item.key === key ? { ...item, status: 'rejected' } : item
          )
        );
        closeOutgoingCtx(key);
        return;
      }
      void startOutgoingConnection(transferId, fromUserId);
    };

    const onSignal = async (
      payload: P2PSignalPayload & { fromUserId: string; transferId: string }
    ) => {
      const { fromUserId, transferId, type, sdp, candidate } = payload;

      // Outgoing sender receives SDP answer / ICE from receiver
      const outKey = `${transferId}:${fromUserId}`;
      const outCtx = outgoingCtxRef.current.get(outKey);
      if (outCtx) {
        try {
          if (type === 'answer' && sdp) {
            await outCtx.pc.setRemoteDescription(new RTCSessionDescription(sdp));
            for (const cand of outCtx.pendingCandidates) {
              await outCtx.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
            }
            outCtx.pendingCandidates = [];
          } else if (type === 'ice-candidate' && candidate) {
            if (outCtx.pc.remoteDescription) {
              await outCtx.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
            } else {
              outCtx.pendingCandidates.push(candidate);
            }
          }
        } catch {}
        return;
      }

      // Incoming receiver handles SDP offer / ICE from sender
      const meta = incomingMetaRef.current.get(transferId);
      if (!meta || meta.status === 'declined') return;

      let inCtx = incomingCtxRef.current.get(transferId);
      if (!inCtx && type === 'offer') {
        const pc = new RTCPeerConnection(RTC_CONFIG);
        inCtx = {
          transferId,
          fromUserId,
          size: meta.size,
          mimeType: meta.mimeType,
          pc,
          pendingCandidates: [],
          chunks: [],
          receivedBytes: 0,
          lastUiUpdateAt: 0,
          lastSpeedBytes: 0,
          lastSpeedTime: performance.now(),
          completed: false,
        };
        incomingCtxRef.current.set(transferId, inCtx);

        pc.onicecandidate = (ev) => {
          if (ev.candidate && socketRef.current?.connected) {
            socketRef.current.emit('global_p2p:signal', {
              targetUserId: fromUserId,
              transferId,
              type: 'ice-candidate',
              candidate: ev.candidate.toJSON(),
            });
          }
        };

        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'failed') {
            setIncomingTransfers((prev) =>
              prev.map((item) =>
                item.transferId === transferId && item.status !== 'completed'
                  ? { ...item, status: 'error', errorMessage: 'Сбой P2P соединения' }
                  : item
              )
            );
            closeIncomingCtx(transferId);
          }
        };

        const finalizeIncoming = (ctxRef: IncomingConnectionCtx) => {
          if (ctxRef.completed) return;
          ctxRef.completed = true;
          const blob = new Blob(ctxRef.chunks, {
            type: ctxRef.mimeType || 'application/octet-stream',
          });
          ctxRef.chunks = [];
          const blobUrl = URL.createObjectURL(blob);
          createdBlobUrlsRef.current.add(blobUrl);

          const latestMeta = incomingMetaRef.current.get(transferId);
          if (latestMeta) {
            latestMeta.status = 'completed';
            latestMeta.blobUrl = blobUrl;
            latestMeta.receivedBytes = ctxRef.size;
          }

          setIncomingTransfers((prev) =>
            prev.map((item) =>
              item.transferId === transferId
                ? {
                    ...item,
                    status: 'completed',
                    receivedBytes: ctxRef.size,
                    speedBps: 0,
                    blobUrl,
                  }
                : item
            )
          );
          try {
            ctxRef.pc.close();
          } catch {}
          incomingCtxRef.current.delete(transferId);
        };

        pc.ondatachannel = (ev) => {
          const dc = ev.channel;
          dc.binaryType = 'arraybuffer';
          dc.onmessage = (msgEv) => {
            const ctxRef = incomingCtxRef.current.get(transferId);
            if (!ctxRef || ctxRef.completed) return;

            if (typeof msgEv.data === 'string') {
              try {
                const ctrl = JSON.parse(msgEv.data) as { t?: string };
                if (ctrl.t === 'done') {
                  finalizeIncoming(ctxRef);
                }
              } catch {}
              return;
            }

            if (msgEv.data instanceof ArrayBuffer) {
              ctxRef.chunks.push(msgEv.data);
              ctxRef.receivedBytes += msgEv.data.byteLength;

              const now = performance.now();
              let speedSnap = 0;
              if (now - ctxRef.lastSpeedTime >= 450) {
                const dt = (now - ctxRef.lastSpeedTime) / 1000;
                speedSnap = Math.max(
                  0,
                  Math.round((ctxRef.receivedBytes - ctxRef.lastSpeedBytes) / Math.max(0.1, dt))
                );
                ctxRef.lastSpeedTime = now;
                ctxRef.lastSpeedBytes = ctxRef.receivedBytes;
              }

              if (now - ctxRef.lastUiUpdateAt >= 140 || ctxRef.receivedBytes >= ctxRef.size) {
                ctxRef.lastUiUpdateAt = now;
                const recvSnap = ctxRef.receivedBytes;
                setIncomingTransfers((prev) =>
                  prev.map((item) =>
                    item.transferId === transferId
                      ? {
                          ...item,
                          status: 'receiving',
                          receivedBytes: recvSnap,
                          speedBps: speedSnap || item.speedBps,
                        }
                      : item
                  )
                );
              }

              if (ctxRef.receivedBytes >= ctxRef.size) {
                finalizeIncoming(ctxRef);
              }
            }
          };
        };
      }

      if (!inCtx) return;

      try {
        if (type === 'offer' && sdp) {
          await inCtx.pc.setRemoteDescription(new RTCSessionDescription(sdp));
          for (const cand of inCtx.pendingCandidates) {
            await inCtx.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          }
          inCtx.pendingCandidates = [];
          const answer = await inCtx.pc.createAnswer();
          await inCtx.pc.setLocalDescription(answer);
          socketRef.current?.emit('global_p2p:signal', {
            targetUserId: fromUserId,
            transferId,
            type: 'answer',
            sdp: inCtx.pc.localDescription || answer,
          });
        } else if (type === 'ice-candidate' && candidate) {
          if (inCtx.pc.remoteDescription) {
            await inCtx.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
          } else {
            inCtx.pendingCandidates.push(candidate);
          }
        }
      } catch {}
    };

    socket.on('global_p2p:offer', onOffer);
    socket.on('global_p2p:decision', onDecision);
    socket.on('global_p2p:signal', onSignal);

    const onRelayIncoming = (payload: P2PRelayIncomingPayload) => {
      const resolvedUrl = resolveServerUrl(payload.relayUrl);
      const item: IncomingP2PTransfer = {
        transferId: payload.transferId,
        fromUserId: payload.fromUserId,
        fromNickname: payload.fromNickname,
        fileName: payload.fileName,
        size: payload.size,
        mimeType: payload.mimeType || 'application/octet-stream',
        receivedBytes: payload.size,
        speedBps: 0,
        status: 'completed',
        blobUrl: resolvedUrl,
        viaServer: true,
      };
      incomingMetaRef.current.set(item.transferId, item);
      setIncomingTransfers((prev) => [item, ...prev.filter((i) => i.transferId !== item.transferId)]);
    };
    socket.on('p2p_relay:incoming', onRelayIncoming);

    return () => {
      socket.off('global_p2p:offer', onOffer);
      socket.off('global_p2p:decision', onDecision);
      socket.off('global_p2p:signal', onSignal);
      socket.off('p2p_relay:incoming', onRelayIncoming);
    };
  }, [socket, isConnected, closeIncomingCtx, closeOutgoingCtx, startOutgoingConnection]);

  useEffect(() => {
    return () => {
      outgoingCtxRef.current.forEach((_v, k) => closeOutgoingCtx(k));
      incomingCtxRef.current.forEach((_v, k) => closeIncomingCtx(k));
      relayXhrRef.current.forEach((xhr) => xhr.abort());
      relayXhrRef.current.clear();
      createdBlobUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      createdBlobUrlsRef.current.clear();
    };
  }, [closeIncomingCtx, closeOutgoingCtx]);

  const sendFilesToUsers = useCallback(
    (files: File[], recipients: AppUserPresence[], useP2P = true) => {
      const sock = socketRef.current;
      if (!sock || !sock.connected || files.length === 0 || recipients.length === 0) return;

      const targetIds = recipients.map((r) => r.id);
      const newEntries: OutgoingP2PTransfer[] = [];

      if (!useP2P) {
        for (const file of files) {
          if (file.size <= 0) continue;
          const transferId = createTransferId();
          const entryKeys = recipients.map((r) => `${transferId}:${r.id}`);

          if (file.size > MAX_RELAY_FILE_BYTES) {
            for (const recipient of recipients) {
              newEntries.push({
                key: `${transferId}:${recipient.id}`,
                transferId,
                targetUserId: recipient.id,
                targetNickname: recipient.nickname,
                fileName: file.name || 'file',
                size: file.size,
                mimeType: file.type || 'application/octet-stream',
                sentBytes: 0,
                speedBps: 0,
                status: 'error',
                viaServer: true,
                errorMessage: 'Лимит через сервер 50 МБ — для больших файлов включите P2P',
              });
            }
            continue;
          }

          for (const recipient of recipients) {
            newEntries.push({
              key: `${transferId}:${recipient.id}`,
              transferId,
              targetUserId: recipient.id,
              targetNickname: recipient.nickname,
              fileName: file.name || 'file',
              size: file.size,
              mimeType: file.type || 'application/octet-stream',
              sentBytes: 0,
              speedBps: 0,
              status: 'sending',
              viaServer: true,
            });
          }

          const formData = new FormData();
          formData.append('targetUserIds', JSON.stringify(targetIds));
          formData.append('transferId', transferId);
          formData.append('file', file);

          const xhr = new XMLHttpRequest();
          relayXhrRef.current.set(transferId, xhr);
          const startedAt = Date.now();
          let lastUiAt = 0;

          xhr.open('POST', resolveServerUrl('/api/p2p-relay/upload'), true);
          if (sock.id) {
            xhr.setRequestHeader('x-socket-id', sock.id);
          }

          xhr.upload.onprogress = (ev) => {
            if (!ev.lengthComputable) return;
            const now = Date.now();
            if (now - lastUiAt < 180 && ev.loaded < ev.total) return;
            lastUiAt = now;
            const elapsedSec = Math.max(0.1, (now - startedAt) / 1000);
            const speed = Math.round(ev.loaded / elapsedSec);
            const sent = Math.min(file.size, ev.loaded);
            setOutgoingTransfers((prev) =>
              prev.map((item) =>
                entryKeys.includes(item.key)
                  ? { ...item, sentBytes: sent, speedBps: speed, status: 'sending' }
                  : item
              )
            );
          };

          xhr.onload = () => {
            relayXhrRef.current.delete(transferId);
            if (xhr.status >= 200 && xhr.status < 300) {
              setOutgoingTransfers((prev) =>
                prev.map((item) =>
                  entryKeys.includes(item.key)
                    ? { ...item, sentBytes: file.size, speedBps: 0, status: 'completed' }
                    : item
                )
              );
            } else {
              let errMsg = 'Ошибка серверной отправки';
              try {
                const parsed = JSON.parse(xhr.responseText);
                if (parsed?.error) errMsg = parsed.error;
              } catch {}
              setOutgoingTransfers((prev) =>
                prev.map((item) =>
                  entryKeys.includes(item.key)
                    ? { ...item, status: 'error', speedBps: 0, errorMessage: errMsg }
                    : item
                )
              );
            }
          };

          xhr.onerror = () => {
            relayXhrRef.current.delete(transferId);
            setOutgoingTransfers((prev) =>
              prev.map((item) =>
                entryKeys.includes(item.key)
                  ? { ...item, status: 'error', speedBps: 0, errorMessage: 'Сбой соединения с сервером' }
                  : item
              )
            );
          };

          xhr.onabort = () => {
            relayXhrRef.current.delete(transferId);
          };

          xhr.send(formData);
        }

        if (newEntries.length > 0) {
          setOutgoingTransfers((prev) => [...newEntries, ...prev]);
        }
        return;
      }

      for (const file of files) {
        if (file.size <= 0) continue;
        const transferId = createTransferId();
        outgoingFilesRef.current.set(transferId, file);

        sock.emit('global_p2p:offer', {
          transferId,
          fileName: file.name || 'file',
          size: file.size,
          mimeType: file.type || 'application/octet-stream',
          targetUserIds: targetIds,
        });

        for (const recipient of recipients) {
          newEntries.push({
            key: `${transferId}:${recipient.id}`,
            transferId,
            targetUserId: recipient.id,
            targetNickname: recipient.nickname,
            fileName: file.name || 'file',
            size: file.size,
            mimeType: file.type || 'application/octet-stream',
            sentBytes: 0,
            speedBps: 0,
            status: 'waiting',
            viaServer: false,
          });
        }
      }

      if (newEntries.length > 0) {
        setOutgoingTransfers((prev) => [...newEntries, ...prev]);
      }
    },
    []
  );

  const acceptIncomingTransfer = useCallback((transferId: string) => {
    const meta = incomingMetaRef.current.get(transferId);
    if (!meta || !socketRef.current?.connected) return;
    meta.status = 'receiving';
    setIncomingTransfers((prev) =>
      prev.map((item) =>
        item.transferId === transferId ? { ...item, status: 'receiving' } : item
      )
    );
    socketRef.current.emit('global_p2p:decision', {
      targetUserId: meta.fromUserId,
      transferId,
      accepted: true,
    });
  }, []);

  const declineIncomingTransfer = useCallback(
    (transferId: string) => {
      const meta = incomingMetaRef.current.get(transferId);
      if (meta && socketRef.current?.connected) {
        meta.status = 'declined';
        socketRef.current.emit('global_p2p:decision', {
          targetUserId: meta.fromUserId,
          transferId,
          accepted: false,
        });
      }
      closeIncomingCtx(transferId);
      setIncomingTransfers((prev) => prev.filter((item) => item.transferId !== transferId));
    },
    [closeIncomingCtx]
  );

  const cancelOutgoingTransfer = useCallback(
    (key: string) => {
      closeOutgoingCtx(key);
      const colonIdx = key.indexOf(':');
      const tId = colonIdx > 0 ? key.slice(0, colonIdx) : '';
      if (tId) {
        const xhr = relayXhrRef.current.get(tId);
        if (xhr) {
          xhr.abort();
          relayXhrRef.current.delete(tId);
        }
      }
      setOutgoingTransfers((prev) =>
        prev.map((item) =>
          (item.key === key || (tId && item.viaServer && item.transferId === tId)) &&
          (item.status === 'waiting' || item.status === 'sending')
            ? { ...item, status: 'cancelled' }
            : item
        )
      );
    },
    [closeOutgoingCtx]
  );

  const dismissIncomingTransfer = useCallback(
    (transferId: string) => {
      const target = incomingMetaRef.current.get(transferId);
      if (target?.blobUrl && target.blobUrl.startsWith('blob:')) {
        URL.revokeObjectURL(target.blobUrl);
        createdBlobUrlsRef.current.delete(target.blobUrl);
      }
      incomingMetaRef.current.delete(transferId);
      closeIncomingCtx(transferId);
      setIncomingTransfers((prev) => prev.filter((i) => i.transferId !== transferId));
    },
    [closeIncomingCtx]
  );

  const dismissOutgoingTransfer = useCallback(
    (key: string) => {
      closeOutgoingCtx(key);
      setOutgoingTransfers((prev) => prev.filter((i) => i.key !== key));
    },
    [closeOutgoingCtx]
  );

  const pendingIncomingCount = incomingTransfers.filter((t) => t.status === 'pending').length;

  return {
    outgoingTransfers,
    incomingTransfers,
    pendingIncomingCount,
    sendFilesToUsers,
    acceptIncomingTransfer,
    declineIncomingTransfer,
    cancelOutgoingTransfer,
    dismissIncomingTransfer,
    dismissOutgoingTransfer,
  };
}
