import React from 'react';
import { useEditorI18n } from './i18n';
import { formatTime } from './model';

export default function MissingScreenVideoWarning({ ranges }) {
  const { t } = useEditorI18n();
  if (!ranges.length) return null;
  return <section className="re-warnings re-missing-screen-warning" role="note" aria-label={t('screenVideoMissingReviewTitle')}>
    <strong>{t('screenVideoMissingReviewTitle')}</strong>
    <p>{t('screenVideoMissingReview')}</p>
    <ul>{ranges.map(range => <li key={`${range.start_ms}:${range.end_ms}`}>{formatTime(range.start_ms)} → {formatTime(range.end_ms)}</li>)}</ul>
  </section>;
}
