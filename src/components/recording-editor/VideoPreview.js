import React, { useEffect, useRef, useState } from 'react';

import { useEditorI18n } from './i18n';
import VideoBufferStatus from './VideoBufferStatus';
import { createVideoTrace } from './videoTrace';
import { bufferedAhead, synchronizationRate, videoTarget } from './videoSync';
import { createVideoCatchUp } from './videoCatchUp';

const SEEK_SETTLE_MS = 750;
const PAUSE_DRIFT_SECONDS = 0.15;
const DRIFT_WARNING_SECONDS = 1;
const DRIFT_WARNING_MS = 10000;

export default function VideoPreview({ clip, time, playing, rate, seekVersion = 0 }) {
  const { t } = useEditorI18n();
  const ref = useRef(null);
  const desired = useRef({ clip, time, playing, rate, seekVersion });
  const synchronize = useRef(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [syncWarning, setSyncWarning] = useState(false);
  const warningDismissed = useRef(false);

  useEffect(() => {
    desired.current = { clip, time, playing, rate, seekVersion };
    synchronize.current?.();
  }, [clip, time, playing, rate, seekVersion]);

  useEffect(() => {
    const video = ref.current;
    if (!video) return undefined;
    let alive = true;
    let failed = false;
    let pendingPlay = null;
    let appliedSeekVersion = desired.current.seekVersion;
    let positioned = false;
    let pausedPosition = null;
    let waiting = false;
    let correctionAfter = 0;
    let driftSince = null;
    let warned = false;
    let holdingEnd = false;
    warningDismissed.current = false;
    let catchUp;
    const trace = createVideoTrace(video, () => ({ ...desired.current, waiting, correctionAfter, holdingEnd, autoSeekInFlight: false,
      syncPolicy: 'progress-based-playback-rate', ...catchUp?.snapshot(performance.now()) }));
    if (desired.current.clip.kind === 'deskshare') catchUp = createVideoCatchUp(video, (event, values) => trace.log(event, values));
    setError('');
    setSyncWarning(false);
    // Muted playback must also be set on the media element, not just its markup.
    video.muted = true;
    const fail = cause => {
      if (!alive) return;
      failed = true;
      catchUp?.reset();
      const name = cause?.name || (cause?.code ? `MediaError ${cause.code}` : 'MediaError');
      trace.log('playback-error', { name, message: cause?.message });
      setError([name, cause?.message].filter(Boolean).join(': '));
    };
    const sync = event => {
      const current = desired.current;
      if (!alive || !current.clip || video.readyState < 1 || failed) return;
      if (!current.playing) video.pause();
      let playbackRate = current.rate;
      // Raw WebM can keep a nonzero container timeline. Seeking to elapsed
      // seconds alone repeatedly seeks before its first frame and freezes it.
      const target = videoTarget(current.clip, current.time, video.duration);
      let position = target.position;
      // Audio ticks keep the same version. Only a new user destination may
      // cancel an obsolete seek AND its pending raw-media network request.
      const requestedSeek = current.seekVersion !== appliedSeekVersion;
      appliedSeekVersion = current.seekVersion;
      const now = performance.now();
      // A normal pause may leave a tolerated clock offset. Seeking even 0.14 s
      // can re-decode a very long GOP. Still honor actual paused-position edits
      // and explicit seek versions, including fine edits below this tolerance.
      const pausedMove = !current.playing && pausedPosition !== null && position !== pausedPosition;
      pausedPosition = current.playing ? null : position;
      // play() on an ended element restarts it at zero. Hold the final frame
      // even if the video reaches EOF slightly before the audio clock does.
      // An explicit destination before EOF must still seek and resume normally.
      const seekBeforeEnd = !target.pastEnd && (!positioned || requestedSeek || pausedMove);
      const holdEnd = target.pastEnd || (video.ended && !seekBeforeEnd);
      const enteringHold = holdEnd && !holdingEnd;
      holdingEnd = holdEnd;
      if (holdEnd) {
        if (!video.paused) video.pause();
        waiting = false;
        if (!target.pastEnd) position = video.currentTime;
        if (enteringHold) trace.log('hold-last-frame', { reason: target.pastEnd ? 'timeline-past-video-end' : 'media-ended' });
      }
      const drift = position - video.currentTime;
      const precise = !positioned || requestedSeek || pausedMove || (holdEnd && target.pastEnd && Math.abs(drift) > 0.01)
        || (!current.playing && Math.abs(drift) > PAUSE_DRIFT_SECONDS);
      const preciseReason = requestedSeek ? 'user-seek' : !positioned ? 'initial-position'
        : holdEnd && target.pastEnd ? 'media-end' : 'paused-position';
      if (requestedSeek) trace.log('user-seek');
      if (requestedSeek || !current.playing || holdEnd) {
        catchUp?.reset();
        driftSince = null;
        if (warned) { warned = false; setSyncWarning(false); }
      }
      if (requestedSeek && video.seeking && Math.abs(drift) > 0.01) {
        // Only an explicit user seek may cancel an obsolete HTTP range.
        pendingPlay = null;
        positioned = false;
        trace.log('reload-request', { reason: 'cancel-obsolete-user-seek', toS: position });
        try { video.load(); trace.log('reload-applied'); } catch (cause) { fail(cause); }
        return;
      }
      if (event?.type === 'seeked') {
        catchUp?.reset();
        // The audio clock may have advanced while fetching the target. Give
        // decoding/playback time to recover instead of immediately seeking again.
        correctionAfter = now + SEEK_SETTLE_MS;
      }
      if (video.seeking) catchUp?.reset();
      if (!video.seeking) {
        if (precise) {
          catchUp?.reset();
          positioned = true;
          correctionAfter = now + SEEK_SETTLE_MS;
          if (Math.abs(drift) > 0.01) {
            trace.log('seek-request', { reason: preciseReason, toS: position });
            try { video.currentTime = position; } catch (cause) { fail(cause); return; }
            trace.log('seek-assigned', { reason: preciseReason, toS: position });
          }
        } else if (current.playing && !holdEnd) {
          // A long-GOP raw video can take seconds to seek even within a fully
          // buffered range. Follow the audio by rate only, regardless of drift,
          // so completing an expensive seek cannot trigger another one.
          if (now >= correctionAfter) {
            const ahead = bufferedAhead(video);
            if (catchUp) playbackRate = catchUp.update({ now, rate: current.rate, drift, ahead,
              blocked: waiting || video.readyState < 3, visible: document.visibilityState !== 'hidden' });
            else if (!waiting && video.readyState >= 3) playbackRate = synchronizationRate(current.rate, drift, ahead);
          }
          if (Math.abs(drift) > DRIFT_WARNING_SECONDS) {
            if (driftSince === null) driftSince = now;
            if (!warned && !warningDismissed.current && current.clip.kind === 'deskshare' && now - driftSince >= DRIFT_WARNING_MS) {
              warned = true;
              setSyncWarning(true);
            }
          } else {
            driftSince = null;
            if (warned) { warned = false; setSyncWarning(false); }
          }
        }
      }
      if (video.playbackRate !== playbackRate) {
        const accepted = video.playbackRate;
        try { video.playbackRate = playbackRate; }
        catch (cause) {
          // Some browsers reject high rates. Keep the native player usable and
          // remember its accepted ceiling for this source, rather than retrying.
          if (catchUp && playbackRate > current.rate) {
            const safe = catchUp.rejectRate(playbackRate, accepted, now);
            try { video.playbackRate = safe; } catch { video.playbackRate = current.rate; }
          } else { fail(cause); return; }
        }
      }
      if (current.playing && !holdEnd && !video.ended && video.paused && !pendingPlay) {
        const token = {};
        pendingPlay = token;
        try {
          Promise.resolve(video.play()).catch(cause => {
            // Pausing, replacing the source, and unmounting can abort play.
            if (pendingPlay === token && cause?.name !== 'AbortError' && desired.current.playing) fail(cause);
          }).finally(() => { if (pendingPlay === token) pendingPlay = null; });
        } catch (cause) { pendingPlay = null; fail(cause); }
      }
    };
    const mediaError = () => { if (video.error) fail(video.error); };
    const bufferWaiting = () => { waiting = true; catchUp?.waiting(performance.now()); video.playbackRate = desired.current.rate; };
    const bufferReady = event => { waiting = false; catchUp?.ready(performance.now()); sync(event); };
    const events = ['loadedmetadata', 'loadeddata', 'durationchange', 'seeked', 'ended'];
    events.forEach(name => video.addEventListener(name, sync));
    video.addEventListener('error', mediaError);
    video.addEventListener('waiting', bufferWaiting);
    video.addEventListener('canplay', bufferReady);
    video.addEventListener('playing', bufferReady);
    document.addEventListener('visibilitychange', sync);
    synchronize.current = sync;
    sync();
    return () => {
      catchUp?.close();
      trace.close();
      alive = false;
      if (synchronize.current === sync) synchronize.current = null;
      events.forEach(name => video.removeEventListener(name, sync));
      video.removeEventListener('error', mediaError);
      video.removeEventListener('waiting', bufferWaiting);
      video.removeEventListener('canplay', bufferReady);
      video.removeEventListener('playing', bufferReady);
      document.removeEventListener('visibilitychange', sync);
      video.pause();
    };
  }, [clip?.url, attempt]);

  if (!clip) return <div className="re-placeholder">{t('noVideo')}</div>;
  return <div className="re-video">
    <div className="re-video-image">
      <video ref={ref} key={`${clip.url}:${attempt}`} src={clip.url} muted playsInline preload="auto" />
      <span>{clip.kind === 'deskshare' ? t('screen') : clip.user || t('camera')}</span>
    </div>
    {!error && <VideoBufferStatus videoRef={ref} clip={clip} time={time} playing={playing} rate={rate} attempt={attempt} />}
    {syncWarning && !error && <p className="re-render-warning" role="status">{t('videoSyncWarning')} <button onClick={() => { warningDismissed.current = true; setSyncWarning(false); }}>{t('videoSyncDismiss')}</button></p>}
    {error && <p className="re-render-warning" role="alert">{t('videoError', { file: clip.relative })} {error} <button onClick={() => setAttempt(value => value + 1)}>{t('videoRetry')}</button></p>}
  </div>;
}
