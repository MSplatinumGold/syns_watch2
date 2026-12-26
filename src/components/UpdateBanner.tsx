import React from 'react';
import { Download, RefreshCw, X, Loader2 } from 'lucide-react';
import type { AppUpdaterState } from '../hooks/useAppUpdater.ts';

interface UpdateBannerProps {
  updater: AppUpdaterState;
}

export const UpdateBanner: React.FC<UpdateBannerProps> = ({ updater }) => {
  if (!updater.hasUpdate || updater.dismissed || !updater.latest) return null;

  const { latest, isRequired, needsApkUpdate, hasOtaBundle, isDownloading } = updater;

  return (
    <div
      className={`fixed bottom-3 left-1/2 -translate-x-1/2 z-[80] w-[calc(100%-1.5rem)] max-w-md rounded-2xl border shadow-2xl px-3.5 py-2.5 flex items-center justify-between gap-2.5 ${
        isRequired
          ? 'bg-rose-950/95 border-rose-500/70 text-rose-50'
          : 'bg-neutral-900/95 border-amber-500/50 text-neutral-100'
      }`}
      role="status"
      aria-live="polite"
    >
      <div className="min-w-0 flex-1">
        <div className="text-xs font-semibold flex items-center gap-1.5">
          <span className="truncate">
            {isRequired
              ? `Требуется обновление ${latest.version}`
              : `Доступна версия ${latest.version}`}
          </span>
        </div>
        {latest.notes && (
          <div className="text-[11px] text-neutral-300/90 truncate mt-0.5">{latest.notes}</div>
        )}
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {needsApkUpdate && latest.apkUrl ? (
          <a
            href={latest.apkUrl}
            rel="noopener noreferrer"
            download
            className="px-2.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-neutral-950 text-[11px] font-semibold flex items-center gap-1 transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>APK</span>
          </a>
        ) : (
          <button
            type="button"
            disabled={isDownloading}
            onClick={() => void updater.applyUpdate()}
            className="px-2.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white text-[11px] font-semibold flex items-center gap-1 transition cursor-pointer"
          >
            {isDownloading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : hasOtaBundle ? (
              <Download className="w-3.5 h-3.5" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>{isDownloading ? 'Загрузка…' : 'Обновить'}</span>
          </button>
        )}

        {!isRequired && (
          <button
            type="button"
            onClick={updater.dismissBanner}
            className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-800 transition cursor-pointer"
            title="Напомнить позже"
            aria-label="Скрыть уведомление об обновлении"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
};
