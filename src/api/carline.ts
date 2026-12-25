import { subscribeChanges } from './realtime';
import { carlineConfigSchema, carlineScreensSchema } from './schemas';
/** carline: internal API implementation. Screens import the connect facade. */
import type { BigLine } from '../carline/BigBoard';
import type { TvView } from '../carline/tv';
import type { VehicleColor, VehicleKind } from '../carline/vehicles';
import type { Arrival, BoardRow, CarlineConfig, ComingRow, InsideRow, OnTheWay, Person, Pickup, Spot, Vehicle } from './types';
import { live, rpc, run, sb } from './client';
import { current, peopleById, session } from './session';
import { toPickup, toVehicle } from './mappers';

/**
 * Students linked to the signed-in parent (or the children a Family account picks up): all of them, or it fails
 * (peopleById). Asked before the app knows who's signed in (a page drawn from the phone's copy), it waits for that.
 */
export async function myChildren(): Promise<Person[]> {
  if (!live) return [];
  const who = current ?? await session();
  if (!who) return [];
  const links = who.schoolRole === 'family'
    ? await run(sb().from('family_pickups').select('student_id').eq('family_id', who.id))
    : await run(sb().from('guardians').select('student_id').eq('guardian_id', who.id));
  return peopleById(links.map((l) => l.student_id));
}

/** Today's car line: your children's check-ins, or everyone's for staff on duty. */
export async function carlineToday(): Promise<Pickup[]> {
  if (!live || !current) return [];
  return (await rpc('carline_today')).map(toPickup);
}

/** "I'm here": announce these children, from where the parent is (the server checks the radius), in this vehicle (else their default). */
export async function carlineAnnounce(studentIds: string[], at: Spot, vehicleId?: string | null) {
  await rpc('carline_announce', {
    p_students: studentIds, p_lat: at.lat, p_lng: at.lng, p_accuracy: at.accuracy, p_vehicle: vehicleId ?? null,
  });
}

export async function myVehicles(): Promise<Vehicle[]> {
  if (!live || !current) return [];
  return (await run(sb().from('vehicles').select('*').eq('owner_id', current.id)
    .order('last_used_at', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }))).map(toVehicle);
}

export async function saveVehicle(v: { id?: string | null; make: string; kind: VehicleKind; color: VehicleColor }): Promise<Vehicle> {
  return toVehicle(await rpc('vehicle_save', { p_id: v.id ?? null, p_make: v.make, p_kind: v.kind, p_color: v.color }));
}

export async function deleteVehicle(id: string) { await rpc('vehicle_delete', { p_id: id }); }

/** Make this the default for the next pickup. */
export async function chooseVehicle(id: string) { await rpc('vehicle_use', { p_id: id }); }

export async function carlineCancel(pickupId: string) { await rpc('carline_cancel', { p_pickup: pickupId }); }

/** Staff: this child is in the car (the server checks they're still waiting today). Returns the pickup as it is now. */
export async function carlineConfirm(pickupId: string): Promise<Pickup> { return toPickup(await rpc('carline_confirm', { p_pickup: pickupId })); }

export async function carlineReopen(pickupId: string): Promise<Pickup> { return toPickup(await rpc('carline_reopen', { p_pickup: pickupId })); }

/** Where and when automatic check-in runs. */
export async function carlineConfig(): Promise<CarlineConfig> { return rpc('carline_config') as Promise<CarlineConfig>; }

/** The phone reached the car line: the server checks in the children if the line is open. */
export async function carlineArrived(at: Spot): Promise<Arrival> {
  return rpc('carline_arrived', { p_lat: at.lat, p_lng: at.lng, p_accuracy: at.accuracy }) as Promise<Arrival>;
}

/** Staff: today's line with pickup numbers. */
export async function carlineBoard(): Promise<BoardRow[]> { return rpc('carline_board') as Promise<BoardRow[]>; }

/**
 * "I'm on my way" (and each refresh of the time): these children, arriving at `eta` (worked out on the phone; where the
 * person is never leaves it), in this vehicle (else their default). Returns today's "on the way" for your children.
 */
export async function carlineOnMyWay(studentIds: string[], eta: string, source: 'maps' | 'estimate', vehicleId?: string | null): Promise<OnTheWay[]> {
  return rpc('carline_on_my_way', { p_students: studentIds, p_eta: eta, p_source: source, p_vehicle: vehicleId ?? null }) as Promise<OnTheWay[]>;
}

/** Not coming after all (these children, or all of yours). */
export async function carlineOnMyWayCancel(studentIds?: string[]) {
  await rpc('carline_on_my_way_cancel', { p_students: studentIds ?? null });
}

/** Today's "on the way" for the children you pick up: yours, and anyone else's coming for them. */
export async function carlineOnWayMine(): Promise<OnTheWay[]> {
  if (!live || !current) return [];
  return rpc('carline_on_way_mine') as Promise<OnTheWay[]>;
}

/** Staff: who's on the way, soonest first. */
export async function carlineComing(): Promise<ComingRow[]> { return rpc('carline_coming') as Promise<ComingRow[]>; }

/** Staff: a class or some grades, for the display where they line up. Leaves out children who are gone, absent or staying. */
export async function carlineInside(of: { section: string } | { grades: number[] }): Promise<InsideRow[]> {
  return rpc('carline_inside', 'section' in of ? { p_section: of.section } : { p_grades: of.grades }) as Promise<InsideRow[]>;
}

export async function carlineSetConfig(c: { latitude: number; longitude: number; radius: number; start: string; end: string }): Promise<CarlineConfig> {
  return carlineConfigSchema.parse(await rpc('carline_set_config', { p_lat: c.latitude, p_lng: c.longitude, p_radius: c.radius, p_start: c.start, p_end: c.end }));
}

/** A TV asks for a code to show (nobody signed in): its own key, and the 6 digits someone at school types. */
export async function carlineScreenStart() { return rpc('carline_screen_start') as Promise<{ key: string; code: string }>; }

/** What the TV holding this key shows now. */
export async function carlineScreenView(key: string): Promise<TvView<BigLine>> { return rpc('carline_screen_view', { p_key: key }) as Promise<TvView<BigLine>>; }

/** Car line leads and the office: the TVs showing the line now; let the one showing a code show it; stop one. */
export async function carlineScreens() { return carlineScreensSchema.parse(await rpc('carline_screens')); }
export async function carlineScreenPair(code: string, name: string) { return carlineScreensSchema.parse(await rpc('carline_screen_pair', { p_code: code, p_name: name })); }
export async function carlineScreenEnd(id: string) { return carlineScreensSchema.parse(await rpc('carline_screen_end', { p_id: id })); }

/** Open the line for the rest of today (drills, demos, early dismissal), or close it again. */
export async function carlineOpenNow(open: boolean): Promise<CarlineConfig> {
  return carlineConfigSchema.parse(await rpc('carline_open_now', { p_open: open }));
}

/** Car line leads and the office: the big screen's festive touches, all off (`enabled` false) or the ones switched off, for every screen. */
export async function carlineSetFestive(enabled: boolean, off: string[]): Promise<CarlineConfig> {
  return carlineConfigSchema.parse(await rpc('carline_set_festive', { p_enabled: enabled, p_off: off }));
}

export async function setPickupNumber(studentId: string, number: string) {
  await rpc('set_pickup_number', { p_student: studentId, p_number: number });
}

/** Pickup numbers this person may see (their children's, or everyone's for staff). */
export async function pickupNumbers(): Promise<Record<string, string>> {
  if (!live || !current) return {};
  const rows = await run(sb().from('pickup_numbers').select('student_id, number'));
  return Object.fromEntries(rows.map((r) => [r.student_id, r.number]));
}

/**
 * Live car line changes, people on their way and pickup handoffs (row-level security limits them to what this person may
 * see), and again on every reconnect, for what changed while this device was offline. `onStatus`: whether they're coming in.
 */
export function subscribeCarline(onChange: () => void, onStatus?: (connected: boolean) => void): () => void {
  return subscribeChanges('subscribeCarline', [{ event: '*', table: 'carline_pickups' }, { event: '*', table: 'pickup_transfers' }, { event: '*', table: 'carline_on_way' }], onChange,
    { onConnect: true, onStatus });
}

/** A car pass for this phone: lets the car screen show and check in only this parent's children. */
export async function createCarPass(): Promise<string> {
  return rpc('create_car_pass') as Promise<string>;
}

export async function revokeCarPass(token: string) {
  await rpc('revoke_car_pass', { p_token: token });
}
