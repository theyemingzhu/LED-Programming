// "Describe a mood": reads plain words such as "candlelit temple at dusk" into
// colors, a kind of movement, a pace and a brightness. Pure, and it works from
// the word list below: nothing is sent anywhere and it needs no service or key.
//
// A concept is one idea with every word that means it. What it can say:
//   p      palettes, the most fitting first (MOOD_PALETTES)
//   m      kinds of movement (the shapes in lib/exploreGenerator.js)
//   pace   -2 almost still ... 2 lively
//   light  -2 very dim ... 2 bright
//   looks  bank patterns that already show this idea, the best first
//   not    more palettes that hold this color, left out when it is refused
// To teach it a word, add the word to a concept, or add a concept.

const pal = (name, ...colors) => Object.freeze({ name, colors: Object.freeze(colors) });

/** Five colors each, dark end first. Whites stay warm: a pale LED reads cold on wood. */
export const MOOD_PALETTES = Object.freeze({
  candle: pal('Candle', '#1a0600', '#6a1f02', '#c85a0a', '#ff9a28', '#ffc870'),
  ember: pal('Ember', '#140200', '#5a0c00', '#b82a02', '#ff6a10', '#ffb040'),
  gold: pal('Gold', '#1e0d00', '#7a4204', '#d08a14', '#ffb836', '#ffd884'),
  copper: pal('Copper', '#1a0a04', '#6a2c12', '#b86430', '#e8965a', '#ffc896'),
  dusk: pal('Dusk', '#12081f', '#43204f', '#93355f', '#e0694c', '#ffb46a'),
  dawn: pal('Dawn', '#1c0a24', '#6a2a5a', '#d8607a', '#ff9e7a', '#ffd9a0'),
  sunset: pal('Sunset', '#1c0630', '#7a1650', '#e2453a', '#ff9a3c', '#ffd88a'),
  night: pal('Night', '#04061a', '#121a4a', '#2c3f92', '#6a86d8', '#c4d2f4'),
  moon: pal('Moon', '#060a18', '#1e2a4c', '#4a6294', '#9db4dc', '#f0e6d0'),
  storm: pal('Storm', '#080812', '#262444', '#4c4880', '#7f92c8', '#dfe2f0'),
  sea: pal('Sea', '#00101e', '#033c5c', '#0b7c9c', '#3cc0c0', '#b8f0dc'),
  deep: pal('Deep', '#00061a', '#02204c', '#04508a', '#0c96b4', '#6ee8d8'),
  lagoon: pal('Lagoon', '#021a1a', '#07544e', '#12a08c', '#64dcb4', '#dcf8d0'),
  forest: pal('Forest', '#04120a', '#12401c', '#3a7a26', '#8ea834', '#f0cc68'),
  moss: pal('Moss', '#0a1204', '#2c4a10', '#5e8a1e', '#a4c040', '#ecec94'),
  jade: pal('Jade', '#021a14', '#07503c', '#12a077', '#6fe0a0', '#e0ffd0'),
  aurora: pal('Aurora', '#020c14', '#064a48', '#14b886', '#6cf0a8', '#a884ff'),
  rose: pal('Rose', '#1e0610', '#6a1636', '#cc4068', '#ff8a92', '#ffd0bc'),
  blossom: pal('Blossom', '#1e0a18', '#6e2a50', '#d8648e', '#ffa0b4', '#ffdccc'),
  wine: pal('Wine', '#140208', '#4a0618', '#96102c', '#dc3c3c', '#ffa878'),
  ruby: pal('Ruby', '#160002', '#5c0208', '#b80c16', '#ff3a2a', '#ff9a78'),
  violet: pal('Violet', '#0e0420', '#341062', '#6c2cb4', '#a868ec', '#e4c0ff'),
  orchid: pal('Orchid', '#1a0424', '#5a1170', '#b536b8', '#ff78c8', '#ffd0e4'),
  frost: pal('Frost', '#04101c', '#184868', '#4c94bc', '#a0d4e8', '#f0f0e4'),
  linen: pal('Linen', '#1e100a', '#6c442c', '#c08a5c', '#ecc494', '#ffe8cc'),
  smoke: pal('Smoke', '#0a0808', '#34282c', '#766068', '#b8a09c', '#ecdccc'),
  desert: pal('Desert', '#200c04', '#7c3412', '#c86c30', '#eca860', '#ffdca4'),
  autumn: pal('Autumn', '#1c0602', '#76200a', '#c44a0c', '#eea022', '#c8b04a'),
  neon: pal('Neon', '#0c0226', '#5010a4', '#e01c94', '#ff5cac', '#3ce4f4'),
  carnival: pal('Carnival', '#22064a', '#c81c74', '#ff6a24', '#ffcc3c', '#24c4a4'),
});

const C = (words, p = [], m = [], { pace = 0, light = 0, looks = [], not = [] } = {}) => ({
  words: words.split(',').map(word => word.trim()), p, m, pace, light, looks, not,
});

// Words with a space are read as one idea before the single words are.
const CONCEPTS = [
  // Light and fire
  C('candle, candlelit, candlelight, taper, wick, flame, flicker, flickering', ['candle'], ['glow', 'sparks'], { pace: -1, light: -1, looks: ['candle-cluster', 'votive-wall', 'candle-draught', 'tea-lights', 'shadow-play'] }),
  C('tea light, tea lights, votive, altar', ['candle'], ['sparks'], { pace: -1, light: -1, looks: ['tea-lights', 'votive-wall'] }),
  C('lantern, paper lantern, sky lantern, chinese new year, lamp, lamplight, lamplit', ['candle', 'sunset'], ['glow', 'drift'], { pace: -1, looks: ['paper-lantern', 'sky-lanterns', 'moroccan-lantern', 'oil-lamp'] }),
  C('fire, bonfire, blaze, burning, inferno, campfire, torch', ['ember'], ['haze', 'sparks'], { pace: 1, light: 1, looks: ['woodfire', 'campfire', 'forge', 'burning-edge'] }),
  C('hearth, fireplace, fireside, stove, log cabin, cabin, chalet, hygge, cozy, cosy, snug', ['ember', 'candle'], ['glow', 'haze'], { pace: -1, looks: ['hearth', 'firelight', 'ember-bed', 'fire-to-embers', 'woodfire'] }),
  C('ember, coal, ash, smolder, smoulder, smouldering', ['ember'], ['haze', 'glow'], { pace: -1, light: -1, looks: ['ember-bed', 'breathing-coals', 'embers-drifting', 'burning-edge'] }),
  C('lava, volcano, volcanic, magma, molten', ['ember', 'ruby'], ['haze', 'tide'], { light: 1, looks: ['lava-flow', 'lava-lamp', 'forge', 'ember-bed'] }),
  C('forge, blacksmith, iron, furnace', ['ember'], ['glow', 'sparks'], { light: 1, looks: ['forge', 'ember-bed'] }),
  C('firework, celebration, celebrate, new year, diwali, fourth of july', ['carnival', 'gold'], ['sparks'], { pace: 1, light: 1, looks: ['slow-fireworks', 'willow-gold', 'champagne'] }),
  C('glow, glowing, aglow, illuminated, luminous, radiant', [], ['glow'], { looks: ['inhale', 'sunburst'] }),
  C('sparkle, sparkling, glitter, glittering, twinkle, twinkling, shimmer, shimmering, glint, sparkly, fairy, fairies, fairytale, magic, magical, enchanted, whimsical', [], ['sparks'], { looks: ['warm-twinkles', 'fairy-lights', 'champagne', 'snow-globe'] }),
  C('sun, sunny, sunshine, sunlight, sunlit, noon, midday, summer, summery', ['gold'], ['glow', 'drift'], { light: 2, looks: ['sunburst', 'canopy', 'raking-light', 'sundial', 'solar'] }),
  C('golden hour, late afternoon, afternoon, low sun, honey, honeyed, amber, syrup, whisky, whiskey, caramel, bourbon', ['gold', 'candle'], ['drift', 'tide'], { looks: ['golden-hour', 'liquid-amber', 'raking-light', 'honeycomb', 'heartwood'] }),
  C('lightning, thunder, thunderstorm, storm, stormy, tempest', ['storm'], ['haze', 'sparks'], { light: -1, looks: ['distant-storm', 'smoke'] }),
  C('neon, city, tokyo, cyberpunk, nightclub, club, arcade, electric, synthwave, retro, disco, eighties, 80s, futuristic, sci-fi', ['neon'], ['tide', 'drift'], { pace: 1, light: 1, looks: ['fiber-optic', 'glitter', 'prism', 'kaleido'] }),
  // Time of day and season
  C('dusk, twilight, gloaming, nightfall, evening, blue hour', ['dusk'], ['drift', 'haze'], { pace: -1, light: -1, looks: ['afterglow', 'windows-at-dusk', 'sky-lanterns', 'cherry-blossom'] }),
  C('sunset, sundown, afterglow', ['sunset', 'dusk'], ['drift'], { pace: -1, looks: ['afterglow', 'raking-light', 'golden-hour', 'sunrise-horizon'] }),
  C('dawn, sunrise, daybreak, morning, awakening, waking, new beginning, beginning, hope, hopeful, birth, optimistic', ['dawn'], ['glow', 'drift'], { pace: -1, looks: ['sunrise', 'sunrise-horizon', 'inhale', 'lotus'] }),
  C('night, midnight, nocturnal, nighttime, dark, darkness, shadow, shadowy, noir', ['night'], ['haze', 'glow'], { pace: -1, light: -2, looks: ['shadow-play', 'moonrise', 'eclipse', 'night-light'] }),
  C('bedtime, sleep, sleepy, asleep, lullaby, nursery, dream, dreamy, dreaming, drowsy', ['violet', 'moon'], ['haze', 'glow'], { pace: -2, light: -2, looks: ['night-light', 'moonrise', 'silk', 'zen'] }),
  C('spring, springtime, blossom, cherry, cherry blossom, sakura, petal, bloom, blooming, peony', ['blossom'], ['drift', 'glow'], { looks: ['cherry-blossom', 'lotus', 'silk'] }),
  C('autumn, fall leaves, harvest, october, november, maple, thanksgiving, pumpkin', ['autumn'], ['drift', 'haze'], { looks: ['autumn-leaves', 'canopy', 'liquid-amber', 'heartwood'] }),
  C('winter, wintry, snow, snowy, snowfall, blizzard', ['frost'], ['sparks', 'drift'], { pace: -1, looks: ['lamplight-snow', 'first-frost', 'snowfield', 'snow-globe'] }),
  C('ice, icy, frost, frosty, frozen, arctic, glacier, glacial, polar, cold, chilly, cool, crisp', ['frost'], ['drift', 'glow'], { looks: ['first-frost', 'iceberg', 'ice', 'crystal'] }),
  C('christmas, xmas, holiday, festive, yule, advent, santa', ['ruby', 'forest', 'gold'], ['sparks', 'glow'], { looks: ['fairy-lights', 'warm-twinkles', 'lamplight-snow', 'carousel'] }),
  C('halloween, haunted, spooky, ghost, ghostly, eerie, witch, gothic, vampire', ['violet', 'ember'], ['haze'], { light: -1, looks: ['smoke', 'eclipse', 'distant-storm', 'burning-edge'] }),
  // Sky
  C('star, starry, starlight, starlit, stargazing, constellation', ['night', 'moon'], ['sparks'], { pace: -1, light: -1, looks: ['milky-way', 'constellation', 'starfield', 'warm-twinkles'] }),
  C('galaxy, space, cosmic, cosmos, universe, nebula, milky way, astral, celestial, interstellar', ['violet', 'night'], ['haze', 'sparks'], { pace: -1, looks: ['milky-way', 'galaxy', 'nova', 'constellation'] }),
  C('meteor, comet, shooting star', ['night', 'gold'], ['sparks', 'tide'], { looks: ['meteor-shower', 'comet', 'willow-gold'] }),
  C('moon, moonlight, moonlit, lunar, full moon, silver, silvery', ['moon'], ['glow', 'tide'], { pace: -1, light: -1, looks: ['moonrise', 'moon-path', 'tide'] }),
  C('eclipse, corona', ['ember', 'night'], ['glow'], { light: -1, looks: ['eclipse'] }),
  C('aurora, northern lights, borealis, iceland, norway', ['aurora'], ['tide', 'haze'], { looks: ['northern', 'aurora-borealis', 'aurora-curtain'] }),
  C('sky, cloud, cloudy, air, airy, breeze, breezy, wind, windy, floating, weightless, feather', ['moon', 'frost'], ['haze', 'drift'], { pace: -1, looks: ['silk', 'incense', 'inhale', 'watercolor'] }),
  C('fog, foggy, mist, misty, haze, hazy, smoke, smoky, steam, vapor, vapour', ['smoke', 'moon'], ['haze'], { pace: -1, light: -1, looks: ['smoke-haze', 'incense', 'smoke', 'moonrise'] }),
  C('rain, rainy, drizzle, monsoon, raindrop, puddle', ['storm', 'sea'], ['tide', 'sparks'], { light: -1, looks: ['distant-storm', 'waterfall', 'singing-bowl', 'pool-light'] }),
  C('rainbow, colorful, colourful, multicolor, multicolour, psychedelic, trippy, hippie, technicolor, kaleidoscope', ['carnival', 'neon', 'aurora'], ['drift', 'tide'], { light: 1, looks: ['kaleido', 'ribbons', 'mother-of-pearl', 'tie-dye', 'oil-slick'] }),
  // Water
  C('ocean, sea, seaside, marine, coast, coastal, beach, surf, nautical, sailing', ['sea'], ['tide'], { looks: ['tide', 'pool-light', 'moon-path', 'fluid'] }),
  C('deep sea, underwater, abyss, submarine, coral, reef, whale, mermaid, jellyfish, bioluminescent, bioluminescence, aquarium', ['deep', 'lagoon'], ['tide', 'haze'], { pace: -1, light: -1, looks: ['deep-sea', 'jellyfish', 'bioluminescence', 'pool-light'] }),
  C('water, wave, river, stream, lake, pond, pool, spa, spring water, bath, flow, flowing, ripple, rippling, liquid, koi', ['lagoon', 'sea'], ['tide'], { looks: ['pool-light', 'koi-pond', 'singing-bowl', 'moon-path', 'fluid'] }),
  C('waterfall, cascade', ['sea', 'frost'], ['tide'], { pace: 1, looks: ['waterfall', 'willow-gold'] }),
  C('tropical, tropics, caribbean, bali, balinese, hawaii, paradise, island, lagoon', ['lagoon', 'sunset'], ['tide', 'drift'], { looks: ['pool-light', 'canopy', 'koi-pond', 'peacock'] }),
  // Earth and living things
  C('forest, woods, woodland, tree, leaf, leafy, canopy, pine, jungle, rainforest, fern, nature, natural, garden, botanical, green', ['forest'], ['haze', 'drift'], { looks: ['canopy', 'jade', 'koi-pond'], not: ['moss', 'jade', 'aurora', 'lagoon'] }),
  C('firefly, fireflies, glowworm', ['forest', 'moss'], ['sparks'], { pace: -1, light: -1, looks: ['warm-twinkles', 'fairy-lights', 'canopy'] }),
  C('moss, mossy, meadow, grass, grassy, lime, field, fresh', ['moss'], ['drift', 'tide'], { looks: ['canopy', 'jade'] }),
  C('jade, emerald, malachite, stone', ['jade'], ['haze', 'glow'], { looks: ['jade', 'peacock'] }),
  C('desert, sand, sandy, dune, sahara, morocco, moroccan, marrakech, bazaar, egypt, clay, terracotta, canyon, earth, earthy', ['desert', 'copper'], ['drift', 'haze'], { looks: ['sand-dune', 'moroccan-lantern', 'raking-light', 'temple-lattice'] }),
  C('rose, pink, blush, tulip', ['rose', 'blossom'], ['drift', 'glow'], { looks: ['silk', 'cherry-blossom', 'lotus', 'nautilus'], not: ['orchid', 'neon', 'dawn'] }),
  C('flower, floral, bouquet, lotus, marigold, sunflower', ['orchid', 'rose', 'gold'], ['glow', 'drift'], { looks: ['lotus', 'marigold', 'cherry-blossom'] }),
  C('lavender, lilac, violet, wisteria, purple, amethyst, iris', ['violet', 'orchid'], ['drift', 'haze'], { looks: ['jellyfish', 'galaxy', 'silk'], not: ['dusk', 'neon'] }),
  C('peacock, bird, wing, butterfly, dragonfly', ['lagoon', 'orchid'], ['drift', 'glow'], { looks: ['peacock', 'marigold', 'mother-of-pearl'] }),
  C('bee, beehive, honeycomb, hive', ['gold'], ['glow'], { looks: ['honeycomb', 'liquid-amber'] }),
  C('shell, pearl, pearly, opal, iridescent, abalone, nautilus', ['blossom', 'lagoon'], ['drift', 'haze'], { looks: ['mother-of-pearl', 'nautilus', 'crystal'] }),
  C('wood, wooden, timber, oak, cedar, bark, grain, rustic, farmhouse', ['copper', 'candle'], ['drift', 'glow'], { looks: ['heartwood', 'raking-light', 'firelight'] }),
  // Places and makers
  C('temple, shrine, sacred, holy, spiritual, spirit, divine, pagoda, monastery, ceremony, ceremonial, ritual, blessing, prayer, pray, reverent', ['candle', 'gold'], ['glow', 'haze'], { pace: -2, looks: ['temple-lattice', 'incense', 'votive-wall', 'singing-bowl', 'kintsugi'] }),
  C('church, chapel, cathedral, stained glass, mosque', ['candle', 'ruby'], ['glow'], { pace: -1, looks: ['rose-window', 'votive-wall', 'temple-lattice'] }),
  C('mandala, chakra, yoga, meditation, meditate, meditative, zen, mindful, stillness, breath, breathe, breathing', ['violet', 'gold'], ['glow'], { pace: -2, looks: ['inhale', 'singing-bowl', 'lotus', 'mandala', 'zen'] }),
  C('incense, sandalwood, perfume', ['copper', 'smoke'], ['haze'], { pace: -2, light: -1, looks: ['incense', 'smoke-haze'] }),
  C('tea, tea house, teahouse, chai, oolong, japanese, japan, kyoto, ryokan, wabi sabi, kintsugi', ['copper', 'jade', 'blossom'], ['haze', 'drift'], { pace: -2, looks: ['tea-steeping', 'kintsugi', 'paper-lantern', 'koi-pond', 'cherry-blossom'] }),
  C('india, indian, hindu, sari, spice, spicy, saffron, turmeric', ['sunset', 'gold', 'ruby'], ['glow', 'drift'], { looks: ['marigold', 'mandala', 'temple-lattice'] }),
  C('palace, royal, regal, king, queen, luxury, luxurious, opulent, elegant, refined, art deco, deco, sophisticated, glamour, glamorous, gatsby', ['gold', 'wine'], ['drift', 'sparks'], { pace: -1, looks: ['lacquer', 'champagne', 'silk', 'kintsugi', 'sunburst'] }),
  C('wine, burgundy, velvet, velvety, cellar, jazz, speakeasy, bar, lounge, opera, theater, theatre', ['wine', 'copper'], ['drift', 'glow'], { pace: -1, light: -1, looks: ['lacquer', 'silk', 'edison-bulbs', 'afterglow'] }),
  C('library, study, antique, vintage, nostalgic, nostalgia, old, memory, sepia', ['copper', 'linen'], ['glow', 'drift'], { pace: -1, looks: ['edison-bulbs', 'oil-lamp', 'heartwood', 'raking-light'] }),
  C('party, birthday, dance, dancing, carnival, festival, circus, fair, fiesta, fun, playful, joy, joyful, happy, cheerful, laughter, kids, children', ['carnival', 'sunset'], ['sparks', 'tide'], { pace: 1, light: 1, looks: ['carousel', 'slow-fireworks', 'ribbons', 'champagne', 'marigold'] }),
  C('champagne, prosecco, bubbles, bubbly, toast', ['gold', 'linen'], ['sparks'], { looks: ['champagne', 'bubble'] }),
  C('wedding, bride, bridal, anniversary', ['linen', 'blossom'], ['sparks', 'glow'], { pace: -1, looks: ['champagne', 'silk', 'fairy-lights', 'cherry-blossom'] }),
  C('restaurant, dinner, dining, cafe, bistro, hotel, lobby', ['candle', 'copper'], ['glow', 'drift'], { pace: -1, looks: ['edison-bulbs', 'tea-lights', 'liquid-amber'] }),
  C('silk, satin, fabric, cloth, ribbon, soft fabric', ['rose', 'linen'], ['drift'], { looks: ['silk', 'ribbons', 'shibori'] }),
  C('indigo, denim, shibori, ink, inky', ['night', 'deep'], ['haze', 'drift'], { looks: ['shibori', 'inkdrop'] }),
  // Feelings
  C('calm, calming, peace, peaceful, serene, serenity, tranquil, tranquility, quiet, still, relaxing, relaxed, relax, soothing, restful, rest, gentle, soft, softly, tender, healing, balance, harmony', [], ['glow', 'drift'], { pace: -2, looks: ['inhale', 'silk', 'incense', 'singing-bowl'] }),
  C('love, loving, romantic, romance, valentine, intimate, sensual, passion, passionate, sexy, date night', ['rose', 'wine'], ['glow', 'drift'], { pace: -1, light: -1, looks: ['silk', 'lacquer', 'lotus', 'candle-cluster'] }),
  C('sad, melancholy, melancholic, lonely, longing, wistful, grief, mourning, remembrance, blue mood', ['storm', 'moon'], ['haze', 'tide'], { pace: -2, light: -1, looks: ['moon-path', 'shibori', 'distant-storm'] }),
  C('mysterious, mystery, mystic, mystical, secret, moody, brooding, dramatic, drama, intense', ['violet', 'wine'], ['haze', 'glow'], { light: -1, looks: ['eclipse', 'shadow-play', 'distant-storm', 'kintsugi'] }),
  C('angry, anger, rage, fierce, wild, powerful, power, strong, bold, warrior, dragon', ['ruby', 'ember'], ['tide', 'haze'], { pace: 1, light: 1, looks: ['forge', 'woodfire', 'lacquer', 'solar'] }),
  C('energetic, energy, energizing, energising, vibrant, vivid, uplifting, exciting, dynamic, focus, alert', ['carnival', 'gold'], ['tide', 'sparks'], { pace: 2, light: 2, looks: ['sunburst', 'ribbons', 'carousel', 'solar'] }),
  C('warm, warmth, warmly, home, homely, welcoming, comfort, comforting, inviting, toasty', ['candle', 'gold'], ['glow', 'drift'], { looks: ['firelight', 'golden-hour', 'liquid-amber', 'heartwood'] }),
  C('ancient, ruin, primal, tribal, cave, myth, mythical, legend', ['ember', 'desert'], ['haze', 'glow'], { light: -1, looks: ['shadow-play', 'temple-lattice', 'burning-edge'] }),
  C('simple, minimal, minimalist, clean, pure, purity, scandinavian, nordic, modern', ['linen', 'moon'], ['drift'], { pace: -1, looks: ['inhale', 'raking-light', 'gradient'] }),
  C('crystal, diamond, gem, jewel, jeweled, glass, prism', ['frost', 'orchid'], ['sparks', 'drift'], { looks: ['crystal', 'mother-of-pearl', 'rose-window', 'prism'] }),
  // Colors
  C('red, scarlet, crimson, ruby, cardinal', ['ruby'], [], { looks: ['lacquer'], not: ['ember', 'wine', 'autumn', 'carnival'] }),
  C('orange, tangerine, apricot, peach, peachy', ['sunset', 'candle'], [], { looks: ['marigold', 'autumn-leaves'], not: ['ember', 'autumn', 'desert', 'copper'] }),
  C('yellow, gold, golden, brass, lemon, mustard', ['gold'], [], { looks: ['golden-hour', 'willow-gold', 'kintsugi', 'honeycomb'], not: ['candle'] }),
  C('copper, bronze, rust, rusty, brown, chocolate, coffee, cinnamon', ['copper'], [], { looks: ['copper-shimmer', 'heartwood'] }),
  C('blue, navy, cobalt, sapphire, azure', ['night', 'sea'], [], { looks: ['shibori', 'interference', 'deep-sea'], not: ['moon', 'storm', 'deep', 'frost'] }),
  C('teal, turquoise, aqua, cyan', ['lagoon'], [], { looks: ['pool-light', 'peacock', 'bioluminescence'] }),
  C('magenta, fuchsia, plum, orchid, berry', ['orchid'], [], { looks: ['jellyfish', 'lotus'] }),
  C('white, ivory, cream, creamy, linen, beige, neutral, pale', ['linen'], [], { looks: ['silk', 'champagne'] }),
  C('gray, grey, slate, concrete, charcoal, black', ['smoke'], [], { light: -1, looks: ['smoke-haze', 'smoke', 'eclipse'] }),
  // How it moves and how bright it is
  C('slow, slowly, slower, unhurried, lazy, drifting, drift', [], ['drift'], { pace: -2 }),
  C('fast, quick, faster, lively, busy, rapid', [], ['tide'], { pace: 2 }),
  C('pulse, pulsing, heartbeat', [], ['glow'], { looks: ['inhale', 'forge'] }),
  C('dim, faint, subtle, low light, muted', [], [], { light: -2 }),
  C('bright, brilliant, dazzling, brighter', [], [], { light: 2 }),
];

const FILLER = new Set(('a an the of at in on with and or by for to from into over under through like as is it its my your our their this that these those some very really quite so more most '
  + 'bit little lot feel feels feeling mood look looks looking vibe vibes atmosphere something thing kind sort want i we me make give please light lights lighting color colors colour colours tone tones pattern patterns '
  + 'inside outside during after before between around near while where when who just but be being are was one two big small large tiny long short beautiful pretty nice lovely room house place piece day time').split(' '));
const NEGATIONS = new Set(['no', 'not', 'without', 'never', 'less', 'avoid', 'nothing', "don't", 'dont', "isn't", 'isnt', 'minus']);

const WORDS = new Map();
const PHRASES = [];
CONCEPTS.forEach((concept, index) => concept.words.forEach(word => {
  if (word.includes(' ')) PHRASES.push({ parts: word.split(' '), index });
  else if (!WORDS.has(word)) WORDS.set(word, index);
}));
PHRASES.sort((a, b) => b.parts.length - a.parts.length);

/** Every bank pattern the word list names, for the test that keeps them real. */
export const moodLookIds = () => [...new Set(CONCEPTS.flatMap(concept => concept.looks))];
export const moodPaletteIds = () => [...new Set(CONCEPTS.flatMap(concept => concept.p))];

// "candles" -> "candle", "berries" -> "berry", "glimmering" -> "glimmer", "peacefully" -> "peaceful".
function endingsOff(word) {
  const forms = [];
  if (word.endsWith("'s")) forms.push(word.slice(0, -2));
  if (word.endsWith('ies')) forms.push(`${word.slice(0, -3)}y`);
  if (word.endsWith('ves')) forms.push(`${word.slice(0, -3)}f`);
  if (word.endsWith('es')) forms.push(word.slice(0, -2));
  if (word.endsWith('s')) forms.push(word.slice(0, -1));
  if (word.endsWith('lit')) forms.push(word.slice(0, -3));
  if (word.endsWith('ness')) forms.push(word.slice(0, -4));
  for (const ending of ['ing', 'ed', 'er', 'est', 'ly', 'y', 'ish']) {
    if (!word.endsWith(ending)) continue;
    const stem = word.slice(0, -ending.length);
    forms.push(stem, `${stem}e`);
    if (stem.length > 3 && stem.at(-1) === stem.at(-2)) forms.push(stem.slice(0, -1));
  }
  return forms.filter(form => form.length > 2);
}

// One letter wrong, missing, extra or two swapped, for words long enough that this is a slip and not another word.
function oneSlip(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  if (a.length === b.length) {
    return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  }
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

function conceptOf(word) {
  if (WORDS.has(word)) return WORDS.get(word);
  for (const form of endingsOff(word)) if (WORDS.has(form)) return WORDS.get(form);
  if (word.length >= 6) for (const [known, index] of WORDS) if (known.length >= 6 && known[0] === word[0] && oneSlip(word, known)) return index;
  return -1;
}

const add = (map, key, value) => map.set(key, (map.get(key) || 0) + value);
const ranked = map => [...map].filter(([, score]) => score > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([id, score]) => ({ id, score }));
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/**
 * What a sentence says about light:
 * { known: [words], unknown: [words], palettes, moves, looks: [{ id, score }], pace, light, seed }
 * or null when no word in it is known. A word after "no" or "not" takes that
 * idea away ("fire, no red", "not too bright").
 */
export function readMood(text) {
  const tokens = String(text || '').toLowerCase().replace(/[’‘]/g, "'").replace(/([,.;!?])/g, ' $1 ')
    .split(/[^a-z0-9'\-,.;!?]+/).filter(Boolean).slice(0, 80);
  const found = []; const unknown = [];
  let taking = false;
  for (let i = 0; i < tokens.length; i += 1) {
    const word = tokens[i];
    if (/^[,.;!?]$/.test(word)) { taking = false; continue; }
    if (word === 'but') { taking = false; continue; }
    if (NEGATIONS.has(word)) { taking = true; continue; }
    const phrase = PHRASES.find(({ parts }) => parts.every((part, k) => tokens[i + k] === part || tokens[i + k] === `${part}s`));
    if (phrase) {
      found.push({ word: tokens.slice(i, i + phrase.parts.length).join(' '), index: phrase.index, taking });
      i += phrase.parts.length - 1;
      taking = false;
      continue;
    }
    if (FILLER.has(word) || word === 'too' || word === 'any' || word === 'much') continue;
    // "slow-moving", "candle-lit": read as one word first, then in parts.
    const parts = conceptOf(word) < 0 && word.includes('-') ? word.split('-').filter(part => part && !FILLER.has(part)) : [word];
    for (const part of parts) {
      const index = conceptOf(part);
      if (index < 0) { if (/[a-z]{2}/.test(part) && !unknown.includes(part)) unknown.push(part); } else found.push({ word: part, index, taking });
    }
    taking = false;
  }
  if (!found.length) return null;

  const palettes = new Map(); const moves = new Map(); const looks = new Map();
  let pace = 0; let light = 0;
  const seen = new Set();
  for (const { index, taking: away } of found) {
    const key = `${index}${away}`;
    if (seen.has(key)) continue; // "calm, peaceful, serene" is one idea, not three votes
    seen.add(key);
    const concept = CONCEPTS[index];
    const weight = away ? -4 : 1;
    concept.p.forEach((id, k) => add(palettes, id, weight * (1 - k * 0.3)));
    if (away) concept.not.forEach(id => add(palettes, id, weight));
    concept.m.forEach((id, k) => add(moves, id, weight * (1 - k * 0.3)));
    concept.looks.forEach((id, k) => add(looks, id, weight * (1 - k * 0.12)));
    pace += away ? -Math.sign(concept.pace) : concept.pace;
    light += away ? -Math.sign(concept.light) : concept.light;
  }
  let seed = 2166136261;
  for (const { word } of found) for (const letter of word) seed = Math.imul(seed ^ letter.charCodeAt(0), 16777619) >>> 0;
  return {
    known: [...new Set(found.map(item => (item.taking ? `no ${item.word}` : item.word)))],
    unknown,
    palettes: ranked(palettes), moves: ranked(moves), looks: ranked(looks),
    // Taken away, by name, so nothing chosen later brings them back.
    avoid: [...palettes].filter(([, score]) => score < 0).map(([id]) => id),
    avoidMoves: [...moves].filter(([, score]) => score < 0).map(([id]) => id),
    avoidLooks: [...looks].filter(([, score]) => score < 0).map(([id]) => id),
    pace: clamp(pace, -2, 2), light: clamp(light, -2, 2), seed,
  };
}

export const MOOD_EXAMPLES = Object.freeze(['candlelit temple at dusk', 'moonlight on the sea', 'autumn forest, warm and slow', 'quiet snow by lamplight']);
