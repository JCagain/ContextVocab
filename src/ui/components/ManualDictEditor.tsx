import { useState } from 'preact/hooks'
import type { DictData } from '../../core/types'

interface ManualDictEditorProps {
  initialHeadword: string
  initialDict?: DictData
  onSave: (dict: DictData) => void
  onCancel: () => void
}

export function ManualDictEditor({
  initialHeadword,
  initialDict,
  onSave,
  onCancel
}: ManualDictEditorProps) {
  const first = initialDict?.items[0]
  const [hw, setHw] = useState(first?.hw || initialHeadword)
  const [fl, setFl] = useState(first?.fl || '')
  const [ipa, setIpa] = useState(first?.ipa || '')
  const [defsText, setDefsText] = useState(first?.defs.join('\n') || '')
  const [error, setError] = useState('')

  const handleSubmit = () => {
    const defs = defsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
    if (defs.length === 0) {
      setError('请至少填写一条释义（每行一条）。')
      return
    }
    const cleanHw = hw.trim() || initialHeadword
    const dict: DictData = {
      source: 'manual',
      fetchedAt: Date.now(),
      headword: cleanHw.toLowerCase(),
      items: [
        {
          entryId: `manual:${cleanHw.toLowerCase()}`,
          hw: cleanHw,
          fl: fl.trim(),
          ipa: ipa.trim() || undefined,
          defs
        }
      ]
    }
    onSave(dict)
  }

  return (
    <div class="card stack-sm" style="background: var(--surface-subtle)">
      <strong>手动录入释义</strong>
      {error && <div class="alert alert-danger">{error}</div>}
      <div class="field">
        <label class="field-label">词头</label>
        <input
          class="input"
          value={hw}
          onInput={(e) => setHw((e.target as HTMLInputElement).value)}
        />
      </div>
      <div class="row">
        <div class="field" style="flex: 1; min-width: 120px">
          <label class="field-label">词性（可选）</label>
          <input
            class="input"
            placeholder="如 noun / verb / phrasal verb"
            value={fl}
            onInput={(e) => setFl((e.target as HTMLInputElement).value)}
          />
        </div>
        <div class="field" style="flex: 1; min-width: 120px">
          <label class="field-label">音标 IPA（可选）</label>
          <input
            class="input"
            placeholder="如 ˈpɪk ˈʌp"
            value={ipa}
            onInput={(e) => setIpa((e.target as HTMLInputElement).value)}
          />
        </div>
      </div>
      <div class="field">
        <label class="field-label">释义（每行一条）</label>
        <textarea
          class="textarea"
          style="min-height: 80px"
          placeholder="输入一条或多条释义，每行一条"
          value={defsText}
          onInput={(e) => setDefsText((e.target as HTMLTextAreaElement).value)}
        />
      </div>
      <div class="row" style="justify-content: flex-end">
        <button type="button" class="btn btn-sm" onClick={onCancel}>
          取消
        </button>
        <button type="button" class="btn btn-sm btn-primary" onClick={handleSubmit}>
          应用释义
        </button>
      </div>
    </div>
  )
}
