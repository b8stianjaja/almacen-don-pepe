import { readScannerSoundMode, type ScannerSoundMode } from './barcode';

export type ScannerTone =
  | 'scan_ok'
  | 'scan_increment'
  | 'scan_weighted'
  | 'scan_price_check'
  | 'scan_not_found'
  | 'checkout_ok';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  try {
    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtxCtor) {
      return null;
    }
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtxCtor();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch((error) => {
        console.warn('[scannerAudio] Could not resume AudioContext:', error);
      });
    }
    return sharedAudioCtx;
  } catch (error) {
    console.warn('[scannerAudio] AudioContext unavailable:', error);
    return null;
  }
}

function scheduleBeep(
  ctx: AudioContext,
  options: {
    freq: number;
    startOffsetSec: number;
    durationSec: number;
    peakGain: number;
    type?: OscillatorType;
  }
): void {
  const start = ctx.currentTime + options.startOffsetSec;
  const end = start + options.durationSec;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = options.type ?? 'sine';
  osc.frequency.setValueAtTime(options.freq, start);

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(options.peakGain, start + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, end);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(start);
  osc.stop(end + 0.01);
}

/**
 * Plays crisp offline feedback tones synthesized via Web Audio API.
 * Never throws or blocks scanning if audio is unavailable or muted.
 */
export function playScannerTone(
  tone: ScannerTone,
  overrideMode?: ScannerSoundMode
): void {
  const mode = overrideMode ?? readScannerSoundMode();
  if (mode === 'muted') {
    return;
  }

  const ctx = getAudioContext();
  if (!ctx) {
    return;
  }

  const peak = mode === 'soft' ? 0.06 : 0.14;

  try {
    switch (tone) {
      case 'scan_ok':
        scheduleBeep(ctx, {
          freq: 1046.5, // C6
          startOffsetSec: 0,
          durationSec: 0.065,
          peakGain: peak,
          type: 'sine',
        });
        break;
      case 'scan_increment':
        scheduleBeep(ctx, {
          freq: 1244.5, // D#6
          startOffsetSec: 0,
          durationSec: 0.055,
          peakGain: peak,
          type: 'sine',
        });
        break;
      case 'scan_weighted':
        scheduleBeep(ctx, {
          freq: 880,
          startOffsetSec: 0,
          durationSec: 0.06,
          peakGain: peak * 0.9,
          type: 'sine',
        });
        scheduleBeep(ctx, {
          freq: 1174.66,
          startOffsetSec: 0.065,
          durationSec: 0.08,
          peakGain: peak * 0.9,
          type: 'sine',
        });
        break;
      case 'scan_price_check':
        scheduleBeep(ctx, {
          freq: 932.33,
          startOffsetSec: 0,
          durationSec: 0.075,
          peakGain: peak * 0.9,
          type: 'triangle',
        });
        break;
      case 'scan_not_found':
        scheduleBeep(ctx, {
          freq: 280,
          startOffsetSec: 0,
          durationSec: 0.085,
          peakGain: peak * 1.1,
          type: 'triangle',
        });
        scheduleBeep(ctx, {
          freq: 210,
          startOffsetSec: 0.125,
          durationSec: 0.11,
          peakGain: peak * 1.1,
          type: 'triangle',
        });
        break;
      case 'checkout_ok':
        scheduleBeep(ctx, {
          freq: 523.25, // C5
          startOffsetSec: 0,
          durationSec: 0.055,
          peakGain: peak * 0.85,
          type: 'sine',
        });
        scheduleBeep(ctx, {
          freq: 659.25, // E5
          startOffsetSec: 0.055,
          durationSec: 0.055,
          peakGain: peak * 0.85,
          type: 'sine',
        });
        scheduleBeep(ctx, {
          freq: 783.99, // G5
          startOffsetSec: 0.11,
          durationSec: 0.09,
          peakGain: peak * 0.85,
          type: 'sine',
        });
        break;
    }
  } catch (error) {
    console.warn('[scannerAudio] Failed to schedule feedback tone:', error);
  }
}
