/**
 * Google Play's prominent disclosure for background location (ROADMAP → Phase 4): shown in the app, with Continue and
 * Not now, before the phone asks for "Allow all the time" when someone turns on automatic check-in
 * (src/carline/AutoCheckInCard.tsx). Google wants it to say what's collected, that it happens while the app is closed or
 * not in use, and what it's for. No app imports, so tests read it.
 */
export const backgroundLocationNotice = (appName: string) => ({
  title: 'Location in the background',
  body: `${appName} collects location data to check you in at the car line automatically, even when the app is closed or not in use. `
    + 'Your phone watches for the school\'s car line by itself; only when you arrive does the app send your location once, to confirm '
    + 'you\'re there. It isn\'t kept or shared, and it\'s never tracked. Turn automatic check-in off any time.\n\n'
    + 'Next, your phone asks for location access: choose "Allow all the time" (iPhone: "Always").',
  ok: 'Continue',
  cancel: 'Not now',
});
