// Run on macOS against the framebuffer captured after a normal simulator launch.
import Foundation
import Vision

guard CommandLine.arguments.count == 2 else { exit(2) }
let image = URL(fileURLWithPath: CommandLine.arguments[1])
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = ["en-GB"]
let handler = VNImageRequestHandler(url: image)
try handler.perform([request])
let text = (request.results ?? [])
    .compactMap { $0.topCandidates(1).first?.string.lowercased() }
    .joined(separator: " ")
guard text.contains("watch box"), text.contains("collection value") else {
    print("The watch box and its valuation are not yet visible.")
    exit(1)
}
print("The installed app visibly rendered its valuation and watch box.")
