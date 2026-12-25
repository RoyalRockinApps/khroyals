package expo.modules.carline

import android.content.Intent
import android.content.pm.ApplicationInfo
import android.location.Location
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.car.app.CarAppService
import androidx.car.app.CarContext
import androidx.car.app.Screen
import androidx.car.app.Session
import androidx.car.app.model.Action
import androidx.car.app.model.CarColor
import androidx.car.app.model.MessageTemplate
import androidx.car.app.model.Pane
import androidx.car.app.model.PaneTemplate
import androidx.car.app.model.Row
import androidx.car.app.model.Template
import androidx.car.app.validation.HostValidator
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import kotlin.concurrent.thread

/**
 * Android Auto: the car line on the car's screen. Parents see whether each
 * child is checked in, waiting (with their place in line) or picked up, and
 * tap "I'm here" to check in (with the phone's location; the school checks
 * the pickup radius). "I'm on my way" tells the school when they'll get there
 * (OnTheWay: only the minutes are sent), worked out again every two minutes
 * while the car shows this screen. It uses the car pass the phone app saved at sign-in
 * (CarPass), so it works without opening the phone.
 */
class CarLineCarService : CarAppService() {
  override fun createHostValidator(): HostValidator =
    if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) {
      HostValidator.ALLOW_ALL_HOSTS_VALIDATOR
    } else {
      // Android Auto, Android Automotive and Google's desktop head unit.
      HostValidator.Builder(applicationContext).addAllowedHosts(androidx.car.app.R.array.hosts_allowlist_sample).build()
    }

  @Suppress("OVERRIDE_DEPRECATION", "DEPRECATION")
  override fun onCreateSession(): Session = object : Session() {
    override fun onCreateScreen(intent: Intent): Screen = CarLineScreen(carContext)
  }
}

class CarLineScreen(carContext: CarContext) : Screen(carContext), DefaultLifecycleObserver {
  private val main = Handler(Looper.getMainLooper())
  private var status: CarPass.Status? = null
  private var error: String? = null
  private var busy: String? = null   // what the pressed button says while it works
  private var saidAt = 0L            // when "I'm on my way" was last sent from here
  private val refresher = object : Runnable {
    override fun run() {
      val due = onTheWay() && SystemClock.elapsedRealtime() - saidAt >= OnTheWay.REFRESH_MS
      fetch { pass ->
        if (!due) CarPass.status(pass)
        else try { sayOnMyWay(pass) } catch (e: CarPass.CarLineException) { CarPass.status(pass) }   // the last time stays
      }
      main.postDelayed(this, REFRESH_MS)
    }
  }

  init {
    lifecycle.addObserver(this)
  }

  override fun onStart(owner: LifecycleOwner) {
    main.post(refresher)
  }

  override fun onStop(owner: LifecycleOwner) {
    main.removeCallbacks(refresher)
  }

  private fun fetch(work: (CarPass.Pass) -> CarPass.Status) {
    val pass = CarPass.load(carContext)
    if (pass == null) {
      status = null
      invalidate()
      return
    }
    thread {
      try {
        val s = work(pass)
        main.post { status = s; error = null; busy = null; invalidate() }
      } catch (e: CarPass.CarLineException) {
        main.post { error = e.message; busy = null; invalidate() }
      } catch (e: Exception) {
        main.post { error = "Something went wrong. Try again."; busy = null; invalidate() }
      }
    }
  }

  /** You said you're on the way, and someone isn't in line yet. */
  private fun onTheWay() = status?.children?.any { it.status == "none" && it.eta != null } == true

  private fun here() = CarLocation.current(carContext)
    ?: throw CarPass.CarLineException("Turn on location for $appName on your phone so the school knows you're here.")

  /** Works out the drive from where the car is, and sends only the minutes. */
  private fun sayOnMyWay(pass: CarPass.Pass): CarPass.Status {
    val spot = status?.spot ?: throw CarPass.CarLineException("The school hasn't set where the car line is yet.")
    val at = here()
    val metres = FloatArray(1)
    Location.distanceBetween(at.latitude, at.longitude, spot.lat, spot.lng, metres)
    return CarPass.onMyWay(pass, OnTheWay.estimateMinutes(metres[0].toDouble())).also { saidAt = SystemClock.elapsedRealtime() }
  }

  /** A button that works in the background; one at a time. */
  private fun press(doing: String, work: (CarPass.Pass) -> CarPass.Status) {
    if (busy != null) return
    busy = doing
    invalidate()
    fetch(work)
  }

  /** This school's app name (KH Royals, WCA), as the phone shows it. */
  private val appName: String
    get() = carContext.applicationInfo.loadLabel(carContext.packageManager).toString()

  override fun onGetTemplate(): Template {
    if (CarPass.load(carContext) == null) {
      return MessageTemplate.Builder("Open $appName on your phone and log in as a parent to use the car line here.")
        .setTitle("Car line")
        .setHeaderAction(Action.APP_ICON)
        .build()
    }
    val s = status
    if (s == null && error == null) {
      return PaneTemplate.Builder(Pane.Builder().setLoading(true).build())
        .setTitle("Car line")
        .setHeaderAction(Action.APP_ICON)
        .build()
    }

    val pane = Pane.Builder()
    error?.let { pane.addRow(Row.Builder().setTitle("⚠️ $it").build()) }
    s?.children?.forEach { c ->
      pane.addRow(Row.Builder().setTitle(if (c.number != null) "#${c.number}  ${c.name}" else c.name).addText(describe(c)).build())
    }
    if (s != null && s.children.isEmpty()) {
      pane.addRow(Row.Builder().setTitle("No children are linked to your account yet").build())
    }
    if (error == null && s == null) pane.setLoading(true)

    val canCheckIn = s != null && s.line != "closed" && s.children.any { it.status == "none" }
    if (canCheckIn) {
      pane.addAction(
        Action.Builder()
          .setTitle(if (busy == CHECKING_IN) CHECKING_IN else "I'm here")
          .setBackgroundColor(CarColor.GREEN)
          .setOnClickListener {
            press(CHECKING_IN) { pass ->
              val at = here()
              CarPass.checkIn(pass, at.latitude, at.longitude, if (at.hasAccuracy()) at.accuracy else null)
            }
          }
          .build(),
      )
    }
    // Two buttons at most: the line refreshes by itself, so Refresh gives way to "I'm on my way" and taking it back.
    val second = when {
      canCheckIn && onTheWay() -> Action.Builder().setTitle(if (busy == TELLING) TELLING else "Not coming")
        .setOnClickListener { press(TELLING) { CarPass.notComing(it) } }
      canCheckIn && s?.canSay == true -> Action.Builder().setTitle(if (busy == TELLING) TELLING else "On my way")
        .setOnClickListener { press(TELLING) { sayOnMyWay(it) } }
      else -> Action.Builder().setTitle("Refresh").setOnClickListener { fetch { CarPass.status(it) } }
    }
    pane.addAction(second.build())

    val title = when (s?.line) {
      "open" -> "Car line · Open"
      "early" -> "Car line · Opens soon"
      "closed" -> "Car line · Closed"
      else -> "Car line"
    }
    return PaneTemplate.Builder(pane.build()).setTitle(title).setHeaderAction(Action.APP_ICON).build()
  }

  private fun describe(c: CarPass.Child): String = when (c.status) {
    "waiting" -> if (c.position != null) "Waiting · #${c.position} in line" else "Waiting"
    "picked_up" -> "Picked up ✓"
    else -> if (c.eta != null) "On your way · about ${c.eta}" else "Not checked in"
  }

  companion object {
    private const val REFRESH_MS = 20_000L
    private const val CHECKING_IN = "Checking in…"
    private const val TELLING = "Telling the school…"
  }
}
