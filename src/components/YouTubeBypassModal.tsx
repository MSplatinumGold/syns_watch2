import React, { useEffect, useState } from 'react';
import {
  Activity,
  Check,
  ChevronDown,
  Download,
  ExternalLink,
  Globe,
  Loader2,
  Server,
  Shield,
  ShieldCheck,
  X,
  Zap,
} from 'lucide-react';
import {
  ADMIN_FREE_BYPASS_TOOLS,
  getEffectiveYouTubeBypassStrategy,
  runYouTubeBypassBenchmark,
  setYouTubeBypassEnabled,
  setYouTubeBypassStrategy,
  setYouTubeCustomRelayUrl,
  type ServerYouTubeBypassStrategyId,
  type YouTubeBypassConfig,
  type YouTubeBypassStrategyId,
  type YouTubeStrategyBenchmarkResult,
} from '../utils/youtubeBypass.ts';

interface YouTubeBypassModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: YouTubeBypassConfig;
  currentVideoId?: string;
}

const STRATEGY_PRESETS: Array<{
  id: YouTubeBypassStrategyId;
  label: string;
  description: string;
  qualityLabel: string;
}> = [
  {
    id: 'direct',
    label: 'Напрямую (YouTube IFrame)',
    description: 'Без нагрузки на сервер. Работает с VPN, ByeDPI или без блокировки.',
    qualityLabel: 'до 4K',
  },
  {
    id: 'ios_hls',
    label: 'Сервер HD (iOS HLS · до 1080p)',
    description: 'Адаптивный поток через сервер с автовыбором качества до 1080p.',
    qualityLabel: 'до 1080p',
  },
  {
    id: 'android_vr',
    label: 'Сервер VR (Android VR · MP4)',
    description: 'Прямой MP4-поток через сервер (быстрый старт и перемотка).',
    qualityLabel: '360p MP4',
  },
  {
    id: 'android',
    label: 'Сервер Mobile (Android · MP4)',
    description: 'Резервный MP4-канал через сервер с другим набором CDN.',
    qualityLabel: '360p MP4',
  },
];

export const YouTubeBypassModal: React.FC<YouTubeBypassModalProps> = ({
  isOpen,
  onClose,
  config,
  currentVideoId,
}) => {
  const [isTesting, setIsTesting] = useState(false);
  const [testResults, setTestResults] = useState<YouTubeStrategyBenchmarkResult[] | null>(null);
  const [bestStrategyId, setBestStrategyId] = useState<YouTubeBypassStrategyId | null>(null);
  const [showRelaySection, setShowRelaySection] = useState(false);
  const [relayInput, setRelayInput] = useState(config.customRelayUrl);
  const [relayError, setRelayError] = useState('');
  const [relaySaved, setRelaySaved] = useState(false);

  useEffect(() => {
    setRelayInput(config.customRelayUrl);
  }, [config.customRelayUrl]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const effectiveStrategy = getEffectiveYouTubeBypassStrategy(config);

  const handleRunTest = async () => {
    if (isTesting) return;
    setIsTesting(true);
    try {
      const results = await runYouTubeBypassBenchmark(
        currentVideoId || 'dQw4w9WgXcQ',
        config.customRelayUrl
      );
      setTestResults(results);

      const workingServer = results
        .filter((r) => r.isServerProxy && r.ok && r.latencyMs !== null)
        .sort((a, b) => (a.latencyMs ?? 99999) - (b.latencyMs ?? 99999));

      const directItem = results.find((r) => r.strategy === 'direct');
      const allWorking = results
        .filter((r) => r.ok && r.latencyMs !== null)
        .sort((a, b) => (a.latencyMs ?? 99999) - (b.latencyMs ?? 99999));

      const fastest = allWorking[0]?.strategy || null;
      setBestStrategyId(fastest);

      // Auto-select best working server bypass strategy
      if (workingServer.length > 0) {
        const bestServer = workingServer[0].strategy as ServerYouTubeBypassStrategyId;
        setYouTubeBypassStrategy(bestServer);
        if (!directItem?.ok || config.enabled) {
          setYouTubeBypassEnabled(true);
        }
      }
    } finally {
      setIsTesting(false);
    }
  };

  const handleSelectStrategy = (strategy: YouTubeBypassStrategyId) => {
    if (strategy === 'direct') {
      setYouTubeBypassEnabled(false);
    } else {
      setYouTubeBypassStrategy(strategy);
      setYouTubeBypassEnabled(true);
    }
  };

  const handleSaveRelay = (e: React.FormEvent) => {
    e.preventDefault();
    setRelayError('');
    const res = setYouTubeCustomRelayUrl(relayInput);
    if (!res.ok) {
      setRelayError('Укажите корректный адрес (https://... или http://...)');
      return;
    }
    setRelaySaved(true);
    setTimeout(() => setRelaySaved(false), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg max-h-[90dvh] bg-neutral-900 border border-neutral-800 rounded-3xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-neutral-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div
              className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 ${
                config.enabled
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                  : 'bg-neutral-800 border-neutral-700 text-neutral-300'
              }`}
            >
              {config.enabled ? <ShieldCheck className="w-4 h-4" /> : <Shield className="w-4 h-4" />}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white truncate">Обход блокировок YouTube</h3>
              <p className="text-[11px] text-neutral-400 truncate">
                Без прав администратора · выбор лучшего канала
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl hover:bg-neutral-800 text-neutral-400 hover:text-white transition cursor-pointer shrink-0"
            aria-label="Закрыть"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
          {/* Master Toggle + Benchmark Button */}
          <div className="p-3.5 rounded-2xl bg-neutral-950/90 border border-neutral-800 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-semibold text-white">
                  Использовать обход на сайте
                </div>
                <div className="text-[11px] text-neutral-400 mt-0.5 leading-snug">
                  Видео пойдёт потоком через сервер прямо в плеер — без программ и прав админа.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={config.enabled}
                onClick={() => setYouTubeBypassEnabled(!config.enabled)}
                className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 cursor-pointer flex items-center ${
                  config.enabled
                    ? 'bg-emerald-600 justify-end'
                    : 'bg-neutral-800 border border-neutral-700 justify-start'
                }`}
              >
                <span className="w-5 h-5 rounded-full bg-white shadow-sm block" />
              </button>
            </div>

            <button
              type="button"
              onClick={handleRunTest}
              disabled={isTesting}
              className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer shadow-lg shadow-emerald-600/20"
            >
              {isTesting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Тестируем 4 канала и замеряем пинг…</span>
                </>
              ) : (
                <>
                  <Activity className="w-4 h-4" />
                  <span>Проверить все 4 варианта (тест пинга)</span>
                </>
              )}
            </button>
          </div>

          {/* 4 Selectable & Benchmarkable Strategies */}
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                Канал воспроизведения
              </span>
              {testResults && (
                <span className="text-[10px] text-neutral-500">
                  Нажмите на любой вариант для выбора
                </span>
              )}
            </div>

            <div className="space-y-2">
              {STRATEGY_PRESETS.map((preset) => {
                const bench = testResults?.find((r) => r.strategy === preset.id);
                const isSelected = effectiveStrategy === preset.id;
                const isBest = bestStrategyId === preset.id && bench?.ok;

                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectStrategy(preset.id)}
                    className={`w-full p-3 rounded-2xl border text-left transition cursor-pointer flex items-start justify-between gap-3 ${
                      isSelected
                        ? 'bg-emerald-500/12 border-emerald-500/60 shadow-sm'
                        : 'bg-neutral-950/70 border-neutral-800 hover:border-neutral-700 hover:bg-neutral-800/40'
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {preset.id === 'direct' ? (
                          <Globe className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                        ) : (
                          <Server className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        )}
                        <span className="text-xs font-semibold text-white">
                          {preset.label}
                        </span>
                        {isBest && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-[9px] font-bold text-amber-300 inline-flex items-center gap-0.5">
                            <Zap className="w-2.5 h-2.5" />
                            <span>Быстрейший</span>
                          </span>
                        )}
                      </div>

                      <p className="text-[11px] text-neutral-400 leading-snug">
                        {bench ? bench.statusText : preset.description}
                      </p>
                    </div>

                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <div className="flex items-center gap-1.5">
                        {bench ? (
                          bench.ok && bench.latencyMs !== null ? (
                            <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-[11px] font-mono font-bold tabular-nums text-emerald-300">
                              {bench.latencyMs} мс
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-lg bg-rose-500/15 border border-rose-500/35 text-[10px] font-semibold text-rose-300">
                              Ошибка
                            </span>
                          )
                        ) : (
                          <span className="px-2 py-0.5 rounded-lg bg-neutral-800 border border-neutral-700 text-[10px] font-medium text-neutral-300">
                            {preset.qualityLabel}
                          </span>
                        )}

                        <span
                          className={`w-5 h-5 rounded-full border flex items-center justify-center ${
                            isSelected
                              ? 'bg-emerald-500 border-emerald-400 text-neutral-950'
                              : 'border-neutral-700 text-transparent'
                          }`}
                        >
                          <Check className="w-3 h-3 stroke-[3]" />
                        </span>
                      </div>

                      {bench && (
                        <span className="text-[10px] text-neutral-500 font-mono">
                          {bench.qualityLabel}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Optional Custom Relay URL (for offloading server bandwidth) */}
          <div className="rounded-2xl bg-neutral-950/70 border border-neutral-800 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowRelaySection((p) => !p)}
              className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-neutral-800/40 transition cursor-pointer"
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold text-neutral-200">
                  Свой сервер-релей (опционально)
                </div>
                <div className="text-[10px] text-neutral-500 truncate">
                  {config.customRelayUrl || 'По умолчанию используется хост сайта'}
                </div>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-neutral-400 transition-transform shrink-0 ${
                  showRelaySection ? 'rotate-180' : ''
                }`}
              />
            </button>

            {showRelaySection && (
              <form
                onSubmit={handleSaveRelay}
                className="px-3.5 pb-3.5 pt-1 border-t border-neutral-800/80 space-y-2"
              >
                <p className="text-[11px] text-neutral-400 leading-snug">
                  Если у вас есть свой VPS или резервный хост SyncWatch, вставьте его адрес — видеопоток пойдёт через него.
                </p>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={relayInput}
                    onChange={(e) => {
                      setRelayInput(e.target.value);
                      setRelayError('');
                    }}
                    placeholder="https://my-relay.example.com"
                    className="flex-1 min-w-0 bg-neutral-900 border border-neutral-700 focus:border-emerald-500 rounded-xl px-3 py-1.5 text-xs text-white placeholder-neutral-500 outline-none"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-xl bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-xs font-semibold text-white transition cursor-pointer shrink-0"
                  >
                    {relaySaved ? 'Ок' : 'Сохранить'}
                  </button>
                </div>
                {relayError && <p className="text-[11px] text-rose-400">{relayError}</p>}
              </form>
            )}
          </div>

          {/* Official GitHub Admin-Free Bypass Downloads */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center gap-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
              <Download className="w-3.5 h-3.5 text-amber-400" />
              <span>Скачать обход без прав админа (официальный GitHub)</span>
            </div>
            <p className="text-[11px] text-neutral-400 px-1 leading-snug">
              Если хотите смотреть напрямую в 4K и без нагрузки на сервер — эти утилиты работают на уровне локального прокси и не требуют прав администратора или root:
            </p>

            <div className="space-y-2">
              {ADMIN_FREE_BYPASS_TOOLS.map((tool) => (
                <a
                  key={tool.id}
                  href={tool.githubUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block p-3 rounded-2xl bg-neutral-950/75 hover:bg-neutral-800/70 border border-neutral-800 hover:border-amber-500/40 transition group"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-bold text-white group-hover:text-amber-300 transition">
                        {tool.name}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-neutral-800 border border-neutral-700 text-[10px] text-neutral-300">
                        {tool.platforms}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 text-[11px] font-medium text-amber-400 shrink-0">
                      <span className="hidden sm:inline font-mono text-[10px] text-neutral-500">
                        {tool.repoSlug}
                      </span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </div>
                  </div>
                  <p className="text-[11px] text-neutral-400 mt-1 leading-snug">
                    {tool.description}
                  </p>
                </a>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
