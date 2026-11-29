"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  CalendarClock,
  CalendarDays,
  CalendarX2,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock3,
  FlaskConical,
  Info,
  LayoutList,
  LoaderCircle,
  MapPin,
  Package,
  Search,
  ShieldCheck,
  Snowflake,
  Truck,
  Weight,
  X,
} from "lucide-react";
import type { EnginePlannerView, PlannerShipment } from "../contracts";
import type { EngineInspectorQuery } from "../model";
import { RULE_DEFINITIONS } from "@/engine/constraints";
import { DockTimeline } from "./dock-timeline";
import styles from "./planner.module.css";

const time = (value: string) =>
  new Date(value).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
const loadLabel = (shipment: PlannerShipment) =>
  shipment.temperatureControl ? "Refrigerated" : shipment.dockType === "HEAVY" ? "Heavy load" : "Standard load";
const EXAMPLES = [
  { id: "SHP1012", title: "Delayed truck", subtitle: "Find a later slot", eta: "11:10", finish: "13:30", icon: Clock3 },
  {
    id: "SHP1015",
    title: "Reefer shortage",
    subtitle: "Handle no availability",
    eta: "18:10",
    finish: "",
    icon: Snowflake,
  },
  { id: "SHP1016", title: "Heavy load", subtitle: "Check dock compatibility", eta: "11:20", finish: "", icon: Weight },
];
const RULE_LABELS: Record<string, string> = {
  F1: "Destination facility",
  F2: "Suitable dock type",
  F3: "Vehicle weight limit",
  F4: "Open dock windows",
  F5: "Maintenance & breakdowns",
  F6: "Arrival & readiness time",
  F7: "Driver's finish deadline",
  F8: "Full unloading duration",
  F9: "Facility opening hours",
  F10: "Other bookings & holds",
  F11: "Trucks already unloading",
};

function ShipmentPicker({
  shipments,
  selected,
  disabled,
  onSelect,
}: {
  shipments: PlannerShipment[];
  selected: PlannerShipment | null;
  disabled: boolean;
  onSelect: (id: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState("");
  const filtered = shipments.filter((item) =>
    `${item.driver} ${item.id} ${item.city} ${item.order} ${item.dockType}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  return (
    <>
      <button
        type="button"
        className={styles.shipmentPicker}
        disabled={disabled || !shipments.length}
        onClick={() => {
          setSearch("");
          dialog.current?.showModal();
        }}
        aria-haspopup="dialog"
      >
        <span className={styles.truckIcon}>
          <Truck aria-hidden size={22} />
        </span>
        <span className={styles.shipmentIdentity}>
          <strong>{selected?.driver ?? "Choose a shipment"}</strong>
          <span>{selected ? `${selected.id} · ${selected.city}` : "Select a driver and destination"}</span>
        </span>
        <ChevronDown aria-hidden size={17} />
      </button>
      <dialog
        ref={dialog}
        className={styles.pickerDialog}
        aria-labelledby="shipment-picker-title"
        onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current?.close();
        }}
      >
        <div className={styles.dialogHeader}>
          <div>
            <h2 id="shipment-picker-title">Choose a shipment</h2>
            <p>Search by driver, shipment, order or destination.</p>
          </div>
          <button
            type="button"
            className={styles.iconButton}
            aria-label="Close shipment picker"
            onClick={() => dialog.current?.close()}
          >
            <X size={20} />
          </button>
        </div>
        <div className={styles.searchField}>
          <Search aria-hidden size={18} />
          <input
            type="search"
            aria-label="Search demo shipments"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search drivers or shipments…"
            autoFocus
          />
        </div>
        <div className={styles.shipmentList}>
          {filtered.length ? (
            filtered.map((item) => (
              <button
                key={item.id}
                type="button"
                className={styles.shipmentChoice}
                aria-pressed={item.id === selected?.id}
                onClick={() => {
                  dialog.current?.close();
                  onSelect(item.id);
                }}
              >
                <span className={styles.choiceIcon}>
                  {item.temperatureControl ? <Snowflake aria-hidden size={19} /> : <Truck aria-hidden size={19} />}
                </span>
                <span>
                  <strong>{item.driver}</strong>
                  <small>
                    {item.id} · {item.city} · {loadLabel(item)}
                  </small>
                </span>
                {item.id === selected?.id && <Check aria-hidden size={19} />}
              </button>
            ))
          ) : (
            <div className={styles.noSearchResults}>
              <Search aria-hidden size={24} />
              <p>No matching shipments</p>
              <button type="button" onClick={() => setSearch("")}>
                Clear search
              </button>
            </div>
          )}
        </div>
      </dialog>
    </>
  );
}

/** Interaction layer only. Every result comes from the scoped, read-only engine API. */
export function EnginePlanner({ initialView }: { initialView: EnginePlannerView }) {
  const [view, setView] = useState(initialView);
  const [arrival, setArrival] = useState(initialView.etaInput || initialView.shipment?.eta || "");
  const [finish, setFinish] = useState(initialView.latestFinishInput);
  const [selectedId, setSelectedId] = useState(initialView.options[0]?.option_id ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [resultView, setResultView] = useState<"cards" | "timeline">("cards");
  const abort = useRef<AbortController | null>(null);
  const arrivalInput = useRef<HTMLInputElement>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const current = view.shipment;
  const selected = view.options.find((option) => option.option_id === selectedId) ?? view.options[0] ?? null;
  const displayedOptions = showAll ? view.options : view.options.slice(0, 3);
  const changed = arrival !== (view.etaInput || current?.eta || "") || finish !== view.latestFinishInput;

  async function findSlots(query: EngineInspectorQuery) {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setPending(true);
    setError(null);
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (typeof value === "string" && value) params.set(key, value);
    try {
      const response = await fetch(`/api/engine?${params}`, { cache: "no-store", signal: controller.signal });
      const payload = (await response.json()) as EnginePlannerView | { error: string };
      if (!("options" in payload))
        throw new Error(payload.error || "The slot planner is unavailable. Please try again.");
      if (controller.signal.aborted) return;
      setView(payload);
      setArrival(payload.etaInput || payload.shipment?.eta || "");
      setFinish(payload.latestFinishInput);
      setSelectedId(payload.options[0]?.option_id ?? "");
      setShowAll(false);
      window.history.replaceState(null, "", `/engine${params.size ? `?${params}` : ""}`);
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(cause instanceof Error ? cause.message : "Could not find slots. Please try again.");
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.pageHeader}>
        <div>
          <p className={styles.eyebrow}>
            <CalendarClock aria-hidden size={15} />
            PLANNING WORKSPACE
          </p>
          <h1>Find the right slot.</h1>
          <p className={styles.intro}>Choose a shipment, update its arrival, and compare safe unloading times.</p>
        </div>
        <Link href="/simulator" className="app-btn app-btn-ghost">
          <FlaskConical aria-hidden size={17} />
          Open demo studio
        </Link>
      </header>

      <div className={styles.examples}>
        <span>Try a situation</span>
        {EXAMPLES.filter((item) => view.shipments.some((shipment) => shipment.id === item.id)).map((example) => (
          <button
            type="button"
            key={example.id}
            disabled={pending}
            aria-pressed={current?.id === example.id && arrival === example.eta && finish === example.finish}
            onClick={() => void findSlots({ shipment: example.id, eta: example.eta, latestFinish: example.finish })}
          >
            <example.icon aria-hidden size={17} />
            <span>
              <strong>{example.title}</strong>
              <small>{example.subtitle}</small>
            </span>
          </button>
        ))}
      </div>

      <div className={styles.workspace}>
        <aside className={styles.inputs} aria-label="Shipment and timing controls">
          <div className={styles.inputHeader}>
            <h2>Your shipment</h2>
            <span className={styles.stepLabel}>1 · Choose</span>
          </div>
          <ShipmentPicker
            shipments={view.shipments}
            selected={current}
            disabled={pending}
            onSelect={(id) => void findSlots({ shipment: id })}
          />
          {current && (
            <>
              <div className={styles.loadFacts}>
                <span>
                  <Package aria-hidden size={15} />
                  {loadLabel(current)}
                </span>
                <span>{(current.weightKg / 1000).toLocaleString("en-IN", { maximumFractionDigits: 1 })} t</span>
                <span>
                  <Clock3 aria-hidden size={15} />
                  {current.unloadMinutes} min unload
                </span>
              </div>
              <p className={styles.destination}>
                <MapPin aria-hidden size={15} />
                {current.facility.replace("SetuHaul ", "")}
              </p>
              {current.appointment && (
                <div className={styles.currentBooking}>
                  <span>Current appointment</span>
                  <strong>
                    {current.appointment.dock} <span>·</span> {time(current.appointment.start)}–
                    {time(current.appointment.end)}
                  </strong>
                </div>
              )}
            </>
          )}
          <form
            className={styles.timingForm}
            onSubmit={(event) => {
              event.preventDefault();
              if (current) void findSlots({ shipment: current.id, eta: arrival, latestFinish: finish });
            }}
          >
            <div className={styles.inputHeader}>
              <h2>Driver timing</h2>
              <span className={styles.stepLabel}>2 · Update</span>
            </div>
            <label htmlFor="planner-arrival">
              Expected gate arrival<span>When will the truck reach the facility?</span>
            </label>
            <div className={styles.timeInput}>
              <Clock3 aria-hidden size={18} />
              <input
                ref={arrivalInput}
                id="planner-arrival"
                name="eta"
                type="time"
                value={arrival}
                onChange={(event) => setArrival(event.target.value)}
                required
                disabled={pending || !current}
              />
              <span>IST</span>
            </div>
            <label htmlFor="planner-finish">
              Finish unloading by <small>Optional</small>
            </label>
            <div className={styles.timeInput}>
              <CalendarClock aria-hidden size={18} />
              <input
                id="planner-finish"
                name="latestFinish"
                type="time"
                value={finish}
                onChange={(event) => setFinish(event.target.value)}
                disabled={pending || !current}
              />
              <span>IST</span>
            </div>
            {current && (
              <p className={styles.bufferNote}>
                <Info aria-hidden size={15} />
                {current.bufferMinutes}-minute readiness buffer included. All times are on 4 August 2026.
              </p>
            )}
            <button
              type="submit"
              disabled={pending || !current}
              className={`app-btn app-btn-primary ${styles.findButton}`}
            >
              {pending ? (
                <LoaderCircle aria-hidden size={18} className="animate-spin" />
              ) : (
                <Search aria-hidden size={18} />
              )}
              {pending ? "Finding safe slots…" : "Find available slots"}
            </button>
            <button
              type="button"
              disabled={pending || !current}
              className={styles.textButton}
              onClick={() => current && void findSlots({ shipment: current.id })}
            >
              Use recorded arrival & clear deadline
            </button>
          </form>
          <div className={styles.safeNote}>
            <ShieldCheck aria-hidden size={18} />
            <span>
              Planning preview<p>Comparing slots does not create a booking.</p>
            </span>
          </div>
        </aside>

        <section className={styles.results} aria-label="Slot recommendations" aria-busy={pending}>
          {error && (
            <div role="alert" className={styles.error}>
              <Info aria-hidden size={18} />
              <span>{error}</span>
              <button
                type="button"
                onClick={() => current && void findSlots({ shipment: current.id, eta: arrival, latestFinish: finish })}
              >
                Try again
              </button>
            </div>
          )}
          <div className={styles.resultHeading}>
            <div>
              <p className={styles.eyebrow}>3 · COMPARE & PLAN</p>
              <h2>
                {view.closedStatus
                  ? "Shipment closed"
                  : view.inProgress
                    ? "Unloading is in progress"
                    : view.options.length
                      ? "A good fit for your arrival."
                      : "Let's find another way."}
              </h2>
              <p>
                {view.earliest && !view.inProgress && !view.closedStatus ? (
                  <>
                    Dock-ready from <strong>{time(view.earliest)} IST</strong>
                    {finish ? (
                      <>
                        {" "}
                        · Finish by <strong>{finish}</strong>
                      </>
                    ) : (
                      " · Full unloading time included"
                    )}
                  </>
                ) : (
                  "The planner keeps existing commitments and physical work protected."
                )}
              </p>
            </div>
            {view.options.length > 0 && (
              <span className={styles.verified}>
                <ShieldCheck aria-hidden size={16} />
                Rule-checked
              </span>
            )}
          </div>
          <div className={styles.resultsToolbar}>
            <p role="status" aria-live="polite">
              {pending
                ? "Checking dock compatibility and current capacity…"
                : changed
                  ? "Timing changed — find slots to update results."
                  : view.error
                    ? "Check the shipment or timing below."
                    : `${view.options.length} suggested ${view.options.length === 1 ? "slot" : "slots"}`}
            </p>
            <div className={styles.viewToggle} aria-label="Result display">
              <button
                type="button"
                aria-label="Show slot cards"
                aria-pressed={resultView === "cards"}
                onClick={() => setResultView("cards")}
              >
                <LayoutList aria-hidden size={16} />
                Cards
              </button>
              <button
                type="button"
                aria-label="Show dock timeline"
                aria-pressed={resultView === "timeline"}
                onClick={() => setResultView("timeline")}
              >
                <CalendarDays aria-hidden size={16} />
                Timeline
              </button>
            </div>
          </div>
          <div className={`${styles.resultBody} ${pending || changed ? styles.updating : ""}`}>
            {view.error || view.closedStatus || view.inProgress ? (
              <div className={styles.emptyState}>
                <span>{view.inProgress ? <Truck aria-hidden size={32} /> : <Info aria-hidden size={32} />}</span>
                <h3>
                  {view.error
                    ? "Check your planning details"
                    : view.inProgress
                      ? "Keep this truck at its dock."
                      : "This shipment cannot be rescheduled."}
                </h3>
                <p>
                  {view.error ??
                    (view.inProgress
                      ? "Physical unloading is fixed until the team records completion. Choose another shipment to plan its arrival."
                      : `Its status is ${view.closedStatus?.toLowerCase()}. Choose an active shipment to compare slots.`)}
                </p>
                <button type="button" className="app-btn app-btn-ghost" onClick={() => arrivalInput.current?.focus()}>
                  Review timing
                </button>
              </div>
            ) : resultView === "timeline" && view.timeline ? (
              <DockTimeline
                view={view}
                selectedId={selected?.option_id ?? ""}
                onSelect={(id) => setSelectedId(id)}
                disabled={pending || changed}
              />
            ) : view.options.length ? (
              <>
                <div className={styles.optionGrid}>
                  {displayedOptions.map((option, index) => {
                    const active = selected?.option_id === option.option_id;
                    const wait = view.earliest
                      ? Math.max(
                          0,
                          Math.round((new Date(option.start).getTime() - new Date(view.earliest).getTime()) / 60000),
                        )
                      : 0;
                    return (
                      <button
                        type="button"
                        key={option.option_id}
                        aria-pressed={active}
                        disabled={pending || changed}
                        onClick={() => setSelectedId(option.option_id)}
                        className={`${styles.slotCard} ${active ? styles.slotSelected : ""}`}
                        style={{ animationDelay: `${index * 45}ms` }}
                      >
                        <div className={styles.slotTop}>
                          <span>
                            {index === 0 ? (
                              <>
                                <CheckCircle2 aria-hidden size={14} />
                                Earliest fit
                              </>
                            ) : (
                              `Alternative ${index}`
                            )}
                          </span>
                          <span className={styles.selectionCircle}>{active && <Check aria-hidden size={13} />}</span>
                        </div>
                        <div className={styles.slotTime}>
                          {time(option.start)}
                          <span>–{time(option.end)}</span>
                        </div>
                        <p className={styles.slotDock}>
                          {option.dock_code}
                          <span>{option.dock_type.toLowerCase()} dock</span>
                        </p>
                        <div className={styles.slotFooter}>
                          <span>
                            <Clock3 aria-hidden size={14} />
                            {current?.unloadMinutes} min
                          </span>
                          <span>{wait ? `${wait} min after ready` : "Starts when ready"}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
                {view.options.length > 3 && (
                  <button type="button" className={styles.showMore} onClick={() => setShowAll(!showAll)}>
                    {showAll ? "Show top 3 slots" : `Compare all ${view.options.length} suggestions`}
                    <ChevronDown aria-hidden size={15} className={showAll ? styles.rotated : ""} />
                  </button>
                )}
              </>
            ) : (
              <div className={styles.emptyState}>
                <span>
                  <CalendarX2 aria-hidden size={34} />
                </span>
                <h3>No slot fits these timings.</h3>
                <p>
                  {current?.temperatureControl
                    ? "No compatible refrigerated interval passed all the checks."
                    : "The truck's arrival, unloading needs and current dock commitments do not leave a safe interval."}{" "}
                  Adjust the driver&apos;s timings if possible, or ask a coordinator to review.
                </p>
                <div className={styles.rejectionChips}>
                  {view.rejections.slice(0, 3).map((rule) => (
                    <span key={rule.code}>{RULE_LABELS[rule.code] ?? rule.title}</span>
                  ))}
                </div>
                <button type="button" className="app-btn app-btn-ghost" onClick={() => arrivalInput.current?.focus()}>
                  Adjust arrival or deadline
                </button>
              </div>
            )}
          </div>
          {selected && !view.error && !view.inProgress && !view.closedStatus && (
            <div className={`${styles.selectionSummary} ${changed ? styles.updating : ""}`}>
              <div className={styles.summaryIcon}>
                <Check aria-hidden size={21} />
              </div>
              <div>
                <span>Selected for comparison</span>
                <strong>
                  {selected.dock_code} · {time(selected.start)}–{time(selected.end)} IST
                </strong>
                <p>Suggested only. Driver selection and planner approval are still required.</p>
              </div>
              <Link href={`/shipments/${current?.id}`} className="app-btn app-btn-ghost">
                View shipment
              </Link>
            </div>
          )}
          <details className={styles.explanation}>
            <summary>
              <span>
                <ShieldCheck aria-hidden size={18} />
                How these slots are checked
              </span>
              <ChevronDown aria-hidden size={17} />
            </summary>
            <div>
              <p>
                Arrival readiness, truck requirements, full unloading duration and resource commitments are checked in
                code. A language model cannot override these rules.
              </p>
              <div className={styles.ruleGrid}>
                {RULE_DEFINITIONS.map((rule) => {
                  const rejected = view.rejections.find((item) => item.code === rule.code);
                  return (
                    <div key={rule.code}>
                      <span className={styles.ruleIcon}>
                        {rejected ? <Info aria-hidden size={15} /> : <ShieldCheck aria-hidden size={15} />}
                      </span>
                      <span>
                        <strong>{RULE_LABELS[rule.code] ?? rule.title}</strong>
                        <small>
                          {rejected
                            ? `${rejected.count} candidate intervals rejected`
                            : "Part of the feasibility policy"}
                        </small>
                      </span>
                    </div>
                  );
                })}
              </div>
              <p className={styles.technicalNote}>
                Rejection counts can overlap. Results use the supplied 4 August 2026 demo snapshot, and are suggestions
                rather than held capacity.
              </p>
            </div>
          </details>
          <div className={styles.practice}>
            <span className={styles.practiceIcon}>
              <FlaskConical aria-hidden size={23} />
            </span>
            <div>
              <strong>See the booking journey in action.</strong>
              <p>Play the driver and planner in a guided, isolated demo.</p>
            </div>
            <Link href="/simulator" className="app-btn app-btn-primary">
              Try guided demo
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
