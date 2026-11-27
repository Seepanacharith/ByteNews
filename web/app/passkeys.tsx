'use client';
import { useState } from 'react';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { api } from './types';
export function Passkeys() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function run(mode: 'register' | 'login') {
    setBusy(true);
    setError('');
    try {
      const path = 'passkey/options/' + mode;
      const response =
        mode === 'register'
          ? await startRegistration({ optionsJSON: await api(path, 'POST') })
          : await startAuthentication({ optionsJSON: await api(path, 'POST') });
      await api('passkey/verify', 'POST', response);
      window.location.reload();
    } catch (e) {
      setError(
        e instanceof Error && e.name !== 'NotAllowedError'
          ? e.message
          : 'Sign-in closed. You can try again.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="passkeys">
      <p>
        Use a passkey to open this library on your other devices. Your device will ask you to confirm.
      </p>
      <div className="detail-actions">
        <button className="solid" disabled={busy} onClick={() => run('register')}>
          Create a passkey
        </button>
        <button className="outline" disabled={busy} onClick={() => run('login')}>
          Sign in with a passkey
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
