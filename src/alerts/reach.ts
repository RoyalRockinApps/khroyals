/**
 * What the critical alert send screen says about who it reaches with the app closed (`alert_reach`). An alert fills the
 * screen of anyone with the app open, and of everyone else as soon as they open it; with the app in the background or
 * closed, only a push reaches the phone, and only phones the app has registered get pushes. No app imports, so tests run it.
 */
export type Reach = { people: number; phones: number };

const staff = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

/** The line under the form, and whether it's a warning (someone's phone isn't set up). Null until it's loaded. */
export function reachLine(r: Reach | null): { text: string; warn: boolean } | null {
  if (!r || r.people === 0) return null;
  if (r.phones === 0) return { warn: true, text: `None of the ${staff(r.people)} it goes to have a phone set up for the school's pushes yet, so it only pops up for people with the app open. Everyone else sees it full screen as soon as they open the app.` };
  if (r.phones < r.people) return { warn: true, text: `${r.phones} of the ${staff(r.people)} it goes to have a phone set up to get it with the app closed. The rest see it full screen as soon as they open the app.` };
  return { warn: false, text: `All ${staff(r.people)} it goes to have a phone set up to get it with the app closed.` };
}

/** The "Send this critical alert?" question's text. */
export function confirmText(r: Reach | null): string {
  if (r && r.people > 0 && r.phones < r.people) {
    return `Every teacher and staff member gets it right away. ${r.phones} of ${r.people} have a phone set up for it to pop up with the app closed; the rest see it when they open the app.`;
  }
  return 'Every teacher and staff member gets it right away, with an alert on their phone.';
}
