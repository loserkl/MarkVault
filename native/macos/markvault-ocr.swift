// Vision 的坐标原点在左下，输出转为界面使用的左上坐标。
import Foundation
import Vision
import ImageIO

struct OcrRegion: Codable {
    let text: String
    let x: Double
    let y: Double
    let width: Double
    let height: Double
}

func recognize() throws -> [OcrRegion] {
    guard CommandLine.arguments.count >= 2 else { throw NSError(domain: "Missing image path", code: 1) }
    let imageURL = URL(fileURLWithPath: CommandLine.arguments[1])
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = true
    if CommandLine.arguments.count > 2 {
        switch CommandLine.arguments[2] {
        case "zh": request.recognitionLanguages = ["zh-Hans", "en-US"]
        case "en": request.recognitionLanguages = ["en-US"]
        default: request.recognitionLanguages = ["zh-Hans", "en-US"]
        }
    }
    try VNImageRequestHandler(url: imageURL, options: [:]).perform([request])
    return (request.results ?? []).compactMap { observation in
        guard let candidate = observation.topCandidates(1).first else { return nil }
        let bounds = observation.boundingBox
        return OcrRegion(
            text: candidate.string,
            x: Double(bounds.minX), y: Double(1 - bounds.maxY),
            width: Double(bounds.width), height: Double(bounds.height))
    }
}

do {
    let data = try JSONEncoder().encode(recognize())
    FileHandle.standardOutput.write(data)
} catch {
    FileHandle.standardError.write(Data(error.localizedDescription.utf8))
    exit(1)
}
