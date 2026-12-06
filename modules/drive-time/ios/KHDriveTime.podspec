Pod::Spec.new do |s|
  s.name           = 'KHDriveTime'
  s.version        = '1.0.0'
  s.summary        = 'Driving time to school from Apple Maps'
  s.description    = 'Asks Apple Maps how long the drive to the car line takes, for "I\'m on my way".'
  s.license        = { type: 'UNLICENSED' }
  s.author         = 'RoyalRockinApps'
  s.homepage       = 'https://github.com/RoyalRockinApps/khroyals'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'MapKit', 'CoreLocation'

  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
