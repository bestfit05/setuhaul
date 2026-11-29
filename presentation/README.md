# SetuHaul pitch deck

**Deck (PDF):** [SetuHaul-deck.pdf](SetuHaul-deck.pdf) · **Interactive deck:** https://claude.ai/artifact/HC13caoH1MLqXkvJZZCnPN (opens once the owner shares it)

25 slides that read as one story: **problem → requirements → solution → driver journey → planner journey → safety → proof**. Written for any audience; speaker notes are on every slide. About 10 minutes plus a two-minute live demo.

| Part | # | Slide | Message |
|---|---|---|---|
| | 1 | A late truck gets a new unloading time in one minute | The hook, with a WhatsApp example |
| | 2 | From a late truck to a confirmed new time | The seven parts |
| **1 · Problem** | 3 | A few people juggle hundreds of trucks every day | Scale from the brief |
| | 4 | Today, late trucks are sorted out by phone and guesswork | The four failures and the goal |
| | 5 | We checked the warehouse data | Data audit; top issue: bookings overrunning their slot |
| **2 · Requirements** | 6 | Three people, three different needs | Driver, planner, coordinator |
| | 7 | The ten must-haves we built against | R1–R10 |
| **3 · Solution** | 8 | Each job goes to whoever does it best | AI understands · rules decide · people approve |
| | 9 | One assistant for drivers, five screens for the warehouse | What we built |
| **4 · Driver journey** | 10 | Arjun's tyre burst. Here is what happens next. | Five steps on real seed data |
| | 11 | Whatever the driver says, there is a clear next step | Hindi, just checking, two loads, uncertain, no slot, emergency |
| **5 · Planner journey** | 12 | The planner sees one card per request, and decides | Approve / refuse / propose |
| | 13 | When several trucks want the same door, who goes first? | First to pick wins; planner queue order |
| | 14 | Every door, hour by hour, for any day | Dock planner (real 4 Aug data) |
| | 15 | Everyone sees where each truck is | Shipments and Yard |
| | 16 | Nothing fits today? Offer tomorrow morning | Next-day flow, driver's yes |
| **6 · Safety** | 17 | Every time we offer passes 11 checks first | The rules in plain words |
| | 18 | Two trucks never get the same door at the same time | 10 → 1, 50 of 50 |
| | 19 | Nobody is left waiting for a call back | Hand-over and takeover |
| **7 · Built, tested, live** | 20 | The building blocks, in plain words | Architecture |
| | 21 | We tested it properly | Proof |
| | 22 | Let's see it work | Live demo |
| | 23 | Before and after | What changes |
| | 24 | The whole idea on one page | Recap |
| | 25 | Ready to try at one warehouse | What's next |

## Demo script (slide 22)

1. **Two trucks, same time:** send as Arjun → *Play Pradeep* → send → Pradeep picks D2 → *Play Arjun* → pick D2: refused and refreshed → pick the new slot → approve both from the Planner desk.
2. Open the **Dock planner**: it shows *My simulation*, both trucks marked *Updated*.
3. **Rebook to tomorrow:** send → *Offer tomorrow's slot* → *Accept* → open **Tomorrow** on the Dock planner.
4. If time allows: switch to **हिंदी** and tap a suggestion.

`deck-source/` holds the slide HTML and CSS used to build the deck. `video-source/` holds the scripts that recorded the scenario video.
