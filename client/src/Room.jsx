import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Mic, MicOff, Video, VideoOff, SkipForward, Square, Flag, Eye, EyeOff, Send,
  ChevronDown, ChevronUp, Loader2, User, AlertTriangle, WifiOff,
} from 'lucide-react';
import { socket } from './socket.js';
import { rtcConfig } from './rtc.js';
import Visualizer from './Visualizer.jsx';

const uid = () => Math.random().toString(36).slice(2);
const fmt = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function describeMediaError(err) {
  switch (err?.name) {
    case 'InsecureContext':
      return 'Voice and video need a secure connection. Open this site over HTTPS or on localhost.';
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Permission was blocked. Allow microphone and camera access in your browser’s address bar, then try again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No microphone or camera was found. Plug one in, then try again.';
    case 'NotReadableError':
    case 'AbortError':
      return 'Another app is using your microphone or camera. Close it, then try again.';
    default:
      return 'Your microphone or camera could not be started.';
  }
}

function Stream({ stream, muted = false, audioOnly = false, className = '' }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream || null;
  }, [stream]);
  return audioOnly ? (
    <audio ref={ref} autoPlay />
  ) : (
    <video ref={ref} autoPlay playsInline muted={muted} className={className} />
  );
}

function IconBtn({ label, onClick, active, disabled, children }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      disabled={disabled}
      className={`flex h-12 w-12 flex-none items-center justify-center rounded-full border transition-colors disabled:opacity-40 ${
        active ? 'border-danger bg-danger/15 text-danger' : 'border-line bg-panel text-snow hover:bg-raise'
      }`}
    >
      {children}
    </button>
  );
}

function StageMessage({ icon, title, children }) {
  return (
    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-ink/85 px-6 text-center">
      {icon}
      <p className="font-display text-2xl font-bold">{title}</p>
      {children}
    </div>
  );
}

export default function Room({ settings, onExit }) {
  const [mode, setMode] = useState(settings.mode);
  const [status, setStatus] = useState('preparing');
  const [mediaError, setMediaError] = useState(null);
  const [mediaReady, setMediaReady] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [messages, setMessages] = useState([]);
  const [typing, setTyping] = useState(false);
  const [draft, setDraft] = useState('');
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [peerCamOff, setPeerCamOff] = useState(false);
  const [blurred, setBlurred] = useState(true);
  const [localStream, setLocalStream] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [connIssue, setConnIssue] = useState(false);
  const [chatOpen, setChatOpen] = useState(true);
  const [unread, setUnread] = useState(0);
  const [reportOpen, setReportOpen] = useState(false);
  const [bannedMin, setBannedMin] = useState(0);

  const pcRef = useRef(null);
  const localRef = useRef(null);
  const matchRef = useRef(null);
  const pendingIce = useRef([]);
  const modeRef = useRef(mode);
  const camOffRef = useRef(false);
  const joinedRef = useRef(false);
  const droppedRef = useRef(false);
  const chatOpenRef = useRef(true);
  const typingTimer = useRef(null);
  const typingSent = useRef(false);
  const listRef = useRef(null);

  modeRef.current = mode;
  chatOpenRef.current = chatOpen;

  const addMsg = useCallback((from, text, ts = Date.now()) => {
    setMessages((m) => [...m, { id: uid(), from, text, ts }]);
  }, []);

  /** Tear down the RTCPeerConnection and any remote media. */
  const closePeer = useCallback(() => {
    const pc = pcRef.current;
    if (pc) {
      pc.ontrack = null;
      pc.onicecandidate = null;
      pc.onconnectionstatechange = null;
      try { pc.getSenders().forEach((s) => s.track && s.replaceTrack(null).catch(() => {})); } catch { /* ignore */ }
      try { pc.close(); } catch { /* ignore */ }
      pcRef.current = null;
    }
    pendingIce.current = [];
    setRemoteStream(null);
    setPeerCamOff(false);
    setConnIssue(false);
  }, []);

  /* ---- 1. Get microphone / camera for the chosen mode ---- */
  useEffect(() => {
    let cancelled = false;
    let stream = null;
    setMediaReady(false);
    setMediaError(null);
    setStatus('preparing');

    (async () => {
      if (mode !== 'text') {
        try {
          if (!navigator.mediaDevices?.getUserMedia) throw { name: 'InsecureContext' };
          stream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true },
            video: mode === 'video' ? { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } } : false,
          });
          if (cancelled) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          localRef.current = stream;
          setLocalStream(stream);
          setMuted(false);
          setCamOff(false);
          camOffRef.current = false;
        } catch (err) {
          if (!cancelled) setMediaError(describeMediaError(err));
          return;
        }
      }
      if (!cancelled) setMediaReady(true);
    })();

    return () => {
      cancelled = true;
      if (stream) stream.getTracks().forEach((t) => t.stop());
      localRef.current = null;
      setLocalStream(null);
      setMediaReady(false);
      socket.emit('stop');
      closePeer();
      matchRef.current = null;
    };
  }, [mode, attempt, closePeer]);

  /* ---- 2. Join the matchmaking queue once media is ready ---- */
  useEffect(() => {
    if (!mediaReady) return;
    setMessages([]);
    setStatus('searching');
    joinedRef.current = true;
    socket.emit('join', { interests: settings.interests, mode });
  }, [mediaReady, mode, settings.interests]);

  /* ---- 3. Socket events ---- */
  useEffect(() => {
    const onMatched = async ({ matchId, role, shared }) => {
      closePeer();
      matchRef.current = matchId;
      setMessages([
        {
          id: uid(),
          from: 'system',
          ts: Date.now(),
          text: shared?.length ? `You both like ${shared.join(', ')}. Say hi!` : 'You’re connected. Say hi!',
        },
      ]);
      setTyping(false);
      setBlurred(true);
      setStatus('connected');
      if (modeRef.current === 'text') return;

      try {
        const pc = new RTCPeerConnection(rtcConfig);
        pcRef.current = pc;
        const local = localRef.current;
        if (local) local.getTracks().forEach((t) => pc.addTrack(t, local));
        pc.ontrack = (e) => setRemoteStream(e.streams[0]);
        pc.onicecandidate = (e) => {
          if (e.candidate) socket.emit('signal', { candidate: e.candidate });
        };
        pc.onconnectionstatechange = () => {
          if (pc !== pcRef.current) return;
          if (pc.connectionState === 'failed') setConnIssue(true);
          if (pc.connectionState === 'connected') setConnIssue(false);
        };
        if (camOffRef.current) socket.emit('state', { camOff: true });
        if (role === 'caller') {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          socket.emit('signal', { sdp: pc.localDescription });
        }
      } catch (err) {
        console.warn('WebRTC setup failed', err);
        setConnIssue(true);
      }
    };

    const onSignal = async ({ matchId, data }) => {
      const pc = pcRef.current;
      if (matchId !== matchRef.current || !pc) return;
      try {
        if (data.sdp) {
          await pc.setRemoteDescription(data.sdp);
          if (data.sdp.type === 'offer') {
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            socket.emit('signal', { sdp: pc.localDescription });
          }
          const queued = pendingIce.current;
          pendingIce.current = [];
          for (const c of queued) await pc.addIceCandidate(c);
        } else if (data.candidate) {
          if (pc.remoteDescription) await pc.addIceCandidate(data.candidate);
          else pendingIce.current.push(data.candidate);
        }
      } catch (err) {
        console.warn('Signal handling failed', err);
      }
    };

    const onMessage = ({ matchId, text, ts }) => {
      if (matchId !== matchRef.current) return;
      addMsg('them', text, ts);
      setTyping(false);
      if (!chatOpenRef.current) setUnread((n) => n + 1);
    };
    const onTyping = ({ matchId, isTyping }) => {
      if (matchId === matchRef.current) setTyping(isTyping);
    };
    const onState = ({ matchId, camOff: off }) => {
      if (matchId === matchRef.current) setPeerCamOff(off);
    };
    const onLeft = () => {
      closePeer();
      matchRef.current = null;
      setTyping(false);
      setStatus('left');
      addMsg('system', 'Stranger disconnected.');
    };
    const onBanned = ({ minutes }) => {
      closePeer();
      matchRef.current = null;
      setBannedMin(minutes);
      setStatus('banned');
    };
    const onDisconnect = () => {
      droppedRef.current = true;
      closePeer();
      matchRef.current = null;
      setStatus('offline');
    };
    const onConnect = () => {
      if (droppedRef.current && joinedRef.current) {
        droppedRef.current = false;
        setMessages([]);
        setStatus('searching');
        socket.emit('join', { interests: settings.interests, mode: modeRef.current });
      } else {
        setStatus((s) => (s === 'offline' ? 'searching' : s));
      }
    };
    const onConnectError = () => setStatus((s) => (s === 'banned' ? s : 'offline'));

    socket.on('matched', onMatched);
    socket.on('signal', onSignal);
    socket.on('message', onMessage);
    socket.on('typing', onTyping);
    socket.on('state', onState);
    socket.on('partner-left', onLeft);
    socket.on('banned', onBanned);
    socket.on('disconnect', onDisconnect);
    socket.on('connect', onConnect);
    socket.on('connect_error', onConnectError);
    socket.connect();

    // Mobile browsers fire pagehide when a tab closes: release camera/mic and leave cleanly.
    const onPageHide = () => {
      localRef.current?.getTracks().forEach((t) => t.stop());
      socket.disconnect();
    };
    window.addEventListener('pagehide', onPageHide);

    return () => {
      window.removeEventListener('pagehide', onPageHide);
      socket.off('matched', onMatched);
      socket.off('signal', onSignal);
      socket.off('message', onMessage);
      socket.off('typing', onTyping);
      socket.off('state', onState);
      socket.off('partner-left', onLeft);
      socket.off('banned', onBanned);
      socket.off('disconnect', onDisconnect);
      socket.off('connect', onConnect);
      socket.off('connect_error', onConnectError);
      clearTimeout(typingTimer.current);
      joinedRef.current = false;
      closePeer();
      socket.disconnect();
    };
  }, [addMsg, closePeer, settings.interests]);

  /* ---- Chat auto-scroll & unread reset ---- */
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, typing, chatOpen]);
  useEffect(() => {
    if (chatOpen) setUnread(0);
  }, [chatOpen]);

  /* ---- Actions ---- */
  const next = () => {
    closePeer();
    matchRef.current = null;
    setMessages([]);
    setTyping(false);
    setStatus('searching');
    socket.emit('next');
  };

  const stopTyping = () => {
    clearTimeout(typingTimer.current);
    if (typingSent.current) {
      typingSent.current = false;
      socket.emit('typing', false);
    }
  };

  const onDraft = (e) => {
    setDraft(e.target.value);
    if (status !== 'connected') return;
    if (!typingSent.current) {
      typingSent.current = true;
      socket.emit('typing', true);
    }
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(stopTyping, 1500);
  };

  const send = (e) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || status !== 'connected') return;
    socket.emit('message', { text });
    addMsg('me', text);
    setDraft('');
    stopTyping();
  };

  const toggleMic = () => {
    const t = localRef.current?.getAudioTracks()[0];
    if (!t) return;
    t.enabled = !t.enabled;
    setMuted(!t.enabled);
  };

  const toggleCam = () => {
    const t = localRef.current?.getVideoTracks()[0];
    if (!t) return;
    t.enabled = !t.enabled;
    camOffRef.current = !t.enabled;
    setCamOff(!t.enabled);
    socket.emit('state', { camOff: !t.enabled });
  };

  const report = () => {
    setReportOpen(false);
    socket.emit('report');
    closePeer();
    matchRef.current = null;
    setTyping(false);
    setMessages([{ id: uid(), from: 'system', ts: Date.now(), text: 'Thanks for the report. This chat has ended.' }]);
    setStatus('reported');
  };

  /* ---- Derived UI ---- */
  const connected = status === 'connected';
  const labels = {
    preparing: mediaError ? 'Can’t access your devices' : 'Getting ready…',
    searching: 'Looking for a stranger…',
    connected: connIssue ? 'Connected, but the call is unstable' : 'Connected to a stranger',
    left: 'Stranger disconnected',
    reported: 'Report sent. Chat ended.',
    offline: 'Connection lost. Reconnecting…',
    banned: 'Paused after reports',
  };
  const dot = connected && !connIssue ? 'bg-ok' : status === 'searching' || status === 'preparing' ? 'bg-lamp animate-pulse motion-reduce:animate-none' : 'bg-danger';
  const showVideo = mode === 'video' && connected && remoteStream && !peerCamOff;

  const chatPanel = (
    <aside
      className={`flex flex-col border-line bg-panel ${
        mode === 'text'
          ? 'mx-auto min-h-0 w-full max-w-3xl flex-1 border-x'
          : `border-t lg:h-auto lg:w-[380px] lg:flex-none lg:border-l lg:border-t-0 ${chatOpen ? 'h-[42%]' : 'h-12'}`
      }`}
    >
      {mode !== 'text' && (
        <button
          type="button"
          onClick={() => setChatOpen((o) => !o)}
          aria-expanded={chatOpen}
          className="flex h-12 flex-none items-center justify-between px-4 text-left font-medium lg:pointer-events-none"
        >
          <span className="flex items-center gap-2">
            Chat
            {unread > 0 && <span className="rounded-full bg-lamp px-2 text-xs font-bold text-ink">{unread}</span>}
          </span>
          <span className="lg:hidden">{chatOpen ? <ChevronDown size={18} /> : <ChevronUp size={18} />}</span>
        </button>
      )}
      <div ref={listRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3" aria-live="polite">
        {messages.map((m) =>
          m.from === 'system' ? (
            <p key={m.id} className="py-1 text-center text-sm text-mute">{m.text}</p>
          ) : (
            <div key={m.id} className={`flex flex-col ${m.from === 'me' ? 'items-end' : 'items-start'}`}>
              <div
                className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 ${
                  m.from === 'me' ? 'rounded-br-md bg-lamp text-ink' : 'rounded-bl-md bg-raise'
                }`}
              >
                {m.text}
              </div>
              <span className="mt-1 text-xs text-mute">{m.from === 'me' ? 'You' : 'Stranger'} · {fmt(m.ts)}</span>
            </div>
          )
        )}
      </div>
      <p className="h-6 flex-none px-4 text-sm italic text-mute" aria-live="polite">
        {typing && connected ? 'Stranger is typing...' : ''}
      </p>
      <form onSubmit={send} className="flex flex-none gap-2 border-t border-line p-3">
        <input
          value={draft}
          onChange={onDraft}
          disabled={!connected}
          maxLength={1000}
          aria-label="Message"
          placeholder={connected ? 'Type a message' : 'Waiting for a stranger…'}
          className="min-w-0 flex-1 rounded-xl border border-line bg-ink px-3.5 py-2.5 text-snow placeholder:text-mute/60 disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={!connected || !draft.trim()}
          aria-label="Send message"
          className="flex h-11 w-11 flex-none items-center justify-center rounded-xl bg-lamp text-ink disabled:opacity-40"
        >
          <Send size={18} />
        </button>
      </form>
    </aside>
  );

  return (
    <div className="flex h-[100dvh] flex-col">
      <header className="flex flex-none items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="font-display text-xl font-bold tracking-tight text-lamp">hallway</span>
          <span className="flex min-w-0 items-center gap-2 text-sm" role="status" aria-live="polite">
            <span className={`h-2.5 w-2.5 flex-none rounded-full ${dot}`} />
            <span className="truncate">{labels[status]}</span>
          </span>
        </div>
        <button
          type="button"
          onClick={() => setReportOpen(true)}
          disabled={!connected}
          className="flex flex-none items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm text-mute transition-colors hover:text-danger disabled:opacity-40"
        >
          <Flag size={16} aria-hidden="true" /> Report
        </button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {mode !== 'text' && (
          <section className="relative min-h-0 flex-1 overflow-hidden bg-black/50">
            {mode === 'video' && (
              <Stream
                stream={remoteStream}
                className={`absolute inset-0 h-full w-full object-cover transition-[filter] duration-300 ${
                  blurred ? 'scale-110 blur-2xl' : ''
                } ${showVideo ? '' : 'opacity-0'}`}
              />
            )}
            {mode === 'voice' && (
              <>
                <Stream stream={remoteStream} audioOnly />
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-4">
                  <div className="relative flex h-64 w-64 items-center justify-center sm:h-80 sm:w-80">
                    <Visualizer stream={connected ? remoteStream : null} className="absolute inset-0 h-full w-full" />
                    <div className="flex h-24 w-24 items-center justify-center rounded-full bg-raise sm:h-28 sm:w-28">
                      <User size={44} className="text-mute" aria-hidden="true" />
                    </div>
                  </div>
                  {connected && <p className="text-mute">Voice call with a stranger</p>}
                </div>
              </>
            )}

            {mode === 'video' && connected && peerCamOff && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-mute">
                <VideoOff size={36} aria-hidden="true" />
                <p>Stranger turned their camera off</p>
              </div>
            )}

            {showVideo && blurred && (
              <button
                type="button"
                onClick={() => setBlurred(false)}
                className="absolute inset-0 z-[5] flex items-center justify-center"
              >
                <span className="flex items-center gap-2 rounded-full bg-ink/80 px-5 py-3 font-medium">
                  <Eye size={18} aria-hidden="true" /> Click to reveal video
                </span>
              </button>
            )}

            {mode === 'video' && connected && !remoteStream && !mediaError && (
              <div className="absolute inset-0 flex items-center justify-center gap-2 text-mute">
                <Loader2 size={18} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> Connecting video…
              </div>
            )}

            {mode === 'video' && localStream && (
              <div className="absolute bottom-3 right-3 z-20 aspect-[4/3] w-28 overflow-hidden rounded-xl border border-line bg-raise shadow-lg sm:w-40">
                <Stream stream={localStream} muted className="h-full w-full -scale-x-100 object-cover" />
                {camOff && (
                  <div className="absolute inset-0 flex items-center justify-center bg-raise">
                    <VideoOff size={22} className="text-mute" aria-hidden="true" />
                  </div>
                )}
              </div>
            )}

            {mediaError ? (
              <StageMessage icon={<AlertTriangle size={32} className="text-lamp" aria-hidden="true" />} title="Can’t start your devices">
                <p className="max-w-sm text-mute">{mediaError}</p>
                <div className="mt-2 flex flex-wrap justify-center gap-2">
                  <button onClick={() => setAttempt((a) => a + 1)} className="rounded-lg bg-lamp px-4 py-2.5 font-medium text-ink">Try again</button>
                  <button onClick={() => setMode('text')} className="rounded-lg border border-line px-4 py-2.5 font-medium">Switch to text only</button>
                  <button onClick={onExit} className="rounded-lg border border-line px-4 py-2.5 font-medium">Back</button>
                </div>
              </StageMessage>
            ) : status === 'preparing' || status === 'searching' ? (
              <StageMessage icon={<Loader2 size={32} className="animate-spin text-lamp motion-reduce:animate-none" aria-hidden="true" />} title={status === 'preparing' ? 'Getting ready…' : 'Looking for a stranger…'}>
                <p className="max-w-sm text-mute">
                  {settings.interests.length ? `Matching on: ${settings.interests.join(', ')}. We’ll widen the search if no one shows up.` : 'Matching you with anyone.'}
                </p>
              </StageMessage>
            ) : status === 'left' ? (
              <StageMessage icon={<User size={32} className="text-mute" aria-hidden="true" />} title="Stranger disconnected">
                <p className="text-mute">Press Next to meet someone new.</p>
              </StageMessage>
            ) : status === 'reported' ? (
              <StageMessage icon={<Flag size={32} className="text-mute" aria-hidden="true" />} title="Report sent">
                <p className="text-mute">The chat has ended. Press Next to meet someone new.</p>
              </StageMessage>
            ) : status === 'offline' ? (
              <StageMessage icon={<WifiOff size={32} className="text-danger" aria-hidden="true" />} title="Connection lost">
                <p className="text-mute">Trying to reconnect to the server…</p>
              </StageMessage>
            ) : status === 'banned' ? (
              <StageMessage icon={<Flag size={32} className="text-danger" aria-hidden="true" />} title="You’re paused">
                <p className="max-w-sm text-mute">Several people reported you. Try again in about {bannedMin} minutes.</p>
              </StageMessage>
            ) : connIssue ? (
              <div className="absolute inset-x-0 top-3 z-20 mx-auto w-fit rounded-full bg-ink/90 px-4 py-2 text-sm">
                The call couldn’t connect. Press Next to try someone else.
              </div>
            ) : null}
          </section>
        )}

        {mode === 'text' && status === 'banned' && (
          <p className="m-4 rounded-lg border border-line bg-panel p-3 text-sm text-mute">
            Several people reported you. Try again in about {bannedMin} minutes.
          </p>
        )}
        {chatPanel}
      </div>

      <footer className="flex flex-none items-center justify-center gap-2.5 border-t border-line bg-ink px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:gap-3">
        {mode !== 'text' && (
          <IconBtn label={muted ? 'Unmute microphone' : 'Mute microphone'} active={muted} onClick={toggleMic} disabled={!localStream}>
            {muted ? <MicOff size={20} /> : <Mic size={20} />}
          </IconBtn>
        )}
        {mode === 'video' && (
          <>
            <IconBtn label={camOff ? 'Turn camera on' : 'Turn camera off'} active={camOff} onClick={toggleCam} disabled={!localStream}>
              {camOff ? <VideoOff size={20} /> : <Video size={20} />}
            </IconBtn>
            <IconBtn label={blurred ? 'Reveal stranger’s video' : 'Blur stranger’s video'} active={false} onClick={() => setBlurred((b) => !b)} disabled={!connected}>
              {blurred ? <EyeOff size={20} /> : <Eye size={20} />}
            </IconBtn>
          </>
        )}
        <button
          type="button"
          onClick={next}
          disabled={status === 'preparing' || status === 'banned' || status === 'offline'}
          className="flex h-12 items-center gap-2 rounded-full bg-lamp px-6 font-display text-lg font-bold text-ink disabled:opacity-40"
        >
          <SkipForward size={20} aria-hidden="true" /> Next
        </button>
        <button
          type="button"
          onClick={onExit}
          className="flex h-12 items-center gap-2 rounded-full border border-line px-5 font-medium hover:bg-panel"
        >
          <Square size={16} aria-hidden="true" /> Stop
        </button>
      </footer>

      {reportOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-labelledby="report-title">
          <div className="w-full max-w-sm rounded-2xl border border-line bg-panel p-6">
            <h2 id="report-title" className="font-display text-xl font-bold">Report this stranger?</h2>
            <p className="mt-2 text-mute">The chat ends right away and your report is flagged for review. Nothing is recorded.</p>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setReportOpen(false)} className="rounded-lg border border-line px-4 py-2.5 font-medium">Cancel</button>
              <button onClick={report} className="rounded-lg bg-danger px-4 py-2.5 font-medium text-ink">Report and end chat</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
