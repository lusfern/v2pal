Pod::Spec.new do |s|
  s.name           = 'V2PalStoreProduct'
  s.version        = '1.0.0'
  s.summary        = 'Native SKStoreProductViewController presentation for V2Pal'
  s.author         = 'v2pal'
  s.homepage       = 'https://github.com/lusfern/v2pal'
  s.platforms      = { :ios => '16.0' }
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'StoreKit'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
