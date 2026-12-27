import AVFoundation
import Foundation

/// 本机跟读录音器：64kbps 单声道 AAC，永久存放在 Documents/my-recordings/<lessonId>/<sentenceId>.m4a（绝不上传）
final class DurianRecorder: NSObject {
    static let shared = DurianRecorder()

    private let rootDir: URL
    private var recorder: AVAudioRecorder?
    private var tempURL: URL?
    private var targetURL: URL?
    private var startTime: Date?

    private override init() {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        self.rootDir = docs.appendingPathComponent("my-recordings", isDirectory: true)
        try? FileManager.default.createDirectory(at: rootDir, withIntermediateDirectories: true)
        super.init()
    }

    func requestPermission(completion: @escaping (Bool) -> Void) {
        let session = AVAudioSession.sharedInstance()
        switch session.recordPermission {
        case .granted:
            completion(true)
        case .denied:
            completion(false)
        case .undetermined:
            session.requestRecordPermission { granted in
                DispatchQueue.main.async { completion(granted) }
            }
        @unknown default:
            completion(false)
        }
    }

    func start(lessonId: String, sentenceId: String) throws {
        stopSilently()
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetooth])
        try session.setActive(true)

        let lessonDir = rootDir.appendingPathComponent(sanitize(lessonId), isDirectory: true)
        try FileManager.default.createDirectory(at: lessonDir, withIntermediateDirectories: true)
        let finalURL = lessonDir.appendingPathComponent("\(sanitize(sentenceId)).m4a")
        let tmp = lessonDir.appendingPathComponent(".\(sanitize(sentenceId)).tmp.m4a")
        try? FileManager.default.removeItem(at: tmp)

        let settings: [String: Any] = [
            AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
            AVSampleRateKey: 44100,
            AVNumberOfChannelsKey: 1,
            AVEncoderBitRateKey: 64000,
            AVEncoderAudioQualityKey: AVAudioQuality.medium.rawValue,
        ]
        let rec = try AVAudioRecorder(url: tmp, settings: settings)
        rec.prepareToRecord()
        guard rec.record() else {
            throw NSError(domain: "DurianRecorder", code: -1, userInfo: [NSLocalizedDescriptionKey: "record_failed"])
        }
        self.recorder = rec
        self.tempURL = tmp
        self.targetURL = finalURL
        self.startTime = Date()
    }

    func stop() -> [String: Any] {
        guard let rec = recorder, let tmp = tempURL, let dst = targetURL else {
            return ["saved": false]
        }
        let durationMs = Int((Date().timeIntervalSince(startTime ?? Date())) * 1000)
        rec.stop()
        self.recorder = nil
        self.tempURL = nil
        self.targetURL = nil
        self.startTime = nil

        // 短于 250ms 的空录不落盘，避免覆盖旧录音
        guard durationMs >= 250 else {
            try? FileManager.default.removeItem(at: tmp)
            return ["saved": false, "durationMs": durationMs]
        }

        let fm = FileManager.default
        try? fm.removeItem(at: dst)
        do {
            try fm.moveItem(at: tmp, to: dst)
            let attrs = try? fm.attributesOfItem(atPath: dst.path)
            let size = (attrs?[.size] as? NSNumber)?.intValue ?? 0
            return [
                "saved": true,
                "path": dst.path,
                "uri": dst.absoluteString,
                "durationMs": durationMs,
                "sizeBytes": size,
            ]
        } catch {
            try? fm.removeItem(at: tmp)
            return ["saved": false]
        }
    }

    func stopSilently() {
        recorder?.stop()
        if let tmp = tempURL { try? FileManager.default.removeItem(at: tmp) }
        recorder = nil
        tempURL = nil
        targetURL = nil
        startTime = nil
    }

    func list() -> [String: Any] {
        let fm = FileManager.default
        var items: [[String: Any]] = []
        var totalBytes = 0
        guard let lessonDirs = try? fm.contentsOfDirectory(at: rootDir, includingPropertiesForKeys: nil) else {
            return ["items": items, "totalBytes": 0]
        }
        for lDir in lessonDirs where lDir.hasDirectoryPath {
            let lessonId = lDir.lastPathComponent
            guard let files = try? fm.contentsOfDirectory(at: lDir, includingPropertiesForKeys: [.fileSizeKey, .contentModificationDateKey]) else { continue }
            for f in files where f.pathExtension == "m4a" && !f.lastPathComponent.hasPrefix(".") {
                let sentId = f.deletingPathExtension().lastPathComponent
                let vals = try? f.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey])
                let size = vals?.fileSize ?? 0
                let updatedAt = Int((vals?.contentModificationDate?.timeIntervalSince1970 ?? 0) * 1000)
                totalBytes += size
                items.append([
                    "lessonId": lessonId,
                    "sentenceId": sentId,
                    "path": f.path,
                    "uri": f.absoluteString,
                    "sizeBytes": size,
                    "updatedAt": updatedAt,
                ])
            }
        }
        items.sort { (($0["updatedAt"] as? Int) ?? 0) > (($1["updatedAt"] as? Int) ?? 0) }
        return ["items": items, "totalBytes": totalBytes]
    }

    func delete(lessonId: String, sentenceId: String?) {
        let fm = FileManager.default
        let lDir = rootDir.appendingPathComponent(sanitize(lessonId), isDirectory: true)
        if let sId = sentenceId, !sId.isEmpty {
            let file = lDir.appendingPathComponent("\(sanitize(sId)).m4a")
            try? fm.removeItem(at: file)
        } else {
            try? fm.removeItem(at: lDir)
        }
    }

    func getUri(lessonId: String, sentenceId: String) -> String? {
        let file = rootDir
            .appendingPathComponent(sanitize(lessonId), isDirectory: true)
            .appendingPathComponent("\(sanitize(sentenceId)).m4a")
        return FileManager.default.fileExists(atPath: file.path) ? file.absoluteString : nil
    }

    private func sanitize(_ s: String) -> String {
        s.replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "..", with: "_")
    }
}
