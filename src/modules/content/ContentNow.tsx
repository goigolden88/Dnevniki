import { Upcoming } from './Upcoming.tsx'
import { useContent } from './useContent.ts'
import { Watching } from './Watching.tsx'

/**
 * Контент на «Сейчас»: «Смотрю сейчас» и под ним «Выходит». Записи читаются
 * один раз на оба блока — «Начал» в нижнем сразу видно в верхнем.
 */
export function ContentNow() {
  const content = useContent()
  if (content.status !== 'ready') return null

  return (
    <>
      <Watching content={content} />
      <Upcoming content={content} />
    </>
  )
}
