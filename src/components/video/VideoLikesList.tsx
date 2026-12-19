import React, { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { Heart, Loader2 } from 'lucide-react';
import { db } from '../../firebase';
import { UserPublic } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { useChat } from '../../context/ChatContext';
import { VideoLikeEntry } from '../../context/VideoContext';
import { formatVideoDate } from './VideoCard';

interface VideoLikesListProps {
  likes: VideoLikeEntry[];
  onSelectUser?: (uid: string) => void;
}

export const VideoLikesList: React.FC<VideoLikesListProps> = ({ likes, onSelectUser }) => {
  const { profile } = useAuth();
  const { usersDirectory } = useChat();
  const [fetchedUsers, setFetchedUsers] = useState<Record<string, UserPublic>>({});
  const [loadingMissing, setLoadingMissing] = useState(false);

  useEffect(() => {
    const missing = likes
      .map(l => l.userId)
      .filter(
        uid =>
          uid &&
          uid !== profile?.uid &&
          !usersDirectory.some(u => u.uid === uid) &&
          !fetchedUsers[uid]
      );
    const uniqueMissing = Array.from(new Set(missing));
    if (uniqueMissing.length === 0) return;

    let alive = true;
    setLoadingMissing(true);
    Promise.all(
      uniqueMissing.slice(0, 30).map(async uid => {
        try {
          const snap = await getDoc(doc(db, 'users', uid));
          if (snap.exists()) return [uid, snap.data() as UserPublic] as const;
        } catch {
          // ignore single user lookup error
        }
        return null;
      })
    )
      .then(results => {
        if (!alive) return;
        const additions: Record<string, UserPublic> = {};
        results.forEach(item => {
          if (item) additions[item[0]] = item[1];
        });
        if (Object.keys(additions).length > 0) {
          setFetchedUsers(prev => ({ ...prev, ...additions }));
        }
      })
      .finally(() => {
        if (alive) setLoadingMissing(false);
      });

    return () => {
      alive = false;
    };
  }, [likes, profile?.uid, usersDirectory, fetchedUsers]);

  if (likes.length === 0) {
    return (
      <div className="py-10 text-center space-y-2 text-xs text-[#818C99]">
        <Heart className="w-7 h-7 mx-auto text-[#CBD5E1]" />
        <p>Пока никто не поставил «Нравится».</p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {likes.map(entry => {
        const user =
          (profile?.uid === entry.userId ? profile : null) ||
          usersDirectory.find(u => u.uid === entry.userId) ||
          fetchedUsers[entry.userId] ||
          null;
        const displayName = user?.displayName || 'Пользователь Mender';
        const username = user?.username || entry.userId.slice(0, 8);
        const avatarUrl =
          user?.avatarUrl ||
          `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=0077FF&color=fff`;

        return (
          <button
            key={entry.userId}
            type="button"
            onClick={() => onSelectUser?.(entry.userId)}
            className="w-full flex items-center gap-3 p-2 rounded-xl hover:bg-[#F5F7FA] transition-colors text-left cursor-pointer"
          >
            <img
              src={avatarUrl}
              alt={displayName}
              referrerPolicy="no-referrer"
              className="w-10 h-10 rounded-full object-cover border border-[#E1E3E6] shrink-0"
            />
            <div className="flex-1 min-w-0">
              <div className="text-xs font-bold text-[#19191A] truncate">{displayName}</div>
              <div className="text-[11px] text-[#818C99] truncate">
                @{username}
                {entry.createdAt ? ` · ${formatVideoDate(entry.createdAt)}` : ''}
              </div>
            </div>
            <Heart className="w-4 h-4 text-[#E64646] fill-current shrink-0" />
          </button>
        );
      })}
      {loadingMissing && (
        <div className="flex items-center justify-center py-2 text-[11px] text-[#818C99] gap-1.5">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0077FF]" />
          <span>Загружаем профили...</span>
        </div>
      )}
    </div>
  );
};
