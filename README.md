# Hallway: anonymous text, voice and video chat

    hallway/
    ├── server/   Express + Socket.IO (matchmaking, chat relay, WebRTC signaling)
    └── client/   React (Vite) + Tailwind + Lucide

## Run locally (Node 18+)

Terminal 1:

    cd server && npm install && npm start      # http://localhost:3001

Terminal 2:

    cd client && npm install && npm run dev    # http://localhost:5173

Open http://localhost:5173 in two browser windows (or one normal and one incognito) and click Start chatting in both.

## Deploy for free

Backend on Render: New > Web Service > connect your GitHub repo.
Root Directory `server`, Build Command `npm install`, Start Command `npm start`.
Environment variable `CLIENT_ORIGIN` = your Vercel URL (no trailing slash).

Frontend on Vercel: New Project > same repo.
Root Directory `client`, Framework Vite.
Environment variable `VITE_SERVER_URL` = your Render URL.
