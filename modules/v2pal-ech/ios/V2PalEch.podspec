Pod::Spec.new do |s|
  s.name = 'V2PalEch'
  s.version = '1.0.0'
  s.summary = 'Opt-in ECH transport for V2Pal'
  s.author = 'v2ex'
  s.homepage = 'https://v2ex.com'
  s.platforms = { :ios => '16.4' }
  s.source = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'ExpoImage'
  s.source_files = '*.swift', '*.h'
  s.frameworks = 'Security', 'CoreFoundation', 'Network'
  s.libraries = 'v2pal_ech_core'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'ENABLE_USER_SCRIPT_SANDBOXING' => 'NO',
  }
  s.script_phase = {
    :name => 'Build ECH transport',
    :script => 'bash "$PODS_TARGET_SRCROOT/build-core.sh"',
    :execution_position => :before_compile,
    :input_files => ['build-core.sh', '../rust/Cargo.toml', '../rust/Cargo.lock', '../rust/src/lib.rs'].map { |f| "${PODS_TARGET_SRCROOT}/#{f}" },
    :output_files => ['${CONFIGURATION_BUILD_DIR}/libv2pal_ech_core.a']
  }
end
