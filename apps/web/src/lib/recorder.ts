import type { VoiceOut } from '@twiggy/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';
import { messageOf, request } from './api';

/** `asking` is the browser's own question about the microphone. */
export type Listening = 'idle' | 'asking' | 'listening' | 'writing';

const LONGEST_SECONDS = 30;
/** Chrome, Edge and Firefox record WebM, and Safari records MP4. */
const FORMATS = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
const BITS_PER_SECOND = 32_000; // plenty for speech, and quick to upload

export const canRecord = (): boolean =>
  typeof MediaRecorder !== 'undefined' && navigator.mediaDevices?.getUserMedia !== undefined;

interface Recording {
  recorder: MediaRecorder;
  /** Ends everything without sending what was recorded. */
  discard: () => void;
}

/** Records one message and has the server write it down. The text goes to `onText`, never to Genie. */
export function useRecorder(onText: (text: string) => void) {
  const [state, setState] = useState<Listening>('idle');
  const [seconds, setSeconds] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  /** The part that shows how loud it is. Set directly, because it changes on every frame. */
  const meter = useRef<HTMLButtonElement>(null);
  const current = useRef<Recording | null>(null);
  const attempt = useRef(0);

  const cancel = useCallback(() => {
    attempt.current += 1; // whatever is still on its way no longer counts
    current.current?.discard();
    current.current = null;
    setState('idle');
  }, []);
  useEffect(() => cancel, [cancel]);

  const start = async () => {
    const mine = (attempt.current += 1);
    const isCurrent = () => attempt.current === mine;
    setNote(null);
    setSeconds(0);
    setState('asking');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        // Speech recognition hears better without the browser's own cleaning up, which is made for
        // calls: with it, "moongfali" came back as "mumpali".
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true },
      });
    } catch (error) {
      if (!isCurrent()) return;
      setNote(whyNot(error));
      setState('idle');
      return;
    }
    const release = () => stream.getTracks().forEach((track) => track.stop());
    if (!isCurrent()) return release();

    const mimeType = FORMATS.find((format) => MediaRecorder.isTypeSupported(format));
    const recorder = new MediaRecorder(stream, {
      audioBitsPerSecond: BITS_PER_SECOND,
      ...(mimeType && { mimeType }),
    });
    const parts: Blob[] = [];
    const quiet = showLevel(stream, meter.current);
    const started = Date.now();
    const clock = setInterval(() => {
      const passed = Math.floor((Date.now() - started) / 1000);
      setSeconds(passed);
      if (passed >= LONGEST_SECONDS && recorder.state === 'recording') recorder.stop();
    }, 250);
    const end = () => {
      clearInterval(clock);
      quiet();
      release(); // the browser's recording light goes out
    };
    recorder.ondataavailable = ({ data }) => parts.push(data);
    recorder.onstop = async () => {
      end();
      if (!isCurrent()) return;
      current.current = null;
      setState('writing');
      const recording = new Blob(parts, { type: recorder.mimeType });
      try {
        const res = await request('POST', '/voice/transcribe', recording);
        const { text, note } = (await res.json()) as VoiceOut;
        if (!isCurrent()) return;
        setNote(text ? 'Check the words, then send.' : note);
        if (text) onText(text);
      } catch (error) {
        if (isCurrent()) setNote(messageOf(error));
      }
      if (isCurrent()) setState('idle');
    };
    current.current = {
      recorder,
      discard: () => {
        if (recorder.state === 'inactive') end();
        else recorder.stop();
      },
    };
    recorder.start();
    setState('listening');
  };

  const stop = () => {
    if (current.current?.recorder.state === 'recording') current.current.recorder.stop();
  };
  return { state, seconds, note, meter, start, stop, cancel, clearNote: () => setNote(null) };
}

function whyNot(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError')
    return 'The microphone is blocked. Allow it for this site in your browser, or type instead.';
  if (name === 'NotFoundError') return 'No microphone was found. You can type instead.';
  return "The microphone didn't start. Another app may be using it. You can type instead.";
}

/** Keeps `--level` (0 to 1) on an element in step with how loud the microphone is. */
function showLevel(stream: MediaStream, element: HTMLElement | null): () => void {
  const audio = new AudioContext();
  const analyser = audio.createAnalyser();
  analyser.fftSize = 512;
  audio.createMediaStreamSource(stream).connect(analyser);
  const samples = new Uint8Array(analyser.fftSize);
  let frame = 0;
  let level = 0;
  const draw = () => {
    analyser.getByteTimeDomainData(samples);
    const loudest = samples.reduce((max, s) => Math.max(max, Math.abs(s - 128)), 0) / 128;
    level = Math.max(Math.min(1, loudest * 2), level * 0.85); // up at once, down slowly
    element?.style.setProperty('--level', level.toFixed(2));
    frame = requestAnimationFrame(draw);
  };
  draw();
  return () => {
    cancelAnimationFrame(frame);
    element?.style.removeProperty('--level');
    void audio.close();
  };
}
