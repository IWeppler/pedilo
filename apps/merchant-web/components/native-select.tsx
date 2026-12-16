import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

/**
 * <select> nativo con el estilo de los inputs. Se usa en vez del Select de Base UI porque
 * funciona sin JavaScript y entra directo en el FormData de las Server Actions.
 */
export function NativeSelect({ className, ...props }: ComponentProps<"select">) {
  return (
    <select
      className={cn(
        "h-9 w-full pointer-coarse:h-11 min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30",
        className,
      )}
      {...props}
    />
  );
}
