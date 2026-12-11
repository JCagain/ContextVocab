import { render } from 'preact'
import { registerSW } from 'virtual:pwa-register'
import './styles.css'
import { applyDocumentLocale, detectInitialUiLang } from './i18n'
import { App } from './ui/App'
import { bootstrapVocab } from './ui/bootstrap'
import { initRouter } from './ui/router'
import { pwaUpdateAvailableSignal } from './ui/state'

applyDocumentLocale(detectInitialUiLang())

let applyPwaUpdate = () => {
  window.location.reload()
}

if ('serviceWorker' in navigator) {
  const updateSW = registerSW({
    onNeedRefresh() {
      pwaUpdateAvailableSignal.value = true
    }
  })
  applyPwaUpdate = () => {
    void updateSW(true)
  }
}

initRouter()

const root = document.getElementById('app')
if (root) {
  const onUpdate = () => applyPwaUpdate()
  render(<App loading onApplyPwaUpdate={onUpdate} />, root)
  void bootstrapVocab().then(() => render(<App onApplyPwaUpdate={onUpdate} />, root))
}
