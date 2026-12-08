// Shared bits of the new Performance pages: the design's main area (light, Sora, its own scrolling,
// fills the page under the top bar) and its chevron.
import type { ReactNode } from 'react';

export function PerfFrame({ children }: { children: ReactNode }) {
  return (
    <div
      className="perf2"
      style={{
        height: 'calc(100vh - 142px)', minHeight: 620, overflow: 'hidden', background: '#F4F4F6', color: '#16181D',
        fontFamily: 'Sora, system-ui, sans-serif', display: 'flex', flexDirection: 'column', position: 'relative',
        borderRadius: 20, border: '1px solid #E2E3E8',
      }}
    >
      <style>{'.perf2 a:focus-visible,.perf2 button:focus-visible,.perf2 input:focus-visible{outline:3px solid #0571A6;outline-offset:2px}.perf2 input::placeholder{color:#6B7080}.perf2 main,.perf2 .scry{scrollbar-width:thin}'}</style>
      {children}
    </div>
  );
}

export function Chev({ size, stroke = '#16181D', rot }: { size: number; stroke?: string; rot?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={rot ? { transform: `rotate(${rot})` } : undefined}>
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}
