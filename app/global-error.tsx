"use client";

import "./globals.css";
import az from "@/messages/az.json";

// The root layout itself failed: no translations provider is left, so the Azerbaijani text
// comes straight from the messages file (plan 04d, D5).
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  const t = az.app.error;
  return (
    <html lang="az">
      <body>
        <main className="screen">
          <div className="centered">
            <div className="card narrow center" role="alert">
              <h1 className="h-screen">{t.title}</h1>
              <p className="muted">{t.body}</p>
              <button type="button" className="btn primary lg block" onClick={retry}>
                {t.retry}
              </button>
            </div>
          </div>
        </main>
      </body>
    </html>
  );
}
