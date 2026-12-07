"use client";

import { Popover } from "@base-ui/react/popover";
import { ChevronsUpDown, LogOut } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import posthog from "posthog-js";

type UserMenuProps = {
  userId: string;
  email?: string | null;
  phone?: string | null;
  logout: () => Promise<void>;
  identifyOnly?: boolean;
};

/** Identifica al usuario autenticado una vez al montar y conserva sus datos de contacto como propiedades de persona. */
export function UserMenu({ userId, email, phone, logout, identifyOnly = false }: UserMenuProps) {
  useEffect(() => {
    posthog.identify(userId, { email: email ?? undefined, phone: phone ?? undefined });
  }, [email, phone, userId]);

  if (identifyOnly) return null;

  const account = email ?? phone ?? "";
  const initial = (account.charAt(0) || "?").toUpperCase();
  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label={`Cuenta: ${account}`}
        className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none data-[popup-open]:bg-muted md:group-data-[collapsed=true]/sidebar:justify-center md:group-data-[collapsed=true]/sidebar:px-0"
      >
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold">{initial}</span>
        <span className="min-w-0 flex-1 truncate md:group-data-[collapsed=true]/sidebar:hidden">{account}</span>
        <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground md:group-data-[collapsed=true]/sidebar:hidden" aria-hidden />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" align="start" sideOffset={8} className="z-50">
          <Popover.Popup className="w-60 rounded-xl border bg-background p-1 text-sm outline-none">
            <div className="px-3 py-2">
              <p className="text-xs text-muted-foreground">Sesión iniciada como</p>
              <p className="truncate font-medium">{account}</p>
            </div>
            <PostHogLogoutForm action={logout} className="border-t pt-1">
              <button
                type="submit"
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
              >
                <LogOut className="size-4" aria-hidden /> Salir
              </button>
            </PostHogLogoutForm>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function PostHogLogoutForm({
  action,
  className,
  children,
}: {
  action: () => Promise<void>;
  className?: string;
  children: ReactNode;
}) {
  return (
    <form action={action} className={className} onSubmit={() => posthog.reset()}>
      {children}
    </form>
  );
}
