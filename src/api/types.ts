/** types: internal API implementation. Screens import the connect facade. */
import type { FeedbackPriority, FeedbackStatus } from '../feedback/kinds';
import type { Decision } from '../comms/permissions';
import type { Group, GroupRole, Post, SchoolRole, User } from '../comms/types';
import type { VehicleColor, VehicleKind } from '../carline/vehicles';
import type { Category, EventKind } from '../sports/categories';
import type { AlertKind } from '../alerts/kinds';
import type { ChatFile } from '../chat/files';

export type Abilities = {
  post: Decision; askQuestion: Decision; comment: Decision; react: Decision;
  createPolls: Decision; attachFiles: Decision; pin: Decision;
  moderate: boolean; editSettings: boolean; createEvents: boolean;
};

/** `hidden`: the person hid it from their list (null when they aren't a member). */
/** `hidden` and `pushMutedUntil` (src/comms/mute.ts) are yours: null / undefined when you aren't in the group. */
export type GroupView = {
  group: Group; myRole: GroupRole | null; posts: Post[]; abilities: Abilities; hidden?: boolean | null; pushMutedUntil?: string | null;
};

/** `extendedCare`: runs extended care (the office marks extended care staff). */
export type Person = User & { email?: string | null; pending?: boolean; carlineDuty?: boolean; volunteerLead?: boolean; extendedCare?: boolean };

/** A dress-up day (Spirit Week): a theme students may wear that day, for some grades or (null) everyone. */
export type DressDay = {
  id: string; week: string | null; date: string; title: string; details: string;
  gradeFrom: number | null; gradeTo: number | null;
};

export type GroupEvent = {
  id: string; groupId: string | null; groupName?: string; groupIcon?: string;
  title: string; description?: string | null; date: string; endDate: string | null;
  startTime?: string | null; endTime?: string | null; allDay: boolean; location?: string | null; category: string;
};

export type NewEvent = Omit<GroupEvent, 'id' | 'groupName' | 'groupIcon'>;

export type Member = { userId: string; role: GroupRole; source: string; mutedUntil: string | null; canPost: boolean };

export type Pickup = {
  id: string; studentId: string; guardianId: string | null; status: 'waiting' | 'picked_up' | 'cancelled';
  arrivedAt: string; pickedUpAt: string | null; pickedUpBy: string | null;
  /** 'arrival' = checked in automatically when the parent's phone reached the car line. */
  via: 'app' | 'arrival';
  /** The vehicle that's coming, as it was when announced. */
  vehicle: PickupVehicle | null;
};

export type PickupVehicle = { id: string; make: string; kind: string; color: string; label: string };

export type CarlineConfig = {
  latitude: number; longitude: number; radius: number; start: string; end: string;
  line: { state: 'open' | 'early' | 'closed'; opensAt?: string; openedNow?: boolean };
  /** Car line leads and the office can change these settings. */
  canEdit: boolean;
  /** The big screen's festive touches (src/carline/festive.ts): all off, or the keys switched off. */
  festive?: { enabled: boolean; off: string[] };
};

export type Spot = { lat: number; lng: number; accuracy: number | null };

/** One row of the staff board, in arrival order. */
export type BoardRow = {
  id: string; studentId: string; status: 'waiting' | 'picked_up'; via: 'app' | 'arrival'; arrivedAt: string; pickedUpAt: string | null;
  distanceM: number | null; number: string | null; name: string; grade: number | null; parent: string; pickedUpBy: string;
  /** "Silver Honda SUV", when the driver saved their vehicle. */
  vehicle: string | null; vehicleColor: string | null; vehicleKind: string | null;
  /** It's the child's birthday today (the board never gets the date itself). */
  birthday?: boolean;
};

/** A TV or other screen showing the car line now, without anyone signed in on it (app/tv.tsx). */
export type CarlineScreen = { id: string; name: string; pairedAt: string; pairedBy: string };

/** "I'm on my way" for one of your children today (yours, or another of their pickup people's). */
export type OnTheWay = {
  studentId: string; driverId: string; driver: string; mine: boolean; eta: string; source: 'maps' | 'estimate'; updatedAt: string;
};

/** One car on its way, for staff: soonest first, with the pickup number and what they're driving. */
export type ComingRow = {
  id: string; studentId: string; number: string | null; name: string; grade: number | null; driver: string;
  vehicle: string | null; vehicleColor: string | null; vehicleKind: string | null; eta: string; source: 'maps' | 'estimate'; updatedAt: string;
};

/** A child on the display where they line up (app/carline-inside.tsx): their car is in line, on its way, or nobody yet. */
export type InsideRow = {
  id: string; name: string; grade: number | null; number: string | null; state: 'line' | 'coming' | 'none'; since: string | null; eta: string | null;
};

export type Arrival =
  | { state: 'open'; checkedIn: string[]; names: string[] }
  | { state: 'early'; opensAt: string }
  | { state: 'closed' };

/** A vehicle someone drives to pickup. The first in myVehicles() is their default (the last one used). */
export type Vehicle = { id: string; make: string; kind: VehicleKind; color: VehicleColor; lastUsedAt: string | null };

// Stored in the sports tables (named before theater was added); `category` says which kind.

/** `photo`: the team photo's URL when there is one (only approved accounts can see it). */
export type Sport = { id: string; name: string; icon: string; description: string; category: Category; coachIds: string[]; photoPath?: string | null; photo?: string };

export type SportSeason = {
  id: string; sportId: string; name: string; startsOn: string; endsOn: string;
  signupOpens: string | null; signupCloses: string | null; minGrade: number | null; maxGrade: number | null;
  details: string; infoUrl: string | null;
};

export type SportEventKind = EventKind;

export type SportEvent = {
  id: string; seasonId: string; kind: SportEventKind; title: string; startsAt: string; endsAt: string | null;
  location: string | null; home: boolean | null; notes: string; cancelled: boolean;
  /** Street address under the venue name (Directions opens Maps). */
  address?: string | null;
};

export type SportRegistration = {
  id: string; seasonId: string; studentId: string; requestedBy: string | null;
  status: 'pending' | 'registered' | 'declined' | 'withdrawn'; note: string; decisionNote: string; createdAt: string;
};

export type MySport = { sportId: string; following: boolean; registered: boolean };

/** Live schedule and sign-up changes. */
/** A family's answer to "Are you going?" for one registered child. */
export type SportRsvp = { eventId: string; studentId: string; status: 'going' | 'not_going' };

/** For an activity's leaders: one registered participant and their answer. */
export type SportAttendance = { eventId: string; studentId: string; name: string; status: 'going' | 'not_going' | 'none' };
/** A post on an activity's bulletin board: its coaches or directors write, the team reads; pinned ones stay on top. */
export type SportBulletin = {
  id: string; sportId: string; authorId: string; title: string; body: string; pinned: boolean; createdAt: string; updatedAt: string;
};
/** A message in an activity's parent chat (the team's parents and its coaches or directors). */
export type SportChatMessage = { id: string; sportId: string; authorId: string; body: string; files?: ChatFile[]; createdAt: string };
/** A student on an activity's team, for its roster: grade, photo, the seasons they're in and their parents' names. */
export type TeamMember = {
  studentId: string; firstName: string; lastName: string; grade: number | null; avatar: string; seasons: string[]; parents: string[];
};

export type Condition = 'new' | 'like_new' | 'good' | 'fair';

export type Listing = {
  id: string; sellerId: string; title: string; description: string; priceCents: number; quantity: number;
  condition: Condition; photoPath: string | null; status: 'open' | 'pending' | 'sold' | 'removed';
  buyerId: string | null; saleCents: number | null; createdAt: string;
};

/** One buyer's place in line: a Dibs, or an Offer and the seller's counter. */
export type MarketLine = {
  id: string; listingId: string; buyerId: string; kind: 'dibs' | 'offer'; offerCents: number | null;
  counterCents: number | null; message: string | null; agreedCents: number | null; createdAt: string;
  status: 'agreed' | 'offered' | 'countered' | 'declined' | 'withdrawn' | 'selected';
};

export type MarketTerms = { version: number; text: string; accepted: boolean; eligible: boolean };

/**
 * A volunteer opportunity. `kind` 'help' asks for people's time (sign-ups, optional
 * `spots`); 'items' asks for things: `quantity` of `item` ("24 boxes of tissues"),
 * brought by `startsOn`, which people pledge toward.
 */
/** A volunteer event (Harvest Fest) that opportunities are grouped under. */
export type VolunteerEvent = {
  id: string; leadId: string; title: string; description: string; startsOn: string; endsOn: string | null; location: string | null;
  /** Its cover photo (a link to show), when its starter put one on; else the banner's drawn art. */
  image: string | null;
};

export type Opportunity = {
  /** The event it's part of, if any, and its place in the event's order (most important first; null: after, by date). */
  eventId: string | null; position: number | null;
  id: string; leadId: string; title: string; description: string; startsOn: string; endsOn: string | null;
  startTime: string | null; endTime: string | null; location: string | null; spots: number | null;
  kind: 'help' | 'items'; item: string | null; quantity: number | null;
  status: 'open' | 'deleted'; deleteReason: string | null; createdAt: string;
  /** Only the people its leader invites can say yes, and nobody else sees it (a draft until someone does). */
  inviteOnly: boolean;
  /** Its cover photo (a link to show), when its leader put one on; else the banner's drawn art. */
  image: string | null;
  /** A time slot added to another opportunity: the first one posted (src/volunteer/slots.ts). Null for the first. */
  slotOf: string | null;
};

/**
 * An invite to help with an opportunity: waiting for an answer, said yes (they're signed up), declined (Deny, or
 * they removed themselves after saying yes) or called off. People see their own; its leaders see everyone's.
 */
export type VolunteerInvite = {
  opportunityId: string; userId: string; invitedBy: string | null; status: 'pending' | 'accepted' | 'declined' | 'cancelled';
  note: string | null; createdAt: string; answeredAt: string | null;
};

/**
 * What's waiting on a teacher or staff member today (staff_today), by key; each only where it applies to them, and
 * the admin ones only in a verified session. src/info/needsYou.ts turns them into the Planner's rows.
 */
export type StaffToday = Partial<Record<
  'roll' | 'subCovering' | 'absencesToday' | 'absencesToSee' | 'questionsAssigned' | 'questionsToRoute' | 'feedbackNew'
  | 'accountsWaiting' | 'familyRequests' | 'lunchVisitors' | 'volunteerToMark' | 'parentMessages' | 'hallPasses', number>>;

/** Someone a leader could invite, and where they stand on the opportunity. */
export type InvitePerson = { id: string; name: string; schoolRole: string; invite: VolunteerInvite['status'] | null; signedUp: boolean };

/** Someone who said yes, or (for item requests) pledged `quantity`. */
export type Signup = { opportunityId: string; userId: string; createdAt: string; quantity: number | null };

export type VolunteerMessage = { id: string; opportunityId: string; authorId: string | null; body: string; files?: ChatFile[]; createdAt: string };

/** A volunteer's day on an opportunity: here (checked in), done (checked out, with minutes if known) or a no-show. */
export type VolunteerAttendance = {
  opportunityId: string; userId: string; day: string; status: 'here' | 'done' | 'no_show';
  checkedInAt: string | null; checkedOutAt: string | null; minutes: number | null;
  /** Who made the last change: the volunteer, a leader, or null when it was closed overnight. */
  markedBy: string | null;
};

/** One person in the volunteer analytics (volunteer_stats). */
export type VolunteerStat = {
  userId: string; name: string; schoolRole: string; isLead: boolean;
  /** In the chosen dates: shifts done and their minutes, no-shows, past days nobody marked, days led. */
  shifts: number; minutes: number; noShows: number; unmarked: number; led: number;
  /** Whatever the dates: shifts done or led (and their minutes) in the last 30 days, and shifts in the next 30. */
  recentShifts: number; recentMinutes: number; upcoming: number;
  lastDay: string | null; busy: boolean;
};

/** A day in someone's volunteer history (volunteer_history). */
export type VolunteerDay = {
  opportunityId: string; title: string; eventTitle: string | null; day: string; startTime: string | null; endTime: string | null;
  status: 'done' | 'no_show' | 'here' | 'missed' | 'coming' | 'led'; minutes: number | null;
};

/** What scanning a check-in code did: checked you in, asks you to confirm you're done, or checked you out. */
export type VolunteerScan = {
  action: 'in' | 'confirm' | 'out'; opportunityId: string; title: string;
  /** When you checked in (confirm), and the minutes you gave (out). */
  since: string | null; minutes: number | null;
};

/** How much is a lot: hours or shifts in 30 days. */
export type BusyLimits = { hours: number; shifts: number; canEdit: boolean };

/** How a school role reads on screen. */
export const ROLE_LABELS: Record<SchoolRole, string> = {
  admin: 'Admin', teacher: 'Teacher', staff: 'Staff', parent: 'Parent', student: 'Student', family: 'Family', substitute: 'Substitute',
};

export const QUESTION_TOPICS = [
  'Academics', 'Attendance', 'Athletics', 'Fine Arts', 'Car Line', 'Health', 'Tuition & Billing', 'Uniforms', 'Technology', 'Other',
] as const;

export type QuestionTopic = typeof QUESTION_TOPICS[number];

export type SchoolQuestion = {
  id: string; askerId: string; topic: QuestionTopic; subject: string; status: 'new' | 'assigned' | 'answered' | 'closed';
  assigneeId: string | null; assignedAt: string | null; waitingSince: string | null; answeredAt: string | null;
  createdAt: string; updatedAt: string;
};

export type QuestionMessage = { id: string; questionId: string; authorId: string | null; fromSchool: boolean; body: string; createdAt: string };

export type ParentRelation = 'mother' | 'father';

/** A parent's link to a student, or (pickupOnly) a Family account's car line link. */
export type FamilyLink = { guardianId: string; studentId: string; guardianName: string; studentName: string; studentGrade: number | null; pickupOnly?: boolean };

/** A critical alert to every teacher and staff member (severe weather, an active threat, a dangerous situation). */
export type CriticalAlert = {
  id: string; kind: AlertKind; title: string; body: string; createdBy: string | null; createdAt: string;
  endedAt: string | null; endedBy: string | null; endNote: string | null;
};

export type AlertAnswer = { alertId: string; userId: string; status: 'safe' | 'help'; note: string | null; updatedAt: string };

/** For the senders: one teacher or staff member and their answer ('none' = hasn't answered). */
/** One person in a critical alert's roll call, with where they answered from (see src/alerts/whereabouts.ts). */
export type AlertStatusRow = {
  id: string; name: string; role: SchoolRole; status: 'safe' | 'help' | 'none'; note: string | null; updatedAt: string | null;
  lat?: number | null; lng?: number | null; accuracy?: number | null; locatedAt?: string | null; bssid?: string | null; ssid?: string | null;
  place?: { place: string; building: string; floor: string; approx: boolean } | null;
  locationError?: 'no_consent' | 'denied' | 'unavailable' | null;
  /** Whether they agreed to share their location with alert answers (null: not asked yet). */
  consent?: boolean | null;
  /** A substitute whose shift has ended since the alert went out: the app no longer shows them the alert. */
  offDuty?: boolean;
  /** How far the alert's push got (src/alerts/rollCall.ts). Never proof that they saw it. None for whoever sent it. */
  phone?: 'passed' | 'waiting' | 'unknown' | 'failed' | 'none' | null;
};

/** One of the school's Wi-Fi access points on the Alert map. */
export type AccessPoint = { bssid: string; place: string; building: string; floor: string; notes: string; updatedAt: string };

/** Checking children in and out (src/api/checkin.ts). */
export type CheckinStudent = { id: string; name: string; grade: number | null; status: 'in' | 'out' | null; at: string | null };
export type SchoolCheck = {
  id: string; studentId: string; studentName: string; kind: 'in' | 'out'; person: string | null; reason: string; note: string; by: string; at: string;
};
/** Someone a child may go home with: `relation` is mother, father, parent, family, or a pickup person's relationship. */
export type CheckoutPerson = { id: string; name: string; relation: string };
/** Checking who takes a child (src/api/release.ts): on the list, or why not. */
export type ReleaseCheck = { ok: true; person: CheckoutPerson } | { ok: false; message: string };
export type PickupFlag = { studentId: string; note: string };
export type PickupRecord = {
  flag: { note: string; by: string; at: string } | null;
  releases: { at: string; place: 'carline' | 'event' | 'office'; title: string | null; person: string | null; how: 'code' | 'photo_id' | 'know' | null; by: string | null }[];
};
export type CheckoutListSummary = { id: string; title: string; day: string; sportEventId: string | null; students: number; released: number; mine: boolean };
export type CheckoutList = {
  id: string; title: string; day: string; sportEventId: string | null; canDelete: boolean;
  students: { id: string; name: string; grade: number | null; releasedTo: string | null; releasedAt: string | null; releasedBy: string | null }[];
};

/** Class attendance (src/api/attendance.ts). `state` is where a student stands: the teacher's mark, or late when the office checked them in late; null before roll. */
export type AttendanceMark = 'present' | 'late' | 'absent';
export type ClassRollSummary = {
  id: string; name: string; teacher: string | null; students: number; present: number; late: number; absent: number; unmarked: number; left: number; takenAt: string | null;
};
export type RollCheck = { kind: 'in' | 'out'; at: string; reason: string; person: string | null };
export type RollStudent = {
  id: string; name: string; grade: number | null; mark: AttendanceMark | null; markedBy: string | null; state: AttendanceMark | null; left: boolean; checks: RollCheck[];
  /** What a parent reported for the day (Absences). */
  reported?: { kind: 'absent' | 'late' | 'early'; reason: string; at: string | null; note: string; by: string } | null;
  /** How they went home today, once they have; and why they're staying after school (an activity, extended care). */
  home?: GoneHome | null;
  staying?: Staying | null;
};
/** `otherDays`: false for a sub, who sees and takes today's roll only. `canDismiss`: today, so students can be marked gone home. */
export type ClassRoll = {
  id: string; name: string; teacher: string | null; day: string; canMark: boolean; otherDays?: boolean; students: RollStudent[];
  canDismiss?: boolean; dismissal?: string;
};

/** How a student went home (src/onsite/labels.ts): the car line, the office, a check-out list, extended care, or their teacher's mark. */
export type DismissalHow = 'walked' | 'drove' | 'bus' | 'other';
export type GoneHome = {
  how: 'carline' | 'office' | 'list' | 'extended_care' | DismissalHow; at: string;
  /** Who took them, who recorded it, and the check-out list's name. */
  person: string | null; by: string | null; title: string | null;
};
/** Why a student is still at school after dismissal. */
export type Staying = { kind: 'activity' | 'extended_care'; title: string; away?: boolean };

/** A sub day (src/api/subs.ts): who covers which classes, on which days and hours. `plans` is null for the sub until they're on duty. */
export type SubDay = {
  id: string; substituteId: string; substitute: string; startsOn: string; endsOn: string; startTime: string; endTime: string;
  onDuty: boolean; plans: string | null; scheduledBy: string | null; classes: { id: string; name: string; teacher: string | null }[];
};
export type SubOptions = { classes: { id: string; name: string; teacher: string | null }[]; people: { id: string; name: string; role: string }[] };

/** Event tickets (src/api/tickets.ts). `left` is null without a limit; `sold`, `admitted` and `takingsCents` are for the event's leaders. */
export type TicketKind = { id: string; name: string; priceCents: number; capacity: number | null; left: number | null; sold?: number | null; admitted?: number | null };
export type TicketEvent = {
  eventId: string; title: string; startsAt: string; endsAt: string | null; location: string | null; address: string | null; cancelled: boolean;
  onSale: boolean; closesAt: string | null; maxPerOrder: number; open: boolean; canBuy: boolean; leader: boolean;
  types: TicketKind[]; mine: number; takingsCents: number | null;
};
export type MyTicket = {
  id: string; code: string; type: string; priceCents: number; admittedAt: string | null; orderId: string; eventId: string | null;
  title: string; startsAt: string; location: string | null; address: string | null; cancelled: boolean; holder: string;
};
/** One order, for the event's leaders. A ticket's `refund`: 'asked' while it's on its way, else how it ended; `refundTrouble`: why the last one didn't go through. */
export type TicketSale = {
  id: string; buyer: string; totalCents: number; paidAt: string; tickets: string; admitted: number; count: number; refundDue?: boolean;
  refundedCents?: number; refundTrouble?: string | null;
  items?: { id: string; type: string; priceCents: number; admitted: boolean; refund: 'asked' | 'sent' | 'failed' | null }[];
};
/** Refunds asked for: sent back, refused by Stripe, or still on their way (tried again by itself). */
export type RefundResult = { sent: number; refused: number; waiting: number };
/** `refund`: the payment came through after the seats were sold to someone else, so there are no tickets and the school refunds it. */
export type TicketOrderStatus = { status: 'pending' | 'paid' | 'cancelled' | 'refund' | 'refunded'; tickets: number; title: string };
export type TicketSetup = { stripe: boolean; apple: boolean; google: boolean };
export type AdmitResult = { ok: boolean; message?: string; holder?: string; type?: string; admitted?: number; sold?: number };

export type Access = { tier: string | null; roleName: string | null; isDirector: boolean; granted: string[]; permissions: string[]; mfaRequired: boolean; mfaVerified: boolean };

export type PermissionInfo = { key: string; label: string; description: string };

export type AdminPerson = Person & { adminTier: string | null; granted: string[] };

/** One person on the People & access page (admin_person). */
export type AdminPersonDetail = {
  id: string; firstName: string; lastName: string; schoolRole: SchoolRole | null; grade: number | null; email: string | null;
  managed: boolean; avatarPath: string | null; createdAt: string; adminTier: string | null; granted: string[];
  carlineDuty: boolean; volunteerLead: boolean; nurse: boolean; extendedCare: boolean;
  coaches: { id: string; name: string }[];
  /** For adults: the children they're a parent of, or (pickupOnly) may pick up. */
  children: { id: string; name: string; grade: number | null; relation: ParentRelation | null; pickupOnly: boolean }[];
  /** For students: their parents and family pickup people. */
  parents: { id: string; name: string; relation: ParentRelation | null; pickupOnly: boolean }[];
};

export type AdminRole = { id: string; name: string; description: string; permissions: string[]; isSystem: boolean };

export type PeopleFilter = 'all' | 'pending' | 'staff' | 'parents' | 'family' | 'students' | 'admins';

export type Notice = { id: string; title: string; body: string; data: Record<string, unknown>; createdAt: string; status: string; sentCount: number; audience: string };

export type MySettings = {
  pushSchool: boolean; pushGroups: boolean; pushReplies: boolean; pushMarketplace: boolean; pushVolunteer: boolean;
  quietStart: string | null; quietEnd: string | null;
};

export type GroupPref = { groupId: string; name: string; icon: string; pref: 'all' | 'mentions' | 'none'; mutedUntil: string | null };

export type PostStats = {
  postId: string; groupId: string; title: string; createdAt: string;
  audience: number; viewers: number; views: number; reactions: Record<string, number>;
  replies: number; repliers: number; pollVotes: number; score: number; followers: number;
  notificationOpens: number; pushDevices: number;
  byDay: { day: string; viewers: number }[];
  seenBy: { name: string; role: string; at: string }[];
};

export type GroupPostStat = { postId: string; title: string; kind: string; createdAt: string; author: string; viewers: number; audience: number; reactions: number; replies: number };

export type Child = {
  id: string; firstName: string; lastName: string; grade: number | null; gradeLabel: string | null; classOf: number | null;
  photoPath: string | null; photo: string; hasLogin: boolean; pickupNumber: string | null;
  birthday: string | null; bio: string; allergies: string; medicalNotes: string; parents: string[];
};

export type FamilyRequest = {
  id: string; kind: 'add_child' | 'edit_child'; status: string; createdAt: string; studentId: string | null;
  details: { firstName: string; lastName: string; grade: number; birthday?: string | null; note?: string | null; relation?: ParentRelation | null };
  decisionNote?: string | null;
};

export type AdminStudent = {
  id: string; firstName: string; lastName: string; grade: number | null; gradeLabel: string | null; classOf: number | null;
  /** Parents, then Family accounts (`family`: car line pickup only). */
  managed: boolean; photoPath: string | null; parents: { id: string; name: string; family?: boolean }[];
};

export type AdminFamilyRequest = {
  id: string; kind: 'add_child' | 'edit_child'; createdAt: string; details: FamilyRequest['details'];
  requestedBy: { id: string; name: string; role: string };
  student: { id: string; firstName: string; lastName: string; grade: number | null } | null;
  /** Existing students this "add a child" request looks like, best first. */
  matches: SimilarStudent[];
  /** Other parents' waiting requests for what looks like the same child. */
  similarRequests: { id: string; from: string; relation: string | null; name: string }[];
};

export type SimilarStudent = {
  id: string; score: number; strong: boolean; name: string; gradeLabel: string | null; birthday: string | null;
  parents: { name: string; relation: string | null }[];
};

export type PickupRelationship = 'grandparent' | 'aunt_uncle' | 'sibling' | 'stepparent' | 'family_friend' | 'nanny' | 'carpool' | 'other';

export type ApprovedPickup = {
  id: string; personId: string; name: string; relationship: PickupRelationship; label: string;
  startsOn: string; endsOn: string | null; pending: boolean; active: boolean; grantedBy: string;
};

/** A handoff of one child's pickup on a day (Car Line → Transfer pickup), as the child's parents see it. */
export type PickupTransfer = {
  id: string; requestId: string; studentId: string; child: string; toId: string; to: string; from: string;
  /** "YYYY-MM-DD" */
  day: string; status: 'pending' | 'accepted' | 'declined';
};

/** An ask made of you: pick up these children on a day. */
export type PickupAsk = {
  requestId: string; from: string; day: string; status: 'pending' | 'accepted';
  /** `id`: that child's handoff, for "can't make it". */
  children: { id: string; studentId: string; name: string }[];
};

export type PickupTransfers = { children: PickupTransfer[]; asked: PickupAsk[] };

export type ChildPickupPeople = {
  parents: { id: string; name: string; relation: ParentRelation | null }[];
  family: { id: string; name: string }[];
  approved: ApprovedPickup[];
};

// Students: Ask the Teacher, Assignments, and the class sections they use

/** For a student: one of their teachers (from their class sections), and their conversation if it's started. */
export type TeacherContact = {
  teacherId: string; teacherName: string; classes: string;
  threadId: string | null; lastMessageAt: string | null; lastBody: string | null; unread: boolean;
};

/** A student–teacher conversation: the person's own, their child's (parents), or any (messages.review). */
export type TeacherConversation = {
  id: string; studentId: string; studentName: string; teacherId: string; teacherName: string;
  lastMessageAt: string; lastBody: string | null; unread: boolean;
};

export type ClassStudent = { studentId: string; studentName: string; grade: number | null; classes: string };

export type TeacherMessage = { id: string; authorId: string | null; body: string; files?: ChatFile[]; createdAt: string };

export type TeacherThread = {
  id: string; studentId: string; teacherId: string; studentName: string; teacherName: string;
  /** Only the student and the teacher write; parents and reviewers read. */
  canWrite: boolean; messages: TeacherMessage[];
};

/**
 * A conversation between a child's parents and one of the child's teachers, about that child (the child isn't in it).
 * `parents` names the child's parents; `unread` is the person's own read mark.
 */
export type FamilyConversation = {
  id: string; studentId: string; studentName: string; teacherId: string; teacherName: string; parents: string | null;
  lastMessageAt: string; lastBody: string | null; lastFromTeacher: boolean; unread: boolean;
};
/** For a teacher: a student in their classes whose parents are in the app. */
export type FamilyContact = { studentId: string; studentName: string; grade: number | null; classes: string; parents: string };
export type FamilyMessage = TeacherMessage & { authorName: string; fromTeacher: boolean };
export type FamilyThread = {
  id: string; studentId: string; teacherId: string; studentName: string; teacherName: string; parents: string | null;
  /** The child's parents and the teacher write (while the teacher teaches the child); reviewers read. */
  canWrite: boolean; messages: FamilyMessage[];
};

/** A class assignment (`rosterId`, from its teacher) or a student's own; `done` is the student's own check. */
export type Assignment = {
  id: string; rosterId: string | null; className: string | null; ownerId: string; title: string; details: string;
  dueOn: string | null; createdAt: string; done: boolean;
  /** For a student: the files they turned in for it. */
  files: AssignmentFile[];
  /** For its teacher: how many students have turned in a file. */
  turnedIn: number;
};
/** A file a student turned in for a class assignment ('assignment-files' bucket). */
export type AssignmentFile = { id: string; assignmentId: string; studentId: string; name: string; mimeType: string; size: number; path: string; at: string };
/** For a class's teacher: one student in it and what they turned in for an assignment. */
export type StudentWork = { studentId: string; name: string; files: AssignmentFile[] };

/** For a parent: one of their child's class assignments (never the child's own entries or check-offs). */
export type ChildAssignment = { id: string; studentId: string; rosterId: string; className: string; title: string; details: string; dueOn: string };

export type Section = { id: string; name: string; students: number };

/**
 * On a staff member's own calendar: something they added, or an activity schedule item they
 * plan to go to (`sportEventId`; its time, place and cancellation follow the schedule).
 * Times are 24-hour HH:MM in school time.
 */
export type MyCalendarItem = {
  id: string; sportEventId: string | null; sportId: string | null; title: string; date: string;
  startTime: string | null; endTime: string | null; location: string | null; address: string | null; notes: string; cancelled: boolean;
};

/** For a teacher: an activity schedule item students in their classes take part in; `planned` = on their calendar. */
export type StudentEvent = SportEvent & {
  sportId: string; sportName: string; sportIcon: string; students: { id: string; name: string }[]; planned: boolean;
};

/** A form question: yes/no, short answer, or one of a few choices. */
export type FormQuestion = { id: string; kind: 'yes_no' | 'text' | 'choice'; prompt: string; required: boolean; options: string[] };
/** A parent's signature for one child: agreed or declined, the answers (by question id) and the typed name. */
export type FormSignature = { agreed: boolean; answers: Record<string, string>; signature: string; signedAt: string; signedBy: string | null };
export type FormAudience = 'section' | 'season' | 'grades' | 'school';
export type PaymentMethod = 'cash' | 'check' | 'card' | 'online' | 'other';
/** A fee paid for one child, as the form's sender recorded it; `note` and `recordedBy` only for the sender. */
export type FormPayment = { amountCents: number; method: PaymentMethod; deliveredTo: string; receivedOn: string; note?: string; recordedBy?: string | null };
/** A bug report or feature idea from the app. Senders see their own; triage sees everyone's (with names). */
export type Feedback = {
  id: string; authorId: string; authorName: string; authorRole: string | null; kind: 'bug' | 'idea'; area: string;
  title: string; details: string; device: string; status: FeedbackStatus; priority: FeedbackPriority | null; reply: string;
  workshopId: string | null; workshopTitle: string | null; createdAt: string; updatedAt: string;
};
/** A session where students learn by working on reports from the app (triage only). */
export type FeedbackWorkshop = { id: string; title: string; description: string; heldOn: string | null; createdAt: string };

/** A permission slip, release or acknowledgment. `sentTo` names the class, activity season or grades. */
export type SchoolForm = {
  id: string; title: string; details: string; link: string | null; dueOn: string; status: 'open' | 'closed';
  questions: FormQuestion[]; audience: FormAudience; sentTo: string | null; author: string | null; authorId: string | null; createdAt: string;
  /** The fee per child, or null for none. */
  feeCents: number | null;
};
/**
 * For a parent: a form and each of their children it went to. For a student (`readOnly`): the form sent for them, with
 * only when a parent answered it (`answeredAt`; never the answers, signature or payment).
 */
export type MyForm = SchoolForm & {
  children: { studentId: string; name: string; response: FormSignature | null; payment: FormPayment | null; answeredAt?: string | null }[];
  /** When this parent took it out of their Folder (it's back with null). */
  removedAt?: string | null;
  /** A student's own form: their parents sign it. */
  readOnly?: boolean;
};
/** For a sender: a form they sent, with counts. */
export type SentForm = SchoolForm & { students: number; agreed: number; declined: number; paid: number; collectedCents: number };
/** For a sender: every student a form went to and their signature (or none yet). */
export type FormStatus = SchoolForm & {
  students: { studentId: string; name: string; grade: number | null; hasParent: boolean; response: FormSignature | null; payment: FormPayment | null }[];
};
export type NewForm = {
  title: string; details: string; link: string; dueOn: string; audience: FormAudience;
  sectionId?: string | null; seasonId?: string | null; grades?: number[] | null;
  questions: Omit<FormQuestion, 'id'>[];
  feeCents?: number | null;
};

/** Class sections in the admin portal (people.family). */
export type AdminSection = { id: string; name: string; leadId: string | null; leadName: string | null; students: number };

export type SectionStudent = { id: string; firstName: string; lastName: string; grade: number | null; hasLogin: boolean };

/** The Student app: a student you can see (yourself, or one of your children), oldest first. */
export type RecordStudent = { id: string; firstName: string; lastName: string; grade: number | null; gradeLabel: string | null; photo: string; photoPath: string | null; birthday: string | null };
/** Letters for averages: the lowest percent for each, highest first. */
export type GradeScale = { letter: string; min: number }[];
export type SchoolTerm = { name: string; startsOn: string; endsOn: string };
export type AttendanceKind = 'absent' | 'half_day' | 'tardy' | 'left_early';
export type AttendanceEntry = { day: string; kind: AttendanceKind; excused: boolean; note: string | null };
export type CourseSummary = { id: string; name: string; subject: string | null; teacher: string | null; average: number | null; letter: string | null; missing: number };
/** A student's record from the school's student information system (Blackbaud…), read live when asked for (`readAt`). */
export type StudentRecord = {
  sisId: string; source: string; schoolYear: number; homeroom: string | null; advisor: string | null; enrolledOn: string | null;
  schoolDays: number | null; details: { label: string; value: string }[]; readAt: string; birthday: string | null;
  terms: SchoolTerm[]; attendance: AttendanceEntry[]; courses: CourseSummary[];
};
/** `notice`: why there's no record yet (the school's system isn't connected to the app). */
/** The school's student information system (scripts/student_system.mjs sets it), and the families' portal for what the app doesn't show. */
export type StudentSystem = { source: string; name: string; portalName: string | null; portalUrl: string | null };
export type StudentDashboard = {
  students: RecordStudent[]; studentId: string | null; scale: GradeScale; record: StudentRecord | null; notice: string | null;
  system: StudentSystem | null;
};
export type CourseCategory = { name: string; weight: number };
export type AssignmentStatus = 'graded' | 'missing' | 'excused' | 'pending';
export type CourseAssignment = {
  id: string; title: string; category: string | null; dueOn: string; score: number | null; maxScore: number | null; status: AssignmentStatus; comment: string | null;
};
export type CourseDetail = {
  id: string; studentId: string; name: string; subject: string | null; teacher: string | null; average: number | null; letter: string | null;
  categories: CourseCategory[]; schoolYear: number; scale: GradeScale; terms: SchoolTerm[]; assignments: CourseAssignment[];
};

/** Study app (students only, private to them): a note in the list, with the start of its text. */
export type StudyNoteSummary = { id: string; title: string; subject: string; preview: string; updatedAt: string };
export type StudyNote = { id: string; title: string; subject: string; body: string; createdAt: string; updatedAt: string };
/**
 * A deck of flash cards with how many cards are due now, new (never studied), known (box 4 or 5) and the rest being
 * learned; `nextDue` is when the next one comes back once none are due.
 */
export type StudyDeck = {
  id: string; title: string; subject: string; noteId: string | null; cards: number; due: number; fresh: number; known: number;
  nextDue: string | null; studiedAt: string | null; updatedAt: string;
};
/** A flash card: `box` 1–5 (the Leitner boxes, study_card_review), due again on `dueOn`. */
export type StudyCard = { id: string; deckId: string; front: string; back: string; position: number; box: number; dueOn: string; reviewedAt: string | null };
export type CardText = { front: string; back: string };

/**
 * A bulletin board (the Boards tab): an academy's main board or a teacher's. `family`: the caller's own class or
 * academy (they're its student or a parent of one; `children` names them); `editor`: they pin, post and decorate;
 * `leads`: it's theirs (its teacher, or put in charge of it); `chat`: they're in its parent chat. `albumId`: the photos it shows (`linkedAlbumId`, the album its editors chose; null: the class's grade album). The heading comes from src/boards/decor.ts.
 */
export type Board = {
  id: string; kind: 'academy' | 'teacher'; academyId: string | null; academyName: string | null; minGrade: number | null; maxGrade: number | null;
  position: number | null; teacherId: string | null; teacherName: string | null; teacherAvatar: string;
  title: string; byline: string; background: string; border: string;
  editor: boolean; leads: boolean; family: boolean; chat: boolean; children: string[]; grades: number[]; sections: string[];
  items: number; lastPostAt: string | null; albumId: string | null; linkedAlbumId: string | null;
};
/** Pinned to a board: a note (its words, on colored paper) or a photo of student work (with a caption). */
export type BoardItem = { id: string; boardId: string; kind: 'note' | 'photo'; body: string; color: string; image: string | null; photo: string; position: number; createdAt: string };
export type BoardPost = { id: string; boardId: string; authorId: string | null; title: string; body: string; pinned: boolean; createdAt: string; updatedAt: string };
export type BoardChatMessage = { id: string; boardId: string; authorId: string; body: string; files?: ChatFile[]; createdAt: string };

/**
 * Who an announcement goes to (the Announcements app; announcement_send checks it): everyone, roles, grades or academies
 * (their students and/or parents), classes (teacher boards' students and/or parents), a group, or picked people.
 */
export type Audience =
  | { kind: 'everyone' }
  | { kind: 'roles'; roles: string[] }
  | { kind: 'grades'; grades: number[]; parents: boolean; students: boolean }
  | { kind: 'academies'; academies: string[]; parents: boolean; students: boolean }
  | { kind: 'classes'; boards: string[]; parents: boolean; students: boolean }
  | { kind: 'group'; group: string }
  | { kind: 'people'; people: string[] };
/**
 * An announcement: a push and bell notification (`push`) and/or a splash page shown once when people open the app
 * (`splash`: an uploaded graphic, or a template with a headline). The counts are for senders only.
 */
export type Announcement = {
  id: string; title: string; body: string; audienceLabel: string; audience: Audience | null; urgent: boolean; link: string | null;
  push: boolean; sendAt: string; sentAt: string | null; reach: number | null; cancelledAt: string | null; createdAt: string;
  splash: boolean; splashImage: string | null; splashImageUrl: string; splashTemplate: string | null; splashPhoto: string | null;
  splashPhotoUrl: string; splashHeadline: string; splashText: string; splashButton: string; splashStartsOn: string | null; splashEndsOn: string | null;
  sender?: string | null; opened?: number; seen?: number; closed?: number; tapped?: number;
};
export type Academy = { id: string; name: string; minGrade: number; maxGrade: number };
