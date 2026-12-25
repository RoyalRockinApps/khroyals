package expo.modules.carline

import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/**
 * "I'm on my way" from the car: how long the drive takes, from how far away the car is. The same estimate as the phone's
 * (src/carline/onTheWay.ts; tests/carline-on-way.test.ts compares them). Only the minutes are sent, never where the car is.
 */
object OnTheWay {
  private const val ROAD_FACTOR = 1.35
  private const val TOWN_M = 5000.0
  private const val TOWN_SPEED = 11.2
  private const val ROAD_SPEED = 20.0

  /** While the car shows this screen, the time is worked out again this often. */
  const val REFRESH_MS = 2 * 60_000L

  fun estimateMinutes(straightMetres: Double): Int {
    val road = max(0.0, straightMetres) * ROAD_FACTOR
    val seconds = min(road, TOWN_M) / TOWN_SPEED + max(0.0, road - TOWN_M) / ROAD_SPEED
    return ceil(seconds / 60).toInt() + 1
  }
}
