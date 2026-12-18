"use client";

import { useEffect } from "react";

import { type RecentOrder, rememberOrder } from "@/lib/recent-orders";

export function RememberOrder(order: RecentOrder) {
  const { id, code, merchant, customer } = order;
  useEffect(() => rememberOrder({ id, code, merchant, customer }), [id, code, merchant, customer]);
  return null;
}
