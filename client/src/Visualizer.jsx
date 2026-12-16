import { useEffect, useRef } from 'react';

/** Radial audio visualizer. Reacts to the stranger's voice; idles with a soft ripple otherwise. */
export default function Visualizer({ stream, className = '' }) {
  const ref = useRef(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas.getContext('2d');
    let raf = 0;
    let audioCtx = null;
    let analyser = null;
    let data = null;

    if (stream && stream.getAudioTracks().length) {
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        audioCtx = new AC();
        const src = audioCtx.createMediaStreamSource(stream);
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 128;
        src.connect(analyser);
        data = new Uint8Array(analyser.frequencyBinCount);
      } catch {
        analyser = null;
      }
    }

    const BARS = 64;
    const draw = (t) => {
      const w = canvas.width;
      const c = w / 2;
      const r = w * 0.27;
      ctx.clearRect(0, 0, w, w);
      if (analyser) analyser.getByteFrequencyData(data);
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#ffb547';
      for (let i = 0; i < BARS; i++) {
        const k = i < BARS / 2 ? i : BARS - i; // mirror so the ring is symmetrical
        const v = analyser
          ? data[Math.floor((k / (BARS / 2)) * data.length * 0.7)] / 255
          : 0.06 + 0.03 * Math.sin(t / 700 + k * 0.5);
        const len = 5 + v * w * 0.2;
        const a = (i / BARS) * Math.PI * 2 - Math.PI / 2;
        ctx.globalAlpha = 0.45 + v * 0.55;
        ctx.beginPath();
        ctx.moveTo(c + Math.cos(a) * r, c + Math.sin(a) * r);
        ctx.lineTo(c + Math.cos(a) * (r + len), c + Math.sin(a) * (r + len));
        ctx.stroke();
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(raf);
      if (audioCtx) audioCtx.close().catch(() => {});
    };
  }, [stream]);

  return <canvas ref={ref} width={420} height={420} className={className} aria-hidden="true" />;
}
