/**
 * Service worker «Дневников» — точка входа `injectManifest`. Кеш, работа без
 * сети, автообновление, фоновая проверка и тап по уведомлению — ядра
 * (`shared/sw.ts`, Р-81); пуш в выбранный час — клиента «Звонка» (Р-106);
 * своё — о чём напоминать (`notify.ts`).
 *
 * Имя на выходе — `sw.js`, менять нельзя: установленные копии остались бы
 * со старым работником навсегда.
 */

import { startWorker } from './shared/sw.ts'
import { listen } from '../zvonok/client/worker.ts'
import { reminders } from './notify.ts'
import { zvonok } from './push.ts'

startWorker({ remind: (registration) => reminders.remind(registration) })
listen(zvonok, reminders.ring)
