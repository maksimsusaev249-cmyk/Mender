import React, { useState, useEffect } from 'react';
import QRCode from 'qrcode';
import { X, Copy, Check, Share2, Download, QrCode } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { Avatar } from '../common/Avatar';
import { buildDirectUserInviteCode } from '../../utils/chatInvites';

interface MyProfileQrModalProps {
  onClose: () => void;
}

export const MyProfileQrModal: React.FC<MyProfileQrModalProps> = ({ onClose }) => {
  const { profile } = useAuth();
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [downloaded, setDownloaded] = useState(false);

  const inviteUrl = React.useMemo(() => {
    if (typeof window === 'undefined') return '';
    const origin = window.location.origin;
    const identifier = profile?.username
      ? `@${profile.username}`
      : profile?.uid
      ? buildDirectUserInviteCode(profile.uid)
      : 'user';
    return `${origin}/?invite=${encodeURIComponent(identifier)}`;
  }, [profile?.username, profile?.uid]);

  useEffect(() => {
    let active = true;
    if (!inviteUrl) return;
    QRCode.toDataURL(inviteUrl, {
      width: 320,
      margin: 2,
      color: {
        dark: '#19191A',
        light: '#FFFFFF',
      },
    })
      .then(url => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        // fallback
      });
    return () => {
      active = false;
    };
  }, [inviteUrl]);

  const handleCopyLink = async () => {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      // ignore
    }
  };

  const handleShare = async () => {
    if (!inviteUrl) return;
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: 'Приглашение в Mender',
          text: `Добавьте меня в контакты Mender: ${profile?.displayName || '@' + (profile?.username || 'user')}`,
          url: inviteUrl,
        });
        return;
      } catch {
        // user cancelled or share failed
      }
    }
    handleCopyLink();
  };

  const handleDownloadQr = () => {
    if (!qrDataUrl) return;
    try {
      const a = document.createElement('a');
      a.href = qrDataUrl;
      a.download = `Mender-QR-${profile?.username || profile?.uid || 'profile'}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setDownloaded(true);
      setTimeout(() => setDownloaded(false), 2200);
    } catch {
      // ignore
    }
  };

  const displayName = profile?.displayName || 'Пользователь Mender';
  const username = profile?.username ? `@${profile.username}` : profile?.uid ? `@user_${profile.uid.slice(0, 6)}` : '@mender';

  return (
    <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
      <div className="bg-white rounded-2xl w-full max-w-sm p-6 space-y-5 shadow-2xl border border-[#E1E3E6] text-center">
        <div className="flex items-center justify-between border-b border-[#E1E3E6] pb-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-[#0077FF] text-white flex items-center justify-center">
              <QrCode className="w-4 h-4" />
            </div>
            <h3 className="text-sm font-bold text-[#19191A]">Мой QR-код приглашения</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#818C99] hover:bg-[#EDEFEF] hover:text-[#19191A] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex flex-col items-center space-y-2">
          <div className="relative">
            <Avatar
              src={profile?.avatarUrl}
              name={displayName}
              className="w-14 h-14 rounded-full border-2 border-white shadow-md"
            />
          </div>
          <div className="font-bold text-sm text-[#19191A] leading-tight truncate max-w-[260px]">
            {displayName}
          </div>
          <div className="text-xs text-[#0077FF] font-semibold">{username}</div>
        </div>

        <div className="bg-[#F7F8FA] border border-[#E1E3E6] rounded-2xl p-4 flex flex-col items-center justify-center shadow-inner">
          {qrDataUrl ? (
            <div className="bg-white p-3 rounded-xl shadow-xs border border-[#E1E3E6]">
              <img
                src={qrDataUrl}
                alt="My Mender Invite QR"
                className="w-48 h-48 rounded-lg object-contain"
              />
            </div>
          ) : (
            <div className="w-48 h-48 flex items-center justify-center text-xs text-[#818C99]">
              Генерация QR-кода...
            </div>
          )}
          <p className="text-[11px] text-[#626D7A] mt-3 leading-relaxed">
            Покажите этот код собеседнику для мгновенного добавления в контакты без поиска
          </p>
        </div>

        <div className="space-y-2">
          <button
            type="button"
            onClick={handleCopyLink}
            className="w-full py-2.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer shadow-xs transition-all"
          >
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            <span>{copied ? 'Ссылка скопирована в буфер!' : 'Копировать ссылку приглашения'}</span>
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleShare}
              className="py-2.5 rounded-xl bg-white hover:bg-[#F5F6F8] border border-[#DCE1E6] text-[#19191A] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
            >
              <Share2 className="w-4 h-4 text-[#0077FF]" />
              <span>Поделиться</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadQr}
              className="py-2.5 rounded-xl bg-white hover:bg-[#F5F6F8] border border-[#DCE1E6] text-[#19191A] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
            >
              <Download className="w-4 h-4 text-[#0077FF]" />
              <span>{downloaded ? 'Сохранено!' : 'Скачать PNG'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
