import { useRouter } from "expo-router";
import { useEffect } from "react";

import { ProfileForm } from "@/components/profile-form";
import { useAuth } from "@/lib/auth";

/**
 * Registro (ADR 0026, ADR 0072): después de entrar por primera vez, nombre y teléfono. Casi
 * siempre llega desde «Confirmar pedido»: al guardar vuelve ahí. Si sale de la cuenta, se cierra.
 */
export default function RegisterScreen() {
  const router = useRouter();
  const { status } = useAuth();
  const close = () => (router.canGoBack() ? router.back() : router.replace("/"));

  useEffect(() => {
    if (status === "signedOut") close();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al cambiar la sesión
  }, [status]);

  return <ProfileForm initial={null} onDone={close} />;
}
