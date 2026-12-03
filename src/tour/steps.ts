/**
 * The app tour's steps: what it points at, in order, with a one-sentence explanation of each. The Main Page's tiles
 * come from the tiles the person actually sees (`visibleTiles`, passed in by the Apps page), so a step never points at
 * an app they don't have. No app imports, so tests run it (tests/tour.test.ts checks every tile has a sentence).
 *
 * Targets: null is a card in the middle of the screen (the welcome and the end); `tile:<label>` is a Main Page tile;
 * `tab:<name>` a tab bar button (worked out from the tab bar's frame, `TAB_SLOTS`); the rest are things on the Main
 * Page and the bell. `optional` steps are left out when the thing isn't on the screen (the Folder before it loads, or
 * for someone it isn't for).
 */

export type TourViewer = {
  /** A teacher, staff member or admin: they have the Standard / Staff switch. */
  staff: boolean;
  /** Staff with the switch on Staff. */
  staffView: boolean;
  student: boolean;
  /** A Family account (grandparents and other relatives). */
  family: boolean;
  substitute: boolean;
  /** Has children here (a parent, or staff who are parents too). */
  parent: boolean;
};

export type TourTile = { label: string; elevated: boolean };

export type TourStep = { id: string; title: string; text: string; target: string | null; optional?: boolean };

export type TourNames = { app: string; news: string };

/** Whether a target is on the Main Page itself (the tour scrolls the page to it), not the tab bar or the top bar. */
export const onMainPage = (target: string) => ['switch', 'admin', 'folder'].includes(target) || target.startsWith('tile:');

/** Where each tab sits in the tab bar, out of `TAB_COUNT` (the Home shield is in the middle, slot 2). */
export const TAB_SLOTS = { planner: 0, share: 1, boards: 3, profile: 4 } as const;
export const TAB_COUNT = 5;

/** One sentence for a Main Page tile, for this person (a staff version reads differently). */
export function tileText(label: string, v: TourViewer, elevated: boolean, names: TourNames): string | null {
  const kids = v.student ? 'your' : "your children's";
  switch (label) {
    case 'Sub Days': return 'The classes you are covering, with the teacher\'s plans for each day.';
    case 'Alerts': return 'Critical alerts like a lockdown or severe weather: answer when one comes in and see who has answered.';
    case 'Announcements': return 'Send a notification or a splash page to everyone, a grade, a class or a group, now or later.';
    case 'Student': return `Grades, attendance and missing work for ${v.student ? 'you' : 'your children'}, straight from the school's system.`;
    case 'Car Line': return elevated
      ? 'The live car line board: who is on the way and who has been picked up, with a big-screen view for a TV.'
      : 'Check in when you arrive for pickup so your child is ready, or hand pickup to someone else for the day.';
    case 'Classes': return 'Take roll, post assignments and bulletins, answer messages and schedule a substitute for your classes.';
    case 'Activities': return 'Sports, theater, music, art and clubs: schedules, sign-ups, team pages and tickets.';
    case 'Photos': return 'The school\'s photo albums by year, grade and event, and you can add your own pictures.';
    case 'Lunch Visits': return v.staffView
      ? 'Who is visiting for lunch today, with each child\'s allergies, or book a visit with your own child.'
      : 'Book a time to eat lunch with your child at school.';
    case 'Volunteer': return 'Sign up to help at school events and drives, and keep track of your volunteer hours.';
    case 'Marketplace': return 'Buy, sell or give away uniforms, books and gear with other school families.';
    case 'News': return `School news and every issue of ${names.news}.`;
    case 'Ask the School': return elevated
      ? 'Questions families send the school, including the ones assigned to you.'
      : 'Ask the office a question and get the answer here, with the F.A.Q.s at the bottom.';
    case 'Calendar': return elevated
      ? 'The school calendar, plus My calendar with your own events and your students\' activities.'
      : 'The school calendar: days off, events and dress-up days.';
    case 'Folder': return 'Send forms to sign, class bulletins and notes to parents, and read the notes parents send you.';
    case 'Handbook': return 'The family handbook, section by section, with search.';
    case 'Feedback': return 'Tell the app team about a problem or an idea, and see what they say back.';
    case 'Ask the Teacher': return v.student
      ? 'Message your teachers and book a spot in a help session.'
      : `Message ${kids} teachers.`;
    case 'Assignments': return 'Your class assignments and your own to-dos: check them off and turn in your work.';
    case 'Study': return 'Your own notes and flash cards, with games to practice them.';
    case 'College & Career': return 'Each year\'s college and career steps, test dates and scholarships, and transcript requests.';
    case 'Tell Someone': return 'Tell a trusted adult at school about bullying or something unsafe, with or without your name.';
    default: return null;
  }
}

/** The whole tour for this person, in order: a welcome, the Main Page top to bottom, the tab bar, Messages, the bell, the end. */
export function tourSteps(v: TourViewer, tiles: TourTile[], names: TourNames): TourStep[] {
  const steps: TourStep[] = [];
  const add = (id: string, title: string, text: string, target: string | null, optional?: boolean) =>
    steps.push({ id, title, text, target, ...(optional ? { optional } : {}) });

  add('welcome', `Welcome to ${names.app}`, 'Here is a quick look at where everything is. Tap Next to go through it, or Skip to explore on your own.', null);
  add('home', 'Home', 'The shield always brings you back to this page, with all your apps.', 'home');
  if (v.staff) add('switch', 'Standard or Staff', 'Switch between the apps as parents see them and the staff versions you use for work.', 'switch');
  if (v.staff && v.staffView) add('admin', 'Admin portal', 'People, classes, roles and the activity log, for staff with admin powers.', 'admin', true);
  if (!v.substitute && !(v.staff && v.staffView)) {
    add('folder', 'Class Folder', v.student
      ? 'The newsletter, your classes\' bulletins and the forms sent home for you.'
      : 'Forms to sign, class bulletins, teachers\' notes and the newsletter; open it and tap + to write a teacher or report an absence.',
    'folder', true);
  }
  for (const t of tiles) {
    const text = tileText(t.label, v, t.elevated, names);
    if (text) add(`tile:${t.label}`, t.elevated ? `${t.label} (staff)` : t.label, text, `tile:${t.label}`);
  }
  add('planner', 'Planner', v.student
    ? 'Your day: today\'s verse, your next class, missing work and what\'s coming up.'
    : 'Your day at a glance: what\'s happening, what to wear and what\'s coming up in the next two weeks.', 'tab:planner');
  add('share', 'Share', 'A QR code for the app, the website or the calendar, to pass on to another family.', 'tab:share');
  if (!v.family && !v.substitute) {
    add('boards', 'Boards', v.student
      ? 'Your teachers\' and academy\'s bulletin boards, and the groups you\'re in.'
      : 'Bulletin boards from teachers and academies, and the groups you\'re in.', 'tab:boards');
  }
  add('profile', 'Profile', 'Your name and photo, notifications and settings, and this tour if you want it again.', 'tab:profile');
  add('messages', 'Messages', 'Every conversation you\'re in, in one list (groups, class, team and Volunteer chats, Ask the Teacher and Ask the School), with a red number for how many have something new.', 'messages');
  add('bell', 'Notifications', 'Everything the school sends you lands here; the red number is how many are new.', 'bell');
  add('done', "You're all set", 'Take the tour again any time from Profile.', null);
  return steps;
}
