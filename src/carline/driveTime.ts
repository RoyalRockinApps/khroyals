/**
 * When you'll get to the car line, for "I'm on my way": Apple Maps' driving time on an iPhone, leaving now with traffic
 * (modules/drive-time), else an estimate from how far you are (src/carline/onTheWay.ts: Android, the web, or no route).
 * Where you are stays on the phone; only the time goes to the school.
 */
import { Platform } from 'react-native';
import DriveTime from '../../modules/drive-time';
import type { Spot } from '../api/connect';
import { estimateMinutes, metresBetween } from './onTheWay';

export type ArrivalTime = { eta: string; source: 'maps' | 'estimate' };

const MAPS_WAIT_MS = 10_000;

export async function arrivalTime(from: Spot, to: { latitude: number; longitude: number }): Promise<ArrivalTime> {
  if (DriveTime && Platform.OS === 'ios') {
    try {
      const seconds = await Promise.race([
        DriveTime.drivingSeconds(from.lat, from.lng, to.latitude, to.longitude),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), MAPS_WAIT_MS)),
      ]);
      if (Number.isFinite(seconds) && seconds >= 0) return { eta: new Date(Date.now() + seconds * 1000).toISOString(), source: 'maps' };
    } catch {
      // No route or no answer: the estimate below.
    }
  }
  const minutes = estimateMinutes(metresBetween(from, { lat: to.latitude, lng: to.longitude }));
  return { eta: new Date(Date.now() + minutes * 60_000).toISOString(), source: 'estimate' };
}
