"use client";

import { CHAT_MAX_LENGTH, CHAT_QUICK_REPLIES } from "@pedilo/domain";
import { withConnection } from "@pedilo/web-utils";
import { LoaderCircle, MessageCircle, SendHorizontal } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

import { LIVE_CHAT_EVENT, type LiveChatDetail } from "../live";
import { getOrderChat, type OrderChat, sendOrderChat } from "./actions";

const POLL_MS = 4_000;
const timeOf = (iso: string) =>
  new Intl.DateTimeFormat("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(
    new Date(iso),
  );

/**
 * Chat con el cliente de un pedido (ADR 0058). Abierto, se refresca cada pocos segundos; al
 * cerrarlo se actualiza el tablero para que baje el «sin leer». Un aviso push con `?chat=<pedido>`
 * lo abre solo.
 */
export function OrderChatButton({ merchantId, orderId, unread }: { merchantId: string; orderId: string; unread: number }) {
  const router = useRouter();
  const fromPush = useSearchParams().get("chat") === orderId;
  const [open, setOpen] = useState(fromPush);
  const [chat, setChat] = useState<OrderChat | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, startSending] = useTransition();
  const listRef = useRef<HTMLOListElement>(null);
  const lastCount = useRef(0);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const load = async () => {
      const res = await withConnection(() => getOrderChat(merchantId, orderId));
      if (!alive) return;
      if ("chat" in res) {
        setChat(res.chat);
        setError(null);
      } else setError("error" in res ? res.error : res.message);
    };
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    // En vivo (ADR 0059): un mensaje nuevo de este pedido se trae ya.
    const onLive = (e: Event) => {
      if ((e as CustomEvent<LiveChatDetail>).detail.orderId === orderId) void load();
    };
    window.addEventListener(LIVE_CHAT_EVENT, onLive);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener(LIVE_CHAT_EVENT, onLive);
    };
  }, [open, merchantId, orderId]);

  // Baja al último mensaje cuando llega uno nuevo.
  useEffect(() => {
    const n = chat?.messages.length ?? 0;
    if (n !== lastCount.current) listRef.current?.lastElementChild?.scrollIntoView({ block: "end" });
    lastCount.current = n;
  }, [chat]);

  const send = (body: string) => {
    const text = body.trim();
    if (!text) return;
    startSending(async () => {
      const res = await withConnection(() => sendOrderChat(merchantId, orderId, text));
      if ("chat" in res) {
        setChat(res.chat);
        setDraft("");
        setError(null);
      } else setError("error" in res ? res.error : res.message);
    });
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) router.refresh();
      }}
    >
      <PopoverTrigger
        render={
          <Button
            type="button"
            size={unread > 0 ? "sm" : "icon-sm"}
            variant={unread > 0 ? "default" : "outline"}
            title="Chat con el cliente"
            aria-label={unread > 0 ? `Chat con el cliente: ${unread} ${unread === 1 ? "mensaje nuevo" : "mensajes nuevos"}` : "Chat con el cliente"}
          />
        }
      >
        <MessageCircle aria-hidden />
        {unread > 0 && (
          <span className="ml-0.5 rounded-full bg-background px-1.5 text-xs font-semibold text-foreground tabular-nums">{unread > 9 ? "9+" : unread}</span>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[22rem] gap-0 p-0">
        <div className="border-b px-3 py-2">
          <p className="font-medium">{chat ? `${chat.counterpart} · ${chat.orderCode}` : "Chat con el cliente"}</p>
          <p className="text-xs text-muted-foreground">Por acá, sin pasar teléfonos: los datos de contacto se ocultan.</p>
        </div>

        <ol ref={listRef} className="flex max-h-80 min-h-32 flex-col gap-1.5 overflow-y-auto px-3 py-3" aria-live="polite">
          {!chat && !error && (
            <li className="m-auto text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" aria-label="Cargando" />
            </li>
          )}
          {chat?.messages.length === 0 && <li className="m-auto text-center text-xs text-muted-foreground">Todavía no hay mensajes.</li>}
          {chat?.messages.map((m) => (
            <li key={m.id} className={cn("flex max-w-[85%] flex-col gap-0.5", m.mine ? "items-end self-end" : "items-start self-start")}>
              <p
                className={cn(
                  "rounded-2xl px-3 py-1.5 text-sm break-words whitespace-pre-wrap",
                  m.mine ? "rounded-br-md bg-primary text-primary-foreground" : "rounded-bl-md bg-muted",
                )}
              >
                {m.body}
              </p>
              <span className="text-[11px] text-muted-foreground tabular-nums">
                {m.mine ? "Vos" : chat.counterpart} · {timeOf(m.createdAt)}
                {m.hidden && " · dato de contacto oculto"}
              </span>
            </li>
          ))}
        </ol>

        {error && <p className="px-3 pb-2 text-xs text-destructive">{error}</p>}

        {chat && !chat.open ? (
          <p className="border-t px-3 py-2 text-xs text-muted-foreground">El pedido terminó: la conversación quedó cerrada.</p>
        ) : (
          <div className="flex flex-col gap-2 border-t p-2">
            <div className="flex flex-wrap gap-1">
              {CHAT_QUICK_REPLIES.MERCHANT.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={sending || !chat}
                  onClick={() => send(q)}
                  className="rounded-full border px-2.5 py-1 text-xs transition-transform hover:bg-muted active:scale-[0.97] disabled:opacity-50"
                >
                  {q}
                </button>
              ))}
            </div>
            <form
              className="flex items-end gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                send(draft);
              }}
            >
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  // Enter manda; Shift+Enter hace un salto de línea.
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    send(draft);
                  }
                }}
                rows={1}
                maxLength={CHAT_MAX_LENGTH}
                placeholder="Escribile al cliente"
                aria-label="Mensaje"
                className="max-h-28 min-h-9 flex-1 resize-none rounded-md border bg-background px-2.5 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <Button type="submit" size="icon-sm" disabled={sending || !draft.trim() || !chat} aria-label="Enviar">
                {sending ? <LoaderCircle className="animate-spin" aria-hidden /> : <SendHorizontal aria-hidden />}
              </Button>
            </form>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
