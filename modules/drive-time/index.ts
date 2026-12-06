/**
 * How long the drive to school takes right now, from Apple Maps (iPhone only): the time it gives for a car, with
 * traffic. Used for "I'm on my way" on the car line (src/carline/driveTime.ts); only the arrival time it works out goes
 * to the school, never where the phone is. null where there's no Apple Maps: Android, the web and Expo Go.
 */
import { requireOptionalNativeModule } from 'expo';

type DriveTimeModule = {
  /** Seconds to drive from one point to the other, leaving now. Rejects when Apple Maps finds no route. */
  drivingSeconds(fromLat: number, fromLng: number, toLat: number, toLng: number): Promise<number>;
};

export default requireOptionalNativeModule<DriveTimeModule>('KHDriveTime');
