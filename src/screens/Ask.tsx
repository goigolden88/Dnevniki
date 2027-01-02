import { db } from '../app/core.ts'
import { currency } from '../app/useCurrency.ts'
import { today, type Period } from '../shared/core/dates.ts'
import { AskAi } from '../shared/screens/AskAi.tsx'
import { ASK_QUESTIONS, ASK_SECTIONS, ASK_UNKNOWN, askMarkdown } from './ask.ts'

/** Данные — из базы при каждом выборе периода или разделов. */
async function markdown(period: Period, sections: readonly string[]): Promise<string> {
  const [snapshot] = await Promise.all([db.exportAll(), currency.ready()])
  return askMarkdown(snapshot.data, today(), period, sections, currency.current())
}

/**
 * «Спросить ИИ» (Я-50 «FamilyCore»): общий экран ядра с вопросами
 * и выгрузкой «Дневников». Вход — значком в шапке «Сейчас».
 */
export function Ask() {
  return <AskAi questions={ASK_QUESTIONS} sections={ASK_SECTIONS} markdown={markdown} unknown={ASK_UNKNOWN} />
}
