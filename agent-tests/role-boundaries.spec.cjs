// Test app-side decisions with synthetic relationships. Server-side access
// still requires independent database tests for each school.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { gateFor } = require('../src/gate.ts');
const { canBuyTickets, canVolunteer, isVolunteerLead, onCarlineDuty,
  canManageSport, teamAccess } = require('../src/api/policy.ts');
const { newMessageChoices } = require('../src/comms/conversations.ts');
const { can, canModerate, canEditSettings } = require('../src/comms/permissions.ts');
const { needsCodeFor } = require('../src/comms/mfa.ts');
const { setOpenChat, aboutOpenChat } = require('../src/comms/openChat.ts');

const familyContext = { children: 2, sections: 1 };
const sport = { coachIds: [] };
const child = { id: 'child', schoolRole: 'student' };
const registration = { status: 'registered', studentId: child.id };
const noTeam = { leader: false, onTeam: false, inChat: false };

test('Account approval precedes device choice and private tools', () => {
  const pending = { ...child, pending: true };
  for (const person of [null, pending]) {
    assert.equal(gateFor(person, true), person ? 'waiting' : 'out');
    assert.deepEqual(newMessageChoices(person, familyContext), []);
    assert.equal(canVolunteer(person), false);
    assert.equal(canBuyTickets(person), false);
  }
  assert.equal(gateFor(child, true), 'device');
  assert.equal(gateFor(child, false), 'in');
});

for (const [role, tickets, volunteering, lead, staffDuty] of [
  ['student', false, false, false, false], ['substitute', false, false, false, false],
  ['family', true, true, false, false], ['parent', true, true, true, false],
  ['teacher', true, true, true, true], ['staff', true, true, true, true],
  ['admin', true, true, true, true],
]) {
  test('Ticket, volunteer and car line controls for ' + role, () => {
    const user = { schoolRole: role, id: 'person' };
    assert.equal(canBuyTickets(user), tickets);
    assert.equal(canVolunteer(user), volunteering);
    assert.equal(isVolunteerLead(user), false);
    assert.equal(isVolunteerLead({ ...user, volunteerLead: true }), lead);
    assert.equal(onCarlineDuty(user), false);
    assert.equal(onCarlineDuty({ ...user, carlineDuty: true }), staffDuty);
  });
}

for (const schoolRole of ['family', 'substitute']) {
  test(schoolRole + ' account gets no group or message tools from stale memberships', () => {
    const user = { id: 'adult', schoolRole };
    const ctx = { user, membership: { role: 'owner' }, group: { settings: {
      visibility: 'school', permissions: { viewContent: 'subscribers', post: 'members' },
    } } };
    assert.deepEqual(newMessageChoices(user, familyContext), []);
    assert.equal(can(ctx, 'viewContent').allowed, false);
    assert.equal(can(ctx, 'post').allowed, false);
    assert.equal(canModerate(ctx), false);
    assert.equal(canEditSettings(ctx), false);
  });
}

test('A student may see their team but only parents and leaders get its chat', () => {
  const parent = { schoolRole: 'parent', id: 'parent' };
  assert.deepEqual(teamAccess(sport, null, child, [registration], []),
    { leader: false, onTeam: true, inChat: false });
  assert.deepEqual(teamAccess(sport, null, parent, [registration], [child]),
    { leader: false, onTeam: true, inChat: true });
  assert.deepEqual(teamAccess(sport, null, { ...parent, schoolRole: 'family' }, [registration], [child]), noTeam);
  assert.deepEqual(teamAccess(sport, null, parent, [registration], [{ id: 'other' }]), noTeam);
  for (const status of ['pending', 'declined', 'withdrawn']) {
    assert.deepEqual(teamAccess(sport, null, parent, [{ ...registration, status }], [child]), noTeam, status);
  }
});

test('Offering an authenticator prompt does not grant management rights', () => {
  const staff = { id: 'office', schoolRole: 'staff' };
  const pending = { tier: null, permissions: [], granted: ['sports.manage'], mfaRequired: true, mfaVerified: false };
  assert.equal(needsCodeFor(pending, 'sports.manage'), true);
  assert.equal(canManageSport(sport, pending, staff), false);
  assert.deepEqual(teamAccess(sport, pending, staff, [], []), noTeam);
  const verified = { ...pending, permissions: ['sports.manage'], mfaVerified: true };
  assert.equal(needsCodeFor(verified, 'sports.manage'), false);
  assert.deepEqual(teamAccess(sport, verified, staff, [], []), { leader: true, onTeam: true, inChat: true });
});

test('An assigned coach manages their activity without inheriting another team', () => {
  const coach = { id: 'coach', schoolRole: 'teacher' };
  const coached = { coachIds: ['coach'] };
  assert.equal(canManageSport(coached, null, coach), true);
  assert.equal(canManageSport(sport, null, coach), false);
  assert.equal(canManageSport(coached, null, { ...coach, schoolRole: 'student' }), false);
});

test('Quiet hours span midnight in Central time and end exactly at the configured minute', () => {
  const ctx = { user: child, membership: { role: 'member' }, group: { settings: {
    permissions: { post: 'members' }, quietHours: { start: '21:00', end: '07:00', appliesTo: ['member'] },
  } } };
  for (const offset of ['-05:00', '-06:00']) {
    const date = offset === '-05:00' ? '2026-07-01' : '2026-12-01';
    for (const [time, allowed] of [['20:59', true], ['21:00', false], ['00:00', false], ['06:59', false], ['07:00', true]]) {
      const now = new Date(date + 'T' + time + ':00' + offset);
      assert.equal(can({ ...ctx, now }, 'post').allowed, allowed, now.toISOString());
    }
  }
});

test('An open chat quiets its own posts without hiding alerts, announcements or other conversations', t => {
  const leave = setOpenChat('team', 'team-a');
  t.after(leave);
  const current = { chat: 'team', chatId: 'team-a' };
  assert.equal(aboutOpenChat(current), true);
  for (const data of [{ alertId: 'drill' }, { announcementId: 'notice' }, { chatId: 'other' }, { chat: 'board' }]) {
    assert.equal(aboutOpenChat({ ...current, ...data }), false);
  }
  leave();
  assert.equal(aboutOpenChat(current), false);
});
