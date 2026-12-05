import React, { useState, useEffect } from 'react';
import {
  Server,
  Radio,
  CheckCircle2,
  AlertCircle,
  Loader2,
  RotateCcw,
  RefreshCw,
} from 'lucide-react';
import {
  type ServerConfigSnapshot,
  DEFAULT_HOST_SERVER_URL,
  getServerConfigSnapshot,
  normalizeServerUrl,
  normalizeHttpUrl,
  setManualServerUrl,
  clearManualServerOverride,
  setBeaconUrl,
  fetchBeaconServerUrl,
  testServerConnection,
} from '../utils/serverConfig.ts';

interface ServerConfigPanelProps {
  serverConfig: ServerConfigSnapshot;
  compact?: boolean;
  onServerSwitched?: (newUrl: string) => void;
}

export const ServerConfigPanel: React.FC<ServerConfigPanelProps> = ({
  serverConfig,
  compact = false,
  onServerSwitched,
}) => {
  const [serverInput, setServerInput] = useState(
    serverConfig.manualServerUrl || serverConfig.activeServerUrl
  );
  const [beaconInput, setBeaconInput] = useState(serverConfig.beaconUrl);
  const [isTesting, setIsTesting] = useState(false);
  const [isFetchingBeacon, setIsFetchingBeacon] = useState(false);
  const [status, setStatus] = useState<{
    type: 'ok' | 'error' | 'info';
    text: string;
    canForceSave?: boolean;
  } | null>(null);

  useEffect(() => {
    setServerInput(serverConfig.manualServerUrl || serverConfig.activeServerUrl);
  }, [serverConfig.manualServerUrl, serverConfig.activeServerUrl]);

  useEffect(() => {
    setBeaconInput(serverConfig.beaconUrl);
  }, [serverConfig.beaconUrl]);

  const sourceLabel =
    serverConfig.source === 'manual'
      ? 'задан вручную'
      : serverConfig.source === 'beacon'
      ? 'подтянут с маяка'
      : serverConfig.source === 'default'
      ? 'по умолчанию'
      : 'текущий сайт';

  const handleCheckAndApplyServer = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const raw = serverInput.trim();
    if (!raw) {
      const prevActive = serverConfig.activeServerUrl;
      clearManualServerOverride();
      const nextActive = getServerConfigSnapshot().activeServerUrl;
      setStatus({
        type: 'ok',
        text: nextActive
          ? `Используется сервер по умолчанию: ${nextActive}`
          : 'Используется текущий домен сайта.',
      });
      if (prevActive !== nextActive) {
        onServerSwitched?.(nextActive);
      }
      return;
    }

    const clean = normalizeServerUrl(raw);
    if (!clean) {
      setStatus({
        type: 'error',
        text: 'Укажите корректный http:// или https:// адрес сервера.',
      });
      return;
    }

    setIsTesting(true);
    setStatus(null);
    const probe = await testServerConnection(clean);
    setIsTesting(false);

    if (probe.ok) {
      const prevActive = serverConfig.activeServerUrl;
      setManualServerUrl(clean);
      setStatus({
        type: 'ok',
        text: `Подключено (${probe.latencyMs} мс)`,
      });
      if (prevActive !== clean) {
        onServerSwitched?.(clean);
      }
    } else {
      setStatus({
        type: 'error',
        text: probe.error || 'Не удалось проверить сервер',
        canForceSave: true,
      });
    }
  };

  const handleForceSaveServer = () => {
    const clean = normalizeServerUrl(serverInput);
    if (!clean) return;
    const prevActive = serverConfig.activeServerUrl;
    setManualServerUrl(clean);
    setStatus({
      type: 'info',
      text: 'Адрес сохранён (сервер применится при подключении).',
    });
    if (prevActive !== clean) {
      onServerSwitched?.(clean);
    }
  };

  const handleResetManual = () => {
    const prevActive = serverConfig.activeServerUrl;
    clearManualServerOverride();
    const nextUrl = getServerConfigSnapshot().activeServerUrl;
    setStatus({
      type: 'info',
      text: nextUrl
        ? `Сброшено на сервер по умолчанию: ${nextUrl}`
        : 'Ручной адрес сброшен — используется автоопределение.',
    });
    if (prevActive !== nextUrl) {
      onServerSwitched?.(nextUrl);
    }
  };

  const handleQuickSelectHistory = async (url: string) => {
    setServerInput(url);
    setIsTesting(true);
    setStatus(null);
    const probe = await testServerConnection(url);
    setIsTesting(false);
    const prevActive = serverConfig.activeServerUrl;
    setManualServerUrl(url);
    setStatus({
      type: probe.ok ? 'ok' : 'info',
      text: probe.ok
        ? `Переключено (${probe.latencyMs} мс)`
        : 'Адрес выбран (ожидается ответ сервера)',
    });
    if (prevActive !== url) {
      onServerSwitched?.(url);
    }
  };

  const handleFetchBeacon = async () => {
    const trimmed = beaconInput.trim();
    if (!trimmed) {
      setBeaconUrl('');
      setStatus({ type: 'info', text: 'Ссылка-маяк очищена.' });
      return;
    }

    const cleanBeacon = normalizeHttpUrl(trimmed);
    if (!cleanBeacon) {
      setStatus({
        type: 'error',
        text: 'Некорректная ссылка-маяк (нужен http:// или https://).',
      });
      return;
    }

    setIsFetchingBeacon(true);
    setStatus(null);
    const prevActive = serverConfig.activeServerUrl;
    const res = await fetchBeaconServerUrl(cleanBeacon, { switchToAuto: true });

    if (!res.ok || !res.serverUrl) {
      setIsFetchingBeacon(false);
      setStatus({
        type: 'error',
        text: res.error || 'Не удалось получить адрес с маяка',
      });
      return;
    }

    const probe = await testServerConnection(res.serverUrl);
    setIsFetchingBeacon(false);
    setStatus({
      type: probe.ok ? 'ok' : 'info',
      text: probe.ok
        ? `Маяк обновлён: ${res.serverUrl} (${probe.latencyMs} мс)`
        : `Маяк обновлён: ${res.serverUrl} (проверьте запуск Render)`,
    });
    if (prevActive !== res.serverUrl) {
      onServerSwitched?.(res.serverUrl);
    }
  };

  const btnHeight = compact ? 'py-1.5 px-2.5 text-[11px]' : 'min-h-[44px] px-3.5 py-2 text-xs';
  const inputHeight = compact ? 'px-2.5 py-1.5 text-xs' : 'min-h-[44px] px-3 py-2 text-xs';

  return (
    <div className="space-y-3 text-left">
      {/* Active server summary */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-neutral-300">
            <Server className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            <span>Активный хост-сервер</span>
            <span className="text-neutral-500 font-normal">· {sourceLabel}</span>
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-neutral-400 truncate">
            {serverConfig.activeServerUrl || 'Текущий адрес сайта'}
          </div>
        </div>
        {(serverConfig.mode === 'manual' || Boolean(serverConfig.manualServerUrl)) && (
          <button
            type="button"
            onClick={handleResetManual}
            className="p-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-300 hover:text-white transition cursor-pointer shrink-0"
            title="Сбросить на сервер по умолчанию / маяк"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Manual server input */}
      <form onSubmit={handleCheckAndApplyServer} className="space-y-2">
        <label className="block text-[11px] text-neutral-400">
          Адрес сервера Render (https://...)
        </label>
        <div className={compact ? 'space-y-1.5' : 'flex items-center gap-2'}>
          <input
            type="url"
            inputMode="url"
            value={serverInput}
            onChange={(e) => setServerInput(e.target.value)}
            placeholder={DEFAULT_HOST_SERVER_URL}
            className={`w-full min-w-0 bg-neutral-950 border border-neutral-700 focus:border-rose-500 text-white font-mono rounded-xl outline-none transition ${inputHeight}`}
          />
          <button
            type="submit"
            disabled={isTesting}
            className={`rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-semibold transition cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 ${btnHeight} ${
              compact ? 'w-full' : ''
            }`}
          >
            {isTesting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Проверка...</span>
              </>
            ) : (
              <span>Применить</span>
            )}
          </button>
        </div>
      </form>

      {/* Recent server history */}
      {serverConfig.history.length > 0 && (
        <div className="space-y-1">
          <div className="text-[10px] text-neutral-500">Недавние серверы:</div>
          <div className="flex flex-wrap gap-1.5">
            {serverConfig.history.map((url) => {
              const isCurrent = serverConfig.activeServerUrl === url;
              const shortHost = url.replace(/^https?:\/\//, '');
              return (
                <button
                  key={url}
                  type="button"
                  onClick={() => handleQuickSelectHistory(url)}
                  className={`px-2 py-1 rounded-lg border text-[10px] font-mono transition cursor-pointer truncate max-w-full ${
                    isCurrent
                      ? 'bg-neutral-800 border-rose-500/60 text-white'
                      : 'bg-neutral-950 border-neutral-800 text-neutral-400 hover:text-white hover:border-neutral-700'
                  }`}
                  title={url}
                >
                  {shortHost}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Permanent Beacon URL */}
      <div className="pt-2 border-t border-neutral-800/80 space-y-1.5">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-neutral-300">
          <Radio className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>Ссылка-маяк (автообновление)</span>
        </div>
        <p className="text-[10px] text-neutral-500 leading-snug">
          Постоянная ссылка на текст или JSON с адресом Render — при смене хоста приложение само подхватит новый URL.
        </p>
        <div className={compact ? 'space-y-1.5' : 'flex items-center gap-2'}>
          <input
            type="url"
            inputMode="url"
            value={beaconInput}
            onChange={(e) => setBeaconInput(e.target.value)}
            placeholder="https://.../server.txt"
            className={`w-full min-w-0 bg-neutral-950 border border-neutral-700 focus:border-amber-400 text-white font-mono rounded-xl outline-none transition ${inputHeight}`}
          />
          <button
            type="button"
            onClick={handleFetchBeacon}
            disabled={isFetchingBeacon}
            className={`rounded-xl bg-neutral-800 hover:bg-neutral-700 disabled:opacity-50 border border-neutral-700 text-neutral-200 hover:text-white font-semibold transition cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 ${btnHeight} ${
              compact ? 'w-full' : ''
            }`}
          >
            {isFetchingBeacon ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Загрузка...</span>
              </>
            ) : (
              <>
                <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
                <span>С маяка</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Status feedback */}
      {status && (
        <div
          className={`p-2 rounded-xl border text-[11px] flex items-start justify-between gap-2 ${
            status.type === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : status.type === 'error'
              ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              : 'bg-neutral-950 border-neutral-800 text-neutral-300'
          }`}
        >
          <div className="flex items-start gap-1.5 min-w-0">
            {status.type === 'ok' ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            )}
            <span className="leading-snug break-words">{status.text}</span>
          </div>
          {status.canForceSave && (
            <button
              type="button"
              onClick={handleForceSaveServer}
              className="px-2 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-white text-[10px] font-semibold shrink-0 cursor-pointer whitespace-nowrap"
            >
              Всё равно сохранить
            </button>
          )}
        </div>
      )}
    </div>
  );
};
