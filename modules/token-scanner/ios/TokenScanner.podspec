Pod::Spec.new do |s|
  s.name           = 'TokenScanner'
  s.version        = '1.0.0'
  s.summary        = 'Native iOS VisionKit live text OCR scanner for V2EX Personal Access Tokens'
  s.description    = 'Uses Apple VisionKit DataScannerViewController to scan and extract V2EX UUID tokens via camera.'
  s.author         = 'v2ex'
  s.homepage       = 'https://v2ex.com'
  s.platforms      = { :ios => '16.0' }
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'VisionKit', 'AVFoundation', 'UIKit'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
