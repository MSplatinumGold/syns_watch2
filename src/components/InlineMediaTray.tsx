import React, { useEffect, useRef, useState } from 'react';
import {
  FolderOpen,
  Plus,
  ExternalLink,
  X,
  Film,
  Image as ImageIcon,
  Trash2,
} from 'lucide-react';
import { formatBytes } from '../utils/format.ts';

const IMAGE_EXT_RE = /\.(jpe?g|png|gif|webp|bmp|avif|heic|heif)$/i;
const VIDEO_EXT_RE = /\.(mp4|mov|webm|mkv|m4v|3gp|avi)$/i;
const MAX_DISPLAY_ITEMS = 60;

// In-memory cache of chosen media files for the current browser session
// (Object URLs are created/revoked strictly inside the component effect.)
let cachedFolderName = '';
let cachedFiles: File[] = [];

type DirectoryPickerWindow = Window & {
  showDirectoryPicker?: (options?: { mode?: 'read' }) => Promise<FileSystemDirectoryHandle>;
};

function inferMimeType(file: File): string {
  if (file.type && (file.type.startsWith('image/') || file.type.startsWith('video/'))) {
    return file.type;
  }
  const name = file.name.toLowerCase();
  if (/\.png$/.test(name)) return 'image/png';
  if (/\.gif$/.test(name)) return 'image/gif';
  if (/\.webp$/.test(name)) return 'image/webp';
  if (/\.bmp$/.test(name)) return 'image/bmp';
  if (/\.avif$/.test(name)) return 'image/avif';
  if (/\.heic$/.test(name)) return 'image/heic';
  if (/\.heif$/.test(name)) return 'image/heif';
  if (/\.jpe?g$/.test(name)) return 'image/jpeg';
  if (/\.mp4$/.test(name) || /\.m4v$/.test(name)) return 'video/mp4';
  if (/\.mov$/.test(name)) return 'video/quicktime';
  if (/\.webm$/.test(name)) return 'video/webm';
  if (/\.mkv$/.test(name)) return 'video/x-matroska';
  if (/\.3gp$/.test(name)) return 'video/3gpp';
  if (/\.avi$/.test(name)) return 'video/x-msvideo';
  return file.type;
}

function isMediaFile(file: File): boolean {
  if (file.type.startsWith('image/') && file.type !== 'image/svg+xml') return true;
  if (file.type.startsWith('video/')) return true;
  return IMAGE_EXT_RE.test(file.name) || VIDEO_EXT_RE.test(file.name);
}

function ensureTypedFile(file: File): File {
  const mime = inferMimeType(file);
  if (mime && mime !== file.type) {
    return new File([file], file.name, { type: mime, lastModified: file.lastModified });
  }
  return file;
}

function mergeAndSortFiles(existing: File[], incoming: File[]): File[] {
  const byKey = new Map<string, File>();
  for (const f of [...existing, ...incoming]) {
    if (f.size <= 0 || !isMediaFile(f)) continue;
    const key = `${f.name}:${f.size}:${f.lastModified}`;
    if (!byKey.has(key)) {
      byKey.set(key, ensureTypedFile(f));
    }
  }
  return Array.from(byKey.values())
    .sort((a, b) => b.lastModified - a.lastModified)
    .slice(0, MAX_DISPLAY_ITEMS);
}

interface MediaItemThumb {
  key: string;
  file: File;
  isVideo: boolean;
  url: string | null;
}

interface InlineMediaTrayProps {
  onSelectFile: (file: File) => void;
  onOpenSystemPicker: () => void;
  onClose: () => void;
  maxFileBytes?: number;
  disabled?: boolean;
}

export const InlineMediaTray: React.FC<InlineMediaTrayProps> = ({
  onSelectFile,
  onOpenSystemPicker,
  onClose,
  maxFileBytes,
  disabled = false,
}) => {
  const [files, setFiles] = useState<File[]>(() => cachedFiles);
  const [folderName, setFolderName] = useState<string>(() => cachedFolderName);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [thumbs, setThumbs] = useState<MediaItemThumb[]>([]);

  const multiFileInputRef = useRef<HTMLInputElement>(null);

  // Sync object URLs strictly inside lifecycle so memory is freed on close/unmount
  useEffect(() => {
    const createdUrls: string[] = [];
    const nextThumbs: MediaItemThumb[] = files.map((file) => {
      const mime = inferMimeType(file);
      const isVideo = mime.startsWith('video/') || VIDEO_EXT_RE.test(file.name);
      const url = !isVideo ? URL.createObjectURL(file) : null;
      if (url) createdUrls.push(url);
      return {
        key: `${file.name}:${file.size}:${file.lastModified}`,
        file,
        isVideo,
        url,
      };
    });
    setThumbs(nextThumbs);

    return () => {
      for (const u of createdUrls) {
        URL.revokeObjectURL(u);
      }
    };
  }, [files]);

  const applyFiles = (nextFiles: File[], nextFolderName?: string) => {
    cachedFiles = nextFiles;
    if (nextFolderName !== undefined) {
      cachedFolderName = nextFolderName;
      setFolderName(nextFolderName);
    }
    setFiles(nextFiles);
  };

  const handlePickFolder = async () => {
    setNotice(null);
    const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
    if (typeof picker !== 'function') {
      // Fallback for WebViews / browsers without File System Access API
      multiFileInputRef.current?.click();
      return;
    }

    setLoading(true);
    try {
      const dirHandle = await picker({ mode: 'read' });
      const collected: File[] = [];
      const iter = (dirHandle as FileSystemDirectoryHandle & {
        values: () => AsyncIterable<FileSystemHandle>;
      }).values();

      for await (const entry of iter) {
        if (entry.kind === 'file') {
          try {
            const file = await (entry as FileSystemFileHandle).getFile();
            if (isMediaFile(file)) collected.push(file);
          } catch {
            // Skip unreadable entry
          }
        }
        if (collected.length >= MAX_DISPLAY_ITEMS * 2) break;
      }

      const sorted = mergeAndSortFiles([], collected);
      if (sorted.length === 0) {
        setNotice(`В папке «${dirHandle.name}» не найдено фото или видео.`);
        return;
      }
      applyFiles(sorted, dirHandle.name);
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setNotice('Не удалось открыть папку. Попробуйте кнопку «Добавить».');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleMultiFileChange = (list: FileList | null) => {
    setNotice(null);
    if (!list || list.length === 0) return;
    const incoming = Array.from(list);
    const merged = mergeAndSortFiles(files, incoming);
    if (merged.length === 0) {
      setNotice('Выберите фото или видео файлы.');
      return;
    }
    applyFiles(merged, folderName || 'Выбранные файлы');
  };

  const handleClear = () => {
    setNotice(null);
    applyFiles([], '');
  };

  const supportsDirectoryPicker =
    typeof window !== 'undefined' &&
    typeof (window as DirectoryPickerWindow).showDirectoryPicker === 'function';

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="rounded-2xl bg-neutral-900 border border-neutral-800 overflow-hidden shadow-xl"
    >
      <input
        ref={multiFileInputRef}
        type="file"
        multiple
        accept="image/*,video/*"
        onChange={(e) => {
          handleMultiFileChange(e.target.files);
          if (multiFileInputRef.current) multiFileInputRef.current.value = '';
        }}
        className="hidden"
      />

      {/* Compact Toolbar */}
      <div className="px-2.5 py-1.5 bg-neutral-950/90 border-b border-neutral-800 flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1 min-w-0">
          <button
            type="button"
            disabled={disabled || loading}
            onClick={() => void handlePickFolder()}
            className="px-2 py-1 rounded-lg bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-rose-200 text-[11px] font-medium flex items-center gap-1 transition cursor-pointer shrink-0 disabled:opacity-50"
            title={
              supportsDirectoryPicker
                ? 'Выдать доступ к папке с фото и видео'
                : 'Выбрать фото и видео с устройства'
            }
          >
            <FolderOpen className="w-3.5 h-3.5 shrink-0" />
            <span>Папка</span>
          </button>

          <button
            type="button"
            disabled={disabled || loading}
            onClick={() => multiFileInputRef.current?.click()}
            className="px-2 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-neutral-200 text-[11px] font-medium flex items-center gap-1 transition cursor-pointer shrink-0 disabled:opacity-50"
            title="Добавить фото или видео в ленту"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Добавить</span>
          </button>

          <button
            type="button"
            disabled={disabled || loading}
            onClick={() => {
              onClose();
              onOpenSystemPicker();
            }}
            className="px-2 py-1 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-300 text-[11px] flex items-center gap-1 transition cursor-pointer shrink-0 disabled:opacity-50"
            title="Открыть стандартную галерею"
          >
            <ExternalLink className="w-3 h-3 shrink-0" />
            <span className="hidden sm:inline">Галерея</span>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {files.length > 0 && (
            <button
              type="button"
              onClick={handleClear}
              className="p-1 rounded-lg text-neutral-400 hover:text-rose-300 hover:bg-neutral-800 transition cursor-pointer"
              title="Очистить ленту"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-800 transition cursor-pointer"
            title="Скрыть ленту медиа"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Status notice */}
      {notice && (
        <div className="px-2.5 py-1 text-[10px] text-amber-300 bg-amber-500/10 border-b border-amber-500/20">
          {notice}
        </div>
      )}

      {/* Body */}
      <div className="p-2 max-h-40 overflow-y-auto">
        {loading ? (
          <div className="py-5 text-center text-[11px] text-neutral-400">
            Загрузка файлов…
          </div>
        ) : thumbs.length === 0 ? (
          <div className="py-3.5 px-2 flex flex-col items-center justify-center text-center gap-1.5">
            <div className="flex items-center gap-1.5 text-neutral-300 text-[11px] font-medium">
              <ImageIcon className="w-3.5 h-3.5 text-rose-400" />
              <span>Быстрая отправка рядом с видео</span>
            </div>
            <p className="text-[10px] text-neutral-500 max-w-xs leading-snug">
              {supportsDirectoryPicker
                ? 'Нажмите «Папка», чтобы дать доступ к фото/видео, или «Добавить», чтобы выбрать файлы один раз и отправлять их, не закрывая видео.'
                : 'Нажмите «Добавить», чтобы загрузить фото и видео в ленту и отправлять их прямо над чатом, не закрывая видео.'}
            </p>
          </div>
        ) : (
          <div className="space-y-1.5">
            {folderName && (
              <div className="flex items-center justify-between text-[10px] text-neutral-500 px-0.5">
                <span className="truncate">{folderName}</span>
                <span className="font-mono tabular-nums shrink-0">{thumbs.length} шт.</span>
              </div>
            )}
            <div className="grid grid-cols-4 sm:grid-cols-5 gap-1.5">
              {thumbs.map((item) => {
                const tooBig = Boolean(maxFileBytes && item.file.size > maxFileBytes);
                return (
                  <button
                    key={item.key}
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      onSelectFile(item.file);
                      onClose();
                    }}
                    title={`${item.file.name} (${formatBytes(item.file.size)})${
                      tooBig ? ' — больше 10 МБ' : ''
                    }`}
                    className={`relative aspect-square rounded-xl overflow-hidden border transition cursor-pointer group ${
                      tooBig
                        ? 'border-amber-500/50 opacity-75 hover:opacity-100'
                        : 'border-neutral-800 hover:border-rose-500/70'
                    } bg-neutral-950`}
                  >
                    {item.isVideo || !item.url ? (
                      <div className="w-full h-full flex flex-col items-center justify-center p-1 text-center gap-0.5 bg-neutral-950">
                        <Film className="w-4 h-4 text-rose-400 shrink-0" />
                        <span className="text-[9px] text-neutral-300 leading-tight line-clamp-2 break-all">
                          {item.file.name}
                        </span>
                      </div>
                    ) : (
                      <img
                        src={item.url}
                        alt={item.file.name}
                        loading="lazy"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-150"
                      />
                    )}
                    <span
                      className={`absolute bottom-0.5 right-0.5 px-1 py-0.2 rounded text-[8px] font-mono tabular-nums leading-tight ${
                        tooBig
                          ? 'bg-amber-500 text-neutral-950 font-bold'
                          : 'bg-black/75 text-neutral-200'
                      }`}
                    >
                      {formatBytes(item.file.size)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
