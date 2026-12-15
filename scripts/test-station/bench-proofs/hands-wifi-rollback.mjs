export default {
  id: 'hands-wifi-rollback',
  title: 'Wrong Wi-Fi password: card rolls back to its old network',
  needs: ['hands', 'usb'],
  handsInstructions: 'Run on the Mac with the card on USB: npm run bench:rig -- --card lw-b0fe81f61b44 --i-hold-the-test-card --wifi-rollback',
  async run() { return { skip: 'needs a person' }; },
};
