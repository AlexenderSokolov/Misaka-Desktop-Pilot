import { useEffect, useState } from 'react'
import { flushState } from './recovery'

type State = {
  current: string
  available: string
  channel: 'stable' | 'pilot'
  mode: 'daily' | 'manual' | 'exit'
  phase: 'idle' | 'checking' | 'available' | 'downloading' | 'current' | 'ready' | 'failed' | 'unverified'
  checked: number
  network: boolean
  verified: boolean
  bytes: number
  received: number
}
type Bridge = { updates?: (action: string, value?: string) => Promise<unknown> }

export function DesktopUpdates({ locale }: { locale?: string }) {
  const [status, setStatus] = useState<State>()
  const [error, setError] = useState(false)
  const bridge = (window.misakaDesktop as Bridge | undefined)?.updates
  const language = !locale || locale === 'system' ? navigator.language : locale
  const t = (zh: string, en: string, ja: string) =>
    language.startsWith('ja') ? ja : language.startsWith('en') ? en : zh
  useEffect(() => {
    if (!bridge) return
    let mounted = true
    const refresh = () =>
      void bridge('status')
        .then((result) => {
          if (mounted) setStatus(result as State)
        })
        .catch(() => {
          if (mounted) setError(true)
        })
    refresh()
    const id = setInterval(refresh, 1500)
    return () => {
      mounted = false
      clearInterval(id)
    }
  }, [bridge])
  if (!bridge) return null
  async function invoke(action: string, value?: string) {
    setError(false)
    try {
      if (action === 'install') await flushState()
      const answer = await bridge!(action, value)
      setStatus(answer as State)
    } catch {
      setError(true)
    }
  }
  const busy = status?.phase === 'checking' || status?.phase === 'downloading'
  return (
    <section className="desktop-updates">
      <h4>{t('桌面应用更新', 'Desktop updates', 'デスクトップの更新')}</h4>
      {status && (
        <>
          <p>
            Misaka {status.current} ·{' '}
            {status.channel === 'pilot' ? t('内测版', 'Pilot', '試用版') : t('正式版', 'Stable', '正式版')}
          </p>
          <label>
            {t('更新方式', 'Update preference', '更新方法')}
            <select value={status.mode} onChange={(e) => void invoke('mode', e.target.value)}>
              <option value="daily">
                {t('每天自动检查，提醒我下载', 'Check daily and notify me', '毎日確認し通知')}
              </option>
              <option value="manual">{t('仅手动检查', 'Check manually', '手動のみ')}</option>
              <option disabled={!status.verified} value="exit">
                {t(
                  '自动下载，空闲退出时打开安装程序',
                  'Download automatically and open installer on idle exit',
                  '自動ダウンロードし、処理終了後の終了時にインストーラを開く',
                )}
              </option>
            </select>
          </label>
          <p role="status">
            {!status.network
              ? t('当前不允许联网检查。', 'Network checks are disabled.', 'ネットワーク確認は無効です。')
              : {
                  idle: t(
                    '更新源为 Misaka Desktop 的 GitHub 发行页。',
                    'Checks Misaka Desktop releases on GitHub.',
                    'GitHub の Misaka Desktop リリースを確認します。',
                  ),
                  checking: t('正在检查更新…', 'Checking…', '確認中…'),
                  current: t(
                    '当前通道未发现更高版本。',
                    'No newer release on this channel.',
                    'このチャンネルに新しいバージョンはありません。',
                  ),
                  available: t('可下载新版本', 'Available', '更新可能'),
                  downloading: t('正在下载并校验', 'Downloading and verifying', 'ダウンロードと検証中'),
                  ready: t(
                    '下载已核对。请保存所有窗口的修改，完成研究后再安装。',
                    'Verified. Save changes in every window and finish active research before installing.',
                    '検証済みです。すべての変更を保存し、研究の終了後にインストールしてください。',
                  ),
                  failed: t(
                    '检查、下载或校验未通过。现有版本不变。',
                    'Check, download or verification failed. Current version preserved.',
                    '確認、取得または検証に失敗しました。現行版は維持されます。',
                  ),
                  unverified: t(
                    '当前构建没有更新验签公钥，仅提供发行信息。',
                    'This build can only display release information. No verification key.',
                    '検証用の公開鍵がないため、リリース情報のみ表示します。',
                  ),
                }[status.phase]}{' '}
            {status.available}
          </p>
          {status.phase === 'downloading' && <progress value={status.received} max={status.bytes} />}
          <div className="desk-line">
            {status.phase !== 'ready' && (
              <button
                type="button"
                className="secondary"
                disabled={busy || !status.network}
                onClick={() => void invoke('check')}
              >
                {t('检查桌面更新', 'Check for updates', '更新を確認')}
              </button>
            )}
            {status.phase === 'available' && (
              <button
                type="button"
                className="primary"
                disabled={!status.network}
                onClick={() => void invoke('download')}
              >
                {t('下载并校验', 'Download and verify', 'ダウンロードして検証')}
              </button>
            )}
            {status.phase === 'ready' && (
              <button
                type="button"
                className="primary"
                disabled={!status.network}
                onClick={() => void invoke('install')}
              >
                {t('退出并安装', 'Quit and install', '終了してインストール')}
              </button>
            )}
            <button
              type="button"
              className="text-btn"
              disabled={!status.network}
              onClick={() => void invoke('page')}
            >
              {t('查看发行说明', 'Release notes', 'リリースノート')}
            </button>
          </div>
        </>
      )}
      {error && (
        <p role="alert">
          {t(
            '更新操作未完成，请先核对草稿保存状态与运行中的研究。',
            'Update not completed. Check saved drafts and active research.',
            '更新できません。下書きの保存状態と実行中の研究を確認してください。',
          )}
        </p>
      )}
    </section>
  )
}
