import { useEffect, useRef, useState } from 'react';
import { createNuanceConversation, MediaAccessError } from '@nuancelabs/js-sdk';
import './live-conversation.css';

async function token() {
  const response = await fetch('/studio/api/nuance-token', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Could not start a conversation.');
  return data.token;
}

export function LiveConversation() {
  const call = useRef(null), video = useRef(null), audio = useRef(null);
  const [state, setState] = useState('idle');
  const [error, setError] = useState('');
  const [transcript, setTranscript] = useState('');
  const [ready, setReady] = useState(false);
  const [stopping, setStopping] = useState(false);
  const live = ['connecting', 'queued', 'connected'].includes(state);

  useEffect(() => () => {
    const active = call.current;
    call.current = null;
    if (active) void active.disconnect().catch(() => {});
  }, []);

  async function start() {
    if (call.current) return;
    setError(''); setTranscript(''); setReady(false); setState('connecting');
    const active = createNuanceConversation({ token, mediaDevices: { cameraEnabled: false }, maxSessionSeconds: 300 });
    call.current = active;
    active.onChange(event => {
      if (call.current !== active) return;
      if (event.type === 'state-changed') setState(event.state);
      if (event.type === 'tracks-changed') {
        if (video.current) active.avatar.videoTrack?.attach(video.current);
        if (audio.current) active.avatar.audioTrack?.attach(audio.current);
      }
      if (event.type === 'avatar-presented') {
        setReady(true);
        void active.sendInterfaceEvent({ type: 'response.create', response: { instructions: 'Briefly introduce yourself as an AI conversation partner in SOLVED Studio and ask what the user wants to discuss.' } }).catch(() => {});
      }
      if (event.type === 'session-ended') {
        call.current = null; setState('disconnected'); setReady(false);
        void active.disconnect().catch(() => {});
      }
    });
    active.onInterfaceEvent(event => {
      if (call.current !== active) return;
      if (event.type === 'session.output_transcript.delta') setTranscript(t => (t + String(event.delta)).slice(-20000));
      if (event.type === 'session.output_transcript.done') setTranscript(t => t + '\n\n');
    });
    try { await active.connect(); }
    catch (e) {
      // A failed connect can emit session-ended before it rejects.
      if (call.current && call.current !== active) return;
      setError(e instanceof MediaAccessError ? 'Allow microphone access in your browser to talk, then try again.' : e.message || 'Could not connect to Nuance.');
      setState('failed'); setReady(false);
      if (call.current === active) call.current = null;
      await active.disconnect().catch(() => {});
    }
  }

  async function end() {
    const active = call.current;
    if (!active) return;
    setStopping(true);
    try { await active.disconnect(); call.current = null; setState('disconnected'); setReady(false); }
    catch { setError('Could not hang up. Please try again.'); }
    finally { setStopping(false); }
  }

  const status = stopping ? 'Ending conversation…' : state === 'queued' ? 'Waiting for Nuance…' : live ? ready ? 'Connected' : 'Getting your conversation ready…' : state === 'disconnected' ? 'Conversation ended' : 'Ready when you are';
  return <section className="live-page">
    <header><p className="live-eyebrow">NUANCE · LIVE AI</p><h1>Live conversation</h1><p>Talk through an idea, rehearse a pitch, or explore a creative direction.</p></header>
    <div className="live-stage">
      <video ref={video} autoPlay playsInline muted aria-label="AI conversation partner" />
      <audio ref={audio} autoPlay />
      {!ready && <div className="live-placeholder"><span className="live-symbol">◉</span><p>{status}</p></div>}
    </div>
    <div className="live-controls">
      {live ? <button className="live-action" onClick={end} disabled={stopping}>Hang up</button> : <button className="live-action" onClick={start}>Start conversation</button>}
      <span role="status">{status}</span>
    </div>
    {error && <p className="live-error" role="alert">{error}</p>}
    <p className="live-note">You’re speaking with AI. Starting shares your microphone audio with Nuance. Your camera stays off. Calls end after five minutes and use your Nuance credits.</p>
    {transcript && <details className="live-transcript" open><summary>Conversation transcript</summary><p>{transcript}</p></details>}
  </section>;
}
