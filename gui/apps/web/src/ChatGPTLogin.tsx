import { useCallback, useEffect, useRef, useState } from 'react'
import { api, err, refresh, paths } from './api'
import { useLocale } from './locale'
import { Alert } from './Panels'

type Profile = {
  provider: string
  enabled: boolean
  signedIn: boolean
  models: Array<{ id: string; name: string }>
}
type Result = {
  accounts: Profile[]
  state: string
  error: string
  confirmed: boolean
  url?: string
  revoked?: boolean
}
const target = '/setup/chatgpt'
type Props = { workspaceId?: string; onChange?: () => void }

export function ChatGPTLogin({ workspaceId, onChange }: Props) {
  const lang = useLocale()
  const t = (cn: string, en: string, ja: string) => (lang === 'ja' ? ja : lang === 'en' ? en : cn)
  const [result, load] = useState<Result>()
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const opener = window.misakaDesktop?.openAuthorization
  const pending = result?.state === 'waiting' || result?.state === 'exchanging'
  const changed = useRef(onChange)
  changed.current = onChange
  const update = useCallback((next: Result) => {
    const { accounts, state, error, confirmed } = next
    load({ accounts, state, error, confirmed })
    if (state === 'complete' || state === 'failed' || next.revoked != null) {
      void refresh(paths.setup)
      changed.current?.()
    }
  }, [])
  useEffect(() => {
    if (!opener) return
    let done = false
    let timer: number | undefined
    async function poll() {
      try {
        const next = await api.get<Result>(target)
        if (done) return
        if (next.state === 'waiting' || next.state === 'exchanging') {
          load(next)
          timer = window.setTimeout(poll, 1200)
        } else if (pending) update(next)
        else load(next)
      } catch (e) {
        if (!done) fail(err(e))
      }
    }
    void poll()
    return () => {
      done = true
      window.clearTimeout(timer)
    }
  }, [opener, pending, update, workspaceId])
  async function act(action: string, provider?: string) {
    wait(true)
    fail('')
    try {
      const next = await api.post<Result>(target, { action, provider, workspaceId: workspaceId || undefined })
      update(next)
      if (action === 'start' && next.url && opener) {
        try {
          await opener(next.url)
        } catch {
          update(await api.post<Result>(target, { action: 'cancel' }))
          fail(
            t('无法打开系统浏览器。', 'Could not open the system browser.', 'ブラウザを開けませんでした。'),
          )
        }
      }
      if (action === 'refresh') {
        void refresh(paths.setup)
        changed.current?.()
      }
      if (next.revoked === false)
        fail(
          t(
            '已在本机退出。远端撤销未确认，请到 ChatGPT 设置断开连接。',
            'Signed out locally. Check remote access in ChatGPT settings.',
            'ローカルでログアウトしました。ChatGPT 設定で接続を確認してください。',
          ),
        )
    } catch (e) {
      fail(err(e))
    } finally {
      wait(false)
    }
  }
  if (!opener) return null
  const active = result?.accounts.some((p) => p.enabled)
  return (
    <div className="tool-box">
      <h3>{t('使用 ChatGPT 订阅', 'Use your ChatGPT plan', 'ChatGPT プランを使用')}</h3>
      <p className="hint">
        {t(
          '符合条件的请求会消耗 ChatGPT 套餐或账户额度。无法强制限制输出长度。用量受限时暂停，不自动改用 API 密钥。',
          'Eligible requests use your plan or credits. Output limits are not guaranteed. No automatic API-key fallback.',
          '対象のリクエストはプランまたはクレジットを使用します。出力上限は保証されず、API キーへ自動で切り替わりません。',
        )}
      </p>
      {result?.accounts.map((profile) => (
        <div key={profile.provider} className="settings-key">
          <strong>ChatGPT · {profile.provider.slice(-6)}</strong>
          <p>
            {!profile.signedIn
              ? t('已退出', 'Signed out', 'ログアウト済み')
              : profile.enabled
                ? t(
                    '已授权使用订阅，请在下方选择模型并验证。',
                    'Authorized. Choose and verify a model below.',
                    '承認済み。下でモデルを選択して確認してください。',
                  )
                : t(
                    '身份已验证，尚未授权使用订阅。',
                    'Signed in without plan usage.',
                    'サインイン済み。プラン利用は未承認です。',
                  )}
          </p>
          <p className="hint">{profile.models.map((m) => m.name).join(' · ')}</p>
          <div className="desk-line">
            <button
              type="button"
              className="secondary"
              disabled={busy || pending}
              onClick={() => void act('start', profile.provider)}
            >
              {t('重新授权', 'Reconnect', '再認証')}
            </button>
            {profile.enabled && (
              <button
                type="button"
                className="secondary"
                disabled={busy || pending}
                onClick={() => void act('refresh', profile.provider)}
              >
                {t('刷新模型目录', 'Refresh models', 'モデルを更新')}
              </button>
            )}
            {profile.signedIn && (
              <button
                type="button"
                className="text-btn"
                disabled={busy || pending}
                onClick={() => void act('signOut', profile.provider)}
              >
                {t('退出此账户', 'Sign out', 'ログアウト')}
              </button>
            )}
          </div>
        </div>
      ))}
      {pending ? (
        <div className="desk-line">
          <p role="status">
            {t(
              '请在系统浏览器内完成授权。',
              'Finish sign-in in your browser.',
              'ブラウザで認証を完了してください。',
            )}
          </p>
          <button
            className="secondary"
            type="button"
            disabled={busy || result?.state === 'exchanging'}
            onClick={() => void act('cancel')}
          >
            {t('取消', 'Cancel', 'キャンセル')}
          </button>
        </div>
      ) : (
        <button type="button" className="secondary" disabled={busy} onClick={() => void act('start')}>
          Continue with ChatGPT
        </button>
      )}
      {active && !result?.confirmed && (
        <div role="alert">
          <p>
            {t(
              '已启用 ChatGPT 订阅。可在 ChatGPT 设置中管理用量。',
              'You’re using your ChatGPT plan. Manage usage in ChatGPT settings.',
              'ChatGPT プランが有効です。使用量は ChatGPT 設定で管理できます。',
            )}
          </p>
          <button type="button" className="secondary" disabled={busy} onClick={() => void act('acknowledge')}>
            {t('知道了', 'Got it', '確認')}
          </button>
        </div>
      )}
      <button
        className="text-btn"
        type="button"
        onClick={() => void opener('https://chatgpt.com/settings/usage').catch((e) => fail(err(e)))}
      >
        {t('管理 ChatGPT 用量', 'Manage usage', '使用量の管理')}
      </button>
      {(result?.state === 'expired' || result?.state === 'declined') && (
        <p role="status">{t('本次授权未完成。', 'Sign-in was not completed.', '認証は完了していません。')}</p>
      )}
      {(error || result?.error) && <Alert text={error || result?.error || ''} />}
    </div>
  )
}
