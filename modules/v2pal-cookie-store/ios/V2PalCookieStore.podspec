Pod::Spec.new do |s|
  s.name           = 'V2PalCookieStore'
  s.version        = '1.0.0'
  s.summary        = 'Persists and restores V2EX auth cookies across NSHTTPCookieStorage'
  s.description    = 'Exposes V2EX auth cookie inspection and persistence in NSHTTPCookieStorage so A2 session cookies survive app termination and session-only downgrades.'
  s.author         = 'v2ex'
  s.homepage       = 'https://v2ex.com'
  s.platforms      = { :ios => '16.0' }
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
