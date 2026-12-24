import { useTranslation } from 'react-i18next';

/** Names every artboard a change reaches, before it is applied. */
export function AffectedBoards({
  boards,
}: {
  boards: { id: string; name: string }[];
}) {
  const { t } = useTranslation('editor');
  if (!boards.length) return null;
  return (
    <details open={boards.length <= 6}>
      <summary className="cursor-pointer">
        {t('media.affects', { count: boards.length })}
      </summary>
      <ul
        aria-label={t('media.affects', { count: boards.length })}
        className="calqo-scroll mt-1 max-h-24 overflow-y-auto pl-4 text-[11.5px] text-[var(--calqo-text-3)]"
      >
        {boards.map((board) => (
          <li key={board.id} className="truncate">
            {board.name}
          </li>
        ))}
      </ul>
    </details>
  );
}
