import { useEffect, useRef, useState } from 'preact/hooks'
import { exportEntriesToCsv } from '../../core/csv'
import {
  DAILY_MW_HARD_LIMIT,
  DEFAULT_FONT_SIZE,
  DEFAULT_MAX_WIDTH,
  MAX_FONT_SIZE,
  MAX_MAX_WIDTH,
  MAX_REQUEST_RETENTION,
  MIN_FONT_SIZE,
  MIN_MAX_WIDTH,
  MIN_REQUEST_RETENTION,
  type ExportBundle
} from '../../core/types'
import {
  clearAllLocalData,
  exportAllDataBundle,
  getDeviceLocal,
  importDataBundle,
  saveSyncedSettings,
  updateDeviceLocal
} from '../../storage/repo'
import { syncEngine } from '../../sync/engine'
import { testGitHubConnection } from '../../sync/github'
import { ConfirmDialog } from '../components/ConfirmDialog'
import {
  downloadTextFile,
  entriesSignal,
  refreshAppState,
  settingsSignal,
  showToast,
  syncStatusSignal,
  todayCollegiateUsageSignal,
  todayUsageSignal,
  wordbooksSignal
} from '../state'

const APP_VERSION = '1.0.0'

function formatTime(ms: number): string {
  if (!ms) return '尚未同步'
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function SettingsPage() {
  const settings = settingsSignal.value
  const syncStatus = syncStatusSignal.value
  const todayUsage = todayUsageSignal.value
  const todayCollegiateUsage = todayCollegiateUsageSignal.value

  // GitHub local config
  const [owner, setOwner] = useState('')
  const [repo, setRepo] = useState('')
  const [token, setToken] = useState('')
  const [branch, setBranch] = useState('main')
  const [githubAction, setGithubAction] = useState<'test' | 'save' | null>(null)
  const [connMsg, setConnMsg] = useState<{ ok: boolean; text: string } | null>(null)

  // Dict
  const [mwKey, setMwKey] = useState(settings.mwKey)
  const [mwCollegiateKey, setMwCollegiateKey] = useState(settings.mwCollegiateKey ?? '')

  // FSRS
  const [retention, setRetention] = useState(settings.fsrs.requestRetention)
  const [maxInterval, setMaxInterval] = useState(settings.fsrs.maximumInterval)

  // Labels
  const [newLabel, setNewLabel] = useState('')
  const [renamingIdx, setRenamingIdx] = useState<number | null>(null)
  const [renameValue, setRenameValue] = useState('')

  // Appearance
  const [fontSize, setFontSize] = useState(
    settings.appearance.fontSize || DEFAULT_FONT_SIZE
  )
  const [maxWidth, setMaxWidth] = useState(
    settings.appearance.maxWidth || DEFAULT_MAX_WIDTH
  )

  // Data
  const [confirmClear, setConfirmClear] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    void (async () => {
      const local = await getDeviceLocal()
      setOwner(local.github.owner)
      setRepo(local.github.repo)
      setToken(local.github.token)
      setBranch(local.github.branch || 'main')
    })()
  }, [])

  useEffect(() => {
    setMwKey(settings.mwKey)
    setMwCollegiateKey(settings.mwCollegiateKey ?? '')
    setRetention(settings.fsrs.requestRetention)
    setMaxInterval(settings.fsrs.maximumInterval)
    setFontSize(settings.appearance.fontSize || DEFAULT_FONT_SIZE)
    setMaxWidth(settings.appearance.maxWidth || DEFAULT_MAX_WIDTH)
  }, [settings])

  const handleGithubConfig = async (action: 'test' | 'save') => {
    const github = {
      owner: owner.trim(),
      repo: repo.trim(),
      token: token.trim(),
      branch: branch.trim() || 'main'
    }
    const complete = github.owner && github.repo && github.token
    if (action === 'test' && !complete) {
      setConnMsg({ ok: false, text: '请先填写 owner、repo 与 Fine-grained PAT。' })
      return
    }
    setGithubAction(action)
    setConnMsg(null)
    try {
      if (complete) {
        const { defaultBranch } = await testGitHubConnection(github.owner, github.repo, github.token)
        if (action === 'test') {
          github.branch = defaultBranch
        }
      }
      await updateDeviceLocal((local) => {
        local.github = github
      })
      await syncEngine.refreshStatus()
      if (action === 'test') {
        setBranch(github.branch)
        setConnMsg({ ok: true, text: `连接成功！已读取默认分支：${github.branch}（私有仓库）` })
      } else {
        showToast('已保存本机 GitHub 同步配置。')
      }
    } catch (err) {
      setConnMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'GitHub 同步配置验证或保存失败。'
      })
    } finally {
      setGithubAction(null)
    }
  }

  const handleSaveMwKey = async () => {
    const current = settingsSignal.value
    const nextLearners = mwKey.trim()
    const nextCollegiate = mwCollegiateKey.trim()
    const now = Date.now()
    const learnersChanged = nextLearners !== current.mwKey
    const collegiateChanged = nextCollegiate !== (current.mwCollegiateKey ?? '')
    await saveSyncedSettings(
      {
        ...current,
        mwKey: nextLearners,
        mwKeyUpdatedAt: learnersChanged || !collegiateChanged ? now : current.mwKeyUpdatedAt,
        mwCollegiateKey: nextCollegiate,
        mwCollegiateKeyUpdatedAt:
          collegiateChanged || !learnersChanged
            ? now
            : (current.mwCollegiateKeyUpdatedAt ?? 0)
      },
      true
    )
    await refreshAppState()
    showToast('已保存韦氏词典密钥。')
  }

  const handleSaveFsrs = async () => {
    const clampedRet = Math.min(
      MAX_REQUEST_RETENTION,
      Math.max(MIN_REQUEST_RETENTION, Number(retention) || 0.9)
    )
    const clampedMax = Math.max(1, Math.round(Number(maxInterval) || 36500))
    const current = settingsSignal.value
    await saveSyncedSettings(
      {
        ...current,
        fsrs: {
          requestRetention: Number(clampedRet.toFixed(2)),
          maximumInterval: clampedMax,
          updatedAt: Date.now()
        }
      },
      true
    )
    await refreshAppState()
    showToast('已更新 FSRS 复习参数。')
  }

  const updateLabels = async (nextItems: string[]) => {
    const current = settingsSignal.value
    await saveSyncedSettings(
      {
        ...current,
        savedLabels: {
          items: nextItems,
          updatedAt: Date.now()
        }
      },
      true
    )
    await refreshAppState()
  }

  const handleAddLabel = async () => {
    const clean = newLabel.trim()
    if (!clean) return
    if (settings.savedLabels.items.includes(clean)) {
      showToast('该标签已存在。')
      return
    }
    await updateLabels([...settings.savedLabels.items, clean])
    setNewLabel('')
    showToast('已添加常用标签。')
  }

  const handleSaveRenameLabel = async (idx: number) => {
    const clean = renameValue.trim()
    if (!clean) return
    const next = settings.savedLabels.items.map((item, i) =>
      i === idx ? clean : item
    )
    await updateLabels(Array.from(new Set(next)))
    setRenamingIdx(null)
    showToast('已重命名标签。')
  }

  const handleDeleteLabel = async (idx: number) => {
    const next = settings.savedLabels.items.filter((_, i) => i !== idx)
    await updateLabels(next)
    showToast('已删除标签。')
  }

  const handleSaveAppearance = async (nextFontSize: number, nextMaxWidth: number) => {
    setFontSize(nextFontSize)
    setMaxWidth(nextMaxWidth)
    const current = settingsSignal.value
    await saveSyncedSettings(
      {
        ...current,
        appearance: {
          fontSize: nextFontSize,
          maxWidth: nextMaxWidth,
          updatedAt: Date.now()
        }
      },
      true
    )
    await refreshAppState()
  }

  const handleExportJson = async () => {
    const bundle = await exportAllDataBundle()
    downloadTextFile(
      `context-vocab-backup-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(bundle, null, 2),
      'application/json;charset=utf-8'
    )
    showToast('已导出全部数据 JSON（不含 GitHub 令牌）。')
  }

  const handleImportJson = async (file: File) => {
    try {
      const text = await file.text()
      const parsed = JSON.parse(text) as ExportBundle
      await importDataBundle(parsed)
      await refreshAppState(true)
      showToast('已按同步合并规则导入备份数据。')
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导入失败，请检查 JSON 格式。')
    }
  }

  const handleExportAllCsv = () => {
    const wbMap = new Map(wordbooksSignal.value.map((w) => [w.id, w.name]))
    const csv = exportEntriesToCsv(entriesSignal.value, wbMap)
    downloadTextFile('全部生词.csv', csv, 'text/csv;charset=utf-8')
    showToast('已导出全部生词 CSV。')
  }

  const handleClearLocal = async () => {
    await clearAllLocalData()
    setConfirmClear(false)
    await refreshAppState(true)
    await syncEngine.refreshStatus()
    showToast('已清除本机全部数据。')
  }

  return (
    <div class="stack">
      <div class="page-header">
        <h1 class="page-title">设置</h1>
      </div>

      {/* 1. Sync */}
      <section class="card stack-sm">
        <h2 class="section-title">同步（GitHub 私有数据仓库）</h2>
        <div class="row-between small">
          <span>上次同步时间：{formatTime(syncStatus.lastSyncAt)}</span>
          <span class="muted">默认分支：{branch}</span>
        </div>
        {syncStatus.kind === 'error' && syncStatus.errorMessage && (
          <div class="alert alert-danger">{syncStatus.errorMessage}</div>
        )}
        {connMsg && (
          <div class={`alert ${connMsg.ok ? 'alert-info' : 'alert-danger'}`}>
            {connMsg.text}
          </div>
        )}
        <div class="row">
          <div class="field" style="flex: 1; min-width: 140px">
            <label class="field-label">GitHub 用户名（owner）</label>
            <input
              class="input"
              value={owner}
              onInput={(e) => setOwner((e.target as HTMLInputElement).value)}
            />
          </div>
          <div class="field" style="flex: 1; min-width: 140px">
            <label class="field-label">私有数据仓库名（repo）</label>
            <input
              class="input"
              placeholder="如 context-vocab-data"
              value={repo}
              onInput={(e) => setRepo((e.target as HTMLInputElement).value)}
            />
          </div>
        </div>
        <div class="field">
          <label class="field-label">Fine-grained PAT（仅存本机，永不同步）</label>
          <input
            type="password"
            class="input"
            value={token}
            onInput={(e) => setToken((e.target as HTMLInputElement).value)}
          />
        </div>
        <div class="row">
          <button
            type="button"
            class="btn"
            disabled={githubAction !== null}
            onClick={() => void handleGithubConfig('test')}
          >
            {githubAction === 'test' ? '测试中…' : '测试连接'}
          </button>
          <button
            type="button"
            class="btn"
            disabled={githubAction !== null}
            onClick={() => void handleGithubConfig('save')}
          >
            保存配置
          </button>
          <button
            type="button"
            class="btn btn-primary"
            disabled={syncStatus.kind === 'syncing'}
            onClick={() => void syncEngine.syncNow()}
          >
            立即同步
          </button>
        </div>
        <div class="alert small">
          <strong>仓库准备与安全说明：</strong>
          <ol style="margin: 6px 0 0; padding-left: 18px">
            <li>在 GitHub 新建一个私有仓库（建议命名为 context-vocab-data），可为空。</li>
            <li>创建 Fine-grained personal access token：Repository access 仅选该仓库；Permissions → Contents 选 Read and write，其余不给。</li>
            <li>令牌仅保存在本浏览器，换设备需重填；请勿在公共电脑保存。</li>
            <li>Fine-grained PAT 通常最长有效期为 1 年，过期后同步会报 401，届时请重新生成并更新。</li>
          </ol>
        </div>
      </section>

      {/* 2. Dictionary */}
      <section class="card stack-sm">
        <h2 class="section-title">词典（Merriam-Webster）</h2>
        <div class="field">
          <label class="field-label">
            韦氏 Learner's API 密钥（主词典，随私有仓库同步）
          </label>
          <input
            type="password"
            class="input"
            placeholder="日常学习首选词典，释义简明"
            value={mwKey}
            onInput={(e) => setMwKey((e.target as HTMLInputElement).value)}
          />
        </div>
        <div class="field">
          <label class="field-label">
            韦氏 Collegiate API 密钥（备用词典，可选，随私有仓库同步）
          </label>
          <input
            type="password"
            class="input"
            placeholder="Learner's 查不到文学词/生僻词时自动回退补查"
            value={mwCollegiateKey}
            onInput={(e) => setMwCollegiateKey((e.target as HTMLInputElement).value)}
          />
        </div>
        <div>
          <button
            type="button"
            class="btn btn-primary"
            onClick={() => void handleSaveMwKey()}
          >
            保存词典密钥
          </button>
        </div>
        <div class="stack-sm" style="gap: 4px">
          <div class="small">
            今日 Learner's 全部设备合计用量：<strong>{todayUsage}</strong> /{' '}
            {DAILY_MW_HARD_LIMIT} 次
          </div>
          {(Boolean(settings.mwCollegiateKey?.trim()) || todayCollegiateUsage > 0) && (
            <div class="small">
              今日 Collegiate 全部设备合计用量：<strong>{todayCollegiateUsage}</strong> /{' '}
              {DAILY_MW_HARD_LIMIT} 次
            </div>
          )}
        </div>
        <div class="small muted">
          免费密钥可在 dictionaryapi.com 免费申请（同一账号可申请 2 个 API，每个密钥每日 1000 次非商业请求）。优先查询{' '}
          <a
            href="https://www.learnersdictionary.com/"
            target="_blank"
            rel="noopener noreferrer"
          >
            Merriam-Webster's Learner's Dictionary
          </a>
          ，查不到或额度用尽时自动回退至{' '}
          <a
            href="https://www.merriam-webster.com/"
            target="_blank"
            rel="noopener noreferrer"
          >
            Merriam-Webster's Collegiate® Dictionary
          </a>
          。
        </div>
      </section>

      {/* 3. Review FSRS */}
      <section class="card stack-sm">
        <h2 class="section-title">复习（FSRS 参数）</h2>
        <div class="field">
          <label class="field-label">
            目标记忆保留率（{MIN_REQUEST_RETENTION}–{MAX_REQUEST_RETENTION}，当前 {retention.toFixed(2)}）
          </label>
          <input
            type="range"
            min={MIN_REQUEST_RETENTION}
            max={MAX_REQUEST_RETENTION}
            step={0.01}
            value={retention}
            onInput={(e) =>
              setRetention(Number((e.target as HTMLInputElement).value))
            }
          />
        </div>
        <div class="field">
          <label class="field-label">最大复习间隔天数（默认 36500）</label>
          <input
            type="number"
            class="input"
            min={1}
            max={36500}
            value={maxInterval}
            onInput={(e) =>
              setMaxInterval(Number((e.target as HTMLInputElement).value))
            }
          />
        </div>
        <div>
          <button
            type="button"
            class="btn btn-primary"
            onClick={() => void handleSaveFsrs()}
          >
            保存复习参数
          </button>
        </div>
      </section>

      {/* 4. Saved Labels */}
      <section class="card stack-sm">
        <h2 class="section-title">常用来源标签（多端同步）</h2>
        <div class="row">
          <input
            class="input"
            style="flex: 1"
            placeholder="新增常用来源标签，如：经济学人、美剧台词"
            value={newLabel}
            onInput={(e) => setNewLabel((e.target as HTMLInputElement).value)}
          />
          <button
            type="button"
            class="btn btn-primary"
            onClick={() => void handleAddLabel()}
          >
            新增
          </button>
        </div>
        {settings.savedLabels.items.length === 0 ? (
          <div class="small muted">暂无已保存的常用标签。</div>
        ) : (
          <div class="stack-sm" style="gap: 6px">
            {settings.savedLabels.items.map((lbl, idx) => (
              <div key={lbl} class="row-between">
                {renamingIdx === idx ? (
                  <div class="row" style="flex: 1">
                    <input
                      class="input"
                      style="flex: 1"
                      value={renameValue}
                      onInput={(e) =>
                        setRenameValue((e.target as HTMLInputElement).value)
                      }
                    />
                    <button
                      type="button"
                      class="btn btn-sm btn-primary"
                      onClick={() => void handleSaveRenameLabel(idx)}
                    >
                      保存
                    </button>
                    <button
                      type="button"
                      class="btn btn-sm"
                      onClick={() => setRenamingIdx(null)}
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <>
                    <span>{lbl}</span>
                    <div class="row">
                      <button
                        type="button"
                        class="btn btn-sm"
                        onClick={() => {
                          setRenamingIdx(idx)
                          setRenameValue(lbl)
                        }}
                      >
                        重命名
                      </button>
                      <button
                        type="button"
                        class="btn btn-sm btn-danger-outline"
                        onClick={() => void handleDeleteLabel(idx)}
                      >
                        删除
                      </button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 5. Appearance */}
      <section class="card stack-sm">
        <h2 class="section-title">外观</h2>
        <div class="field">
          <label class="field-label">
            字号（{MIN_FONT_SIZE}–{MAX_FONT_SIZE}px，当前 {fontSize}px）
          </label>
          <input
            type="range"
            min={MIN_FONT_SIZE}
            max={MAX_FONT_SIZE}
            step={1}
            value={fontSize}
            onInput={(e) =>
              void handleSaveAppearance(
                Number((e.target as HTMLInputElement).value),
                maxWidth
              )
            }
          />
        </div>
        <div class="field">
          <label class="field-label">
            电脑端主内容区最大宽（{MIN_MAX_WIDTH}–{MAX_MAX_WIDTH}px，当前 {maxWidth}px）
          </label>
          <input
            type="range"
            min={MIN_MAX_WIDTH}
            max={MAX_MAX_WIDTH}
            step={20}
            value={maxWidth}
            onInput={(e) =>
              void handleSaveAppearance(
                fontSize,
                Number((e.target as HTMLInputElement).value)
              )
            }
          />
        </div>
      </section>

      {/* 6. Data */}
      <section class="card stack-sm">
        <h2 class="section-title">数据备份与管理</h2>
        <div class="row">
          <button
            type="button"
            class="btn"
            onClick={() => void handleExportJson()}
          >
            导出全部数据 JSON
          </button>
          <button
            type="button"
            class="btn"
            onClick={() => fileInputRef.current?.click()}
          >
            导入数据 JSON
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            style="display: none"
            onChange={(e) => {
              const file = (e.target as HTMLInputElement).files?.[0]
              if (file) {
                void handleImportJson(file)
                ;(e.target as HTMLInputElement).value = ''
              }
            }}
          />
          <button type="button" class="btn" onClick={handleExportAllCsv}>
            导出全部 CSV
          </button>
          <button
            type="button"
            class="btn btn-danger-outline"
            onClick={() => setConfirmClear(true)}
          >
            清除本机数据
          </button>
        </div>
        <div class="small muted">
          导出的 JSON 不含 GitHub 令牌；导入时会按同步合并规则与现有数据合并，不会直接覆盖较新记录。
        </div>
      </section>

      {/* 7. About */}
      <section class="card stack-sm">
        <h2 class="section-title">关于</h2>
        <div class="small">版本：v{APP_VERSION}</div>
        <div class="small muted">
          <strong>PWA 安装与离线提示：</strong>
          在 iOS Safari 中点击底部「分享」→「添加到主屏幕」，或在桌面浏览器地址栏安装为应用，即可离线打开、录入待补查生词与背词。请注意：iOS Safari 若未添加到主屏幕，超过 7 天未访问可能会清理浏览器本地数据，建议同时配置 GitHub 私有仓库同步。
        </div>
      </section>

      <ConfirmDialog
        open={confirmClear}
        title="清除本机数据"
        message="确定要清除本浏览器中的全部单词本、生词、设置与同步令牌吗？未同步到 GitHub 的改动将无法恢复。"
        confirmLabel="确认清除"
        danger
        onConfirm={() => void handleClearLocal()}
        onCancel={() => setConfirmClear(false)}
      />
    </div>
  )
}
