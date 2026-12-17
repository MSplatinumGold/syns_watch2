import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, QrCode, Smartphone, X } from 'lucide-react';
import { copyToClipboard } from '../utils/format.ts';
import { buildInviteUrl, type InviteTargetKind } from '../utils/serverConfig.ts';

interface QrInviteModalProps {
  isOpen: boolean;
  kind: InviteTargetKind;
  code: string;
  onClose: () => void;
}

const KIND_LABELS: Record<InviteTargetKind, string> = {
  video: 'Просмотр видео',
  chat: 'Чат и медиа',
  beta: 'Бета — YouTube вместе',
};

export const QrInviteModal: React.FC<QrInviteModalProps> = ({
  isOpen,
  kind,
  code,
  onClose,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrError, setQrError] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const inviteUrl = isOpen && code ? buildInviteUrl(kind, code) : '';

  useEffect(() => {
    if (!isOpen || !inviteUrl) return;
    let cancelled = false;
    setQrError('');

    QRCode.toDataURL(inviteUrl, {
      width: 260,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0a0a0a',
        light: '#ffffff',
      },
    })
      .then((dataUrl) => {
        if (!cancelled) setQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setQrError('Не удалось сформировать QR-код');
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, inviteUrl]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !code) return null;

  const handleCopy = async () => {
    const ok = await copyToClipboard(inviteUrl);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[90] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm bg-neutral-900 border border-neutral-800 rounded-3xl p-5 shadow-2xl space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <QrCode className="w-4 h-4 text-rose-400 shrink-0" />
              <span>Вход по QR-коду</span>
            </div>
            <p className="text-xs text-neutral-400 mt-0.5 truncate">{KIND_LABELS[kind]}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="min-h-[36px] min-w-[36px] rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-300 hover:text-white flex items-center justify-center transition cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-col items-center gap-3">
          <div className="p-3 bg-white rounded-2xl shadow-inner flex items-center justify-center">
            {qrError ? (
              <div className="w-[220px] h-[220px] flex items-center justify-center text-xs text-neutral-700 text-center px-3">
                {qrError}
              </div>
            ) : qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`QR-код для входа в комнату ${code}`}
                className="w-[220px] h-[220px] block select-none"
              />
            ) : (
              <div className="w-[220px] h-[220px] bg-neutral-100 animate-pulse rounded-xl" />
            )}
          </div>

          <div className="text-center space-y-1">
            <div className="text-[11px] text-neutral-400">Код комнаты</div>
            <div className="text-2xl font-mono font-bold tracking-[0.28em] text-white tabular-nums pl-[0.28em]">
              {code}
            </div>
          </div>
        </div>

        <div className="flex items-start gap-2 text-xs text-neutral-400 leading-snug bg-neutral-950/70 border border-neutral-800 rounded-xl px-3 py-2.5">
          <Smartphone className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <span>Наведите обычную камеру телефона — откроется этот раздел и сразу подключится к комнате.</span>
        </div>

        <button
          type="button"
          onClick={handleCopy}
          className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-white text-xs font-semibold flex items-center justify-center gap-2 transition cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="w-4 h-4 text-emerald-400" />
              <span>Ссылка скопирована</span>
            </>
          ) : (
            <>
              <Copy className="w-4 h-4 text-neutral-300" />
              <span>Скопировать ссылку</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
};
