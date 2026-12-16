import { useEffect, useState } from 'react';
import { MessageSquare, Mic, Video, ShieldCheck } from 'lucide-react';
import { SERVER_URL } from './socket.js';

const MODES = [
  { id: 'text', label: 'Text', desc: 'Chat only', Icon: MessageSquare },
  { id: 'voice', label: 'Voice', desc: 'Talk, no camera', Icon: Mic },
  { id: 'video', label: 'Video', desc: 'Camera and voice', Icon: Video },
];

const parseTags = (value) =>
  [...new Set(value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean))]
    .map((t) => t.slice(0, 24))
    .slice(0, 5);

const load = () => {
  try {
    return JSON.parse(localStorage.getItem('hallway:prefs') || '{}');
  } catch {
    return {};
  }
};

export default function Lobby({ onStart }) {
  const saved = load();
  const [interests, setInterests] = useState(saved.interests || '');
  const [mode, setMode] = useState(saved.mode || 'video');
  const [agreed, setAgreed] = useState(false);
  const [online, setOnline] = useState(null);

  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`${SERVER_URL}/health`, { signal: ctrl.signal })
      .then((r) => r.json())
      .then((d) => setOnline(d.online))
      .catch(() => {});
    return () => ctrl.abort();
  }, []);

  const tags = parseTags(interests);

  const start = (e) => {
    e.preventDefault();
    if (!agreed) return;
    try {
      localStorage.setItem('hallway:prefs', JSON.stringify({ interests, mode }));
    } catch {
      /* storage unavailable – ignore */
    }
    onStart({ mode, interests: tags });
  };

  return (
    <main className="min-h-full px-5 py-8 sm:px-10 lg:px-16">
      <div className="mx-auto flex max-w-6xl flex-col gap-10 lg:min-h-[calc(100dvh-4rem)] lg:flex-row lg:items-center lg:gap-20">
        <section className="flex-1">
          <p className="font-display text-2xl font-bold tracking-tight text-lamp">hallway</p>
          <h1 className="mt-6 max-w-xl font-display text-5xl font-extrabold leading-[1.02] tracking-tight sm:text-6xl lg:text-7xl">
            Talk to someone you’ll never meet again.
          </h1>
          <p className="mt-6 max-w-md text-lg leading-relaxed text-mute">
            Anonymous text, voice and video chat. No accounts, no history, no profile. Skip anyone
            at any time.
          </p>
          <p className="mt-8 flex items-center gap-2 text-sm text-mute">
            <span className="h-2 w-2 rounded-full bg-ok" />
            {online === null ? 'Checking who’s around…' : `${online} ${online === 1 ? 'person' : 'people'} chatting now`}
          </p>
        </section>

        <form
          onSubmit={start}
          className="w-full rounded-2xl border border-line bg-panel p-6 sm:p-8 lg:w-[440px] lg:flex-none"
        >
          <label htmlFor="interests" className="block font-medium">
            Interests
          </label>
          <p id="interests-help" className="mt-1 text-sm text-mute">
            Separate with commas. Leave empty to match with anyone.
          </p>
          <input
            id="interests"
            value={interests}
            onChange={(e) => setInterests(e.target.value)}
            aria-describedby="interests-help"
            placeholder="music, gaming, coding"
            maxLength={120}
            className="mt-3 w-full rounded-lg border border-line bg-ink px-3.5 py-3 text-snow placeholder:text-mute/60"
          />
          {tags.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-2">
              {tags.map((t) => (
                <li key={t} className="rounded-full bg-raise px-3 py-1 text-sm">
                  {t}
                </li>
              ))}
            </ul>
          )}

          <fieldset className="mt-7">
            <legend className="font-medium">How do you want to talk?</legend>
            <div className="mt-3 grid grid-cols-3 gap-2.5">
              {MODES.map(({ id, label, desc, Icon }) => (
                <label key={id} className="cursor-pointer">
                  <input
                    type="radio"
                    name="mode"
                    value={id}
                    checked={mode === id}
                    onChange={() => setMode(id)}
                    className="peer sr-only"
                  />
                  <div className="flex h-full flex-col items-start gap-1 rounded-xl border border-line bg-ink p-3 transition-colors peer-checked:border-lamp peer-checked:bg-raise peer-focus-visible:ring-2 peer-focus-visible:ring-lamp">
                    <Icon size={20} className={mode === id ? 'text-lamp' : 'text-mute'} aria-hidden="true" />
                    <span className="mt-1 font-medium">{label}</span>
                    <span className="text-xs leading-snug text-mute">{desc}</span>
                  </div>
                </label>
              ))}
            </div>
          </fieldset>

          <label className="mt-7 flex cursor-pointer items-start gap-3 text-sm leading-relaxed">
            <input
              type="checkbox"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
              className="mt-1 h-4 w-4 flex-none accent-lamp"
            />
            <span>I’m 18 or older and I agree to the community guidelines.</span>
          </label>

          <details className="mt-3 text-sm text-mute">
            <summary className="flex cursor-pointer items-center gap-2 select-none">
              <ShieldCheck size={16} aria-hidden="true" /> Community guidelines
            </summary>
            <ul className="mt-2 list-disc space-y-1 pl-9">
              <li>Be kind. No harassment, hate or threats.</li>
              <li>No sexual content involving minors, ever.</li>
              <li>Don’t share personal details like your name, address or phone number.</li>
              <li>Don’t record or screenshot other people.</li>
              <li>Report anyone who breaks these rules.</li>
            </ul>
            <p className="mt-2 pl-9">
              Calls are peer to peer, so the person you’re talking to can technically see your IP
              address. Use a VPN if that matters to you.
            </p>
          </details>

          <button
            type="submit"
            disabled={!agreed}
            className="mt-6 w-full rounded-xl bg-lamp py-3.5 font-display text-lg font-bold text-ink transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
          >
            Start chatting
          </button>
        </form>
      </div>
    </main>
  );
}
