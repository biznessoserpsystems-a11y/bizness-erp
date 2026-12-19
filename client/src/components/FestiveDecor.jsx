import { useMemo } from 'react';

// Christmas decorations: a string of twinkling lights along the top edge and gently falling snow.
// Purely visual (pointer-events: none), sits below dialogs, and is switched off for anyone who has
// asked their device to reduce motion. Turned on/off in Settings → Theme.
const BULB_COLORS = ['#E0483E', '#F2B632', '#3FA66B', '#4C8DDB'];

export default function FestiveDecor() {
  const flakes = useMemo(() => Array.from({ length: 36 }, (_, i) => ({
    id: i,
    left: Math.round(Math.random() * 100),
    size: 3 + Math.round(Math.random() * 5),
    duration: 9 + Math.round(Math.random() * 12),
    delay: -Math.round(Math.random() * 20),
    drift: Math.round(Math.random() * 60) - 30,
  })), []);

  return (
    <div className="festive-decor" aria-hidden="true">
      <div className="festive-lights">
        {Array.from({ length: 90 }, (_, i) => (
          <span key={i} className="festive-bulb" style={{ '--bulb': BULB_COLORS[i % BULB_COLORS.length], animationDelay: `${(i % 7) * 0.35}s` }} />
        ))}
      </div>
      <div className="festive-snow">
        {flakes.map((f) => (
          <span
            key={f.id}
            className="festive-flake"
            style={{ left: `${f.left}%`, width: f.size, height: f.size, animationDuration: `${f.duration}s`, animationDelay: `${f.delay}s`, '--drift': `${f.drift}px` }}
          />
        ))}
      </div>
    </div>
  );
}
