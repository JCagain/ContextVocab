import { useState } from 'preact/hooks'
import { exportEntriesToCsv } from '../../core/csv'
import type { WordbookMeta } from '../../core/types'
import { createWordbook, deleteWordbook, updateWordbook } from '../../storage/repo'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { navigate } from '../router'
import {
  downloadTextFile,
  entriesSignal,
  refreshAppState,
  showToast,
  wordbooksSignal
} from '../state'

export function HomePage() {
  const wordbooks = wordbooksSignal.value
  const entries = entriesSignal.value
  const now = Date.now()

  const [showCreate, setShowCreate] = useState(false)
  const [newName, setNewName] = useState('')
  const [newDesc, setNewDesc] = useState('')
  const [formError, setFormError] = useState('')

  const [editingWb, setEditingWb] = useState<WordbookMeta | null>(null)
  const [editName, setEditName] = useState('')
  const [editDesc, setEditDesc] = useState('')
  const [editError, setEditError] = useState('')

  const [deletingWb, setDeletingWb] = useState<WordbookMeta | null>(null)

  const handleCreate = async () => {
    setFormError('')
    try {
      await createWordbook(newName, newDesc)
      await refreshAppState()
      setNewName('')
      setNewDesc('')
      setShowCreate(false)
      showToast('已创建单词本。')
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '创建失败。')
    }
  }

  const handleEditSave = async () => {
    if (!editingWb) return
    setEditError('')
    try {
      await updateWordbook(editingWb.id, editName, editDesc)
      await refreshAppState()
      setEditingWb(null)
      showToast('已更新单词本信息。')
    } catch (err) {
      setEditError(err instanceof Error ? err.message : '修改失败。')
    }
  }

  const handleDelete = async () => {
    if (!deletingWb) return
    const name = deletingWb.name
    await deleteWordbook(deletingWb.id)
    setDeletingWb(null)
    await refreshAppState(true)
    showToast(`已删除单词本「${name}」。`)
  }

  const handleExportCsv = (wb: WordbookMeta) => {
    const wbEntries = entries.filter((e) => e.wordbookId === wb.id)
    const csv = exportEntriesToCsv(wbEntries, new Map([[wb.id, wb.name]]))
    downloadTextFile(`${wb.name}.csv`, csv, 'text/csv;charset=utf-8')
    showToast(`已导出《${wb.name}》CSV。`)
  }

  return (
    <div class="stack">
      <div class="page-header">
        <h1 class="page-title">单词本</h1>
        <div class="row">
          <button
            type="button"
            class="btn"
            onClick={() => navigate('/wordbooks/all')}
          >
            全部生词（{entries.length}）
          </button>
          <button
            type="button"
            class="btn"
            onClick={() => navigate('/review')}
          >
            开始背词（多选范围）
          </button>
          <button
            type="button"
            class="btn btn-primary"
            onClick={() => {
              setFormError('')
              setShowCreate((v) => !v)
            }}
          >
            + 新建单词本
          </button>
        </div>
      </div>

      {showCreate && (
        <div class="card stack-sm">
          <strong>新建单词本</strong>
          {formError && <div class="alert alert-danger">{formError}</div>}
          <div class="field">
            <label class="field-label">名称</label>
            <input
              class="input"
              placeholder="如：日常摘录、专业词汇"
              value={newName}
              onInput={(e) => setNewName((e.target as HTMLInputElement).value)}
            />
          </div>
          <div class="field">
            <label class="field-label">简介（可选）</label>
            <input
              class="input"
              placeholder="简要说明这本单词本的用途"
              value={newDesc}
              onInput={(e) => setNewDesc((e.target as HTMLInputElement).value)}
            />
          </div>
          <div class="row" style="justify-content: flex-end">
            <button
              type="button"
              class="btn"
              onClick={() => setShowCreate(false)}
            >
              取消
            </button>
            <button
              type="button"
              class="btn btn-primary"
              onClick={() => void handleCreate()}
            >
              创建
            </button>
          </div>
        </div>
      )}

      {entries.length === 0 && (
        <div class="card stack-sm" style="background: var(--primary-soft); border-color: var(--primary-border)">
          <strong>欢迎使用语境背词</strong>
          <p class="small muted" style="margin: 0">
            还没有收录任何生词。粘贴一段英文上下文，点选词或词组即可查韦氏词典并保存到单词本。
          </p>
          <div>
            <button
              type="button"
              class="btn btn-primary"
              onClick={() => navigate('/add')}
            >
              粘贴第一段上下文
            </button>
          </div>
        </div>
      )}

      <div class="stack">
        {wordbooks.map((wb) => {
          const wbEntries = entries.filter((e) => e.wordbookId === wb.id)
          const total = wbEntries.length
          const dueCount = wbEntries.filter(
            (e) => e.card.fsrs.reps > 0 && e.card.fsrs.due <= now
          ).length
          const newCount = wbEntries.filter((e) => e.card.fsrs.reps === 0).length

          return (
            <div
              key={wb.id}
              class="card card-clickable stack-sm"
              onClick={() => navigate(`/wordbooks/${encodeURIComponent(wb.id)}`)}
            >
              <div class="row-between">
                <div>
                  <strong style="font-size: 1.1rem">{wb.name}</strong>
                  {wb.description && (
                    <div class="small muted" style="margin-top: 2px">
                      {wb.description}
                    </div>
                  )}
                </div>
                <div class="row">
                  <span class="badge">总计 {total}</span>
                  <span class={`badge ${dueCount > 0 ? 'badge-warning' : ''}`}>
                    今日到期 {dueCount}
                  </span>
                  <span class={`badge ${newCount > 0 ? 'badge-primary' : ''}`}>
                    新词 {newCount}
                  </span>
                </div>
              </div>

              <div
                class="row"
                style="justify-content: flex-end"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  class="btn btn-sm btn-primary"
                  onClick={() =>
                    navigate(`/review?wordbook=${encodeURIComponent(wb.id)}`)
                  }
                >
                  只背这本
                </button>
                <button
                  type="button"
                  class="btn btn-sm"
                  onClick={() => {
                    setEditingWb(wb)
                    setEditName(wb.name)
                    setEditDesc(wb.description ?? '')
                    setEditError('')
                  }}
                >
                  改名 / 简介
                </button>
                <button
                  type="button"
                  class="btn btn-sm"
                  onClick={() => handleExportCsv(wb)}
                >
                  导出 CSV
                </button>
                <button
                  type="button"
                  class="btn btn-sm btn-danger-outline"
                  onClick={() => setDeletingWb(wb)}
                >
                  删除
                </button>
              </div>
            </div>
          )
        })}
      </div>

      {editingWb && (
        <div class="modal-backdrop" onClick={() => setEditingWb(null)}>
          <div
            class="modal-panel"
            style="max-width: 440px"
            onClick={(e) => e.stopPropagation()}
          >
            <div class="modal-header">
              <strong>编辑单词本</strong>
            </div>
            <div class="modal-body stack-sm">
              {editError && <div class="alert alert-danger">{editError}</div>}
              <div class="field">
                <label class="field-label">名称</label>
                <input
                  class="input"
                  value={editName}
                  onInput={(e) => setEditName((e.target as HTMLInputElement).value)}
                />
              </div>
              <div class="field">
                <label class="field-label">简介（可选）</label>
                <input
                  class="input"
                  value={editDesc}
                  onInput={(e) => setEditDesc((e.target as HTMLInputElement).value)}
                />
              </div>
            </div>
            <div class="modal-footer" style="justify-content: flex-end">
              <button
                type="button"
                class="btn"
                onClick={() => setEditingWb(null)}
              >
                取消
              </button>
              <button
                type="button"
                class="btn btn-primary"
                onClick={() => void handleEditSave()}
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deletingWb)}
        title="删除单词本"
        message={
          deletingWb
            ? `确定要删除单词本「${deletingWb.name}」及其所有生词条目吗？同步后也会删除远端对应数据文件。`
            : ''
        }
        confirmLabel="确认删除"
        danger
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeletingWb(null)}
      />
    </div>
  )
}
