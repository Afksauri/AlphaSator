import * as Sentry from '@sentry/react';

export function initSentry(): void {
  const dsn = (import.meta.env.VITE_SENTRY_DSN || '').trim();
  if (!dsn) return;
  Sentry.init({
    dsn,
    sendDefaultPii: false,
    environment: import.meta.env.MODE,
    tracesSampleRate: import.meta.env.PROD ? 0.2 : 0,
    initialScope: { tags: { app: 'alphasator' } },
  });
}

export { Sentry };
