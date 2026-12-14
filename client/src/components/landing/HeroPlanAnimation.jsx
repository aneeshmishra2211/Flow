import React, { useEffect, useRef, useState } from 'react';
import { mountHeroPlanAnimation } from './hero-plan.js';

/**
 * Full-viewport, non-scrollable interactive Flow hero.
 * Preserves the full Canvas2D engine (doodling, morphing, node hit-testing)
 * for reuse in the main Flow canvas workspace.
 */
export default function HeroPlanAnimation({ onStartClick }) {
  const containerRef = useRef(null);
  const ctrlRef = useRef(null);
  const [toast, setToast] = useState(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const ctrl = mountHeroPlanAnimation(containerRef.current, {
      onSelectNode: (node) =>
        setToast({
          key: `${node.idx}-${Date.now()}`,
          badge: node.badge,
          title: node.title,
          tip: node.tip,
          color: node.color
        })
    });
    ctrlRef.current = ctrl;
    return () => {
      ctrl();
      ctrlRef.current = null;
    };
  }, []);

  const handleStart = () => {
    ctrlRef.current?.setMode('clarity');
    ctrlRef.current?.popConfetti();
    if (onStartClick) {
      onStartClick();
    } else {
      setToast({
        key: `start-${Date.now()}`,
        badge: 'Flow Canvas',
        title: 'Ready to build!',
        tip: 'Click any plan card or drag anywhere on the paper to doodle.',
        color: '#FDF0B5'
      });
    }
  };

  return (
    <main className="hero-fit" aria-label="Flow interactive landing page">
      <div className="hero-brand">
        <span className="hero-brand__mark" aria-hidden="true">✦</span>
        <span>Flow</span>
      </div>

      <div
        ref={containerRef}
        style={{ width: '100%', height: '100%', backgroundColor: '#F7F4EC' }}
        aria-label="Animated hero: rough plans turning into pure clarity"
      />

      {toast && (
        <div
          key={toast.key}
          className="hero-toast animate-pop"
          style={{ backgroundColor: toast.color }}
          role="status"
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
            <span className="ink-pill" style={{ backgroundColor: '#FFFDF8' }}>
              {toast.badge}
            </span>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Close tip"
              style={{
                background: 'none',
                border: 'none',
                fontWeight: 800,
                cursor: 'pointer',
                fontSize: '1rem',
                color: '#24221F'
              }}
            >
              ×
            </button>
          </div>
          <div style={{ fontWeight: 800, marginBottom: 3 }}>{toast.title}</div>
          <div style={{ fontSize: '0.83rem', lineHeight: 1.4 }}>{toast.tip}</div>
        </div>
      )}

      <div className="hero-overlay-cta">
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <button type="button" className="ink-btn ink-btn--coral" onClick={handleStart}>
            Start Flowing <span>→</span>
          </button>
        </div>
        <p className="font-sketch" style={{ fontSize: '0.84rem', color: '#57534E' }}>
          Drag to doodle · Click any card to interact
        </p>
      </div>
    </main>
  );
}
