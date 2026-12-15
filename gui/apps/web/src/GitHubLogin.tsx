import { useEffect, useState } from 'react'
import { api, url, err, useGet, refresh } from './api'
import { useLocale } from './locale'
export const githubPath = (w: string) => '/workspaces/' + url(w) + '/github'
type Access = { accounts: string[]; registered: boolean }
export function useGitHub(w: string) {
  return useGet<Access>(githubPath(w), !!w)
}
export function GitHubLogin({ w }: { w: string }) {
  const [key, update] = useState(''),
    [problem, warn] = useState(''),
    [registration, configure] = useState('')
  const [pending, start] = useState<{ attempt: string; code: string; interval: number }>()
  const { data, error } = useGitHub(w)
  const [busy, wait] = useState(false)
  const path = githubPath(w)
  const language = useLocale()
  const t = (zh: string, en: string, ja: string) => (language === 'ja' ? ja : language === 'en' ? en : zh)
  async function send(action: string, account?: string) {
    if (busy) return
    wait(true)
    warn('')
    try {
      const result = await api.post<{ attempt: string; code: string; interval: number }>(path, {
        action,
        account,
        ...(action === 'start' ? { clientId: registration } : action === 'connect' ? { key } : {}),
      })
      if (action === 'start') {
        start(result)
        await window.misakaDesktop?.openAuthorization?.('https://github.com/login/device')
      } else {
        start(undefined)
        await refresh(path)
      }
    } catch (e) {
      warn(err(e))
    } finally {
      update('')
      wait(false)
    }
  }
  useEffect(() => {
    if (!pending) return
    let active = true
    const timer = setTimeout(async () => {
      try {
        const reply = await api.post<{ account?: string; interval: number }>(path, {
          action: 'poll',
          attempt: pending.attempt,
        })
        if (!active) return
        if (reply.account) {
          start(undefined)
          await refresh(path)
        } else start({ ...pending, interval: reply.interval })
      } catch (e) {
        if (active) {
          warn(err(e))
          start(undefined)
        }
      }
    }, pending.interval * 1000)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [path, pending])
  return (
    <details className="gh-connect">
      <summary>{t('连接 GitHub 账户', 'Connect GitHub', 'GitHub アカウントを接続')}</summary>
      {data?.accounts.map((account) => (
        <div key={account} className="desk-line">
          <b>@{account}</b>
          <button className="text-btn" disabled={busy} onClick={() => send('disconnect', account)}>
            {t('断开本机连接', 'Disconnect', '切断')}
          </button>
        </div>
      ))}
      {!data?.registered && (
        <label>
          {t(
            '当前构建尚未登记应用。可填写 GitHub App 的公开客户端 ID，或单独授权。',
            'No registered app. Use a public GitHub App client ID or separate authorization.',
            'アプリ未登録。GitHub App の公開クライアント ID または個別認証を使用してください。',
          )}
          <input
            aria-label="GitHub App client ID"
            autoComplete="off"
            value={registration}
            onChange={(e) => configure(e.target.value)}
          />
        </label>
      )}
      {pending ? (
        <p>
          <a href="https://github.com/login/device" target="_blank" rel="noreferrer">
            github.com/login/device
          </a>{' '}
          · <strong>{pending.code}</strong>{' '}
          <button onClick={() => send('cancel')}>{t('取消', 'Cancel', 'キャンセル')}</button>
        </p>
      ) : (
        <button
          className="secondary"
          disabled={busy || (!data?.registered && !registration)}
          onClick={() => send('start')}
        >
          {t('使用 GitHub 登录', 'Sign in with GitHub', 'GitHub でログイン')}
        </button>
      )}
      <details>
        <summary>{t('独立授权', 'Separate authorization', '個別認証')}</summary>
        <p className="hint">
          {t(
            '仅使用所需仓库的有限权限，反馈只需要 Issues 读写。使用系统凭据存储。',
            'Limit access to selected repositories. Feedback only needs Issues read/write. Stored with system protection.',
            '必要なリポジトリのみを許可してください。フィードバックには Issues の読み書き権限が必要です。',
          )}
        </p>
        <input
          type="password"
          autoComplete="off"
          aria-label="GitHub token"
          value={key}
          onChange={(e) => update(e.target.value)}
        />
        <button className="secondary" disabled={!key || busy || !!pending} onClick={() => send('connect')}>
          {t('验证并保存', 'Verify and save', '確認して保存')}
        </button>
      </details>
      {(problem || error) && <p role="alert">{problem || err(error)}</p>}
    </details>
  )
}
