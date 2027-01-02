import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import { App } from './app.tsx'
import { db } from './app/core.ts'
import { startCurrency } from './app/useCurrency.ts'
import { listenInstall } from './shared/ui/install.ts'
import { listenErrors } from './shared/ui/report.ts'
import { updateQuietly } from './shared/ui/update.ts'
// Каркас стилей ядра — первым, свои экраны и акцент — после.
import './shared/styles.css'
import './styles.css'

// До первого экрана: Chrome присылает событие установки рано и один раз (Р-69).
listenInstall()

// Тоже до первого экрана: ошибка при отрисовке должна попасть в журнал (Р-78).
listenErrors(db.settings)

// И валюта: суммы сразу со своим знаком (Р-135).
startCurrency()

const root = document.getElementById('root')
if (!root) throw new Error('Не найден #root')

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Постоянное хранилище (Р-61): без него браузер вправе стереть базу при
// нехватке места. Отказ — не ошибка, работать можно и так.
void db.persist()

// Работник, ежечасная проверка новой сборки и перезагрузка не посреди формы —
// ядра (Я-55 «FamilyCore»).
updateQuietly(registerSW, db)
