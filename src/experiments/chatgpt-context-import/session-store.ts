import { useSyncExternalStore } from "react";
import type { ChatGptContextCategory, ChatGptContextPassport } from "./types";

export interface ChatGptContextSessionStatus {
  active: boolean;
  cardCount: number;
  categories: readonly Exclude<ChatGptContextCategory, "reference">[];
  openRequestRevision: number;
  openRequested: boolean;
}

interface ChatGptContextSessionSnapshot extends ChatGptContextSessionStatus {
  passport: ChatGptContextPassport | null;
}

const listeners = new Set<() => void>();
let snapshot: ChatGptContextSessionSnapshot = Object.freeze({
  active: false,
  cardCount: 0,
  categories: Object.freeze([]),
  openRequestRevision: 0,
  openRequested: false,
  passport: null,
});
let statusSnapshot: ChatGptContextSessionStatus = statusFromSnapshot(snapshot);

export function getChatGptContextSessionStatus(): ChatGptContextSessionStatus {
  return statusSnapshot;
}

export function useChatGptContextSessionStatus(): ChatGptContextSessionStatus {
  return useSyncExternalStore(
    subscribeToChatGptContextSession,
    getChatGptContextSessionStatus,
    getChatGptContextSessionStatus,
  );
}

export function getActiveChatGptContextPassport(): ChatGptContextPassport | null {
  return snapshot.passport;
}

export function useActiveChatGptContextPassport(): ChatGptContextPassport | null {
  return useSyncExternalStore(
    subscribeToChatGptContextSession,
    getActiveChatGptContextPassport,
    getActiveChatGptContextPassport,
  );
}

export function activateChatGptContextPassport(passport: ChatGptContextPassport): void {
  const categories = [...new Set(passport.cards.map((card) => card.category).filter(
    (category): category is Exclude<ChatGptContextCategory, "reference"> => category !== "other",
  ))];
  snapshot = Object.freeze({
    active: passport.cards.length > 0,
    cardCount: passport.cards.length,
    categories: Object.freeze(categories),
    openRequestRevision: snapshot.openRequestRevision,
    openRequested: snapshot.openRequested,
    passport,
  });
  statusSnapshot = statusFromSnapshot(snapshot);
  emitChange();
}

export function clearChatGptContextSession(): void {
  snapshot = Object.freeze({
    active: false,
    cardCount: 0,
    categories: Object.freeze([]),
    openRequestRevision: snapshot.openRequestRevision,
    openRequested: snapshot.openRequested,
    passport: null,
  });
  statusSnapshot = statusFromSnapshot(snapshot);
  emitChange();
}

export function requestChatGptContextPassportOpen(): void {
  snapshot = Object.freeze({
    ...snapshot,
    openRequestRevision: snapshot.openRequestRevision + 1,
    openRequested: true,
  });
  statusSnapshot = statusFromSnapshot(snapshot);
  emitChange();
}

export function acknowledgeChatGptContextPassportOpen(): void {
  if (!snapshot.openRequested) return;
  snapshot = Object.freeze({
    ...snapshot,
    openRequested: false,
  });
  statusSnapshot = statusFromSnapshot(snapshot);
  emitChange();
}

export function subscribeToChatGptContextSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emitChange(): void {
  listeners.forEach((listener) => listener());
}

function statusFromSnapshot(value: ChatGptContextSessionSnapshot): ChatGptContextSessionStatus {
  return Object.freeze({
    active: value.active,
    cardCount: value.cardCount,
    categories: value.categories,
    openRequestRevision: value.openRequestRevision,
    openRequested: value.openRequested,
  });
}
