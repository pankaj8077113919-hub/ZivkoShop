import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

function showFatalError(title: string, err: unknown) {
  const root = document.getElementById('root');
  if (!root) return;
  const msg = err instanceof Error ? `${err.name}: ${err.message}\n${err.stack || ''}` : String(err);
  root.innerHTML = `<pre style="padding:16px;color:#b91c1c;background:#fef2f2;white-space:pre-wrap;font-size:12px;">${title}\n\n${msg}</pre>`;
}

window.addEventListener('error', (e) => showFatalError('Window Error', e.error || e.message));
window.addEventListener('unhandledrejection', (e) => showFatalError('Unhandled Promise Rejection', e.reason));

class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <pre style={{ padding: 16, color: '#b91c1c', background: '#fef2f2', whiteSpace: 'pre-wrap', fontSize: 12 }}>
          {`Render Error: ${this.state.error.message}\n\n${this.state.error.stack || ''}`}
        </pre>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);
