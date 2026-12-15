export default {
  id: 'hands-power-pull',
  title: 'Power pulled mid-show: card returns to its saved look',
  needs: ['hands'],
  handsInstructions: 'Unplug the card for 5 s while a look is playing, plug it back in, then run: npm run station:bench -- --only card-status,wall-check',
  async run() { return { skip: 'needs a person' }; },
};
