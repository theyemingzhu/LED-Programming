// The guide for someone who lives with a piece: four short pages, a few
// numbered steps each. Pure data and two small functions; the component only
// draws what this returns.
//
// Every step names the exact words the person will see on a button or a line,
// read off the code that draws it: PieceRemote.jsx, PlacePanel.jsx,
// CustomerPieceHome.jsx, CheckForNewVersion.jsx, lib/versionCheck.js,
// lib/cardProjectLink.js, CardPushControl.jsx, lw-flash.jsx, and for the card's
// own network the firmware's LightweaverWeb.cpp. Change a step only together
// with the screen it describes. A step that differs by browser has two forms:
//   open     what to do where this browser can reach the piece
//   blocked  what to do on an iPhone, an iPad or in Safari, where the website
//            cannot reach a piece (see lib/cardPicker.js directProbingBlocked
//            and components/pieces/PieceRemote.jsx)
// A form that is null leaves the step out for that browser.

const PAGES = [
  {
    id: 'lights',
    tab: 'Lights',
    title: 'Using the lights',
    intro: '',
    steps: [
      'Join the same Wi-Fi as your piece. On Your pieces, press its name to open it.',
      {
        open: 'Press a look in the grid to play it.',
        blocked: 'The page says to open the piece from its own page. Press the button named after your piece, then press a look on that page.',
      },
      {
        open: 'Move the Brightness slider. The change is sent when you let go.',
        blocked: 'On the piece\'s own page, move the Brightness slider.',
      },
      {
        open: 'Press Stay to hold the look that is playing. The button then reads Carry on. Press it to let the piece change by itself again.',
        blocked: 'On the piece\'s own page, use the Lights switch to turn the piece off and on.',
      },
      {
        open: 'A place with two or more pieces shows All together beside its name. Press it, then use Look on all, Brightness on all, Play all and Pause all.',
        blocked: 'All together cannot reach your pieces from this browser. Each row says "open it from its own page". Use the link named after the piece.',
      },
      {
        open: 'Ripple makes a change start at one piece and spread to the others. Choose the first piece under from. A mood, if there is one, sets the look, brightness and playing of every piece at once.',
        blocked: null,
      },
    ],
  },
  {
    id: 'changes',
    tab: 'Changes',
    title: 'When a change is sent',
    intro: 'Your pieces never contact the internet by themselves. A new version only reaches a piece when someone presses a button near it.',
    steps: [
      'Your maker sends a new version. Until then, and after, the piece keeps playing the version it has.',
      {
        open: 'Open Your pieces in Chrome or Edge, on a computer on the same Wi-Fi as the piece.',
        blocked: 'This browser cannot reach the piece from the website. Use a computer with Chrome or Edge on the same Wi-Fi as the piece.',
      },
      'Open the piece. Press the gear named Settings and updates.',
      'Wait for Connected. Press Check for a new version. It answers in one sentence, such as "This piece is up to date. Checked just now."',
      'If a version is waiting, it says "Version 3 is ready." and a button named Load version 3 appears. Press it.',
      'If the page asks for a light test, press Start light test and look at the piece. Then press The lights look correct. If they do not, press No, restore working setup.',
    ],
  },
  {
    id: 'card',
    tab: 'Card update',
    title: 'Updating the card',
    intro: '',
    steps: [
      {
        open: 'Use Chrome or Edge on a computer on the same Wi-Fi as the piece.',
        blocked: 'A card update needs a computer with Chrome or Edge on the same Wi-Fi as the piece. This browser cannot reach the card.',
      },
      'Open the piece, press the gear named Settings and updates, then press Check for a new version.',
      'If a card update is ready, the answer says "A card update is ready." and a button named Update card appears. Press it.',
      'A page headed On this card opens. Press Start secure Wi-Fi update. If the page shows Update over Wi-Fi instead, press that first.',
      'Keep the page open. It shows Preparing card, Sending signed update, Verifying update and Restarting card, then Reconnected.',
      'The card restarts, so the lights stop playing for a short time. The page says the update "Keeps Wi-Fi, project, patterns, wiring, and settings."',
    ],
  },
  {
    id: 'wifi',
    tab: 'Wi-Fi',
    title: 'A new Wi-Fi',
    intro: 'Use this when the Wi-Fi name or password changes, or the piece moves to a new place.',
    steps: [
      'Wait about a minute. A piece that cannot join its Wi-Fi opens a network of its own.',
      'On your phone, join the network named Lightweaver- followed by four letters or numbers. It has no password.',
      'On most phones the piece\'s page opens by itself. If it says the Wi-Fi is not connecting, press Change network.',
      'Press Scan and choose your Wi-Fi under Network. Type its password. The page notes that only 2.4 GHz networks work.',
      'Press Save and join Wi-Fi. When the piece has joined, its own network goes away. Join your home Wi-Fi again on your phone.',
    ],
  },
];

// The pages with each step resolved for this browser.
export function ownerGuidePages({ blocked = false } = {}) {
  return PAGES.map(page => ({
    id: page.id,
    tab: page.tab,
    title: page.title,
    intro: page.intro,
    steps: page.steps
      .map(step => (typeof step === 'string' ? step : (blocked ? step.blocked : step.open)))
      .filter(step => typeof step === 'string' && step.length > 0),
  }));
}

// A short fixed-width hash of the account's stable name, so the browser never
// stores the email itself. Not a secret: it only has to tell accounts apart on
// one browser.
function fingerprint(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

// The localStorage key that remembers the guide was seen, or '' when the
// session names nobody (then the guide is never opened by itself).
export function ownerGuideSeenKey(session) {
  const who = String(session?.username || session?.email || '').trim().toLowerCase();
  return who ? `lightweaver.ownerGuideSeen.v1:${fingerprint(who)}` : '';
}
