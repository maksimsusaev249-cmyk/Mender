import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  GoogleAuthProvider,
  getRedirectResult,
  signInWithPopup,
  UserCredential,
} from 'firebase/auth';
import { auth, googleProvider } from '../../firebase';

declare global {
  interface Window {
    __MENDER_DESKTOP_OAUTH_ACTIVE?: boolean;
  }
}

if (typeof window !== 'undefined') {
  window.__MENDER_DESKTOP_OAUTH_ACTIVE = true;
}

function sendCredentialToDesktop(credResult: UserCredential) {
  const oauthCred = GoogleAuthProvider.credentialFromResult(credResult);
  const idToken = oauthCred?.idToken || '';
  const accessToken = oauthCred?.accessToken || '';
  if (!idToken && !accessToken) {
    throw new Error('GOOGLE_TOKEN_MISSING');
  }
  const params = new URLSearchParams();
  if (idToken) params.set('idToken', idToken);
  if (accessToken) params.set('accessToken', accessToken);
  window.location.replace(
    `${window.location.origin}/__mender_desktop_oauth_result#${params.toString()}`
  );
}

export const DesktopGoogleOAuthBridge: React.FC = () => {
  const [statusText, setStatusText] = useState('Открываем окно входа Google...');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const startedRef = useRef(false);

  const runGoogleSignIn = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setErrorText(null);
    setStatusText('Ожидаем подтверждение входа в Google...');
    try {
      const res = await signInWithPopup(auth, googleProvider);
      sendCredentialToDesktop(res);
    } catch (err: any) {
      const code = String(err?.code || '');
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setErrorText('Окно входа Google было закрыто. Нажмите кнопку ниже, чтобы повторить.');
      } else if (code === 'auth/popup-blocked') {
        setErrorText('Нажмите кнопку «Продолжить через Google» ниже, чтобы открыть окно входа.');
      } else {
        setErrorText(err?.message || 'Не удалось выполнить вход через Google.');
      }
      setBusy(false);
    }
  }, [busy]);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void getRedirectResult(auth)
      .then(res => {
        if (res) {
          sendCredentialToDesktop(res);
          return;
        }
        void runGoogleSignIn();
      })
      .catch(() => {
        void runGoogleSignIn();
      });
  }, [runGoogleSignIn]);

  const handleCancel = () => {
    window.location.replace(`${window.location.origin}/__mender_desktop_oauth_result#cancelled=1`);
  };

  return (
    <div className="min-h-screen bg-[#F6F7F9] text-[#19191A] flex items-center justify-center p-5 font-sans">
      <div className="w-full max-w-sm bg-white border border-[#E1E3E6] rounded-3xl shadow-lg p-6 text-center space-y-4">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-[#0077FF] text-white font-black text-2xl flex items-center justify-center shadow-sm">
          M
        </div>
        <div>
          <h1 className="text-lg font-bold text-[#19191A]">Вход в Mender Desktop через Google</h1>
          <p className="text-xs text-[#6D7885] mt-1">{statusText}</p>
        </div>

        {errorText && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 text-left">
            {errorText}
          </div>
        )}

        <div className="space-y-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => void runGoogleSignIn()}
            className="w-full py-2.5 px-4 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer transition-colors"
          >
            {busy ? 'Вход через Google...' : 'Продолжить через Google'}
          </button>
          <button
            type="button"
            onClick={handleCancel}
            className="w-full py-2 px-4 rounded-xl bg-[#F2F3F5] hover:bg-[#E7E9ED] text-[#515A66] text-xs font-semibold cursor-pointer transition-colors"
          >
            Отмена
          </button>
        </div>
      </div>
    </div>
  );
};
