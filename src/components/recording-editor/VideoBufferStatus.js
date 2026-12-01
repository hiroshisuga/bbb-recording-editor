import React, { useEffect, useRef, useState } from 'react';

import { useEditorI18n } from './i18n';
import { bufferedAhead, videoTarget } from './videoSync';

export default function VideoBufferStatus({ videoRef, clip, time, playing, rate = 1, attempt }) {
  const { t } = useEditorI18n();
  const latest = useRef({ clip, time, playing, rate });
  const [sample, setSample] = useState(null);
  useEffect(() => { latest.current = { clip, time, playing, rate }; }, [clip, time, playing, rate]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return undefined;
    let waiting = false;
    const update = event => {
      if (event?.type === 'waiting') waiting = true;
      if (['playing', 'canplay', 'emptied'].includes(event?.type)) waiting = false;
      const current = latest.current;
      const position = video.currentTime;
      const ready = video.readyState >= 1 && Number.isFinite(position);
      const { position: target, pastEnd } = videoTarget(current.clip, current.time, video.duration);
      const drift = ready ? target - position : null;
      const videoRate = Number(video.playbackRate.toFixed(2));
      const state = video.error ? 'error' : !ready ? 'loading' : video.seeking ? 'seeking'
        : video.ended || (pastEnd && Math.abs(drift) <= 0.15) ? 'ended' : !current.playing ? 'paused'
          : waiting || video.readyState < 3 ? 'waiting'
            : drift > 0.15 && videoRate > current.rate + 0.01 ? 'catchingUp'
              : drift > 0.15 || (drift < -0.15 && videoRate < current.rate - 0.01) ? 'syncing' : 'playing';
      const next = {
        ahead: ready ? bufferedAhead(video, position).toFixed(1) : null,
        // This is the media clock, not the last frame painted by the browser.
        drift: ready ? Math.round(drift * 10) / 10 : null,
        videoRate, state,
      };
      setSample(previous => previous && previous.ahead === next.ahead && previous.drift === next.drift && previous.state === next.state && previous.videoRate === next.videoRate ? previous : next);
    };
    const events = ['progress', 'waiting', 'canplay', 'playing', 'seeking', 'seeked', 'loadedmetadata', 'loadeddata', 'durationchange', 'emptied', 'pause', 'play', 'ratechange', 'ended', 'error'];
    events.forEach(name => video.addEventListener(name, update));
    const timer = setInterval(update, 500);
    update();
    return () => {
      clearInterval(timer);
      events.forEach(name => video.removeEventListener(name, update));
    };
  }, [videoRef, clip.url, attempt]);

  const drift = sample?.drift;
  const compact = clip.kind === 'video';
  const suffix = compact ? 'Compact' : '';
  const difference = drift == null ? t(`videoClockUnknown${suffix}`) : Math.abs(drift) < 0.1 ? t(`videoClockAligned${suffix}`)
    : t(`${drift > 0 ? 'videoClockBehind' : 'videoClockAhead'}${suffix}`, { seconds: Math.abs(drift).toFixed(1) });
  const state = sample?.state || 'loading';
  const stateSuffix = compact && ['catchingUp', 'syncing'].includes(state) ? 'Compact' : '';
  return <div className={`re-video-buffer${compact ? ' re-video-buffer--compact' : ''}`} role="group" aria-label={t('videoBufferDiagnostics')} title={t('videoBufferHint')} data-state={state}>
    <span>{t(`videoBufferAhead${suffix}`, { seconds: sample?.ahead ?? '—' })}</span>
    {state !== 'ended' && <span>{difference}</span>}
    <span>{t(`videoState_${state}${stateSuffix}`, { rate: sample?.videoRate ?? rate })}</span>
    {state === 'ended' && clip.kind === 'deskshare' && <span className="re-video-reference" title={t('screenVideoReferenceHint')}>{t('screenVideoReference')}</span>}
  </div>;
}
