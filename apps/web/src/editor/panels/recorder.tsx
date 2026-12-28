import { Button } from '@openheygen/ui-theme';
import { Square, Video } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { pickRecordingType } from '@openheygen/studio-core';
import { useApp } from '../../services.tsx';
import { pictureBox, useEditor, usePanelHead } from '../context.tsx';

export default function RecorderPanel() {
  usePanelHead('Screen recorder');
  const { store, toast } = useApp();
  const { state, scene, project } = useEditor();
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);

  const stopTracks = useCallback(() => {
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
  }, []);
  useEffect(() => {
  return () => {
    const active = recorder.current;

    if (active && active.state !== 'inactive') {
      active.ondataavailable = null;
      active.onstop = null;
      active.onerror = null;

      active.stop();
    }

    stopTracks();
  };
}, [stopTracks]);

  const save = async (blob: Blob) => {
    setBusy(true);
    try {
      if (!blob.size) { setError('The recording was empty. Try again.'); return; }
      const asset = await store.addAsset({ kind: 'video', name: 'Screen recording', blob });
      state.addElements(scene.id, [{
        id: crypto.randomUUID(), type: 'video', name: 'Screen recording',
        assetId: asset.id, from: 0, to: 1, ...pictureBox(project, asset, 0.72),
      }]);
      toast('Recording added to the scene.');
    } catch {
      setError('The recording could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    setError(null);
    setNotice(null);
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setError('This browser cannot capture the screen. Use a current version of Chrome, Edge or Firefox.');
      return;
    }
    const type = pickRecordingType((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t));
    if (!type) { setError('This browser cannot record video. Use a current version of Chrome, Edge or Firefox.'); return; }
    try {
      const captured = await navigator.mediaDevices.getDisplayMedia({video: true,audio: true,});
      stream.current = captured;

    if (captured.getAudioTracks().length === 0) {
    setNotice(
    'Your browser did not provide a tab or system audio track. This recording will be video-only.',
  );
}

      chunks.current = [];
      const active = new MediaRecorder(captured, { mimeType: type });
      recorder.current = active;
      active.ondataavailable = (e) => { if (e.data.size) chunks.current.push(e.data); };
      active.onstop = () => {
  stopTracks();
  setRecording(false);
  recorder.current = null;

  const mimeType = active.mimeType || type;

  const blob = new Blob(chunks.current, {
    type: mimeType,
  });

  void save(blob);
};
      captured.getVideoTracks()[0]?.addEventListener('ended', () => { if (active.state !== 'inactive') active.stop(); });
      active.start(1000);
      setRecording(true);
    } catch (e) {
      stopTracks();
      setError(e instanceof Error && e.name === 'NotAllowedError' ? 'Screen capture was cancelled.' : 'The screen could not be captured. Try again.');
    }
  };

  return (
    <div className="panel">
      <p>Records your screen, a window or a tab, and adds it as a video layer in this scene.</p>
      {recording ? (
        <Button onClick={() => recorder.current?.stop()}><Square size={16} /> Stop recording</Button>
      ) : (
        <Button disabled={busy} onClick={() => void start()}><Video size={16} /> Record screen</Button>
      )}
      {error ? <p role="alert">{error}</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
    </div>
  );
}