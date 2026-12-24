# Make a film

File, Make a film (or Build, Make a film; address `#screen=layout&film=open`) shows the
piece lit on a wall and saves it as a video or a picture for a client. It reads the
project and changes nothing in it. What is chosen there is kept per project in this
browser (`lw_film_v1:<project id>`). The card's own copy of Studio leaves it out.

How a picture is made, in `lightweaver/src/lib/film/`:

- `filmScene.js`: real sizes in millimetres from the Build order: sheets of 6 mm wood, a
  gap where lights sit, the distance from the wall, and which way every LED faces. With no
  wood and no Build order, strips face the person.
- `filmLights.js`: the colour of every LED at a time, from the same pattern renderer,
  Timeline and overlays as the Layout canvas. It never reads the clock, so a slow computer
  makes the same film as a fast one.
- `filmRenderer.js`, `filmShaders.js`: WebGL2. Light falls on each surface through the cuts
  of the sheets in between, then the camera looks at real thickness. One exposure is set
  per film, so brightness never pumps. A dim pattern is therefore exposed up, as a camera
  would do: the film shows what a look is like, not how many lumens it gives.
- `filmShots.js`: the camera moves. `filmPlan.js`: choices, sizes, fades.
- `filmEncoder.js`, `mp4.js`: the browser's own H.264 encoder and a small MP4 writer. A
  browser without H.264 makes VP9 and the window says that some phones cannot play it.

Limits: a Moment that is a recording plays the open arrangement instead; the front eight
sheets are drawn; no sound track.
