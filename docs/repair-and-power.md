# Find a dead light, and the power sheet

Two windows in Layout, File menu. A piece's own page (Home, Artworks) opens them too.
Both only read the project. Web app only: the card's own copy of Studio leaves them out.

## Find a dead light (`#screen=layout&bench=repair`)

1. **What do you see?** Six choices. "Nothing lights up", "the far end is dim" and
   "flicker" go straight to what to check.
2. **Which strip?** Click it in the picture or the list.
3. **Are all the white lights on?** Half of what is left is white, the rest blue. Each
   answer halves it: 200 lights take about nine looks. Back undoes one answer.
4. **The place and what to do.** The light's number, counted from the end where the data
   wire comes in, and the repair for this kind of strip. If every light answers, it says
   so and points at the light count.

With a card connected each question is on the real lights, as live frames at the Wiring
marker's low level. Nothing is saved, and the card's look returns on Close. Without a
card the guide still works from the picture. Code: `lib/faultFinder.js`.

## Power sheet (`#screen=layout&bench=power`)

One page: the piece with numbered feed points, a table (where, amps, wire, fuse) and the
assumptions. Solid points are for most looks; open circles are extra, for a piece that is
often all white. "From behind" turns the drawing over for wiring.

How it is worked out (`lib/powerPlan.js`):

- The drop along evenly spread lights is `I x R x L^2 / 2`. R is 0.2 ohm a meter, plus and
  minus together, which reproduces the published reach of 5 V strip (60 a meter, all
  white: 1 to 1.5 m from one end). The furthest light may lose 10% of the voltage.
- One end of a strip is fed at most 4 A. Between two feeds the lights are shared, so the
  gap may be twice the reach. Joints between strips are used before a cut inside one.
- 12 mA a light for WS2815 and 50 mA for WS2812B at full white, or what the maker typed.
- Feed wires are sized for 2 m and a 5% drop; the fuse always protects the wire.
- A strip wired in parallel gets its own feed and counts for power.

It is advice. It never blocks a save, dims a light or reaches the card.
Sources: [QuinLED power injection guide](https://quinled.info/the-ultimate-led-strip-power-injection-guide/),
[single-end injection](https://applied-ee.github.io/embedded/docs/led-systems/power-injection/single-end-injection/).

Not measured on a real strip yet.
