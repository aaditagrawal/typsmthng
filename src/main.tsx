import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import './index.css'
import App from './App.tsx'
import { startApplication } from '@/lib/start-application'

const stopApplication = startApplication()
if (import.meta.hot) import.meta.hot.dispose(stopApplication)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

const updateSW = registerSW({
  onNeedRefresh() {
    window.dispatchEvent(
      new CustomEvent('sw-update-available', {
        detail: { update: () => { void updateSW(true) } },
      }),
    )
  },
})
