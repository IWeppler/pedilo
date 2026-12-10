import Link from "next/link";
import { Suspense } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { getCurrentUser } from "@/lib/api";
import { UserMenu } from "@/components/user-menu";

import { logout } from "../../login/actions";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="border-b">
        <div className="mx-auto flex h-14 w-full max-w-4xl items-center gap-4 px-4">
          <Link href="/" className="font-semibold">
            Pedilo <span className="font-normal text-muted-foreground">Comercios</span>
          </Link>
          <div className="ml-auto flex items-center gap-3">
            <Suspense fallback={<Skeleton className="h-4 w-32" />}>
              <CurrentUser />
            </Suspense>
          </div>
        </div>
      </header>
      <main className="mx-auto grid w-full max-w-4xl gap-6 px-4 py-6">{children}</main>
    </div>
  );
}

async function CurrentUser() {
  const me = await getCurrentUser();
  return <UserMenu email={me.email ?? me.phone ?? ""} logout={logout} />;
}
