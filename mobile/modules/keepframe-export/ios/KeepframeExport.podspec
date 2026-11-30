Pod::Spec.new do |s|
  s.name           = 'KeepframeExport'
  s.version        = '0.1.0'
  s.summary        = 'Keepframe video export (AVFoundation)'
  s.description    = 'Turns a Keepframe render plan into an MP4 with AVFoundation.'
  s.author         = 'Keepframe'
  s.homepage       = 'https://keepframe.app'
  s.license        = { :type => 'Proprietary' }
  s.platforms      = { :ios => '15.1' }
  s.source         = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
end
