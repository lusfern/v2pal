Pod::Spec.new do |s|
  s.name           = 'V2PalWidgetStatus'
  s.version        = '1.0.0'
  s.summary        = 'Checks which home/lock screen widgets are currently installed via WidgetKit'
  s.description    = 'Exposes WidgetCenter.shared.getCurrentConfigurations to React Native so widget background sync only runs for installed widgets.'
  s.author         = 'v2ex'
  s.homepage       = 'https://v2ex.com'
  s.platforms      = { :ios => '16.0' }
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'WidgetKit'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
