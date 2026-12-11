Pod::Spec.new do |s|
  s.name           = 'TabBarScrollSync'
  s.version        = '1.0.0'
  s.summary        = 'Syncs UIKit contentScrollView(for: .bottom) for iOS 26 NativeTabs minimizeBehavior'
  s.description    = 'Finds the active visible vertical UIScrollView inside nested PagerView/stack hierarchies and registers it via UIViewController.setContentScrollView(_:for: .bottom).'
  s.author         = 'v2ex'
  s.homepage       = 'https://v2ex.com'
  s.platforms      = { :ios => '16.0' }
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'UIKit'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
