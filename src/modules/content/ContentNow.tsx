import { Upcoming } from './Upcoming.tsx'
import type { Content } from './useContent.ts'
import { Watching } from './Watching.tsx'

/**
 * Контент на «Сейчас»: «Смотрю сейчас» и под ним «Выходит». Записи — от
 * экрана, одни на оба блока и «Заголовок» (Р-122): «Начал» в любом из них
 * сразу виден в остальных.
 */
export function ContentNow({ content }: { content: Content }) {
  if (content.status !== 'ready') return null

  return (
    <>
      <Watching content={content} />
      <Upcoming content={content} />
    </>
  )
}
