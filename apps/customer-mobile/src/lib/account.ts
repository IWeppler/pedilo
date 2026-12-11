import { useRouter } from "expo-router";
import { useCallback } from "react";

import { useCustomerProfile } from "@/lib/api";
import { useAuth } from "@/lib/auth";

/**
 * La app se navega sin cuenta (ADR 0072): catálogo, comercios, productos y carrito. La cuenta se
 * pide recién para lo que la necesita: confirmar un pedido, favoritos y los pedidos de la cuenta.
 */
export function useAccount() {
  const { status } = useAuth();
  const signedIn = status === "signedIn";
  const profile = useCustomerProfile(signedIn);
  return {
    signedIn,
    /** Con sesión y con nombre y teléfono cargados: puede pedir. */
    registered: signedIn && Boolean(profile.data),
    /** Todavía no se sabe si está registrado (sesión o perfil cargando). */
    checking: status === "loading" || (signedIn && profile.isPending),
    profile: profile.data ?? null,
  };
}

/** Por qué se pide la cuenta: cambia la frase de la pantalla de ingreso. */
export type AccountReason = "order" | "favorite" | "orders";

/**
 * Devuelve `require(reason)`: `true` si ya puede seguir; si no, abre el ingreso (o el registro, si
 * ya entró pero le falta el nombre y el teléfono) y devuelve `false`. Al terminar, esas pantallas
 * se cierran y vuelve a donde estaba, con el carrito intacto.
 */
export function useRequireAccount() {
  const router = useRouter();
  const { signedIn, registered, checking } = useAccount();
  return useCallback(
    (reason: AccountReason) => {
      if (registered) return true;
      if (checking) return false;
      if (signedIn) router.push("/register");
      else router.push({ pathname: "/login", params: { reason } });
      return false;
    },
    [registered, checking, signedIn, router],
  );
}
