"use client";

import { Check, Share2 } from "lucide-react";
import { useState } from "react";

export function ShareStore({ name }: { name: string }) {
  const [copied, setCopied] = useState(false);

  async function share() {
    const url = window.location.href;
    if (navigator.share) {
      await navigator.share({ title: name, text: `Mirá la carta de ${name}`, url }).catch(() => undefined);
      return;
    }

    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // The URL remains selectable in the browser when clipboard access is unavailable.
    }
  }

  return (
    <button
      type="button"
      onClick={() => void share()}
      className="inline-flex h-11 items-center gap-2 rounded-full border border-[var(--pedilo-border)] bg-white px-4 text-sm font-semibold text-[var(--pedilo-text)] transition-colors hover:bg-[var(--pedilo-surface)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--pedilo-accent)]"
      aria-label={copied ? "Enlace copiado" : `Compartir ${name}`}
    >
      {copied ? <Check size={16} aria-hidden="true" /> : <Share2 size={16} aria-hidden="true" />}
      {copied ? "Copiado" : "Compartir"}
    </button>
  );
}

