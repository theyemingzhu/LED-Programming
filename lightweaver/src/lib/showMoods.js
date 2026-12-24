// The moods a show can be made in (lib/showComposer.js). Data only.
//
// Every mood is one harmonised set of colours over the whole piece, so parts
// playing different things still belong together. A ramp runs dark to bright;
// waves and haze move up and down it. `drift` is the field's second colour, a
// close neighbour, for the comp where the colour slowly turns.
//   moves   what the field, the accents and the frame do when all are lit
//   arc     the order the piece opens in (see ARCS in showComposer.js)
//   tempo   1 is a wave every 25 seconds or so; smaller is slower
// To add a mood, add a row: every ramp needs four colours that pass
// `paletteIsTasteful` (checked in artworkShow.test.js).

export const SHOW_MOODS = Object.freeze([
  {
    id: 'hearth', name: 'Hearth', line: 'Coals breathing, warm and low',
    arc: 'outward', tempo: 0.85, moves: { field: 'haze', accent: 'twinkle', frame: 'breathe' },
    ramps: {
      heart: ['#2a0800', '#7a1d02', '#e0650f', '#ffc063'], field: ['#240400', '#6a1003', '#c53a0a', '#ff9030'],
      accent: ['#2a1000', '#7a3a04', '#e09a20', '#ffd98a'], frame: ['#1c0300', '#560a04', '#a82408', '#f47a34'],
      drift: ['#20030a', '#5e0a18', '#b02a2a', '#ff8a50'],
    },
  },
  {
    id: 'golden', name: 'Golden hour', line: 'Light opening out from the middle',
    arc: 'outward', tempo: 1, moves: { field: 'travel', accent: 'travel', frame: 'turn' },
    ramps: {
      heart: ['#2a1600', '#804a00', '#f0a820', '#ffe08c'], field: ['#261000', '#743204', '#d47814', '#ffc050'],
      accent: ['#280c04', '#7c2a10', '#d86434', '#ffb488'], frame: ['#200810', '#601c30', '#b04450', '#f49070'],
      drift: ['#241200', '#6c4004', '#c09020', '#fce070'],
    },
  },
  {
    id: 'forest', name: 'Forest floor', line: 'Moss and fern, with fireflies',
    arc: 'answer', tempo: 0.8, moves: { field: 'haze', accent: 'twinkle', frame: 'turn' },
    ramps: {
      heart: ['#221400', '#6a4604', '#d09a1c', '#ffe08a'], field: ['#041204', '#12450f', '#3f8f22', '#a8dc50'],
      accent: ['#1a1600', '#5a5206', '#b8ae20', '#f4f090'], frame: ['#02100a', '#0a3a26', '#1c7a4e', '#74d09a'],
      drift: ['#061408', '#1d4a1c', '#6a8a1c', '#d8d050'],
    },
  },
  {
    id: 'rosewood', name: 'Rosewood', line: 'Rose and copper, petal by petal',
    arc: 'outward', tempo: 0.9, moves: { field: 'travel', accent: 'twinkle', frame: 'breathe' },
    ramps: {
      heart: ['#240808', '#74261c', '#d87858', '#ffc8a0'], field: ['#20040c', '#641028', '#b83454', '#f48c90'],
      accent: ['#221004', '#6c380c', '#c88438', '#fcd490'], frame: ['#180414', '#4c1040', '#8c2c6c', '#d87cb0'],
      drift: ['#200408', '#661818', '#b84a34', '#f8a070'],
    },
  },
  {
    id: 'water', name: 'Deep water', line: 'Long ripples, edge answering middle',
    arc: 'answer', tempo: 1.1, moves: { field: 'travel', accent: 'twinkle', frame: 'turn' },
    ramps: {
      heart: ['#02161a', '#06505a', '#18a8a8', '#90f0dc'], field: ['#021018', '#053a58', '#0c78a0', '#50d0dc'],
      accent: ['#02180f', '#08583c', '#20b07c', '#a0f4c0'], frame: ['#020a18', '#08285a', '#1850a0', '#60a0e8'],
      drift: ['#021416', '#054a48', '#10908a', '#6ce4c8'],
    },
  },
  {
    id: 'moonrise', name: 'Moonrise', line: 'A rim of light, closing slowly in',
    arc: 'inward', tempo: 0.65, moves: { field: 'travel', accent: 'twinkle', frame: 'breathe' },
    ramps: {
      heart: ['#0c1024', '#2c3c78', '#7f9ce6', '#a9bcf8'], field: ['#060818', '#18245e', '#3c58b8', '#90b0f4'],
      accent: ['#0c0a20', '#3a2c74', '#8a74d0', '#c4b4f8'], frame: ['#040a1a', '#0e2c5a', '#2468a0', '#70bce0'],
      drift: ['#0a061c', '#301a62', '#6c48b4', '#b89af0'],
    },
  },
]);

export const moodById = id => SHOW_MOODS.find(mood => mood.id === id) || SHOW_MOODS[0];
