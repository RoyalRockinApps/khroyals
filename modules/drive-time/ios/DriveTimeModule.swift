import ExpoModulesCore
import MapKit

/**
 The JavaScript side of the drive time (modules/drive-time/index.ts): Apple Maps' driving time from where the phone is
 to the car line, leaving now, with traffic. Only the arrival time worked out from it leaves the phone.
 */
public class DriveTimeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("KHDriveTime")

    AsyncFunction("drivingSeconds") { (fromLat: Double, fromLng: Double, toLat: Double, toLng: Double, promise: Promise) in
      let request = MKDirections.Request()
      request.source = DriveTimeModule.place(fromLat, fromLng)
      request.destination = DriveTimeModule.place(toLat, toLng)
      request.transportType = .automobile
      request.departureDate = Date()
      MKDirections(request: request).calculateETA { response, error in
        if let seconds = response?.expectedTravelTime {
          promise.resolve(seconds)
        } else {
          promise.reject("ERR_DRIVE_TIME", error?.localizedDescription ?? "Apple Maps found no route.")
        }
      }
    }.runOnQueue(.main)
  }

  static func place(_ lat: Double, _ lng: Double) -> MKMapItem {
    let coordinate = CLLocationCoordinate2D(latitude: lat, longitude: lng)
    if #available(iOS 26.0, *) {
      return MKMapItem(location: CLLocation(latitude: lat, longitude: lng), address: nil)
    }
    return MKMapItem(placemark: MKPlacemark(coordinate: coordinate))
  }
}
