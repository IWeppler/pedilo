import { ORDER_STATUS_LABELS, type OrderStatus } from "@pedilo/domain";

import { Badge } from "@/components/ui/badge";
import { statusTone } from "@/lib/orders";

const VARIANT = { live: "default", done: "secondary", bad: "destructive" } as const;

/** En curso resalta; entregado o retirado, neutro; cancelado, rechazado o vencido, en rojo. */
export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  return <Badge variant={VARIANT[statusTone(status)]}>{ORDER_STATUS_LABELS[status]}</Badge>;
}
