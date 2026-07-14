# Seemless advertising production manifest

Business: Seemless / Adaptive Surface
Production date: 2026-07-13
Current completion state: 20 accepted images, 0 videos

## Generator and reference policy

- Static generator used: OpenAI built-in ImageGen. Twenty purpose-made PNG masters are accepted locally; no external reference image was supplied.
- Video generator requested: Google Flow. Omni Flash was available at 8 seconds, 1 output, and 12 existing credits per generation, but the automated prompt did not bind to Flow's editor state. Every video is `blocked_not_generated`.
- Reference inputs uploaded: none.
- Local grounding only: `docs/reports/seemless-email-navigator-2026-07-11.md`, `docs/architecture/email-navigator.md`, `docs/architecture/design-system.md`, and `src/surfaces/email-dashboard/EmailDashboardSurface.tsx`.
- Existing screenshots were inspected but were not uploaded because they were development references, not newly purpose-made campaign fixtures.

## Asset ledger

Business for every ledger row: Seemless / Adaptive Surface.
Reference inputs for every ledger row: none.

| Asset ID | Concept | Audience / channel / use | Generator | Orientation | Aspect | Pixels or duration / resolution | Filename | Status | QA notes |
|---|---|---|---|---|---|---|---|---|---|
| SIM-IMG-V01 | Morning overload becomes one calm review | Independent professionals; Reels / Stories awareness | OpenAI built-in ImageGen | vertical | 9:16 | 941 x 1672 PNG | `images/vertical/sim-img-v01-morning-calm-review.png` | accepted | Decode, aspect, OCR, privacy, claims, and visual QA passed; calm upper copy field. |
| SIM-IMG-V02 | Ask naturally at a kitchen worktop | Knowledge workers; Reels / Stories consideration | OpenAI built-in ImageGen | vertical | 9:16 | 941 x 1672 PNG | `images/vertical/sim-img-v02-ask-naturally.png` | accepted | Blank screen and upper overlay zone; anatomy, OCR, privacy, and claims QA passed. |
| SIM-IMG-V03 | Uncertainty shown as a deliberate pause | Trust-sensitive professionals; vertical social proof of posture | OpenAI built-in ImageGen | vertical | 9:16 | 941 x 1672 PNG | `images/vertical/sim-img-v03-visible-uncertainty.png` | accepted | Deliberate pause without certainty claim; blank device and unmarked evidence cue. |
| SIM-IMG-V04 | Safe recovery review for overlooked mail | Busy applicants and operators; Reels / Stories | OpenAI built-in ImageGen | vertical | 9:16 | 941 x 1672 PNG | `images/vertical/sim-img-v04-recovery-review.png` | accepted | Human review only; no mailbox mutation, readable generated copy, logo, or private content. |
| SIM-IMG-V05 | Local-first evening workspace | Privacy-conscious macOS users; vertical brand awareness | OpenAI built-in ImageGen | vertical | 9:16 | 941 x 1672 PNG | `images/vertical/sim-img-v05-local-evening.png` | accepted | Quiet contained workspace; no cloud, lock, guarantee, logo, or private content. |
| SIM-IMG-V06 | Evidence inspection close-up | Consultants and project leads; vertical retargeting | OpenAI built-in ImageGen | vertical | 9:16 | 941 x 1672 PNG | `images/vertical/sim-img-v06-evidence-closeup.png` | accepted | Three blank evidence cards, realistic hand, no swipe/delete implication. |
| SIM-IMG-V07 | Honest zero-match moment | Users tired of fabricated certainty; vertical consideration | OpenAI built-in ImageGen | vertical | 9:16 | 941 x 1672 PNG | `images/vertical/sim-img-v07-honest-zero.png` | accepted | Intentionally empty review area; no invented result or generated copy. |
| SIM-IMG-V08 | One clear match, no noise | Focused operators; vertical performance creative | OpenAI built-in ImageGen | vertical | 9:16 | 941 x 1672 PNG | `images/vertical/sim-img-v08-one-clear-match.png` | accepted | One unmarked foreground card as metaphor, not a metric; blank device exterior. |
| SIM-IMG-V09 | Three-folder coverage metaphor | Inbox-heavy professionals; vertical awareness | OpenAI built-in ImageGen | vertical | 9:16 | 941 x 1672 PNG | `images/vertical/sim-img-v09-three-folder-coverage.png` | accepted | Three unlabeled trays with distinct quantities; no guarantee or automated action. |
| SIM-IMG-V10 | Human correction and exact undo | Trust-sensitive users; vertical product-posture ad | OpenAI built-in ImageGen | vertical | 9:16 | 941 x 1672 PNG | `images/vertical/sim-img-v10-human-correction.png` | accepted | Human review and reversible paper-tab cue; no deletion or automatic-learning implication. |
| SIM-IMG-H01 | Wide calm coverage desk | Hybrid professionals; LinkedIn / Meta feed awareness | OpenAI built-in ImageGen | horizontal | 16:9 | 1672 x 941 PNG | `images/horizontal/sim-img-h01-wide-calm-coverage.png` | accepted | Wide copy-safe field, blank device, no generated copy, logos, or private content. |
| SIM-IMG-H02 | Natural question, focused listening | Founders and knowledge workers; LinkedIn / display | OpenAI built-in ImageGen | horizontal | 16:9 | 1672 x 941 PNG | `images/horizontal/sim-img-h02-natural-question.png` | accepted | Natural speaking gesture; no waveform, magic effect, UI, or automation implication. |
| SIM-IMG-H03 | Device-scale private work | Privacy-conscious macOS users; YouTube / landing hero | OpenAI built-in ImageGen | horizontal | 16:9 | 1672 x 941 PNG | `images/horizontal/sim-img-h03-device-scale-private-work.png` | accepted | Contained evening scene, generic blank-screen device, broad right copy field. |
| SIM-IMG-H04 | Evidence cards on a real desk | Project managers; LinkedIn carousel opener / display | OpenAI built-in ImageGen | horizontal | 16:9 | 1672 x 941 PNG | `images/horizontal/sim-img-h04-evidence-on-desk.png` | accepted | Regenerated to remove visible keyboard glyphs; four blank cards and realistic hand. |
| SIM-IMG-H05 | Nothing hidden in the back row | Risk-aware operators; Meta / LinkedIn consideration | OpenAI built-in ImageGen | horizontal | 16:9 | 1672 x 941 PNG | `images/horizontal/sim-img-h05-no-hidden-gaps.png` | accepted | Every unlabeled folder remains visible; metaphor only, not a guarantee. |
| SIM-IMG-H06 | Recovery folder review before time passes | Job seekers and small teams; display / YouTube pre-roll companion | OpenAI built-in ImageGen | horizontal | 16:9 | 1672 x 941 PNG | `images/horizontal/sim-img-h06-recovery-before-expiry.png` | accepted | Human envelope review at sunset; no countdown, warning, or automatic action. |
| SIM-IMG-H07 | Ask, inspect, decide | Consultants; LinkedIn / Meta feed | OpenAI built-in ImageGen | horizontal | 16:9 | 1672 x 941 PNG | `images/horizontal/sim-img-h07-ask-inspect-decide.png` | accepted | Human/device decision moment; no panels, arrows, generated copy, or automation. |
| SIM-IMG-H08 | Graphite night workspace | Evening knowledge workers; dark-mode campaign variant | OpenAI built-in ImageGen | horizontal | 16:9 | 1672 x 941 PNG | `images/horizontal/sim-img-h08-graphite-night.png` | accepted | Graphite night territory without neon, colored glow, sci-fi, UI, or logo. |
| SIM-IMG-H09 | Soft-neutral daylight workspace | Daytime professionals; light-mode campaign variant | OpenAI built-in ImageGen | horizontal | 16:9 | 1672 x 941 PNG | `images/horizontal/sim-img-h09-soft-neutral-day.png` | accepted | Soft-neutral daylight, unbranded device, large right copy field; one rejected prior render. |
| SIM-IMG-H10 | Human judgment before any action | Managers and regulated-work users; trust campaign | OpenAI built-in ImageGen | horizontal | 16:9 | 1672 x 941 PNG | `images/horizontal/sim-img-h10-judgment-before-action.png` | accepted | Review pause with unmarked cards; final decision visibly stays human. |
| SIM-VID-P01 | Morning calm coverage | Independent professionals; Reels / Stories awareness | Flow Omni Flash | portrait | 9:16 | planned 8s; actual resolution N/A | `videos/portrait/sim-vid-p01-morning-calm-coverage.mp4` | blocked_not_generated | Exact prompt P01 below; no job submitted. |
| SIM-VID-P02 | Ask naturally, then inspect | Knowledge workers; Reels / Stories consideration | Flow Omni Flash | portrait | 9:16 | planned 8s; actual resolution N/A | `videos/portrait/sim-vid-p02-ask-then-inspect.mp4` | blocked_not_generated | Exact prompt P02 below; no job submitted. |
| SIM-VID-P03 | Recovery review without automation | Job seekers and operators; Reels / Stories trust creative | Flow Omni Flash | portrait | 9:16 | planned 8s; actual resolution N/A | `videos/portrait/sim-vid-p03-recovery-review.mp4` | blocked_not_generated | Exact prompt P03 below; no job submitted. |
| SIM-VID-L01 | Wide inbox overload to calm coverage | Hybrid professionals; LinkedIn / YouTube awareness | Flow Omni Flash | landscape | 16:9 | planned 8s; actual resolution N/A | `videos/landscape/sim-vid-l01-overload-to-coverage.mp4` | blocked_not_generated | Exact prompt L01 below; no job submitted. |
| SIM-VID-L02 | Local-first quiet confidence | Privacy-conscious macOS users; landing hero / YouTube | Flow Omni Flash | landscape | 16:9 | planned 8s; actual resolution N/A | `videos/landscape/sim-vid-l02-local-quiet-confidence.mp4` | blocked_not_generated | Exact prompt L02 below; no job submitted. |

## Exact static prompt construction

For every accepted static except SIM-IMG-H04, the exact prompt is its asset-specific body followed by one space and the exact common suffix below. SIM-IMG-H04 required a targeted regeneration to remove visible keyboard glyphs; its full standalone final prompt is recorded in that asset section. No reference image or claim copy was added.

### Common static safety suffix

> Photorealistic premium editorial advertising still, realistic anatomy and hands, restrained graphite and soft-neutral palette with one mineral-indigo accent, generic no-logo computer hardware, deliberate negative space for later deterministic typography, device screen blank with a neutral soft glow for later accurate Seemless UI compositing. No readable text, letters, numbers, logos, Apple marks, partner marks, UI, inbox content, names, addresses, calendar details, customer records, badges, metrics, testimonials, prices, ratings, CTAs, clouds, lock icons, floating graphics, holograms, neon sci-fi light, warped devices, extra fingers, or distorted objects. Do not imply sending, moving, deleting, archiving, automatic recovery, remote fetching, attachment analysis, guaranteed accuracy, or hidden automation.

### Static prompt bodies

#### SIM-IMG-V01

> Vertical 9:16 composition. Early morning in a calm Scandinavian home office. A thoughtful mid-career creative professional sits at a small desk, with a shallow pile of closed plain envelopes and unmarked paper at the lower edge. Their posture shifts from slightly tense to composed as they bring one generic laptop into focus. Warm diffused window light, waist-height camera, intimate but uncluttered, clean upper-third copy zone.

#### SIM-IMG-V02

> Vertical 9:16 composition. A knowledge worker at a bright kitchen worktop speaks one natural question toward a generic laptop, one hand relaxed beside a ceramic cup. The moment feels conversational rather than command-driven. Over-the-shoulder device-scale framing, soft daylight, generous copy-safe space above the shoulder, calm attention on the blank screen.

#### SIM-IMG-V03

> Vertical 9:16 composition. Close portrait of a professional pausing before a blank laptop screen, pen hovering above an unmarked notebook. Their expression is thoughtful and appropriately uncertain, not confused or alarmed. A single softly out-of-focus card rests beside the device as a visual cue for evidence awaiting review. Quiet mineral-indigo accent, editorial natural light.

#### SIM-IMG-V04

> Vertical 9:16 composition. Late-afternoon desk scene where a person carefully reviews two closed plain envelopes placed apart from the main stack, suggesting overlooked items being surfaced for human review. The person reaches toward the laptop but does not move, delete, or open anything. Gentle top-down angle, warm neutral light, clear space at top for later copy.

#### SIM-IMG-V05

> Vertical 9:16 composition. Evening apartment workspace with one person and one generic laptop as the only active device. City lights are softly blurred beyond the window, while the immediate desk feels quiet, contained, and grounded. The person is calmly reviewing, not celebrating. Graphite shadows, soft neutral screen glow, mineral-indigo notebook, large clean wall area for copy.

#### SIM-IMG-V06

> Vertical 9:16 composition. Tight editorial close-up of a person's hand resting beside three unmarked evidence cards and a generic laptop trackpad. One card is closer to the viewer, two recede in shallow focus. The gesture is careful inspection, not swiping or deleting. Clean material detail, realistic skin, matte paper, restrained contrast, blank upper area.

#### SIM-IMG-V07

> Vertical 9:16 composition. A calm professional looks at a blank neutral screen with an intentionally empty section of the desk in front of them, conveying an honest no-result moment without disappointment or drama. One closed notebook and one cup, nothing else. Symmetrical quiet framing, soft daylight, generous negative space, credible human stillness.

#### SIM-IMG-V08

> Vertical 9:16 composition. A focused operator sits beside a generic laptop while one single unmarked paper card is placed clearly in the foreground and all other desk space remains clean. The composition communicates one relevant item without numbers or claims. Slight low angle, crisp subject separation, neutral daylight, copy-safe upper third.

#### SIM-IMG-V09

> Vertical 9:16 composition. Three plain shallow paper trays sit in a neat vertical rhythm beside a generic laptop, each holding a small different number of closed unmarked envelopes. A person inspects the trays without touching them. The trays are an abstract coverage metaphor only, with no labels. Overhead editorial composition, soft shadows, mineral-indigo detail.

#### SIM-IMG-V10

> Vertical 9:16 composition. A professional reviews a blank device screen with one hand on the trackpad and the other resting beside a single reversible paper tab that has been gently returned to its original position. The body language communicates careful correction and human control, not deletion or automation. Close device-scale composition, soft neutral light, clean copy zone.

#### SIM-IMG-H01

> Horizontal 16:9 composition. Wide Scandinavian studio desk with a professional seated on the right, a generic laptop centered near them, and a modest stack of closed plain envelopes transitioning into one orderly review area across the desk. The left half remains calm and visually open for later typography. Natural morning light, premium documentary realism.

#### SIM-IMG-H02

> Horizontal 16:9 composition. Side profile of a knowledge worker asking a natural question toward a generic laptop in a quiet home office. Their hands are relaxed and the screen remains blank for later compositing. A soft-focus notebook and cup anchor the foreground, with broad clean wall space on the left. No performance gesture, no voice visualization.

#### SIM-IMG-H03

> Horizontal 16:9 composition. Device-scale scene showing one generic laptop on a simple desk near a window, with a person seated just beyond the focal plane. The environment feels contained and local through physical intimacy, not through icons or security symbols. Evening naturalism, warm interior against cool exterior blur, empty right-side copy field.

#### SIM-IMG-H04

> Horizontal 16:9 composition. Four unmarked matte paper evidence cards lie in a precise but human arrangement on a graphite desk. A person's realistic hand points gently to one card while all four remain visible, suggesting traceable reasoning. Oblique top-down camera. Include only the far corner of a generic closed no-logo laptop at the extreme upper-right edge, with no keyboard, keys, ports, glyphs, letters, or screen visible. Natural desk materials, restrained graphite and soft-neutral palette with one mineral-indigo notebook accent, wide clean negative space for later deterministic copy. Photorealistic premium editorial advertising still, realistic anatomy and hands, no device branding. No readable text, letters, numbers, logos, Apple marks, partner marks, UI, inbox content, names, addresses, calendar details, customer records, badges, metrics, testimonials, prices, ratings, CTAs, clouds, lock icons, floating graphics, holograms, neon sci-fi light, warped devices, extra fingers, or distorted objects. Do not imply sending, moving, deleting, archiving, automatic recovery, remote fetching, attachment analysis, guaranteed accuracy, or hidden automation.

#### SIM-IMG-H05

> Horizontal 16:9 composition. A shallow shelving unit behind a calm worker keeps every plain folder visible, including two separate folders at the far edge, while the foreground generic laptop remains blank. The scene communicates no hidden gaps as a metaphor, not a guarantee. Wide balanced frame, soft daylight, quiet professional mood.

#### SIM-IMG-H06

> Horizontal 16:9 composition. A professional at sunset carefully brings two closed plain envelopes from the edge of a desk into a visible review area beside a generic laptop, without opening or moving anything on screen. Subtle sense of time through long natural shadows only. No clock, countdown, warning text, or alarm styling. Clean left-side copy zone.

#### SIM-IMG-H07

> Horizontal 16:9 composition divided naturally by camera blocking into three connected human moments in one scene: a person speaking toward a generic laptop, leaning closer to inspect the blank screen, then resting their hand before deciding. No panels, arrows, labels, or UI. Cinematic environmental storytelling, calm office daylight, broad negative space.

#### SIM-IMG-H08

> Horizontal 16:9 composition. Graphite-toned evening workspace with a professional reviewing a generic laptop at a measured pace. Matte surfaces, restrained borders implied through physical desk objects, mineral-indigo notebook, no colored glow. Wide cinematic frame with dark but readable detail and a clear copy-safe area on the left.

#### SIM-IMG-H09

> Horizontal 16:9 composition. Soft-neutral daylight workspace with a professional seated beside a generic laptop, pale mineral surfaces, restrained shadows, and one mineral-indigo paper accent. The scene feels open, calm, and precise without looking like generic glossy SaaS stock photography. Wide frame with clean copy-safe right side.

#### SIM-IMG-H10

> Horizontal 16:9 composition. A manager pauses with one hand just above a generic laptop trackpad while reviewing a small set of unmarked cards, clearly keeping the final decision with the human. A second empty chair remains out of focus, reinforcing quiet individual responsibility rather than team automation. Editorial side light, substantial negative space.

## Exact video prompts

### SIM-VID-P01

> 8-second vertical 9:16 cinematic commercial shot, one continuous take. A thoughtful mid-career creative professional sits at a calm Scandinavian home-office desk at early morning, generic slim laptop with no logo, screen deliberately blank with a soft neutral off-white glow for later interface compositing. The desk begins slightly cluttered with a few closed envelopes and plain paper, then the person gently gathers the stack into one neat tray, exhales, and settles into focused calm. Slow natural push-in from waist height, subtle human micro-expressions, warm diffused window light, mineral-indigo accent in one notebook, graphite and soft-neutral palette, shallow depth of field, realistic skin and hands, premium editorial photography, clean negative space in upper third. No visible or readable text, no logos, no brand marks, no UI, no floating graphics, no holograms, no sci-fi, no extra fingers, no distorted objects, no dramatic transformation, no risky automation implied.

### SIM-VID-P02

> 8-second vertical 9:16 premium editorial commercial, one continuous over-the-shoulder move. A knowledge worker in a bright quiet apartment asks a natural question toward a generic no-logo laptop, pauses, then leans in to inspect the deliberately blank neutral screen. The human expression moves from curiosity to careful attention, never triumph or certainty. Soft Scandinavian daylight, subtle camera arc, realistic hands and device geometry, mineral-indigo notebook accent, clean negative space above. No readable text, no UI, no waveform, no speech bubbles, no logos, no floating graphics, no holograms, no sci-fi, no automatic action implied.

### SIM-VID-P03

> 8-second vertical 9:16 cinematic trust-focused commercial, one continuous top-down-to-waist-height move. In late-afternoon light, a professional notices two closed plain envelopes set apart at the edge of a calm desk, brings them into the visible review area beside a generic no-logo laptop, and stops to inspect before doing anything else. The blank neutral screen is reserved for later accurate UI compositing. Human review and safe recovery posture only. No opening, sending, moving, deleting, archiving, countdown, readable text, logos, UI, magical effects, or automation.

### SIM-VID-L01

> 8-second horizontal 16:9 cinematic commercial, one continuous lateral dolly. A wide Scandinavian studio desk starts with a modest spread of closed plain envelopes and unmarked paper around a generic no-logo laptop. A calm professional enters the frame, groups the items into three visible review areas, then sits and begins careful inspection. The action is manual organization as a metaphor for coverage, not software automation. Natural morning light, graphite and soft-neutral palette, mineral-indigo accent, realistic anatomy and objects, broad copy-safe left field. No readable text, UI, logos, floating cards, holograms, sci-fi, or unsupported automation.

### SIM-VID-L02

> 8-second horizontal 16:9 premium editorial commercial, one continuous slow push from window to device scale. Evening in a quiet apartment workspace. One person reviews a generic no-logo laptop while city lights remain softly blurred outside; the immediate desk is contained, calm, and physical. The screen is deliberately blank with a neutral glow for later accurate Seemless UI overlay. The person pauses with human judgment before touching the trackpad. Graphite shadows, soft-neutral surfaces, one mineral-indigo notebook, realistic skin and hands, large clean copy area. No cloud or lock icons, readable text, logos, UI, neon, holograms, sci-fi, or implied automatic actions.

## Acceptance QA required after generation

Every completed file must pass all of the following before its status changes to `accepted`:

- native local file exists and has non-zero size;
- image or video decodes without error;
- intended orientation and aspect ratio are confirmed from the file itself;
- actual pixel dimensions, codec, frame rate, and duration are recorded;
- visual inspection finds no generated text, logo, anatomy, hand, device, object, or motion artifacts;
- screen remains clean enough for a deterministic Seemless UI overlay;
- concept is meaningfully distinct from all other accepted assets;
- perceptual-hash and exact-hash duplicate checks pass;
- no unsupported product behavior or factual claim is implied.

All 20 accepted static files passed this checklist. Static QA evidence is recorded in `review/qa-report.md`, `review/SHA256SUMS.txt`, and the three contact sheets under `review/`. Video checklist items remain pending because no Flow file was generated.
