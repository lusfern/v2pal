Pod::Spec.new do |s|
  s.name           = 'V2PalHtmlParser'
  s.version        = '1.0.0'
  s.summary        = 'Native background HTML parser for V2Pal using system libxml2'
  s.author         = 'v2ex'
  s.homepage       = 'https://v2ex.com'
  s.platforms      = { :ios => '16.0' }
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.libraries = 'xml2'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'HEADER_SEARCH_PATHS' => '$(SDKROOT)/usr/include/libxml2',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
