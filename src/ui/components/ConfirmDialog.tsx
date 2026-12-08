import { useI18n } from '../../i18n'

interface ConfirmDialogProps {
  open: boolean
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel,
  danger = false,
  onConfirm,
  onCancel
}: ConfirmDialogProps) {
  const { m } = useI18n()
  if (!open) return null
  return (
    <div class="modal-backdrop" onClick={onCancel}>
      <div
        class="modal-panel"
        style="max-width: 440px"
        onClick={(e) => e.stopPropagation()}
      >
        <div class="modal-header">
          <strong>{title}</strong>
        </div>
        <div class="modal-body">
          <p style="margin: 0">{message}</p>
        </div>
        <div class="modal-footer" style="justify-content: flex-end">
          <button type="button" class="btn" onClick={onCancel}>
            {cancelLabel ?? m.cancel}
          </button>
          <button
            type="button"
            class={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
            onClick={onConfirm}
          >
            {confirmLabel ?? m.confirm}
          </button>
        </div>
      </div>
    </div>
  )
}
