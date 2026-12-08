import { useState } from 'preact/hooks'
import type { DictData, TargetLang } from '../../core/types'
import { useI18n } from '../../i18n'

interface ManualDictEditorProps {
  initialHeadword: string
  initialDict?: DictData
  lang?: TargetLang
  onSave: (dict: DictData) => void
  onCancel: () => void
}

export function ManualDictEditor({
  initialHeadword,
  initialDict,
  lang = 'en',
  onSave,
  onCancel
}: ManualDictEditorProps) {
  const { m } = useI18n()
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
      setError(m.manualDefsRequired)
      return
    }
    const cleanHw = hw.trim() || initialHeadword
    const normalizedHw = lang === 'yue' ? cleanHw : cleanHw.toLowerCase()
    const dict: DictData = {
      source: 'manual',
      fetchedAt: Date.now(),
      headword: normalizedHw,
      items: [
        {
          entryId: `manual:${normalizedHw}`,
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
      <strong>{m.manualDictTitle}</strong>
      {error && <div class="alert alert-danger">{error}</div>}
      <div class="field">
        <label class="field-label">{m.manualHeadword}</label>
        <input
          class="input"
          value={hw}
          onInput={(e) => setHw((e.target as HTMLInputElement).value)}
        />
      </div>
      <div class="row">
        <div class="field" style="flex: 1; min-width: 120px">
          <label class="field-label">{m.manualPosOptional}</label>
          <input
            class="input"
            placeholder={
              lang === 'yue' ? m.manualPosPlaceholderYue : m.manualPosPlaceholderEn
            }
            value={fl}
            onInput={(e) => setFl((e.target as HTMLInputElement).value)}
          />
        </div>
        <div class="field" style="flex: 1; min-width: 120px">
          <label class="field-label">
            {lang === 'yue' ? m.manualPronYue : m.manualPronEn}
          </label>
          <input
            class="input"
            placeholder={
              lang === 'yue' ? m.manualPronPlaceholderYue : m.manualPronPlaceholderEn
            }
            value={ipa}
            onInput={(e) => setIpa((e.target as HTMLInputElement).value)}
          />
        </div>
      </div>
      <div class="field">
        <label class="field-label">{m.manualDefsLabel}</label>
        <textarea
          class="textarea"
          style="min-height: 80px"
          placeholder={m.manualDefsPlaceholder}
          value={defsText}
          onInput={(e) => setDefsText((e.target as HTMLTextAreaElement).value)}
        />
      </div>
      <div class="row" style="justify-content: flex-end">
        <button type="button" class="btn btn-sm" onClick={onCancel}>
          {m.cancel}
        </button>
        <button type="button" class="btn btn-sm btn-primary" onClick={handleSubmit}>
          {m.applyDict}
        </button>
      </div>
    </div>
  )
}
