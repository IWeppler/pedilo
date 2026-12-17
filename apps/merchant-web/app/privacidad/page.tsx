import { COURIER_LOCATION_MAX_AGE_MS, PRIVATE_PHOTO_RETENTION_DAYS } from "@pedilo/domain";
import { privacyController } from "@pedilo/web-utils";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Política de privacidad · Voyya",
  description: "Qué datos usan las apps de Voyya, para qué, con quién se comparten y cómo pedir que los borremos.",
};

/** Cambiarla cada vez que cambie el texto. */
const UPDATED = "17 de diciembre de 2026";

/**
 * Política de privacidad de las apps y los paneles (ADR 0078). Describe lo que hace el código: si
 * cambia qué se guarda o con quién se comparte, se actualiza acá y en `docs/datos-para-las-tiendas.md`.
 * Sin el responsable y el contacto cargados responde 404.
 */
export default function PrivacyPage() {
  const controller = privacyController(process.env);
  if (!controller) notFound();
  const contact = (
    <a className="font-medium underline underline-offset-4" href={`mailto:${controller.email}`}>
      {controller.email}
    </a>
  );
  return (
    <main className="mx-auto w-full max-w-2xl px-5 py-12 text-base leading-7">
      <h1 className="text-3xl font-bold tracking-tight">Política de privacidad</h1>
      <p className="mt-2 text-muted-foreground">Voyya. Última actualización: {UPDATED}.</p>

      <Section title="Quién es responsable">
        <p>
          {controller.name}, con domicilio en {controller.address}, es responsable de los datos personales de las apps
          Voyya (clientes) y Voyya Repartidor, del panel para comercios y de la web de Voyya. Para cualquier consulta sobre tus datos,
          escribinos a {contact}.
        </p>
      </Section>

      <Section title="Qué datos usamos y para qué">
        <h3 className="font-semibold">Si comprás</h3>
        <List>
          <li>Nombre, teléfono y email: para tu cuenta, tus pedidos y los avisos. Si entrás con Google o Apple, recibimos los datos de la cuenta que autorizás.</li>
          <li>Direcciones de entrega y, si cargás otra persona, el nombre y el teléfono de quien recibe: para entregar el pedido.</li>
          <li>Tu ubicación, solo si das permiso y con la app abierta: para encontrar tu ciudad, marcar tu dirección y mostrarte en el mapa del envío.</li>
          <li>Tus pedidos, calificaciones, favoritos, mensajes del chat, reclamos y las fotos o comprobantes que subas: para cumplir el pedido y resolver problemas.</li>
        </List>
        <h3 className="font-semibold">Si repartís</h3>
        <List>
          <li>Nombre, teléfono, email, ciudad y vehículo: para aprobar tu cuenta y asignarte envíos.</li>
          <li>
            Tu ubicación mientras tenés un envío en curso, también con la pantalla apagada o la app en segundo plano: para
            que el comercio y el cliente sigan el pedido. Guardamos solo el último punto, sin historial. Se borra cuando
            terminás tus envíos o, si el teléfono deja de mandarla, a los pocos minutos (no se muestra ningún punto de más
            de {COURIER_LOCATION_MAX_AGE_MS / 60_000} minutos).
          </li>
          <li>Tus envíos, cobros y calificaciones.</li>
        </List>
        <h3 className="font-semibold">Si tenés un comercio</h3>
        <List>
          <li>Datos del comercio y de contacto, CUIT, dirección, menú, ventas y datos de cobro.</li>
          <li>Si cargás el menú con una foto de tu carta, la imagen la lee un servicio de inteligencia artificial (OpenAI).</li>
        </List>
        <h3 className="font-semibold">Si completás un formulario en nuestra web</h3>
        <List>
          <li>
            Nombre, celular o email, localidad y tus respuestas: para contactarte por lo que pediste y saber cuánto interés hay
            en Voyya. Te mandamos novedades y promociones solo si lo aceptás en el formulario.
          </li>
          <li>Si mostramos esos resultados a patrocinadores o socios, van solo los totales, sin datos de personas.</li>
        </List>
        <h3 className="font-semibold">En las apps y el panel</h3>
        <List>
          <li>Un identificador del dispositivo para las notificaciones, si las aceptás.</li>
          <li>Información técnica de errores y rendimiento.</li>
          <li>
            Datos de uso: qué pantallas y acciones usás, asociadas a un identificador de tu cuenta, sin tu nombre,
            teléfono, email, dirección, mensajes ni ubicación GPS. Podés desactivarlos en «Compartir datos de uso», dentro
            de tu cuenta o tu perfil.
          </li>
        </List>
        <p>No vendemos tus datos ni los usamos para mostrarte publicidad de otras empresas.</p>
      </Section>

      <Section title="Pagos">
        <p>
          Los pagos con tarjeta o con saldo los procesa Mercado Pago. No guardamos el número de tu tarjeta ni su código de
          seguridad. Guardamos el monto, el estado y el identificador del pago.
        </p>
      </Section>

      <Section title="Con quién los compartimos">
        <List>
          <li>El comercio ve tu nombre, tu pedido, la dirección si hay envío y lo que le escribas. Ve el teléfono de quien recibe solo mientras entrega con su propio repartidor.</li>
          <li>El repartidor asignado ve la dirección y el nombre y el teléfono de quien recibe.</li>
          <li>El comercio ve el nombre, el teléfono, el vehículo y la ubicación del repartidor mientras lleva su pedido. El cliente ve su nombre y su vehículo y, desde que retira el pedido, dónde está.</li>
          <li>
            Proveedores que usamos para funcionar: Supabase (cuentas, base de datos y archivos), Fly.io y Vercel
            (servidores), Mercado Pago (pagos), Expo, Apple y Google (notificaciones, ingreso y mapas), Resend (emails),
            Twilio (código de ingreso por WhatsApp o SMS), OpenAI (lectura de cartas),
            Photon y OpenStreetMap (búsqueda de direcciones y mapa del panel del comercio), PostHog (datos de uso) y Sentry (errores).
          </li>
          <li>Autoridades, cuando la ley lo exige.</li>
        </List>
        <p>Algunos de estos proveedores guardan o procesan datos fuera de la Argentina, por ejemplo en Estados Unidos y Brasil.</p>
      </Section>

      <Section title="Cuánto tiempo los guardamos">
        <p>
          Mientras tengas la cuenta. Lo que dejes en un formulario de la web, hasta que nos pidas borrarlo. Después conservamos lo necesario para cumplir obligaciones legales, resolver reclamos y
          llevar las cuentas con los comercios y repartidores.
        </p>
        <p>
          Los comprobantes de transferencia se borran a los {PRIVATE_PHOTO_RETENTION_DAYS} días de subidos y las fotos de
          reclamos, a los {PRIVATE_PHOTO_RETENTION_DAYS} días de cerrado el reclamo. Si el pedido tiene un reclamo abierto, esperamos a que se cierre.
        </p>
      </Section>

      <Section title="Cómo eliminar tu cuenta" id="eliminar-cuenta">
        <List>
          <li>
            Clientes: en la app Voyya, «Cuenta» → «Eliminar cuenta». Se borran tu usuario, tus datos, tus direcciones y tus
            chats. Los pedidos quedan sin tu nombre, teléfono ni dirección. Las fotos de reclamos cerrados se conservan como
            prueba del reclamo hasta {PRIVATE_PHOTO_RETENTION_DAYS} días después del cierre.
          </li>
          <li>
            Repartidores: en la app Voyya Repartidor, «Perfil» → «Eliminar mi cuenta». Se borran tu usuario, tus datos, tu
            ubicación y tus chats con clientes. Los envíos y los pagos registrados quedan sin tu nombre ni tu teléfono.
          </li>
          <li>
            Comercios, o si ya no tenés la app: escribinos a {contact} desde el email de tu cuenta. Puede que debamos
            conservar los registros de ventas y cobros.
          </li>
        </List>
      </Section>

      <Section title="Tus derechos">
        <p>
          Podés pedir acceder a tus datos, corregirlos, actualizarlos o eliminarlos escribiendo a {contact}. El acceso es
          gratuito a intervalos de seis meses o más, salvo que acredites un interés legítimo (artículo 14 de la Ley 25.326).
        </p>
        <p>
          La Agencia de Acceso a la Información Pública, órgano de control de la Ley 25.326, atiende las denuncias y los
          reclamos de quienes vean afectados sus derechos por el incumplimiento de las normas de protección de datos personales.
        </p>
      </Section>

      <Section title="Cambios">
        <p>Si cambiamos esta política, publicamos la versión nueva en esta página con su fecha.</p>
      </Section>
    </main>
  );
}

function Section({ title, id, children }: { title: string; id?: string; children: ReactNode }) {
  return (
    <section id={id} className="mt-10 scroll-mt-6 space-y-3">
      <h2 className="text-xl font-semibold">{title}</h2>
      {children}
    </section>
  );
}

const List = ({ children }: { children: ReactNode }) => <ul className="list-disc space-y-2 pl-5">{children}</ul>;
