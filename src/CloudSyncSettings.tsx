import { useState, type ChangeEvent } from 'react'
import { useCloudSync } from './CloudSyncProvider'
import SettingsSection from './SettingsSection'
import type { AppState } from './types'

const VERCEL_STORAGE_URL =
  'https://vercel.com/kraftklothings-projects/kraft-life/stores'

interface CloudSyncSettingsProps {
  state: AppState
  onCloudStateLoaded: (state: AppState) => void
}

export default function CloudSyncSettings({
  state,
  onCloudStateLoaded,
}: CloudSyncSettingsProps) {
  const cloud = useCloudSync()
  const [pin, setPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [showPin, setShowPin] = useState(true)
  const [showActivePin, setShowActivePin] = useState(false)
  const [copied, setCopied] = useState(false)

  function resetFields() {
    setPin('')
    setConfirmPin('')
    cloud.clearError()
  }

  async function handleSetup() {
    cloud.clearError()
    const ok = await cloud.setupPin(pin, confirmPin, state)
    if (ok) resetFields()
  }

  async function handleUnlock() {
    cloud.clearError()
    if (!/^\d{4,6}$/.test(pin.trim())) {
      cloud.clearError()
      return
    }
    const loaded = await cloud.unlockPin(pin)
    if (loaded) {
      onCloudStateLoaded(loaded)
      resetFields()
    }
  }

  function handleLock() {
    cloud.lock()
    setShowActivePin(false)
    setCopied(false)
    resetFields()
  }

  async function handleCopyPin() {
    if (!cloud.activePin) return
    try {
      await navigator.clipboard.writeText(cloud.activePin)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setShowActivePin(true)
    }
  }

  function pinInputProps(value: string, onChange: (value: string) => void) {
    return {
      type: showPin ? ('text' as const) : ('password' as const),
      inputMode: 'numeric' as const,
      autoComplete: 'off',
      autoCorrect: 'off',
      spellCheck: false,
      enterKeyHint: 'done' as const,
      value,
      onChange: (e: ChangeEvent<HTMLInputElement>) => {
        onChange(e.target.value.replace(/\D/g, '').slice(0, 6))
      },
    }
  }

  return (
    <SettingsSection
      title="Cloud sync"
      ariaLabel="Cloud sync"
      className="cloud-sync-settings"
    >
      {cloud.unlocked ? (
        <div className="cloud-sync-form">
          <p className="cloud-status cloud-status-on">Connected — tasks save to the cloud.</p>
          <p className="muted view-hint">
            Enter this PIN on your other devices to load the same tasks.
          </p>
          {cloud.activePin ? (
            <>
              <label className="pin-field">
                <span>Your PIN</span>
                <input
                  type={showActivePin ? 'text' : 'password'}
                  inputMode="numeric"
                  autoComplete="off"
                  readOnly
                  value={cloud.activePin}
                  aria-label="Your cloud sync PIN"
                />
              </label>
              <label className="pin-remember">
                <input
                  type="checkbox"
                  checked={showActivePin}
                  onChange={(e) => setShowActivePin(e.target.checked)}
                />
                Show PIN
              </label>
              <button type="button" className="btn lock-btn" onClick={() => void handleCopyPin()}>
                {copied ? 'Copied' : 'Copy PIN'}
              </button>
            </>
          ) : null}
          <button type="button" className="btn lock-btn" onClick={handleLock}>
            Lock Kraft Life
          </button>
        </div>
      ) : cloud.vaultConfigured ? (
        <div className="cloud-sync-form">
          {!cloud.storageReady ? (
            <div className="cloud-notice">
              <p>Cloud storage still needs to be connected on Vercel before sync works.</p>
              <a className="cloud-link" href={VERCEL_STORAGE_URL} target="_blank" rel="noreferrer">
                Open Vercel Storage setup
              </a>
            </div>
          ) : null}
          <p className="muted view-hint">
            Enter your PIN to load and save tasks in the cloud.
          </p>
          <label className="pin-field">
            <span>PIN</span>
            <input {...pinInputProps(pin, setPin)} />
          </label>
          <label className="pin-remember">
            <input
              type="checkbox"
              checked={showPin}
              onChange={(e) => setShowPin(e.target.checked)}
            />
            Show PIN
          </label>
          <label className="pin-remember">
            <input
              type="checkbox"
              checked={cloud.remember}
              onChange={(e) => cloud.setRemember(e.target.checked)}
            />
            Remember on this device
          </label>
          {cloud.error ? <p className="pin-error">{cloud.error}</p> : null}
          <button
            type="button"
            className="btn btn-primary pin-submit"
            disabled={cloud.busy || !cloud.storageReady}
            onClick={() => void handleUnlock()}
          >
            {cloud.busy ? 'Opening…' : 'Connect cloud sync'}
          </button>
        </div>
      ) : (
        <div className="cloud-sync-form">
          {!cloud.storageReady ? (
            <div className="cloud-notice">
              <p>
                Your Redis database exists, but it is not linked to <strong>kraft-life</strong>{' '}
                yet. Tasks still save on this device until then.
              </p>
              <ol className="cloud-steps">
                <li>In Vercel Storage, tap <strong>Connect Database</strong></li>
                <li>Choose <strong>kraft-life</strong></li>
                <li>Go to kraft-life → <strong>Deployments</strong> → <strong>Redeploy</strong></li>
                <li>Come back here and tap <strong>Check again</strong></li>
              </ol>
              <a className="cloud-link" href={VERCEL_STORAGE_URL} target="_blank" rel="noreferrer">
                Open Vercel Storage
              </a>
            </div>
          ) : (
            <p className="muted view-hint">
              Create a 4–6 digit PIN to save tasks in the cloud. No account needed — use
              the same PIN on every device.
            </p>
          )}
          <label className="pin-field">
            <span>Create PIN (4–6 digits)</span>
            <input {...pinInputProps(pin, setPin)} />
          </label>
          <label className="pin-field">
            <span>Confirm PIN</span>
            <input {...pinInputProps(confirmPin, setConfirmPin)} />
          </label>
          <label className="pin-remember">
            <input
              type="checkbox"
              checked={showPin}
              onChange={(e) => setShowPin(e.target.checked)}
            />
            Show PIN
          </label>
          <label className="pin-remember">
            <input
              type="checkbox"
              checked={cloud.remember}
              onChange={(e) => cloud.setRemember(e.target.checked)}
            />
            Remember on this device
          </label>
          {cloud.error ? <p className="pin-error">{cloud.error}</p> : null}
          {!cloud.storageReady ? (
            <button
              type="button"
              className="btn lock-btn"
              disabled={cloud.busy}
              onClick={() => void cloud.refreshCloudStatus()}
            >
              {cloud.busy ? 'Checking…' : 'Check again'}
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-primary pin-submit"
            disabled={cloud.busy || !cloud.storageReady}
            onClick={() => void handleSetup()}
          >
            {cloud.busy ? 'Saving…' : 'Save tasks to the cloud'}
          </button>
        </div>
      )}
    </SettingsSection>
  )
}
