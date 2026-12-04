/** Evento del navegador con cada mensaje del chat que llega en vivo (ADR 0058 y 0059). */
export const LIVE_CHAT_EVENT = "pedilo:live-chat";
export interface LiveChatDetail {
  orderId: string;
  thread: "MERCHANT" | "COURIER";
}
