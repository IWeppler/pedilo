"use client";

import type { OrderStatus } from "@pedilo/domain";
import { createContext, type ReactNode, useContext, useMemo, useOptimistic, useState, useTransition } from "react";

import { cn } from "@/lib/utils";

import { BoardTabs } from "./board-tabs";
import { COLUMNS, columnOf, TONE } from "./columns";

interface Moves {
  /** Estado al que se está pasando el pedido, mientras se guarda. */
  movingTo: (orderId: string) => OrderStatus | undefined;
  /** Por qué no se pudo el último cambio, mientras el pedido siga en el mismo estado. */
  errorFor: (orderId: string, status: OrderStatus) => string | undefined;
  move: (move: { orderId: string; from: OrderStatus; to: OrderStatus }, save: () => Promise<{ message?: string }>) => void;
}

const MovesContext = createContext<Moves | null>(null);

export function useOrderMoves(): Moves {
  const ctx = useContext(MovesContext);
  if (!ctx) throw new Error("Falta OrderMovesProvider en la página de pedidos");
  return ctx;
}

const NO_MOVES: Record<string, OrderStatus> = {};

/**
 * La tarjeta cambia de columna apenas se toca el botón, sin esperar al servidor (ADR 0079). Si no
 * se pudo guardar, vuelve a su lugar con el motivo. El error vive acá y no en la tarjeta, que al
 * cambiar de columna se vuelve a montar.
 */
export function OrderMovesProvider({ children }: { children: ReactNode }) {
  const [moving, addMove] = useOptimistic(NO_MOVES, (moves, m: { orderId: string; to: OrderStatus }) => ({
    ...moves,
    [m.orderId]: m.to,
  }));
  const [errors, setErrors] = useState<Record<string, { from: OrderStatus; message: string } | null>>({});
  const [, start] = useTransition();

  const value = useMemo<Moves>(
    () => ({
      movingTo: (orderId) => moving[orderId],
      errorFor: (orderId, status) => (errors[orderId]?.from === status ? errors[orderId].message : undefined),
      move: ({ orderId, from, to }, save) => {
        setErrors((e) => ({ ...e, [orderId]: null }));
        start(async () => {
          addMove({ orderId, to });
          const { message } = await save();
          if (message) setErrors((e) => ({ ...e, [orderId]: { from, message } }));
        });
      },
    }),
    [moving, errors, addMove],
  );
  return <MovesContext.Provider value={value}>{children}</MovesContext.Provider>;
}

export interface BoardOrder {
  id: string;
  status: OrderStatus;
  scheduled: boolean;
  card: ReactNode;
}

/** El tablero: los programados que esperan arriba y después una columna por etapa. */
export function OrderBoard({ orders }: { orders: BoardOrder[] }) {
  const { movingTo } = useOrderMoves();
  const placed = orders.map((o) => {
    const to = movingTo(o.id);
    const status = to ?? o.status;
    const column = status === "ACCEPTED" && o.scheduled ? "scheduled" : columnOf(status);
    return {
      column,
      node: (
        <div key={o.id} className="group/order grid grid-cols-1" data-moving={to ? column : undefined}>
          {o.card}
        </div>
      ),
    };
  });
  const inColumn = (key: string) => placed.filter((p) => p.column === key).map((p) => p.node);
  const scheduled = inColumn("scheduled");
  const lists = COLUMNS.map((c) => inColumn(c.key));

  return (
    <>
      {scheduled.length > 0 && (
        <section aria-label="Programados" className="@container grid gap-2.5">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            Programados
            <span className="font-normal text-muted-foreground tabular-nums">{scheduled.length}</span>
            <span className="font-normal text-muted-foreground">· te avisamos una hora antes de cada uno</span>
          </h2>
          <div className="grid items-start gap-2.5 @3xl:grid-cols-2 @[56rem]:grid-cols-4 @[56rem]:gap-3">{scheduled}</div>
        </section>
      )}
      <BoardTabs
        columns={COLUMNS.map((col, i) => ({
          key: col.key,
          title: col.title,
          dot: TONE[col.tones.at(-1)!].dot,
          count: lists[i]!.length,
        }))}
        panels={COLUMNS.map((col, i) => (
          <section key={col.key} aria-label={col.title} className="grid grid-cols-1 gap-2.5">
            {/* Fijo al scrollear: en una columna larga se sigue sabiendo dónde estás. En una
                sola columna lo reemplazan las pestañas. */}
            <h2 className="sticky top-14 z-10 hidden items-center gap-2 bg-background/95 py-1.5 text-sm font-semibold backdrop-blur @3xl:flex">
              <span className={cn("size-2.5 rounded-full", TONE[col.tones.at(-1)!].dot)} aria-hidden />
              {col.title}
              <span className="font-normal text-muted-foreground tabular-nums">{lists[i]!.length}</span>
            </h2>
            {lists[i]!.length === 0 && (
              <p className="rounded-lg border border-dashed py-6 text-center text-xs text-muted-foreground">Ninguno</p>
            )}
            {lists[i]}
          </section>
        ))}
      />
    </>
  );
}
