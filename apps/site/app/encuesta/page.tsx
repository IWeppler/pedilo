import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";

import { RememberSource } from "@/components/remember-source";
import merchant from "@/images/almacen.webp";
import customer from "@/images/comida-hamburguesa.webp";

export const metadata: Metadata = { title: "Contanos cómo pedís o vendés", description: "Unas preguntas cortas para armar Voyya con la gente de Tostado." };

export default function SurveyStartPage() {
  return (
    <div className="start">
      <RememberSource />
      <div className="opening">
        <h1>¿Cómo vas a usar Voyya?</h1>
        <p>Elegí y contestá unas pocas preguntas.</p>
      </div>
      <nav className="start-options" aria-label="Elegí tu cuestionario">
        <Link href="/encuesta/clientes">
          <Image src={customer} alt="" sizes="96px" />
          <span>
            <strong>Quiero pedir</strong>
            Comida, helado, kiosco y más
          </span>
        </Link>
        <Link href="/encuesta/comercios">
          <Image src={merchant} alt="" sizes="96px" />
          <span>
            <strong>Tengo un comercio</strong>
            Quiero recibir pedidos
          </span>
        </Link>
      </nav>
    </div>
  );
}
