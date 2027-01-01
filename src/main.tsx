import React from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showFatalError(title: string, err: unknown) {
  try { console.error("[ZivkoFatal]", title, err); } catch {}
  try { console.error("[ZivkoFatal]", title, err); } catch {}
  const root = document.getElementById('root');
  if (!root) return;
  const raw =
    err instanceof Error
      ? `${err.name}: ${err.message}\n${err.stack || ''}`
      : typeof err === 'string'
        ? err
        : JSON.stringify(err, null, 2) || String(err);
  root.innerHTML = `<pre style="padding:16px;color:#b91c1c;background:#fef2f2;white-space:pre-wrap;font-size:12px;margin:0;">${escapeHtml(title)}\n\n${escapeHtml(raw)}</pre>`;
}

window.addEventListener('error', (e) => {
  showFatalError('Window Error', e.error || e.message || 'Unknown error');
});

window.addEventListener('unhandledrejection', (e) => {
  showFatalError('Unhandled Promise Rejection', e.reason);
});

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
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
        <pre
          style={{
            padding: 16,
            color: '#b91c1c',
            background: '#fef2f2',
            whiteSpace: 'pre-wrap',
            fontSize: 12,
            margin: 0,
          }}
        >
          {`Render Error: ${this.state.error.message}\n\n${this.state.error.stack || ''}`}
        </pre>
      );
    }
    return this.props.children;
  }
}

const rootEl = document.getElementById('root');
if (!rootEl) {
  document.body.innerHTML = '<pre style="padding:16px;color:#b91c1c;">Missing #root element</pre>';
} else {
  rootEl.innerHTML = '<div style="padding:12px;font-family:sans-serif;font-size:13px;color:#374151;">Loading ZivkoShop...</div>';
  const reactRoot = createRoot(rootEl);
  import("./App.tsx")
    .then(({ default: App }) => {
      (window as unknown as Record<string, unknown>).__zivko_loaded = true;
      reactRoot.render(
        <AppErrorBoundary>
          <App />
        </AppErrorBoundary>
      );
    })
    .catch((err) => {
      (window as unknown as Record<string, unknown>).__zivko_err = err;
      showFatalError('App Module Load Error', err);
    });
}
