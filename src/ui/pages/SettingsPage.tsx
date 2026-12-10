import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { exportEntriesToCsv } from '../../core/csv'
import {
  DAILY_MW_HARD_LIMIT,
  DEFAULT_FONT_SIZE,
  DEFAULT_MAX_WIDTH,
  getEntryLang,
  getWordbookLang,
  MAX_FONT_SIZE,
  MAX_MAX_WIDTH,
  MAX_REQUEST_RETENTION,
  MIN_FONT_SIZE,
  MIN_MAX_WIDTH,
  MIN_REQUEST_RETENTION,
  type ExportBundle,
  type UiLang
} from '../../core/types'
import { setUiLang, useI18n } from '../../i18n'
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
import { vocabUIConfigSignal } from '../config'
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

const APP_VERSION = '2.1.2'

export interface SettingsPageProps {
  renderExtraAppearance?: () => ComponentChildren
  renderExtraSettings?: () => ComponentChildren
}

function formatTime(ms: number, neverText: string): string {
  if (!ms) return neverText
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function SettingsPage({
  renderExtraAppearance,
  renderExtraSettings
}: SettingsPageProps = {}) {
  const { lang: uiLang, m } = useI18n()
  const uiConfig = vocabUIConfigSignal.value
  const effectiveRenderExtraAppearance =
    renderExtraAppearance ?? uiConfig.renderExtraAppearance
  const effectiveRenderExtraSettings =
    renderExtraSettings ?? uiConfig.renderExtraSettings
  const isUiLangLocked = Boolean(uiConfig.lockUiLang)
  const showWordshkNotice =
    !uiConfig.supportedTargetLangs ||
    uiConfig.supportedTargetLangs.includes('yue') ||
    wordbooksSignal.value.some((w) => getWordbookLang(w) === 'yue') ||
    entriesSignal.value.some((e) => getEntryLang(e) === 'yue')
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
      setConnMsg({ ok: false, text: m.githubMissingFields })
      return
    }
    setGithubAction(action)
    setConnMsg(null)
    try {
      if (complete) {
        const { defaultBranch } = await testGitHubConnection(
          github.owner,
          github.repo,
          github.token
        )
        if (action === 'test') {
          github.branch = defaultBranch
        }
      }
      await updateDeviceLocal((local) => {
        const repoChanged =
          local.github.owner.trim() !== github.owner ||
          local.github.repo.trim() !== github.repo ||
          (local.github.branch || 'main') !== github.branch
        local.github = github
        if (repoChanged) {
          local.syncedShas = {}
          local.syncedWordbookIds = undefined
          local.lastPullAt = 0
          local.lastPushAt = 0
        }
      })
      await syncEngine.refreshStatus()
      if (action === 'test') {
        setBranch(github.branch)
        setConnMsg({ ok: true, text: m.githubTestSuccess(github.branch) })
      } else {
        showToast(m.githubSavedToast)
      }
    } catch (err) {
      setConnMsg({
        ok: false,
        text: err instanceof Error ? err.message : m.githubFailFallback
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
        mwKeyUpdatedAt:
          learnersChanged || !collegiateChanged ? now : current.mwKeyUpdatedAt,
        mwCollegiateKey: nextCollegiate,
        mwCollegiateKeyUpdatedAt:
          collegiateChanged || !learnersChanged
            ? now
            : (current.mwCollegiateKeyUpdatedAt ?? 0)
      },
      true
    )
    await refreshAppState()
    showToast(m.savedMwKeysToast)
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
    showToast(m.savedFsrsToast)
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
      showToast(m.labelExistsToast)
      return
    }
    await updateLabels([...settings.savedLabels.items, clean])
    setNewLabel('')
    showToast(m.labelAddedToast)
  }

  const handleSaveRenameLabel = async (idx: number) => {
    const clean = renameValue.trim()
    if (!clean) return
    const next = settings.savedLabels.items.map((item, i) =>
      i === idx ? clean : item
    )
    await updateLabels(Array.from(new Set(next)))
    setRenamingIdx(null)
    showToast(m.labelRenamedToast)
  }

  const handleDeleteLabel = async (idx: number) => {
    const next = settings.savedLabels.items.filter((_, i) => i !== idx)
    await updateLabels(next)
    showToast(m.labelDeletedToast)
  }

  const handleSaveAppearance = async (nextFontSize: number, nextMaxWidth: number) => {
    setFontSize(nextFontSize)
    setMaxWidth(nextMaxWidth)
    const current = settingsSignal.value
    await saveSyncedSettings(
      {
        ...current,
        appearance: {
          ...current.appearance,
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
    showToast(m.exportedJsonToast)
  }

  const handleImportJson = async (file: File) => {
    try {
      const text = await file.text()
      const parsed = JSON.parse(text) as ExportBundle
      await importDataBundle(parsed)
      await refreshAppState(true)
      showToast(m.importedJsonToast)
    } catch (err) {
      showToast(err instanceof Error ? err.message : m.importFailFallback)
    }
  }

  const handleExportAllCsv = () => {
    const wbMap = new Map(wordbooksSignal.value.map((w) => [w.id, w.name]))
    const csv = exportEntriesToCsv(entriesSignal.value, wbMap, uiLang)
    downloadTextFile(m.exportAllCsvFile, csv, 'text/csv;charset=utf-8')
    showToast(m.exportedAllCsvToast)
  }

  const handleClearLocal = async () => {
    await clearAllLocalData()
    setConfirmClear(false)
    await refreshAppState(false)
    await syncEngine.refreshStatus()
    showToast(m.clearedLocalToast)
  }

  return (
    <div class="stack">
      <div class="page-header">
        <h1 class="page-title">{m.settingsTitle}</h1>
      </div>

      {/* 1. Sync */}
      <section class="card stack-sm">
        <h2 class="section-title">{m.syncSectionTitle}</h2>
        <div class="row-between small">
          <span>{m.lastSyncTime(formatTime(syncStatus.lastSyncAt, m.neverSynced))}</span>
          <span class="muted">{m.defaultBranch(branch)}</span>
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
            <label class="field-label">{m.githubOwnerLabel}</label>
            <input
              class="input"
              value={owner}
              onInput={(e) => setOwner((e.target as HTMLInputElement).value)}
            />
          </div>
          <div class="field" style="flex: 1; min-width: 140px">
            <label class="field-label">{m.githubRepoLabel}</label>
            <input
              class="input"
              placeholder={m.githubRepoPlaceholder}
              value={repo}
              onInput={(e) => setRepo((e.target as HTMLInputElement).value)}
            />
          </div>
        </div>
        <div class="field">
          <label class="field-label">{m.githubTokenLabel}</label>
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
            {githubAction === 'test' ? m.testing : m.testConnection}
          </button>
          <button
            type="button"
            class="btn"
            disabled={githubAction !== null}
            onClick={() => void handleGithubConfig('save')}
          >
            {m.saveConfig}
          </button>
          <button
            type="button"
            class="btn btn-primary"
            disabled={syncStatus.kind === 'syncing'}
            onClick={() => void syncEngine.syncNow()}
          >
            {m.syncNow}
          </button>
        </div>
        <div class="alert small">
          <strong>{m.githubGuideTitle}</strong>
          <ol style="margin: 6px 0 0; padding-left: 18px">
            <li>{m.githubGuide1}</li>
            <li>{m.githubGuide2}</li>
            <li>{m.githubGuide3}</li>
            <li>{m.githubGuide4}</li>
          </ol>
        </div>
      </section>

      {/* 2. Dictionary */}
      <section class="card stack-sm">
        <h2 class="section-title">{m.dictSectionTitle}</h2>
        <div class="field">
          <label class="field-label">{m.mwLearnersLabel}</label>
          <input
            type="password"
            class="input"
            placeholder={m.mwLearnersPlaceholder}
            value={mwKey}
            onInput={(e) => setMwKey((e.target as HTMLInputElement).value)}
          />
        </div>
        <div class="field">
          <label class="field-label">{m.mwCollegiateLabel}</label>
          <input
            type="password"
            class="input"
            placeholder={m.mwCollegiatePlaceholder}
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
            {m.saveDictKeys}
          </button>
        </div>
        <div class="stack-sm" style="gap: 4px">
          <div class="small">
            {m.learnersUsageToday(todayUsage, DAILY_MW_HARD_LIMIT)}
          </div>
          {(Boolean(settings.mwCollegiateKey?.trim()) || todayCollegiateUsage > 0) && (
            <div class="small">
              {m.collegiateUsageToday(todayCollegiateUsage, DAILY_MW_HARD_LIMIT)}
            </div>
          )}
        </div>
        <div class="small muted">{m.mwFootnote}</div>
      </section>

      {/* 3. Review FSRS */}
      <section class="card stack-sm">
        <h2 class="section-title">{m.fsrsSectionTitle}</h2>
        <div class="field">
          <label class="field-label">
            {m.fsrsRetentionLabel(
              MIN_REQUEST_RETENTION,
              MAX_REQUEST_RETENTION,
              retention.toFixed(2)
            )}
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
          <label class="field-label">{m.fsrsMaxIntervalLabel}</label>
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
            {m.saveFsrsBtn}
          </button>
        </div>
      </section>

      {/* 4. Saved Labels */}
      <section class="card stack-sm">
        <h2 class="section-title">{m.labelsSectionTitle}</h2>
        <div class="row">
          <input
            class="input"
            style="flex: 1"
            placeholder={m.addLabelPlaceholder}
            value={newLabel}
            onInput={(e) => setNewLabel((e.target as HTMLInputElement).value)}
          />
          <button
            type="button"
            class="btn btn-primary"
            onClick={() => void handleAddLabel()}
          >
            {m.addBtn}
          </button>
        </div>
        {settings.savedLabels.items.length === 0 ? (
          <div class="small muted">{m.noSavedLabels}</div>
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
                      {m.save}
                    </button>
                    <button
                      type="button"
                      class="btn btn-sm"
                      onClick={() => setRenamingIdx(null)}
                    >
                      {m.cancel}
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
                        {m.rename}
                      </button>
                      <button
                        type="button"
                        class="btn btn-sm btn-danger-outline"
                        onClick={() => void handleDeleteLabel(idx)}
                      >
                        {m.delete}
                      </button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 5. Language & Appearance */}
      <section class="card stack-sm">
        <h2 class="section-title">{m.appearanceSectionTitle}</h2>
        {!isUiLangLocked && (
          <div class="field">
            <label class="field-label">{m.uiLangLabel}</label>
            <select
              class="select"
              style="max-width: 240px"
              value={uiLang}
              onChange={(e) =>
                void setUiLang((e.target as HTMLSelectElement).value as UiLang)
              }
            >
              <option value="zh">{m.uiLangZh}</option>
              <option value="en">{m.uiLangEn}</option>
            </select>
          </div>
        )}
        <div class="field">
          <label class="field-label">
            {m.fontSizeLabel(MIN_FONT_SIZE, MAX_FONT_SIZE, fontSize)}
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
            {m.maxWidthLabel(MIN_MAX_WIDTH, MAX_MAX_WIDTH, maxWidth)}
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
        {effectiveRenderExtraAppearance?.()}
      </section>

      {effectiveRenderExtraSettings?.()}

      {/* 6. Data */}
      <section class="card stack-sm">
        <h2 class="section-title">{m.dataSectionTitle}</h2>
        <div class="row">
          <button
            type="button"
            class="btn"
            onClick={() => void handleExportJson()}
          >
            {m.exportJsonBtn}
          </button>
          <button
            type="button"
            class="btn"
            onClick={() => fileInputRef.current?.click()}
          >
            {m.importJsonBtn}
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
            {m.exportAllCsvBtn}
          </button>
          <button
            type="button"
            class="btn btn-danger-outline"
            onClick={() => setConfirmClear(true)}
          >
            {m.clearLocalBtn}
          </button>
        </div>
        <div class="small muted">{m.dataBackupHint}</div>
      </section>

      {/* 7. About & Licenses */}
      <section class="card stack-sm">
        <h2 class="section-title">{m.aboutSectionTitle}</h2>
        <div class="small">{m.versionLabel(APP_VERSION)}</div>
        <div class="small muted">
          <strong>{m.pwaHintTitle}</strong>
          {m.pwaHintBody}
        </div>
        {showWordshkNotice && (
          <div class="alert small" style="margin-top: 4px">
            <div>
              <strong>Words.hk (粵典) Open Data Notice:</strong> Cantonese dictionary
              entries and bilingual examples are derived from{' '}
              <a
                href="https://words.hk/"
                target="_blank"
                rel="noopener noreferrer"
              >
                words.hk
              </a>{' '}
              (Hong Kong Lexicography Limited) and used under the{' '}
              <a
                href="https://words.hk/base/hoifong/"
                target="_blank"
                rel="noopener noreferrer"
              >
                Non-Commercial Open Data License 1.0
              </a>
              . Provided as-is without warranty; non-commercial use only. Credits to
              all contributors listed in{' '}
              <a
                href="https://words.hk/base/hoifong/"
                target="_blank"
                rel="noopener noreferrer"
              >
                words.hk Special Thanks
              </a>
              .
            </div>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={confirmClear}
        title={m.clearLocalConfirmTitle}
        message={m.clearLocalConfirmMsg}
        confirmLabel={m.confirmClearBtn}
        danger
        onConfirm={() => void handleClearLocal()}
        onCancel={() => setConfirmClear(false)}
      />
    </div>
  )
}
