import { SERVICE_FEE_TEXT } from "@pedilo/domain";
import Image from "next/image";
import Link from "next/link";

import { InterestForm } from "@/components/interest-form";
import { Shelf } from "@/components/shelf";
import counter from "@/images/mostrador.webp";

const STEPS = [
  ["Elegís", "Ves qué comercios están abiertos, su menú y cuánto sale el envío."],
  ["El comercio acepta", "Te avisamos al celular. Si tenés una duda, le escribís por el chat del pedido."],
  ["Lo seguís en el mapa", "Desde que el repartidor lo retira, ves por dónde viene."],
  ["Lo recibís", "Le decís tu PIN al repartidor y listo. También podés pasar a retirarlo."],
];

export default function HomePage() {
  return (
    <>
      <section className="hero">
        <div className="wrap">
          <h1>Lo que se vende en Tostado, en la puerta de tu casa</h1>
          <p className="lead">Voyya es la app para pedirles a los comercios de la ciudad. Estamos por abrir.</p>
          <a className="button" href="#avisame">
            Avisame cuando abra
          </a>
        </div>
        <Shelf />
      </section>

      <section className="wrap section">
        <h2>Así va a ser un pedido</h2>
        <ol className="route">
          {STEPS.map(([title, body]) => (
            <li key={title}>
              <h3>{title}</h3>
              <p>{body}</p>
            </li>
          ))}
        </ol>
        <p className="note">
          Vas a poder pagar con tarjeta, con saldo de Mercado Pago, en efectivo o por transferencia, según lo que acepte cada comercio.
          Cada pedido suma {SERVICE_FEE_TEXT} de tarifa de servicio, además del envío.
        </p>
      </section>

      <section className="form-band" id="avisame">
        <div className="wrap form-grid">
          <div>
            <h2>Te avisamos cuando abra</h2>
            <p>Contanos también qué pedirías. Con eso elegimos a qué comercios sumar primero.</p>
          </div>
          <InterestForm audience="CUSTOMER" />
        </div>
      </section>

      <section className="wrap section doors">
        <Image
          src={counter}
          alt="Una comerciante le entrega una bolsa a un repartidor de Voyya desde el mostrador"
          sizes="(max-width: 800px) 90vw, 440px"
        />
        <div>
          <h2>¿Tenés un comercio?</h2>
          <p>Recibí pedidos en tu celular o en la computadora. Pagás una cuota fija por mes, sin comisión por pedido. El cliente paga {SERVICE_FEE_TEXT} de tarifa de servicio.</p>
          <Link className="button" href="/comercios">
            Sumar mi comercio
          </Link>
          <h2>¿Querés repartir?</h2>
          <p>Ves cuánto cobrás por cada envío antes de aceptarlo y trabajás cuando te queda bien.</p>
          <Link className="button quiet" href="/repartidores">
            Anotarme para repartir
          </Link>
        </div>
      </section>
    </>
  );
}
