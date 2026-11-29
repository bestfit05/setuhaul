"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCheck, MapPin, Package, Send, Sparkles } from "lucide-react";
import type { Suggestion } from "../guidance";
import type { DemoCommand, DemoMessage, DemoView } from "../types";
import { dockTime } from "./presentation";

interface DriverPanelProps {
  view: DemoView;
  busy: boolean;
  suggestions: Suggestion[];
  onCommand: (command: DemoCommand) => Promise<boolean>;
}

/**
 * The driver's side, drawn as a WhatsApp-style phone so anyone recognises it instantly.
 * It only talks to the isolated demo API — no real message is ever sent.
 */
export function DriverPanel({ view, busy, suggestions, onCommand }: DriverPanelProps) {
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [view.messages.length, view.analysis?.options.length]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (text && (await onCommand({ action: "send", text }))) setDraft("");
  }

  const options = view.analysis?.options ?? [];
  const heldOptionId = view.request?.status === "PENDING_APPROVAL" ? view.request.option.option_id : null;
  const canPick = !view.request || view.request.status !== "PENDING_APPROVAL";
  const showOptions = options.length > 0 && view.request?.status !== "APPROVED";

  return (
    <section aria-labelledby="driver-heading" className="demo-phone">
      <header className="demo-phone-header">
        <span className="demo-phone-avatar" aria-hidden>
          {view.driverName.charAt(0)}
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="driver-heading" className="demo-phone-name">
            {view.driverName}
          </h2>
          <p className="demo-phone-status">
            {view.mode === "HUMAN" ? "Talking to a coordinator" : "SetuHaul assistant · online"}
          </p>
        </div>
        <span className="demo-phone-tag">Driver</span>
      </header>

      {view.shipment && (
        <div className="demo-trip">
          <Package aria-hidden className="h-4 w-4 shrink-0 text-indigo-500" />
          <span className="min-w-0 truncate">
            <b>{view.shipment.id}</b> to {view.shipment.facility}
          </span>
          <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-slate-500">
            <MapPin aria-hidden className="h-3.5 w-3.5" />
            ETA {dockTime(view.shipment.eta)}
          </span>
        </div>
      )}

      <div
        ref={scrollRef}
        role="log"
        aria-label="Chat messages"
        aria-live="polite"
        className="demo-chat workspace-scrollbar"
      >
        {!view.messages.length && <EmptyChat />}
        {view.messages.map((message) => (
          <ChatBubble key={message.id} message={message} language={view.language} />
        ))}

        {view.shipmentsToChoose.length > 0 && !view.shipment && (
          <div className="demo-choice-block">
            <p className="demo-choice-label">Which trip is this about?</p>
            {view.shipmentsToChoose.map((shipment) => (
              <button
                key={shipment.id}
                type="button"
                disabled={busy}
                onClick={() => void onCommand({ action: "shipment", shipmentId: shipment.id })}
                className="demo-choice"
              >
                <b>{shipment.id}</b>
                <span>{shipment.facility}</span>
              </button>
            ))}
          </div>
        )}

        {showOptions && (
          <div className="demo-choice-block">
            <p className="demo-choice-label">Safe slots · tap one to request it</p>
            {options.map((option, index) => {
              const held = option.option_id === heldOptionId;
              return (
                <button
                  key={option.option_id}
                  type="button"
                  disabled={busy || !canPick}
                  onClick={() => void onCommand({ action: "select", optionId: option.option_id })}
                  className="demo-slot"
                  data-held={held || undefined}
                >
                  <span className="demo-slot-letter">{String.fromCharCode(65 + index)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="demo-slot-time">
                      {dockTime(option.start)} – {dockTime(option.end)}
                    </span>
                    <span className="demo-slot-dock">
                      {option.dock_code} · {option.why}
                    </span>
                  </span>
                  <span className="demo-slot-cta">{held ? "Held" : canPick ? "Choose" : ""}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {suggestions.length > 0 && (
        <div className="demo-suggestions" aria-label="Suggested replies">
          <Sparkles aria-hidden className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
          {suggestions.map((suggestion) => (
            <button
              key={suggestion.label}
              type="button"
              disabled={busy}
              onClick={() => void onCommand(suggestion.command)}
              className="demo-chip"
              lang={view.language === "hi" ? "hi" : undefined}
            >
              {suggestion.label}
            </button>
          ))}
        </div>
      )}

      <form onSubmit={submit} className="demo-composer">
        <label htmlFor="driver-message" className="sr-only">
          Message as the driver
        </label>
        <input
          id="driver-message"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          maxLength={1000}
          disabled={busy}
          autoComplete="off"
          placeholder={view.language === "hi" ? "ड्राइवर के रूप में लिखें…" : "Type as the driver…"}
        />
        <button type="submit" disabled={busy || !draft.trim()} aria-label="Send message">
          <Send aria-hidden className="h-4 w-4" />
        </button>
      </form>
    </section>
  );
}

function EmptyChat() {
  return (
    <div className="m-auto max-w-[260px] py-8 text-center">
      <p className="text-sm font-semibold text-slate-700">No messages yet</p>
      <p className="mt-1.5 text-[13px] leading-relaxed text-slate-500">
        Tap a suggestion below, or type a message in English, Hindi or Hinglish.
      </p>
    </div>
  );
}

const SENDER = { DRIVER: "You (driver)", AGENT: "SetuHaul assistant", PLANNER: "Coordinator" } as const;

function ChatBubble({ message, language }: { message: DemoMessage; language: DemoView["language"] }) {
  const mine = message.role === "DRIVER";
  return (
    <div className="demo-bubble-row" data-mine={mine || undefined}>
      <div className="demo-bubble" data-role={message.role}>
        {!mine && <p className="demo-bubble-sender">{SENDER[message.role]}</p>}
        <p className="whitespace-pre-wrap break-words" lang={language === "hi" ? "hi" : undefined}>
          {message.text}
        </p>
        <p className="demo-bubble-time">
          {dockTime(message.at)}
          {mine && <CheckCheck aria-hidden className="h-3.5 w-3.5" />}
        </p>
      </div>
    </div>
  );
}
