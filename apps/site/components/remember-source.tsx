"use client";

import { useEffect } from "react";

import { visitSource } from "@/lib/interest";

/** Guarda de qué campaña vino, aunque el link siguiente no lo lleve. */
export function RememberSource() {
  useEffect(() => void visitSource(), []);
  return null;
}
