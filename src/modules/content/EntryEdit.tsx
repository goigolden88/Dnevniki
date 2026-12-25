import type { ContentEntry } from '../../app/model.ts'
import { EntryForm } from './EntryForm.tsx'
import type { Content } from './useContent.ts'
import { useOpenEntry } from './useOpenEntry.ts'

/** Форма правки имеющейся записи — в карточке и в разборе. */
export function EntryEdit({
  entry,
  content,
  onClose,
  onLeave = onClose,
}: {
  entry: ContentEntry
  content: Content
  /** Сохранено или отменено: форму закрыть. */
  onClose: () => void
  /** Тап по «Похожим»: форма закрывается, экран уходит к другой записи (Р-101). */
  onLeave?: () => void
}) {
  const openEntry = useOpenEntry()

  return (
    <EntryForm
      entries={content.entries}
      selfId={entry.id}
      draft={{
        type: entry.type,
        title: entry.title,
        ...(entry.titleOrig === undefined ? {} : { titleOrig: entry.titleOrig }),
        start: entry.start,
        end: entry.end,
        status: entry.status,
        score: entry.score,
        ...(entry.comment === undefined ? {} : { comment: entry.comment }),
      }}
      submitLabel="Сохранить"
      onCancel={onClose}
      onSubmit={async (_, changed, revive) => {
        const result = await content.updateEntry(entry.id, changed, revive)
        if (result.kind === 'saved') onClose()
        return result
      }}
      onOpen={(id) => {
        onLeave()
        openEntry(id)
      }}
    />
  )
}
