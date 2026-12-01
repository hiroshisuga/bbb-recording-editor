import React from 'react';
import { useEditorI18n } from './i18n';
import { formatTime } from './model';
import { videoDataEnd } from './videoAvailability';

export default function VideoTrackClip({ asset, duration, seek }) {
  const { t } = useEditorI18n();
  const end = asset.kind === 'deskshare' && asset.has_video && !asset.error ? videoDataEnd(asset) : null;
  const parts = end !== null && end < asset.end_ms
    ? [{ start: asset.start_ms, end, missing: false }, { start: end, end: asset.end_ms, missing: true }]
    : [{ start: asset.start_ms, end: asset.end_ms, missing: false }];
  return <>{parts.filter(part => part.end > part.start).map(part => {
    const label = part.missing ? t('screenVideoMissing') : asset.user || t(asset.kind === 'deskshare' ? 'screen' : 'camera');
    const description = `${label}\n${asset.relative || asset.filename}\n${formatTime(part.start)} – ${formatTime(part.end)}${part.missing ? `\n${t('screenVideoMissingHint')}` : ''}`;
    return <button key={part.start} type="button" className={`re-clip${asset.error ? ' missing' : ''}${part.missing ? ' re-clip-no-video' : ''}`}
      style={{ left: `${part.start / duration * 100}%`, width: `${(part.end - part.start) / duration * 100}%` }}
      aria-label={description} data-tooltip={description} onPointerDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); seek(part.start); }}>{label}</button>;
  })}</>;
}
