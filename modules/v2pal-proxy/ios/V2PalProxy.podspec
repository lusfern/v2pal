Pod::Spec.new do |s|
  s.name = 'V2PalProxy'
  s.version = '1.0.0'
  s.summary = 'Opt-in HTTP/HTTPS/SOCKS5 proxy transport for V2Pal'
  s.author = 'v2ex'
  s.homepage = 'https://v2ex.com'
  s.platforms = { :ios => '16.4' }
  s.source = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'ExpoImage'
  s.source_files = '*.swift'
  s.frameworks = 'Foundation', 'Network', 'Security', 'CFNetwork', 'WebKit'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }
end
