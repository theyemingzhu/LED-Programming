# Lightweaver

Lightweaver makes light move through an artwork. It has two parts:

- **The Studio**, a website where you design the light: [led.mandalacodes.com](https://led.mandalacodes.com).
- **The card**, a small controller that sits with the artwork and plays the show by itself, with no internet needed.

## The usual order of work

1. **Card:** connect the controller.
2. **Layout:** draw the piece, say where the lights run and how many there are.
3. **Patterns:** give each section its look.
4. **Show:** put the looks in order and set how long each one lasts.
5. **Install:** put it on the card, then watch the real lights to check it.
6. **Save:** keep the project so it can be changed later.

**Lab** is for building new patterns.

Two things are easy to mix up. Saving keeps the design in the Studio. Installing puts it on the artwork. Doing one does not do the other.

## How it connects

It lights Adrian's artworks. Its Studio lives at a Mandala Codes address, but the two are separate projects.

## Guides

- [Build and run a scene](docs/pattern-lab-user-guide.md)
- [Make advanced patterns](docs/pattern-lab-advanced-user-guide.md)

## For whoever works on the code

Read [CLAUDE.md](CLAUDE.md) and [PRODUCT.md](PRODUCT.md) first. The Studio is in `lightweaver/` and the card's own software is in `firmware/`. Merging a change can update the live Studio.
