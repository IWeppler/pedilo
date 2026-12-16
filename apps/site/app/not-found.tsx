import type { Metadata } from "next";
import Link from "next/link";

import { Soft404 } from "@/components/soft-404";

export const metadata: Metadata = { title: "Página no encontrada" };

const LINE = "Tocamos timbre en el 404 y no vive nadie.";

export default function NotFound() {
  return (
    <section className="lost">
      <Soft404 />
      <h1 className="lost-line">
        <span className="lost-text">{LINE}</span>
        {/* La misma frase, corriendo de costado: solo para la vista, y solo en pantallas anchas. */}
        <span className="lost-run" aria-hidden>
          {Array.from({ length: 8 }, (_, i) => (
            <span key={i}>{LINE}</span>
          ))}
        </span>
      </h1>
      <div className="wrap lost-help">
        <p>Esta página no existe o cambió de dirección.</p>
        <Link className="button" href="/">
          Volver al inicio
        </Link>
      </div>
    </section>
  );
}
