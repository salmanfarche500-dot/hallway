import { useState } from 'react';
import Lobby from './Lobby.jsx';
import Room from './Room.jsx';

export default function App() {
  const [session, setSession] = useState(null);

  if (session) {
    return <Room key={session.key} settings={session} onExit={() => setSession(null)} />;
  }
  return <Lobby onStart={(s) => setSession({ ...s, key: Date.now() })} />;
}
