---
version: alpha
name: Lightweaver
description: >-
  LED installation controller for laser-cut art. Olive & Ochre: warm near-black
  grounds, low-saturation earth accents, the LED preview on the darkest step.
  Understated and refined; brightness is spent only on the lights themselves.
source: lightweaver/src/v3/v3-styles.css   # the master style file; values below mirror it
colors:
  background: "oklch(0.148 0.008 85)"     # --bg-app
  canvas: "oklch(0.115 0.005 85)"         # --bg-canvas: LED preview and drawing canvas
  surface: "oklch(0.182 0.010 88)"        # --bg-panel
  surface-2: "oklch(0.216 0.012 90)"      # --bg-elev
  surface-3: "oklch(0.254 0.014 90)"      # --bg-elev-2
  border: "oklch(0.288 0.012 90)"
  on-background: "oklch(0.925 0.014 90)"  # --text-hi
  on-surface-secondary: "oklch(0.755 0.014 88)"
  on-surface-dim: "oklch(0.665 0.014 85)"
  on-surface-faint: "oklch(0.618 0.013 82)"
  accent: "oklch(0.720 0.055 115)"        # olive: text, lines, small marks
  action-fill: "oklch(0.330 0.040 115)"   # main button: deep olive fill
  action-edge: "oklch(0.560 0.055 115)"
  action-ink: "oklch(0.880 0.045 112)"
  selected: "oklch(0.300 0.035 115)"      # chosen option in a set
  live: "oklch(0.765 0.075 80)"           # ochre: what is playing on the piece (--layer-1)
  focus: "oklch(0.820 0.060 100)"
  ok: "oklch(0.730 0.055 150)"
  warn: "oklch(0.745 0.075 70)"
  danger: "oklch(0.620 0.105 30)"
typography:
  body: { fontFamily: Hanken Grotesk, fontSize: 13px, lineHeight: 1.45 }
  data: { fontFamily: Hanken Grotesk, tabular numbers, fontSize: 11px }
  scale: { page-title: 22px, title: 18px, section: 15px, body: 13px, control: 13px, small: 12px, caption: 11px, micro: 11px }
rounded: { sm: 2px, md: 3px, lg: 5px }
spacing: { "1": 4px, "2": 8px, "3": 12px, "4": 16px, "6": 24px, "8": 32px, "12": 48px }
controls: { small: 28px, default: 32px, phone: 36px, touch: 44px (pointer: coarse only) }
components:
  button-primary: { backgroundColor: "{colors.action-fill}", textColor: "{colors.action-ink}", border: "1px {colors.action-edge}", rounded: "{rounded.sm}" }
  button-secondary: { backgroundColor: "{colors.surface-3}", textColor: "{colors.on-background}", border: "1px {colors.border}" }
  chip-selected: { backgroundColor: "{colors.selected}", textColor: "{colors.action-ink}", border: "1px {colors.action-edge}" }
---

# Design

<!-- impeccable:design-map -->
Name: Lightweaver
Direction: Olive & Ochre (approved 2026-12-02; chosen from ten directions, button treatment "deep olive fill")
Colors: background oklch(0.148 0.008 85), canvas oklch(0.115 0.005 85), accent olive oklch(0.720 0.055 115), action deep olive oklch(0.330 0.040 115), live ochre oklch(0.765 0.075 80) (+ more in the frontmatter)
Fonts: one family, Hanken Grotesk, with tabular numbers for every reading. JetBrains Mono is only for real code (`--font-code`). Both self-hosted from public/fonts so the card page works offline.

Shared pieces, used by every section including the phone player: one mark (`components/ui/BrandMark.jsx`), one way back (`.lw-back`), one slider (`input[type=range].lw`), one menu arrow, checkbox and disabled button (all in `lightweaver/src/v3/v3-styles.css`). Green means selected or an action, amber means live. No capitals or wide letter spacing for decoration.
One frame on every page of a computer: the search box at one place in the top bar (`--bar-after-crumb`), a second row of `--control-bar-h` on `--bg-panel`, panel title bars of `--dock-bar-h`, the right panel 320 px against the window edge, one status line at the bottom that also carries Layout's zoom, pointer, selection and counts. A page change moves only what is inside. `tests/shared-frame.spec.ts` holds it.

Spacing: 4 / 8 / 12 / 16 / 24 / 32 / 48
Radius: sm 2px, md 3px, lg 5px; pills and circles stay round
Don't:
- Don't use bright or saturated accents; nothing in the interface competes with the LEDs.
- Don't give one colour several jobs. Action, selected, focus, live and state each have their own token.
- Don't type a colour into a screen. Add or reuse a token in lightweaver/src/v3/v3-styles.css; the style guard test fails otherwise.
- Don't go neon, theatrical or ornamental.
Do:
- Do keep the LED preview on --bg-canvas, the darkest step.
- Do mark the one main action with the deep olive fill and edge; secondary buttons stay plain dark fills.
- Do keep controls slim on desktop (28/32px) and 44px only on touch screens.
- Do keep the interface dense, legible and out of the way.
- Do keep every text colour at 4.5:1 or better on the ground it sits on, and functional text at 11px or larger (dim and faint were lifted for this on 2026-12-16).

## Oxygen and Neon in Studio

Use the Oxygen and Neon practice cards as the reference for grouping information throughout Studio. Keep the Olive & Ochre palette. The eye should find the object, its state and the next action together.

| Decision | Studio convention | Example |
|---|---|---|
| Identity | Give the object one visible name. Pair a device mark with its name. Keep the mark decorative and preserve exact card identity for actions. | Reuse DeviceChip for Oxygen (O), Neon (Ne) and renamed cards. |
| Hierarchy | Start with the task. Put its current state beside the control it affects. Group related controls with space and a shared edge. | A working draft, saved projects and recovery each have distinct roles. |
| Choice | Give the next available action primary emphasis. Preserve alternate routes and keyboard order. Show a selection with words or a mark as well as colour. | Offer connection, an offline layout and saved work on first use. |
| Safety | Keep destination, effect and Stop visible during output. Keep preview, requested changes and acknowledged device state distinct. | A paused song can still be driving the lights. |
| Recovery | Explain what happened and how to continue at the point of failure. Respect cancellation. Return focus after dismissal and preserve unsaved work. | Retry an export or save the draft elsewhere. A recovery copy does not mean a project was saved. |
| Feedback | Use the shared focus ring and short colour transitions. Respect reduced motion. Show success only after confirmation. | A press acknowledges input. A successful copy acknowledges the result. |
| Status | Use a familiar icon alongside short text. Keep decorative icons out of the accessible name. Avoid colour as the only cue. | A clock marks automatic recovery. Keep Unsaved beside the project name until the save succeeds. |
| Empty results | Give people an action that gets them unstuck. Put the action where the results would be and return focus after clearing filters. | Clear filters restores the full list without changing a project. |
| Guidance | Ask which decision each sentence helps someone make. Remove instructions that repeat visible controls. Keep warnings, consequences and recovery steps at the point of choice. | Name the difference between Calm and Active where people choose the response to sound. |

**Before changing a screen**, list its actions, alternate entry points, shortcuts and recovery paths. Collapse repeated descriptions while retaining controls, accessible names, warnings, data and behaviour. Distinguish the first visit from returning to ongoing work. A real state change may justify a different action.

**Check the result** at desktop width and on a phone, including 320 × 700. Try keyboard and touch, long names, a fresh draft, cancellation, failure and retry. Confirm that focus, Stop and the active selection remain reachable when scrolling. Use the isolated Studio design tests in `lightweaver/tests/studio-design-groups.spec.ts` alongside direct visual inspection. A screenshot cannot establish persistence or physical playback.

## Right-hand panels

Treat each docked column as a continuous stack. Align the title bars and use a single shared edge. Keep an object's name, current state and actions together. Place strip settings directly below the wiring rows and keep notices and totals at the foot.

- Let control groups open to their content height. When the stack exceeds the available space, scroll the column. Keep independent scrolling for long collections such as Layers and Swatches, intentionally resized panels, and constrained floating windows.
- Open just enough of the column to expose the requested controls. Leave the canvas, neighboring column and tools above the fold steady. Give spare space to the last open panel.
- Preserve explicit heights, tab order, saved workspaces, floating panels and the icon rail. Keep actions next to headers independently operable. Folding a group must preserve edits.
- Verify the small-window case, keyboard focus, double-clicks, divider drags, reduced motion, saved layouts and the production build. Check that the second click still lands on the same target.

## Change this → this changes

| Token in v3-styles.css | What changes |
|---|---|
| `--action-fill`, `--action-edge`, `--action-ink` | every main button (Pair this card, Set up this card, Save, Install, Play) |
| `--control-selected*` | every selected chip, segment and toggle (colour order, filters, view switches) |
| `--accent*` | olive text links, lines, small markers, layout highlights |
| `--layer-1` | the "live on the piece" colour and the first layer |
| `--bg-*`, `--border*`, `--text-*` | every ground, edge and text colour in Studio and on the card's page |
| `--focus-ring` | keyboard focus everywhere |

## Not yet on the master file

- The owner remote (`client.html`, `src/client/`) keeps its own cream-and-gold palette.
- Type sizes and corner radii now read from the master. Spacing (padding and gaps) is still typed per screen; the guard's ceilings only go down from here.
- Tap-size buttons (--lw-tap) follow --control-h: 32px desktop, 36px phone, 44px other touch screens (Adrian, 2026-12-02).

Map: .impeccable/surfaces/layout-inspector.md
