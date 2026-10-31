// brainspace-speech: listens to the microphone once and prints what was said, using macOS's own speech
// recognition (on the device where the language supports it). Used by the dialog mode.
//
//   brainspace-speech <locale, e.g. de-DE> [max seconds]
//
// Prints one JSON object per line: {"type":"ready"}, {"type":"partial","text":…}, then {"type":"final","text":…}
// or {"type":"error","message":…}. It stops after a pause in speaking, at the time limit, or when stdin is closed.
//
// macOS asks for the microphone and speech recognition permissions on behalf of the app that started a
// program, and that app may not declare speech recognition (in development it is Electrobun's). So the program starts itself again
// as its own "responsible" process; macOS then uses the Info.plist built into this binary (see native/build.mjs).

import AVFoundation
import Foundation
import Speech

func emit(_ object: [String: Any]) {
  if let data = try? JSONSerialization.data(withJSONObject: object), let line = String(data: data, encoding: .utf8) {
    FileHandle.standardOutput.write((line + "\n").data(using: .utf8)!)
  }
}

func fail(_ message: String) -> Never {
  emit(["type": "error", "message": message])
  exit(1)
}

// --- start again as a process macOS asks permissions for by itself ---

@_silgen_name("responsibility_spawnattrs_setdisclaim")
func responsibility_spawnattrs_setdisclaim(_ attr: UnsafeMutablePointer<posix_spawnattr_t?>, _ disclaim: Int32) -> Int32

var child: pid_t = 0

if ProcessInfo.processInfo.environment["BRAINSPACE_SPEECH_CHILD"] == nil {
  var attr: posix_spawnattr_t?
  posix_spawnattr_init(&attr)
  _ = responsibility_spawnattrs_setdisclaim(&attr, 1)
  let path = CommandLine.arguments[0]
  let cStrings = { (strings: [String]) -> [UnsafeMutablePointer<CChar>?] in strings.map { strdup($0) } + [nil] }
  let argv = cStrings(CommandLine.arguments)
  let env = cStrings(ProcessInfo.processInfo.environment.map { "\($0.key)=\($0.value)" } + ["BRAINSPACE_SPEECH_CHILD=1"])
  // stdin and stdout are inherited, so the app talks to the child directly
  guard posix_spawn(&child, path, nil, &attr, argv, env) == 0 else { fail("Could not start speech recognition") }
  for sig in [SIGTERM, SIGINT, SIGHUP] {
    signal(sig) { s in
      kill(child, s)
      exit(0)
    }
  }
  var status: Int32 = 0
  waitpid(child, &status, 0)
  exit((status >> 8) & 0xff)
}

// --- the actual listening ---

let locale = Locale(identifier: CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "en-US")
let maxSeconds = CommandLine.arguments.count > 2 ? Double(CommandLine.arguments[2]) ?? 30 : 30
/** How long a pause ends the answer, once something was said. */
let pauseSeconds = 1.8

let authorized = DispatchSemaphore(value: 0)
var speechStatus = SFSpeechRecognizerAuthorizationStatus.notDetermined
SFSpeechRecognizer.requestAuthorization { status in
  speechStatus = status
  authorized.signal()
}
authorized.wait()
guard speechStatus == .authorized else {
  fail("Speech recognition is not allowed. Turn it on in System Settings › Privacy & Security › Speech Recognition.")
}

let micAllowed = DispatchSemaphore(value: 0)
var micGranted = false
AVCaptureDevice.requestAccess(for: .audio) { granted in
  micGranted = granted
  micAllowed.signal()
}
micAllowed.wait()
guard micGranted else { fail("The microphone is not allowed. Turn it on in System Settings › Privacy & Security › Microphone.") }

guard let recognizer = SFSpeechRecognizer(locale: locale), recognizer.isAvailable else {
  fail("Speech recognition is not available for \(locale.identifier).")
}

let request = SFSpeechAudioBufferRecognitionRequest()
request.shouldReportPartialResults = true
if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }

let engine = AVAudioEngine()
let input = engine.inputNode
input.installTap(onBus: 0, bufferSize: 1024, format: input.outputFormat(forBus: 0)) { buffer, _ in
  request.append(buffer)
}

var latest = ""
var lastChange = Date()
var finished = false

func finish() {
  if finished { return }
  finished = true
  engine.stop()
  input.removeTap(onBus: 0)
  request.endAudio()
  emit(["type": "final", "text": latest])
  exit(0)
}

let task = recognizer.recognitionTask(with: request) { result, error in
  DispatchQueue.main.async {
    if let result {
      let text = result.bestTranscription.formattedString
      if text != latest {
        latest = text
        lastChange = Date()
        emit(["type": "partial", "text": text])
      }
      if result.isFinal { finish() }
    } else if let error, !finished {
      // nothing was said at all ends without text; anything else is reported
      let code = (error as NSError).code
      if latest.isEmpty && code != 1110 && code != 301 { fail("Speech recognition failed: \(error.localizedDescription) (\(code))") }
      finish()
    }
  }
}

do {
  engine.prepare()
  try engine.start()
} catch {
  fail("The microphone could not be started: \(error.localizedDescription)")
}
emit(["type": "ready"])

let started = Date()
Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { _ in
  let now = Date()
  if !latest.isEmpty && now.timeIntervalSince(lastChange) > pauseSeconds { finish() }
  if now.timeIntervalSince(started) > maxSeconds { finish() }
}

// closing stdin (the app's "stop") ends listening with what was understood so far
DispatchQueue.global().async {
  while let line = readLine() {
    if line == "stop" { break }
  }
  DispatchQueue.main.async { finish() }
}

_ = task
RunLoop.main.run()
