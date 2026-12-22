// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Every word the page around a world frame shows, in one place, so the
 * wording can change without touching what the page does.
 *
 * Plain text only: each string is set as text, never as markup. Nothing
 * the page catches is ever shown as it was thrown; what a visitor reads is
 * always one of these.
 */

export const STRINGS = {
  // The bar.
  back: 'Back',
  home: 'Home base',
  go: 'Go',
  addressLabel: 'Address',
  /** Seen only when the field has been emptied: at rest it shows where the visitor is. */
  addressPlaceholder: "Paste a link, or type a place's name",
  fromComputer: 'Open your own model',
  worlds: 'Worlds',
  menu: 'Menu',
  /** The name of the small button the bar leaves behind: its visible words, then what it does. */
  showBar: (visible: string) => `${visible}: show the bar`,
  showBarKey: 'Menu · Esc',
  /** The browser tab: the place, then the product. `place` is empty when the visitor is nowhere. */
  tabTitle: (place: string) => (place === '' ? 'WebVerse' : `${place} · WebVerse`),
  /**
   * Where a world made from the visitor's own file is: said in the bar's
   * field after the file's name, in words that cannot be taken for an
   * address. Being the page's own words, no world may take them for its title.
   */
  onYourComputer: 'On your computer',
  fileOnComputer: (name: string) => `${name}, on your computer`,
  // The same, where the visitor holds a phone: the file is on it. The panel for it says the same as with a mouse.
  fromPhone: 'Open your own model',
  onYourPhone: 'On your phone',
  fileOnPhone: (name: string) => `${name}, on your phone`,
  onlyYouPhone: 'Only you can see it. It is in this tab, on your phone.',
  frameTitle: 'The place you are in',

  // The first visit.
  welcomeHeading: 'You can walk around in here.',
  welcomeLine: 'This is home base. Each door ahead opens into another place.',
  welcomeKeys: 'Click to look around. W A S D or the arrow keys to move. Esc to stop.',
  welcomeTouch: 'Left thumb to move. Right thumb to look.',
  startWalking: 'Start walking',
  /** Said over the world to a visitor who has yet to click it. */
  clickToLook: 'Click anywhere to look around',
  /** What the page says while a place is on its way: `what` is a site's name or the visitor's own file's. */
  opening: (what: string) => `Opening ${what}`,
  openingLobby: 'Opening home base',

  // Coming back.
  welcomeBack: 'Welcome back.',
  /** `name` is the place's own name, empty when it has none that may be shown; `host` is the site it is on. */
  lastTime: (name: string, host: string) => (name === '' ? `Last time you were on ${host}.` : `Last time you were in ${name}, on ${host}.`),
  backTo: (name: string, host: string) => (name === '' ? `Back to ${host}` : `Back to ${name} on ${host}`),
  stayInLobby: 'Stay at home base',

  // The panel of worlds.
  lobbyHeading: 'Places to walk into',
  lobbyLine: 'Click a place to go there.',
  noWorlds: 'Paste a link to go anywhere.',
  /** Over the worlds last opened in this browser. */
  recentlyVisited: 'Recently visited',
  /** The heading over the visitor's own places, from their sign-in. */
  yourPlaces: 'Your places',
  noMatch: (words: string) => `Nothing here is called "${words}". Paste a link to go anywhere.`,
  closePanel: 'Close',

  // Open your own model.
  openHeading: 'Upload Any 3D Model and Walk Into It',
  /** Said before the word that opens the file picker. */
  openLine: 'Drop a File Here or ',
  select: 'Select',
  /** Over the whole window while a file is dragged over the page. */
  dropItHere: 'Drop it here',
  /** Under the line, smaller: where the file goes, true under a heading that says Upload. */
  openStays: 'It opens in this tab. It stays on your device until you get a link.',
  openKinds: 'Blender (.blend), SketchUp (.skp), and .glb, .fbx, .obj or .dae files. A Blender file takes longer the first time.',
  fileLabel: 'A model file to open',

  // Inside your file.
  youAreIn: (name: string) => `You're in ${name}`,
  onlyYou: 'Only you can see it. It is in this tab, on your computer.',
  notShownHere: 'It is converted and ready to save. This browser could not show it here.',
  wantOthers: 'Want others to walk in with you?',
  getLink: 'Get a link',
  /**
   * What the button does, said before it, when the host page has given no
   * line of its own for the service: only what the page knows, which is
   * where the place is sent. What a service costs, who can find a place
   * there and who it lets in are the service's to promise, and are said in
   * the host page's words for it or not at all.
   */
  getLinkDoes: (host: string) => `Get a link sends this place to ${host}.`,
  /**
   * Under Get a link, for a service that comes with its terms: one sentence
   * with the terms as a link, and a second with the privacy policy as one
   * when the service gave it. The words are put together in this order.
   */
  agreeBefore: 'By getting a link you agree to the ',
  termsOf: (name: string) => `terms of ${name}`,
  privacyBefore: ' See its ',
  privacyPolicy: 'privacy policy',
  nameLabel: 'Name',
  /** Under the name, which starts as the file's own: who will see it. */
  nameLine: 'Everyone who can find this place sees this name.',
  onlyPeopleIAllow: 'Only People I Allow',
  /** The bar's button back to the card, with nowhere to post the file and after it is posted. */
  yourFile: 'Your file',
  yourLink: 'Your link',
  /** Said as the tab leaves for the service, with no file yet. */
  leavingFor: (host: string) => `Taking you to ${host} to post it. Nothing is sent until you have signed in there. You come back here with a link.`,
  /** Said when the tab is back from signing in and the place is on its way. `name` is the visitor's own word for it. */
  sending: (name: string, host: string) => `Sending ${name} to ${host}.`,
  handoffFailed: "That didn't go through. Try again.",
  handoffRefused: (host: string) => `${host === '' ? 'The site' : host} would not take it, so nothing was posted. It is here as you left it: try again, or put it on your own site.`,
  handoffLost: 'Nothing was posted, and the file is no longer in this tab. Open it again from your computer.',
  /** Where a posted place is, which the page worked out from its address. Who can find it there is the service's to say. */
  postedOn: (host: string) => `It is on ${host}.`,
  onlyAllowedCanCome: (host: string) => `Only people you allow can come in. You say who on ${host}.`,
  manage: 'Change who can come in, or take it down',
  ownInstead: 'Put it on your own site instead',
  ownHeading: 'Put it on your own site',
  ownBack: (host: string) => `Get a link from ${host} instead`,
  ownStep1: 'Everything the place needs is in it.',
  ownStep2: 'Upload the folder anywhere that serves files: your own domain, GitHub Pages, Netlify, a bucket.',
  ownStep3: 'The address of the folder is your link. Paste it here to walk in and check.',
  ownAddressLabel: 'Address of your folder',
  ownOpen: 'Open',
  hasLink: (title: string) => `${title} has a link`,
  sendIt: 'Send it to anyone. They open it in a browser and walk in.',
  linkLabel: 'Link',
  copyLink: 'Copy link',
  copied: 'Copied',
  copyFailedCard: 'This browser would not copy it. The link is selected: copy it by hand.',
  saveFolder: 'Save the folder',
  savedFolder: 'Saved. Put the folder on any web host and its address is your link.',
  savedZip: 'Downloaded as a zip. Unzip it onto any web host and its address is your link.',
  saveFailed: 'The folder could not be saved. Try again, or pick another place for it.',

  // The menu.
  look: 'Style',
  lookLight: 'Light',
  lookDark: 'Dark',
  /** Short, to fit a third of the Menu on a phone; what it does in full is its tooltip. */
  lookAuto: 'Auto',
  lookAutoTitle: 'Match my device',
  /** The client's own settings, inside the place, by the name the client gives them. */
  settings: 'Settings',
  copyPlace: 'Copy link to this place',
  copyFailed: (link: string) => `This browser would not copy it. The link is ${link}`,
  // The bar's Forward, Reload and Full screen, beside Back and before Menu; on a phone, rows of the menu.
  forward: 'Forward',
  reload: 'Reload',
  fullScreen: 'Full screen',
  leaveFullScreen: 'Leave full screen',
  /** The menu's heading over the service, or the choice of services, that Get a link uses. It says what the card says. */
  linkPutsOn: 'Get a link puts your place on',
  // Adding a service of the visitor's own, by the address that service gives for it.
  serviceAddress: "A service's address",
  addService: 'Add',
  removeService: 'Remove',
  removeNamed: (name: string) => `Remove ${name}`,
  /** What was pasted is not a service's address. */
  pasteAddress: 'Paste the address the service gives you for WebVerse. It starts with https://',
  alreadyHere: 'That service is already in the list.',
  addedFull: 'That is as many as can be added. Remove one first.',
  /** Said once the page has loaded again with the service in its list. `site` is the page's own knowledge. */
  addedService: (site: string) => `Added ${site}.`,
  /** The page has to load again to add a service, and could not keep the visitor's own place across that. */
  addWouldLose: 'Your place could not be kept while the page loads again. Save the folder first, then add the service.',
  notKept: 'This browser would not keep it, so nothing was added.',
  /** Asked every time, in the card, before a place goes to a service the visitor added. `site` is the page's own knowledge. */
  confirmAdded: (site: string) => `${site} is a service you added, not one this page offers. Get a link will send this place to it now.`,
  sendPlace: 'Send it',
  cancel: 'Cancel',
  howToMove: 'How to move',
  about: 'About WebVerse',
  forget: 'Forget what this page remembers',
  /** In the menu, when the page's build names a sign-in: wear your own name and avatar in worlds. */
  signIn: 'Sign in',
  signOut: 'Sign out',
  signedInAs: (name: string) => `Signed in as ${name}`,
  forgot: 'Forgotten: all but a choice not to be counted.',
  aboutLine: 'WebVerse opens places you can walk around in. Every place is a link: paste one in the bar, or send yours to someone.',
  /** Under the About line. The number is the package's own version; a test holds the two together. */
  version: 'WebVerse 4.1.0',

  // A world asking to take the visitor elsewhere.
  /** Said before the site, which is shown in bold, with the rest of its address after it. */
  askWhereLead: 'This place wants to take you to ',
  askWhere: (host: string) => `This place wants to take you to ${host}`,
  askGo: 'Go there',
  askStay: 'Stay here',

  // What did not work.
  noFramesDomain: 'This page is not set up to open places yet.',
  /** A page published on a site whose frames domain is not set up for it; the link is the client's own page. */
  notSetUpHere: 'This page is not set up here yet.',
  openOwnPage: 'Open WebVerse',
  /** An address the page will not open, whatever was wrong with it. */
  cannotOpen: "That link can't be opened here.",
  /** A door led to a web page, not a world. `host` is that of the address the link opens. */
  webPage: (host: string) => `${host} is a web page, not a place.`,
  openInNewTab: 'Open it in a new tab',
  flooded: 'This place was closed because it was misbehaving.',
  worldValuesDropped: 'To make room, what some places you visited longest ago had saved on this device was cleared.',
  tooManyPlaces: 'Too many places were opened in the last minute. Wait a moment, then try again.',
  framedByAnother: 'WebVerse does not run inside another page. Open it in its own tab.',
  refused: (host: string) => `This place is private. Sign in on ${host} to see it.`,
  /** The place's host said the visitor may not edit the place they asked to. */
  notYourWorld: 'Only this place’s owner can edit it.',
  /** The visitor asked to edit a place whose host gives no edit passes. */
  cannotEditHere: 'This place can’t be edited here.',
  ownPage: 'Open it on its own page',
  /** A place that did not open, for whatever reason: the one thing said, with the two ways on. */
  didNotOpen: "That link didn't open. The place may be offline, or its site may not share it with other pages.",
  tryAgain: 'Try again',
  backToLobby: 'Back to home base',
  notAModel: 'Choose a .blend, .skp, .glb, .fbx, .obj or .dae file.',
  importFailed: 'That file could not be turned into a place to walk in. Try another file.',
  didNotStart: 'This place didn’t start. Reload to try again.',
  importNoFrame: 'This browser could not open the file here. Try again, or try another browser.',

  // A Blender file.
  /** Said from the moment Blender's window opens. `name` is the file. */
  blendConverting: (name: string) => `Converting ${name === '' ? 'your file' : name} in the converter window. When it says it is ready, press Open it.`,
  /** The press that brings the converted file here. */
  blendTake: 'Open it',
  blendNotReady: 'It is not ready yet.',
  /** The window has to be opened by a press: `name` is the file, empty when it has none to show. */
  blendBlocked: (name: string) => `${name === '' ? 'Your file' : name} is ready. The converter does its work in a small window of its own.`,
  blendOpen: 'Open the converter',
  blendNotHere: 'Blender files are not set up here. Choose a .skp, .glb, .fbx, .obj or .dae file.',
  blendLost: 'The converted file could not be found. Choose the Blender file again.',
  /** Blender's own window said the conversion failed. Why is said there, in Blender's words, and not here. */
  blendFailed: 'The converter could not convert that file. Its window says what went wrong.',
  /** Blender's window has said nothing for a while. */
  blendClosed: 'The converter window was closed, or stopped, before it finished.',
  blendAgain: 'Convert it again',
} as const;
