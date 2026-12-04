import { toastSignal } from '../state'

export function Toast() {
  const msg = toastSignal.value
  if (!msg) return null
  return (
    <div class="toast" role="status" aria-live="polite">
      {msg}
    </div>
  )
}
