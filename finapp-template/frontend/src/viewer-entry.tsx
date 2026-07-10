import React from 'react';
import { createRoot } from 'react-dom/client';
import { Viewer } from './Viewer';
import './styles.css';

// Rete di sicurezza: se un render lancia un errore, mostriamo un fallback
// recuperabile invece di una pagina bianca (identica a main.tsx).
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: unknown) { console.error('UI error:', error); }
  render() {
    if (this.state.error) {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100vh', gap: 16, color: '#e2e2e2', textAlign: 'center', padding: 24 }}>
          <h2 style={{ color: '#d0bcff' }}>Something went wrong in the view.</h2>
          <p style={{ color: '#8b93b8', maxWidth: 480 }}>{this.state.error.message}</p>
          <button
            onClick={() => this.setState({ error: null })}
            style={{ background: '#d0bcff', color: '#3c0091', border: 'none', borderRadius: 12, padding: '10px 18px', fontWeight: 700, cursor: 'pointer' }}
          >
            Retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <React.StrictMode>
      <ErrorBoundary>
        <Viewer />
      </ErrorBoundary>
    </React.StrictMode>
  );
}
