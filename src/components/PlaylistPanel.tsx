import React, { useState, useRef, useCallback, useEffect } from 'react';
import {
  UploadCloud,
  Play,
  Trash2,
  ChevronUp,
  ChevronDown,
  Film,
  AlertTriangle,
  Loader2,
  CheckCircle2,
  RotateCcw,
  X,
  HardDrive,
  FolderOpen,
  Files,
  Share2,
  Download,
  Pause,
} from 'lucide-react';
import type { PlaylistItem, User } from '../types/watchparty.ts';
import type { P2PDownloadState } from '../hooks/useP2PFileSwarm.ts';
import { formatBytes } from '../utils/format.ts';
import { resolveServerUrl } from '../utils/serverConfig.ts';

const CHUNK_SIZE = 6 * 1024 * 1024; // 6 MB chunks: cuts high-ping (300+ ms RTT) HTTP turnaround pauses 3x while staying proxy-friendly

function getCompletedBytes(completedSet: Set<number>, fileSize: number): number {
  let bytes = 0;
  completedSet.forEach((idx) => {
    const start = idx * CHUNK_SIZE;
    if (start < fileSize) {
      bytes += Math.min(CHUNK_SIZE, fileSize - start);
    }
  });
  return bytes;
}

function formatRemainingTime(seconds: number): string {
  if (seconds <= 0 || !isFinite(seconds)) return '< 1 сек';
  if (seconds < 60) return `< 1 мин`;
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')} мин`;
}

interface ResumableUploadState {
  file: File;
  fileId: string;
  status: 'uploading' | 'retrying' | 'error' | 'completed';
  uploadedBytes: number;
  totalBytes: number;
  currentChunkIndex: number;
  totalChunks: number;
  speed: number; // bytes per second
  remainingSeconds: number;
  retryAttempt: number;
  errorMessage?: string | null;
}

interface PlaylistPanelProps {
  playlist: PlaylistItem[];
  currentTrackIndex: number;
  isHost: boolean;
  roomId: string;
  hostToken: string;
  socketId: string;
  users?: Record<string, User>;
  localTrackUrls?: Record<string, string>;
  localTrackMismatches?: Record<string, string>;
  localLibraryLabel?: string | null;
  localLibraryCount?: number;
  p2pEnabled?: boolean;
  onToggleP2P?: (enabled: boolean) => void;
  p2pDownloads?: Record<string, P2PDownloadState>;
  onRegisterLocalTrack?: (fileId: string, file: File) => void;
  onRevokeLocalTrack?: (fileId: string) => void;
  onAddLocalTracks?: (files: FileList | File[]) => void;
  onAddP2PTracks?: (files: FileList | File[]) => void;
  onStartP2PDownload?: (track: PlaylistItem) => void;
  onTogglePauseP2PDownload?: (trackId: string) => void;
  onCancelP2PDownload?: (trackId: string) => void;
  onSaveP2PFile?: (trackId: string) => void;
  onPickLocalFolder?: () => void;
  onPickLocalFiles?: () => void;
  onPickLocalFileForTrack?: (trackId: string) => void;
  onChangeTrack: (index: number) => void;
  onReorder: (newOrderIds: string[]) => void;
  onDeleteTrack: (fileId: string) => void;
  onBroadcastUploadProgress?: (payload: {
    fileId: string;
    fileName: string;
    percent: number;
    status: 'uploading' | 'retrying' | 'error' | 'completed';
  }) => void;
  onClearUploadProgress?: (fileId: string) => void;
}

export const PlaylistPanel: React.FC<PlaylistPanelProps> = ({
  playlist,
  currentTrackIndex,
  isHost,
  roomId,
  hostToken,
  socketId,
  users = {},
  localTrackUrls,
  localTrackMismatches,
  localLibraryLabel,
  localLibraryCount = 0,
  p2pEnabled = false,
  onToggleP2P,
  p2pDownloads = {},
  onRegisterLocalTrack,
  onRevokeLocalTrack,
  onAddLocalTracks,
  onAddP2PTracks,
  onStartP2PDownload,
  onTogglePauseP2PDownload,
  onCancelP2PDownload,
  onSaveP2PFile,
  onPickLocalFolder,
  onPickLocalFiles,
  onPickLocalFileForTrack,
  onChangeTrack,
  onReorder,
  onDeleteTrack,
  onBroadcastUploadProgress,
  onClearUploadProgress,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const localAddInputRef = useRef<HTMLInputElement>(null);
  const p2pAddInputRef = useRef<HTMLInputElement>(null);
  const activeXhrsRef = useRef<Set<XMLHttpRequest>>(new Set());
  const chunkLoadedMapRef = useRef<Map<number, number>>(new Map());
  const completedChunksSetRef = useRef<Set<number>>(new Set());
  const isCancelledRef = useRef(false);
  const fileQueueRef = useRef<File[]>([]);
  const completionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startUploadForFileRef = useRef<(file: File) => void>(() => {});

  const [upload, setUpload] = useState<ResumableUploadState | null>(null);
  const [queuedCount, setQueuedCount] = useState(0);
  const [codecWarning, setCodecWarning] = useState<string | null>(null);
  const [uploadConcurrency, setUploadConcurrency] = useState<1 | 2 | 4>(() => {
    try {
      const saved = localStorage.getItem('watchparty_upload_streams_v2');
      if (saved === '1') return 1;
      if (saved === '2') return 2;
      return 4;
    } catch {
      return 4;
    }
  });
  const uploadConcurrencyRef = useRef<1 | 2 | 4>(uploadConcurrency);
  uploadConcurrencyRef.current = uploadConcurrency;

  useEffect(() => {
    try {
      localStorage.setItem('watchparty_upload_streams_v2', String(uploadConcurrency));
    } catch {}
  }, [uploadConcurrency]);

  useEffect(() => {
    return () => {
      if (completionTimerRef.current) {
        clearTimeout(completionTimerRef.current);
        completionTimerRef.current = null;
      }
    };
  }, []);

  const speedSamplesRef = useRef<Array<{ time: number; bytes: number }>>([]);
  const lastSpeedUiUpdateRef = useRef<number>(0);
  const lastBroadcastRef = useRef<{ time: number; percent: number; status: string }>({
    time: 0,
    percent: -1,
    status: '',
  });

  const emitRoomUploadProgress = useCallback(
    (
      fileId: string,
      fileName: string,
      percent: number,
      status: 'uploading' | 'retrying' | 'error' | 'completed',
      force = false
    ) => {
      if (!onBroadcastUploadProgress) return;
      const now = Date.now();
      const clamped = Math.max(0, Math.min(100, Math.round(percent)));
      const prev = lastBroadcastRef.current;

      if (
        !force &&
        status === prev.status &&
        (now - prev.time < 800 || clamped === prev.percent)
      ) {
        return;
      }

      lastBroadcastRef.current = { time: now, percent: clamped, status };
      onBroadcastUploadProgress({ fileId, fileName, percent: clamped, status });
    },
    [onBroadcastUploadProgress]
  );

  // Upload a single 5MB chunk with real-time byte progress
  const uploadChunkWithProgress = useCallback(
    (
      file: File,
      fileId: string,
      chunkIndex: number,
      start: number,
      end: number,
      chunkBlob: Blob,
      totalChunks: number
    ): Promise<void> => {
      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        activeXhrsRef.current.add(xhr);

        xhr.open('POST', resolveServerUrl(`/api/rooms/${roomId}/upload/chunk`));
        xhr.timeout = 90000;
        xhr.setRequestHeader('Content-Type', 'application/octet-stream');
        xhr.setRequestHeader('x-host-token', hostToken);
        xhr.setRequestHeader('x-socket-id', socketId);
        xhr.setRequestHeader('x-file-id', fileId);
        xhr.setRequestHeader('x-file-name', encodeURIComponent(file.name));
        xhr.setRequestHeader('x-file-size', file.size.toString());
        xhr.setRequestHeader('x-chunk-offset', start.toString());
        xhr.setRequestHeader('x-chunk-index', chunkIndex.toString());
        xhr.setRequestHeader('x-total-chunks', totalChunks.toString());

        xhr.upload.onprogress = (e) => {
          if (isCancelledRef.current) return;
          chunkLoadedMapRef.current.set(chunkIndex, e.loaded);

          // Aggregate exact uploaded bytes across completed and in-flight chunks
          const completedBytes = getCompletedBytes(completedChunksSetRef.current, file.size);
          let inFlightBytes = 0;
          chunkLoadedMapRef.current.forEach((bytes) => {
            inFlightBytes += bytes;
          });
          const totalUploadedSoFar = Math.min(completedBytes + inFlightBytes, file.size);

          const percent = file.size > 0 ? Math.min(99, Math.round((totalUploadedSoFar / file.size) * 100)) : 0;
          emitRoomUploadProgress(fileId, file.name, percent, 'uploading');

          const now = Date.now();
          const samples = speedSamplesRef.current;
          const lastSample = samples[samples.length - 1];
          if (!lastSample || totalUploadedSoFar > lastSample.bytes) {
            samples.push({ time: now, bytes: totalUploadedSoFar });
          }
          // Keep 3-second sliding window for accurate real throughput without artificial zero-drop
          while (samples.length > 2 && now - samples[0].time > 3000) {
            samples.shift();
          }

          if (now - lastSpeedUiUpdateRef.current >= 250) {
            lastSpeedUiUpdateRef.current = now;
            const oldest = samples[0];
            const newest = samples[samples.length - 1];
            const windowDt = oldest && newest ? (newest.time - oldest.time) / 1000 : 0;
            const windowBytes = oldest && newest ? newest.bytes - oldest.bytes : 0;
            const windowSpeed = windowDt >= 0.2 && windowBytes > 0 ? windowBytes / windowDt : 0;
            const remainingBytes = Math.max(0, file.size - totalUploadedSoFar);

            setUpload((prev) => {
              if (!prev || prev.status !== 'uploading') return prev;
              const nextSpeed = windowSpeed > 0 ? windowSpeed : prev.speed;
              const remainingSec = nextSpeed > 0 ? Math.ceil(remainingBytes / nextSpeed) : 0;
              return {
                ...prev,
                uploadedBytes: totalUploadedSoFar,
                currentChunkIndex: completedChunksSetRef.current.size,
                speed: nextSpeed,
                remainingSeconds: remainingSec,
              };
            });
          }
        };

        xhr.onload = () => {
          activeXhrsRef.current.delete(xhr);
          if (xhr.status >= 200 && xhr.status < 300) {
            try {
              const resp = JSON.parse(xhr.responseText);
              if (resp.completed) {
                emitRoomUploadProgress(fileId, file.name, 100, 'completed', true);
                setUpload((prev) =>
                  prev
                    ? {
                        ...prev,
                        status: 'completed',
                        uploadedBytes: file.size,
                        speed: 0,
                        remainingSeconds: 0,
                      }
                    : null
                );
                if (completionTimerRef.current) clearTimeout(completionTimerRef.current);
                const delayMs = fileQueueRef.current.length > 0 ? 800 : 2000;
                completionTimerRef.current = setTimeout(() => {
                  completionTimerRef.current = null;
                  onClearUploadProgress?.(fileId);
                  if (!isCancelledRef.current && fileQueueRef.current.length > 0) {
                    const nextFile = fileQueueRef.current.shift()!;
                    setQueuedCount(fileQueueRef.current.length);
                    startUploadForFileRef.current(nextFile);
                  } else {
                    setUpload(null);
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }
                }, delayMs);
              }
              resolve();
            } catch (e) {
              reject(e);
            }
          } else {
            reject(new Error(`HTTP ${xhr.status}: ${xhr.responseText}`));
          }
        };

        xhr.onerror = () => {
          activeXhrsRef.current.delete(xhr);
          reject(new Error('Сетевой сбой при передаче чанка'));
        };

        xhr.onabort = () => {
          activeXhrsRef.current.delete(xhr);
          reject(new Error('Загрузка чанка отменена'));
        };

        xhr.ontimeout = () => {
          activeXhrsRef.current.delete(xhr);
          reject(new Error('Таймаут передачи чанка'));
        };

        xhr.send(chunkBlob);
      });
    },
    [roomId, hostToken, socketId, emitRoomUploadProgress, onClearUploadProgress]
  );

  // Concurrent chunk upload loop with configurable concurrency pool (1, 2 or 4 streams)
  const uploadChunkLoop = useCallback(
    async (file: File, fileId: string, initialPendingChunks: number[]) => {
      const queue = [...initialPendingChunks];
      const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
      const concurrency = uploadConcurrencyRef.current;

      const worker = async (): Promise<void> => {
        while (queue.length > 0) {
          if (isCancelledRef.current) return;
          const chunkIndex = queue.shift();
          if (chunkIndex === undefined) return;

          const start = chunkIndex * CHUNK_SIZE;
          const end = Math.min(start + CHUNK_SIZE, file.size);
          const chunkBlob = file.slice(start, end);

          let success = false;
          let attempt = 0;

          while (!success && attempt <= 3) {
            if (isCancelledRef.current) return;
            try {
              if (attempt > 0) {
                const doneBytes = getCompletedBytes(completedChunksSetRef.current, file.size);
                const currentPercent =
                  file.size > 0 ? Math.min(99, Math.round((doneBytes / file.size) * 100)) : 0;
                emitRoomUploadProgress(fileId, file.name, currentPercent, 'retrying', true);
                setUpload((prev) =>
                  prev ? { ...prev, status: 'retrying', retryAttempt: attempt } : null
                );
                await new Promise((r) => setTimeout(r, 1200));
                if (isCancelledRef.current) return;
              }

              await uploadChunkWithProgress(
                file,
                fileId,
                chunkIndex,
                start,
                end,
                chunkBlob,
                totalChunks
              );

              success = true;
              completedChunksSetRef.current.add(chunkIndex);
              chunkLoadedMapRef.current.delete(chunkIndex);
            } catch (err) {
              if (isCancelledRef.current) return;
              attempt++;
              if (attempt > 3) {
                const doneBytes = getCompletedBytes(completedChunksSetRef.current, file.size);
                const currentPercent =
                  file.size > 0 ? Math.min(99, Math.round((doneBytes / file.size) * 100)) : 0;
                emitRoomUploadProgress(fileId, file.name, currentPercent, 'error', true);
                setUpload((prev) =>
                  prev
                    ? {
                        ...prev,
                        status: 'error',
                        retryAttempt: 3,
                        errorMessage: 'Сбой сети при передаче чанка. Нажмите "Повторить".',
                      }
                    : null
                );
                return;
              }
            }
          }
        }
      };

      const workers = Array.from(
        { length: Math.min(concurrency, queue.length) },
        () => worker()
      );
      await Promise.all(workers);
    },
    [uploadChunkWithProgress, emitRoomUploadProgress]
  );

  const startUploadForFile = useCallback(
    (file: File) => {
      const fileId = Math.random().toString(36).substring(2, 10) + '_' + Date.now();
      const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));

      isCancelledRef.current = false;
      completedChunksSetRef.current.clear();
      chunkLoadedMapRef.current.clear();
      speedSamplesRef.current = [{ time: Date.now(), bytes: 0 }];
      lastSpeedUiUpdateRef.current = Date.now();

      onRegisterLocalTrack?.(fileId, file);

      setUpload({
        file,
        fileId,
        status: 'uploading',
        uploadedBytes: 0,
        totalBytes: file.size,
        currentChunkIndex: 0,
        totalChunks,
        speed: 0,
        remainingSeconds: 0,
        retryAttempt: 0,
      });
      emitRoomUploadProgress(fileId, file.name, 0, 'uploading', true);

      const allChunks = Array.from({ length: totalChunks }, (_, i) => i);
      uploadChunkLoop(file, fileId, allChunks);
    },
    [emitRoomUploadProgress, uploadChunkLoop, onRegisterLocalTrack]
  );

  startUploadForFileRef.current = startUploadForFile;

  // File Picker Handler (Concurrent Chunked Upload with Sequential Multi-File Queue)
  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;

    const selectedFiles = Array.from(files);
    const hasUnsafeCodec = selectedFiles.some((f) => {
      const ext = f.name.split('.').pop()?.toLowerCase();
      return ext === 'mkv' || ext === 'avi' || ext === 'wmv';
    });
    if (hasUnsafeCodec) {
      setCodecWarning(
        'Внимание: Браузеры могут не поддерживать кодеки .mkv, .avi или .wmv. Рекомендуется MP4 (H.264/AAC).'
      );
    } else if (!upload) {
      setCodecWarning(null);
    }

    if (upload === null) {
      const [first, ...rest] = selectedFiles;
      fileQueueRef.current = rest;
      setQueuedCount(rest.length);
      startUploadForFile(first);
    } else {
      fileQueueRef.current.push(...selectedFiles);
      setQueuedCount(fileQueueRef.current.length);
    }

    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Retry failed upload (syncs server chunk status first to avoid re-uploading already received chunks)
  const handleRetryUpload = async () => {
    if (!upload) return;
    isCancelledRef.current = false;
    setUpload((prev) =>
      prev ? { ...prev, status: 'uploading', errorMessage: null } : null
    );

    try {
      const statusRes = await fetch(resolveServerUrl(`/api/rooms/${roomId}/upload/status/${upload.fileId}`));
      if (statusRes.ok) {
        const statusData = await statusRes.json();
        if (statusData.completed) {
          emitRoomUploadProgress(upload.fileId, upload.file.name, 100, 'completed', true);
          onClearUploadProgress?.(upload.fileId);
          setUpload(null);
          return;
        }
        if (Array.isArray(statusData.completedChunks)) {
          for (const idx of statusData.completedChunks) {
            if (typeof idx === 'number') completedChunksSetRef.current.add(idx);
          }
        }
      }
    } catch {}

    const doneBytes = getCompletedBytes(completedChunksSetRef.current, upload.totalBytes);
    const currentPercent =
      upload.totalBytes > 0 ? Math.min(99, Math.round((doneBytes / upload.totalBytes) * 100)) : 0;
    emitRoomUploadProgress(upload.fileId, upload.file.name, currentPercent, 'uploading', true);

    const totalChunks = Math.ceil(upload.file.size / CHUNK_SIZE);
    const pendingChunks: number[] = [];
    for (let i = 0; i < totalChunks; i++) {
      if (!completedChunksSetRef.current.has(i)) {
        pendingChunks.push(i);
      }
    }

    speedSamplesRef.current = [{ time: Date.now(), bytes: doneBytes }];
    lastSpeedUiUpdateRef.current = Date.now();

    uploadChunkLoop(upload.file, upload.fileId, pendingChunks);
  };

  // Cancel in-flight upload and purge .part file from server disk
  const handleCancelUpload = async () => {
    isCancelledRef.current = true;
    if (completionTimerRef.current) {
      clearTimeout(completionTimerRef.current);
      completionTimerRef.current = null;
    }
    fileQueueRef.current = [];
    setQueuedCount(0);
    activeXhrsRef.current.forEach((xhr) => xhr.abort());
    activeXhrsRef.current.clear();
    completedChunksSetRef.current.clear();
    chunkLoadedMapRef.current.clear();

    const currentFileId = upload?.fileId;
    setUpload(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (currentFileId) {
      onRevokeLocalTrack?.(currentFileId);
      onClearUploadProgress?.(currentFileId);
    }

    if (currentFileId) {
      try {
        await fetch(resolveServerUrl(`/api/rooms/${roomId}/upload/cancel/${currentFileId}`), {
          method: 'POST',
          headers: {
            'x-host-token': hostToken,
            'x-socket-id': socketId,
          },
        });
      } catch {}
    }
  };

  // Move item up
  const handleMoveUp = (index: number) => {
    if (index <= 0) return;
    const newItems = [...playlist];
    const temp = newItems[index];
    newItems[index] = newItems[index - 1];
    newItems[index - 1] = temp;
    onReorder(newItems.map((i) => i.id));
  };

  // Move item down
  const handleMoveDown = (index: number) => {
    if (index >= playlist.length - 1) return;
    const newItems = [...playlist];
    const temp = newItems[index];
    newItems[index] = newItems[index + 1];
    newItems[index + 1] = temp;
    onReorder(newItems.map((i) => i.id));
  };

  return (
    <div className="flex flex-col h-full bg-neutral-900 border border-neutral-800 rounded-2xl overflow-hidden shadow-xl">
      {/* Header */}
      <div className="p-3.5 bg-neutral-950/60 border-b border-neutral-800 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Film className="w-4 h-4 text-rose-500" />
          <h3 className="text-xs md:text-sm font-semibold text-white">Плейлист</h3>
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-neutral-800 text-neutral-400 font-mono tabular-nums">
            {playlist.length}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              setUploadConcurrency((prev) => (prev === 4 ? 2 : prev === 2 ? 1 : 4))
            }
            className="px-2 py-1 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-[11px] font-mono tabular-nums text-neutral-300 hover:text-white transition cursor-pointer"
            title="Число параллельных потоков при загрузке видео (4 потока быстрее при пинге 200-300+ мс; 1-2 потока стабильнее через жёсткий прокси)"
          >
            {uploadConcurrency === 1
              ? '1 поток'
              : uploadConcurrency === 2
              ? '2 потока'
              : '4 потока'}
          </button>
          {onToggleP2P && (
            <label
              className={`px-2 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1 transition cursor-pointer select-none ${
                p2pEnabled
                  ? 'bg-emerald-600/20 border-emerald-500/45 text-emerald-200'
                  : 'bg-neutral-900 hover:bg-neutral-800 border-neutral-800 text-neutral-400 hover:text-neutral-200'
              }`}
              title="Включить P2P-раздачу видео напрямую (может не работать за строгим NAT/VPN)"
            >
              <input
                type="checkbox"
                checked={p2pEnabled}
                onChange={(e) => onToggleP2P(e.target.checked)}
                className="w-3 h-3 rounded accent-emerald-500 cursor-pointer shrink-0"
              />
              <span>P2P</span>
            </label>
          )}
          {p2pEnabled && onAddP2PTracks && (
            <button
              type="button"
              onClick={() => p2pAddInputRef.current?.click()}
              className="px-2 py-1 bg-emerald-600/20 hover:bg-emerald-600/35 text-emerald-200 border border-emerald-500/40 rounded-lg text-xs font-semibold flex items-center gap-1 transition cursor-pointer"
              title="Раздать видео напрямую друзьям (P2P-сеть без нагрузки на сервер)"
            >
              <Share2 className="w-3.5 h-3.5 text-emerald-400" />
              <span className="hidden sm:inline">Раздать</span>
            </button>
          )}
          {onAddLocalTracks && (
            <button
              type="button"
              onClick={() => localAddInputRef.current?.click()}
              className="px-2 py-1 bg-sky-600/20 hover:bg-sky-600/35 text-sky-200 border border-sky-500/40 rounded-lg text-xs font-semibold flex items-center gap-1 transition cursor-pointer"
              title="Добавить видео БЕЗ загрузки на сервер (у каждого участника должна быть своя копия файла)"
            >
              <HardDrive className="w-3.5 h-3.5 text-sky-400" />
              <span className="hidden sm:inline">Локально</span>
            </button>
          )}
          <button
            onClick={() => fileInputRef.current?.click()}
            className="px-2.5 py-1 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 transition shadow cursor-pointer"
            title={upload ? 'Добавить еще файлы в очередь загрузки' : 'Загрузить один или несколько видеофайлов на сервер'}
          >
            <UploadCloud className="w-3.5 h-3.5" />
            <span>{upload ? 'Добавить' : 'Загрузить'}</span>
          </button>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="video/*,.mp4,.webm,.ogg,.mov,.mkv,.avi"
        onChange={(e) => handleFiles(e.target.files)}
        className="hidden"
      />

      <input
        ref={localAddInputRef}
        type="file"
        multiple
        accept="video/*,.mp4,.webm,.ogg,.mov,.mkv,.avi"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onAddLocalTracks?.(e.target.files);
          }
          if (localAddInputRef.current) localAddInputRef.current.value = '';
        }}
        className="hidden"
      />

      <input
        ref={p2pAddInputRef}
        type="file"
        multiple
        accept="video/*,.mp4,.webm,.ogg,.mov,.mkv,.avi"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onAddP2PTracks?.(e.target.files);
          }
          if (p2pAddInputRef.current) p2pAddInputRef.current.value = '';
        }}
        className="hidden"
      />

      {/* Local Copy Auto-Match Bar (shown when room uses local tracks or user selected a folder) */}
      {(playlist.some((t) => t.sourceMode === 'local') || localLibraryCount > 0) && (
        <div className="px-3 py-2 bg-sky-950/25 border-b border-sky-500/20 flex items-center justify-between gap-2 flex-wrap">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-sky-200 flex items-center gap-1.5">
              <HardDrive className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span className="truncate">
                {(() => {
                  const localTracks = playlist.filter((t) => t.sourceMode === 'local');
                  if (localTracks.length > 0) {
                    const readyCount = localTracks.filter((t) => Boolean(localTrackUrls?.[t.id])).length;
                    return `Копии с диска: ${readyCount}/${localTracks.length}`;
                  }
                  return localLibraryLabel || `Выбрано файлов: ${localLibraryCount}`;
                })()}
              </span>
            </div>
            {localLibraryLabel && (
              <p className="text-[10px] text-sky-300/75 truncate">
                {localLibraryLabel} ({localLibraryCount} видео)
              </p>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onPickLocalFolder && (
              <button
                type="button"
                onClick={onPickLocalFolder}
                className="px-2 py-1 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-700 text-[11px] font-medium text-neutral-200 flex items-center gap-1 transition cursor-pointer"
                title="Указать папку с заранее скачанными сериями — файлы подхватятся автоматически"
              >
                <FolderOpen className="w-3 h-3 text-sky-400" />
                <span>Папка</span>
              </button>
            )}
            {onPickLocalFiles && (
              <button
                type="button"
                onClick={onPickLocalFiles}
                className="px-2 py-1 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-700 text-[11px] font-medium text-neutral-200 flex items-center gap-1 transition cursor-pointer"
                title="Выбрать сразу несколько файлов с устройства"
              >
                <Files className="w-3 h-3 text-amber-400" />
                <span>Файлы</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Codec Warning Banner */}
      {codecWarning && (
        <div className="p-2.5 bg-amber-500/10 border-b border-amber-500/20 text-amber-300 text-xs flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p>{codecWarning}</p>
            <button
              onClick={() => setCodecWarning(null)}
              className="mt-1 text-[11px] underline text-amber-200 cursor-pointer"
            >
              Закрыть
            </button>
          </div>
        </div>
      )}

      {/* Resumable Upload Informative Card */}
      {upload && (
        <div className="p-3 bg-neutral-950/90 border-b border-neutral-800">
          {/* Row 1: File name & Control buttons */}
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2 min-w-0">
              <Film className="w-4 h-4 text-rose-500 shrink-0" />
              <span className="text-xs font-semibold text-neutral-200 truncate" title={upload.file.name}>
                {upload.file.name}
              </span>
              {queuedCount > 0 && (
                <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-neutral-800 text-neutral-300 border border-neutral-700 shrink-0">
                  +{queuedCount} в очереди
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">

              {upload.status === 'retrying' && (
                <span className="text-[11px] text-amber-400 font-medium flex items-center gap-1 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Повтор {upload.retryAttempt}/3
                </span>
              )}

              {upload.status === 'error' && (
                <button
                  type="button"
                  onClick={handleRetryUpload}
                  className="px-2 py-0.5 rounded-lg bg-rose-600/30 hover:bg-rose-600/50 text-rose-300 text-xs font-medium flex items-center gap-1 border border-rose-500/40 transition cursor-pointer"
                  title="Повторить попытку"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Повторить</span>
                </button>
              )}

              {upload.status === 'completed' && (
                <span className="text-[11px] text-emerald-400 font-semibold flex items-center gap-1 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Готово
                </span>
              )}

              {upload.status !== 'completed' && (
                <button
                  type="button"
                  onClick={handleCancelUpload}
                  className="p-1 rounded-lg bg-neutral-800 hover:bg-rose-950/60 text-neutral-400 hover:text-rose-300 border border-neutral-700 transition cursor-pointer"
                  title="Отменить загрузку файла"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Row 2: Progress bar */}
          <div className="relative w-full h-2 bg-neutral-800 rounded-full overflow-hidden mb-2">
            <div
              className={`h-full rounded-full transition-all duration-150 ${
                upload.status === 'error'
                  ? 'bg-rose-600'
                  : upload.status === 'retrying'
                  ? 'bg-amber-500'
                  : 'bg-gradient-to-r from-rose-600 via-rose-500 to-amber-500'
              }`}
              style={{
                width: `${Math.min(
                  100,
                  Math.round((upload.uploadedBytes / upload.totalBytes) * 100) || 0
                )}%`,
              }}
            />
          </div>

          {/* Row 3: Metrics (Transferred volume, Speed, ETA) */}
          <div className="flex items-center justify-between text-[11px] text-neutral-400 font-mono tabular-nums">
            <span>
              {formatBytes(upload.uploadedBytes)} / {formatBytes(upload.totalBytes)} (
              {Math.min(
                100,
                Math.round((upload.uploadedBytes / upload.totalBytes) * 100) || 0
              )}
              %)
            </span>

            <div className="flex items-center gap-2.5">
              {upload.status === 'uploading' && upload.speed > 0 && (
                <span className="text-amber-300">
                  {formatBytes(upload.speed)}/с
                </span>
              )}

              {upload.status === 'uploading' && upload.remainingSeconds > 0 && (
                <span className="text-neutral-400">
                  ~{formatRemainingTime(upload.remainingSeconds)}
                </span>
              )}
            </div>
          </div>

          {upload.errorMessage && (
            <div className="mt-2 p-1.5 rounded bg-rose-500/10 border border-rose-500/20 text-[11px] text-rose-300 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              <span>{upload.errorMessage}</span>
            </div>
          )}
        </div>
      )}

      {/* Tracks List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {playlist.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center p-6 text-neutral-400">
            <div className="w-12 h-12 rounded-xl bg-neutral-800/80 border border-neutral-700/50 flex items-center justify-center mb-3 text-neutral-500">
              <UploadCloud className="w-6 h-6" />
            </div>
            <p className="text-sm font-medium text-neutral-200">Файлов пока нет</p>
            <p className="text-xs text-neutral-500 mt-1 max-w-xs">
              Загрузите видеофайл с устройства или добавьте трек по P2P, чтобы начать совместный просмотр.
            </p>

            <div className="mt-4 flex flex-col gap-2 w-full max-w-xs">
              <button
                onClick={() => fileInputRef.current?.click()}
                className="w-full py-2 px-3 bg-rose-600 hover:bg-rose-500 text-white rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition shadow cursor-pointer"
              >
                <UploadCloud className="w-4 h-4" /> Загрузить на сервер
              </button>
              {p2pEnabled && onAddP2PTracks && (
                <button
                  type="button"
                  onClick={() => p2pAddInputRef.current?.click()}
                  className="w-full py-2 px-3 bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-200 border border-emerald-500/40 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition cursor-pointer"
                  title="Прямая передача между браузерами (P2P-рой без нагрузки на сервер)"
                >
                  <Share2 className="w-4 h-4 text-emerald-400" /> Раздать по P2P (без сервера)
                </button>
              )}
              {onAddLocalTracks && (
                <button
                  type="button"
                  onClick={() => localAddInputRef.current?.click()}
                  className="w-full py-2 px-3 bg-sky-600/20 hover:bg-sky-600/30 text-sky-200 border border-sky-500/40 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition cursor-pointer"
                  title="Если у всех друзей уже есть копия файла — 0 МБ загрузки на сервер"
                >
                  <HardDrive className="w-4 h-4 text-sky-400" /> Добавить локально (0 МБ трафика)
                </button>
              )}
            </div>
          </div>
        ) : (
          playlist.map((item, index) => {
            const isPlayingThis = index === currentTrackIndex;
            const isLocalOnlyTrack = item.sourceMode === 'local';
            const isP2PTrack = item.sourceMode === 'p2p';
            const isPeerZeroServer = isLocalOnlyTrack || isP2PTrack;
            const hasLocalBound = Boolean(localTrackUrls?.[item.id]);
            const mismatchMsg = localTrackMismatches?.[item.id];
            const p2pDl = p2pDownloads[item.id];
            const userList = Object.values(users);
            const totalUsers = userList.length;
            const p2pSeeders = userList.filter(
              (u) => u.id !== socketId && Boolean(u.p2pSeedTrackIds?.includes(item.id))
            ).length;
            const readyUsers = isPeerZeroServer
              ? userList.filter((u) =>
                  u.id === socketId
                    ? hasLocalBound
                    : Boolean(u.localReadyTrackIds?.includes(item.id))
                ).length
              : 0;
            const missingNicks = isPeerZeroServer
              ? userList
                  .filter((u) =>
                    u.id === socketId
                      ? !hasLocalBound
                      : !u.localReadyTrackIds?.includes(item.id)
                  )
                  .map((u) => u.nickname)
              : [];

            return (
              <div
                key={item.id}
                className={`p-2.5 rounded-xl border transition-all flex items-center justify-between gap-2 group ${
                  isPlayingThis
                    ? 'bg-neutral-800/90 border-rose-500/50 shadow-md ring-1 ring-rose-500/30'
                    : 'bg-neutral-800/40 border-neutral-800 hover:border-neutral-700 hover:bg-neutral-800/70'
                }`}
              >
                {/* Left: Track Index & Play indicator */}
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <div
                    onClick={() => onChangeTrack(index)}
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 text-xs font-mono tabular-nums font-medium transition ${
                      isPlayingThis
                        ? 'bg-rose-600 text-white shadow-sm'
                        : 'bg-neutral-800 text-neutral-400 group-hover:bg-neutral-700 group-hover:text-white cursor-pointer'
                    }`}
                    title="Включить этот трек"
                  >
                    {isPlayingThis ? <Play className="w-3.5 h-3.5 fill-white" /> : index + 1}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p
                      onClick={() => onChangeTrack(index)}
                      className={`text-xs font-medium truncate ${
                        isPlayingThis
                          ? 'text-white font-semibold'
                          : 'text-neutral-300 hover:text-white cursor-pointer'
                      }`}
                      title={item.originalName}
                    >
                      {item.originalName}
                    </p>
                    <div className="flex items-center flex-wrap gap-1.5 mt-0.5">
                      <p className="text-[10px] text-neutral-500 font-mono tabular-nums">
                        {formatBytes(item.size)}
                      </p>
                      {isP2PTrack && (
                        <span
                          className="text-[9px] px-1.5 py-0.2 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 font-medium"
                          title="Прямая P2P-раздача между браузерами участников (0 МБ на сервере)"
                        >
                          P2P-рой
                        </span>
                      )}
                      {isLocalOnlyTrack && (
                        <span
                          className="text-[9px] px-1.5 py-0.2 rounded bg-sky-500/15 border border-sky-500/30 text-sky-300 font-medium"
                          title="Трек без загрузки на сервер: каждый воспроизводит свою копию с диска"
                        >
                          Без сервера
                        </span>
                      )}
                      {hasLocalBound && !mismatchMsg && (
                        <span
                          className="text-[9px] px-1.5 py-0.2 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-medium"
                          title="Воспроизводится с вашего устройства без скачивания с сервера"
                        >
                          {isPeerZeroServer ? 'Готов локально' : 'Локально'}
                        </span>
                      )}
                      {hasLocalBound && isP2PTrack && onSaveP2PFile && (
                        <button
                          type="button"
                          onClick={() => onSaveP2PFile(item.id)}
                          className="text-[9px] px-1.5 py-0.2 rounded bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-neutral-200 font-medium inline-flex items-center gap-0.5 transition cursor-pointer"
                          title="Сохранить копию видео на устройство"
                        >
                          <Download className="w-2.5 h-2.5" />
                          <span>Сохранить</span>
                        </button>
                      )}
                      {hasLocalBound && mismatchMsg && (
                        <button
                          type="button"
                          onClick={() => onPickLocalFileForTrack?.(item.id)}
                          className="text-[9px] px-1.5 py-0.2 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300 font-medium hover:bg-amber-500/25 transition cursor-pointer"
                          title={`${mismatchMsg} (нажмите, чтобы выбрать другой файл)`}
                        >
                          ⚠️ Другая версия
                        </button>
                      )}
                      {isPeerZeroServer && totalUsers > 0 && (
                        <span
                          className={`text-[9px] px-1.5 py-0.2 rounded border font-mono tabular-nums font-semibold ${
                            readyUsers === totalUsers
                              ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                              : 'bg-amber-500/15 border-amber-500/35 text-amber-200'
                          }`}
                          title={
                            readyUsers === totalUsers
                              ? 'Файл готов у всех участников комнаты'
                              : `Ожидание файла: ${missingNicks.join(', ')}`
                          }
                        >
                          У людей: {readyUsers}/{totalUsers}
                        </span>
                      )}
                      {isPeerZeroServer && !hasLocalBound && !p2pDl && onStartP2PDownload && (isP2PTrack || p2pSeeders > 0) && (
                        p2pEnabled ? (
                          <button
                            type="button"
                            onClick={() => onStartP2PDownload(item)}
                            className="text-[9px] px-1.5 py-0.2 rounded bg-emerald-600/25 hover:bg-emerald-600/40 border border-emerald-500/45 text-emerald-200 font-semibold inline-flex items-center gap-0.5 transition cursor-pointer"
                            title="Скачать видео напрямую у участников по P2P"
                          >
                            <Download className="w-2.5 h-2.5" />
                            <span>P2P {p2pSeeders > 0 ? `(${p2pSeeders})` : ''}</span>
                          </button>
                        ) : onToggleP2P ? (
                          <button
                            type="button"
                            onClick={() => onToggleP2P(true)}
                            className="text-[9px] px-1.5 py-0.2 rounded bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-neutral-300 font-medium inline-flex items-center gap-0.5 transition cursor-pointer"
                            title="Включить P2P для скачивания от участников"
                          >
                            <span>Вкл. P2P</span>
                          </button>
                        ) : null
                      )}
                      {isPeerZeroServer && !hasLocalBound && onPickLocalFileForTrack && (
                        <button
                          type="button"
                          onClick={() => onPickLocalFileForTrack(item.id)}
                          className="text-[9px] px-1.5 py-0.2 rounded bg-rose-500/20 hover:bg-rose-500/35 border border-rose-500/40 text-rose-200 font-semibold transition cursor-pointer"
                          title="Укажите этот видеофайл на вашем устройстве"
                        >
                          Выбрать файл
                        </button>
                      )}
                    </div>

                    {/* Inline P2P Download Progress Bar */}
                    {p2pDl && !hasLocalBound && (
                      <div className="mt-1.5 space-y-1 bg-neutral-950/70 border border-neutral-800 rounded-lg p-1.5">
                        <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-emerald-300">
                          <span>
                            P2P {p2pDl.status === 'paused' ? 'пауза' : `${p2pDl.activePeers} пир.`} •{' '}
                            {p2pDl.totalBytes > 0
                              ? Math.min(100, Math.round((p2pDl.downloadedBytes / p2pDl.totalBytes) * 100))
                              : 0}
                            %
                          </span>
                          <div className="flex items-center gap-1">
                            {p2pDl.speedBps > 0 && (
                              <span className="text-neutral-400">{formatBytes(p2pDl.speedBps)}/с</span>
                            )}
                            {onTogglePauseP2PDownload && (
                              <button
                                type="button"
                                onClick={() => onTogglePauseP2PDownload(item.id)}
                                className="p-0.5 rounded hover:bg-neutral-800 text-neutral-300 cursor-pointer"
                                title={p2pDl.status === 'paused' ? 'Продолжить' : 'Пауза'}
                              >
                                {p2pDl.status === 'paused' ? (
                                  <Play className="w-2.5 h-2.5" />
                                ) : (
                                  <Pause className="w-2.5 h-2.5" />
                                )}
                              </button>
                            )}
                            {onCancelP2PDownload && (
                              <button
                                type="button"
                                onClick={() => onCancelP2PDownload(item.id)}
                                className="p-0.5 rounded hover:bg-rose-950 text-rose-400 cursor-pointer"
                                title="Отменить P2P скачивание"
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="w-full h-1 bg-neutral-800 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-emerald-500 transition-all duration-150"
                            style={{
                              width: `${
                                p2pDl.totalBytes > 0
                                  ? Math.min(100, (p2pDl.downloadedBytes / p2pDl.totalBytes) * 100)
                                  : 0
                              }%`,
                            }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Right: Track reorder & delete actions */}
                <div className="flex items-center gap-1 opacity-80 group-hover:opacity-100 transition">
                  <button
                    onClick={() => handleMoveUp(index)}
                    disabled={index === 0}
                    className="p-1 rounded hover:bg-neutral-700 disabled:opacity-30 text-neutral-400 hover:text-white transition cursor-pointer"
                    title="Поднять выше"
                  >
                    <ChevronUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => handleMoveDown(index)}
                    disabled={index === playlist.length - 1}
                    className="p-1 rounded hover:bg-neutral-700 disabled:opacity-30 text-neutral-400 hover:text-white transition cursor-pointer"
                    title="Опустить ниже"
                  >
                    <ChevronDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => onDeleteTrack(item.id)}
                    className="p-1 rounded hover:bg-rose-900/50 text-neutral-400 hover:text-rose-400 transition cursor-pointer ml-1"
                    title="Удалить из плейлиста"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
