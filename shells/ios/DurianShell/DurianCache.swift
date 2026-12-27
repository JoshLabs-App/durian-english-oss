import Foundation

/// 离线音频缓存：存放在 Caches/audio-cache/<lessonId>/<file>
final class DurianCache {
    static let shared = DurianCache()

    private let rootDir: URL
    private let queue = DispatchQueue(label: "com.durianenglish.app.cache", qos: .utility)

    private init() {
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        self.rootDir = caches.appendingPathComponent("audio-cache", isDirectory: true)
        try? FileManager.default.createDirectory(at: rootDir, withIntermediateDirectories: true)
    }

    private func localURL(for key: String) -> URL {
        let clean = key.replacingOccurrences(of: "..", with: "_")
        return rootDir.appendingPathComponent(clean)
    }

    func hasKeys(_ keys: [String]) -> [String: String] {
        let fm = FileManager.default
        var out: [String: String] = [:]
        for k in keys {
            let url = localURL(for: k)
            if fm.fileExists(atPath: url.path) {
                out[k] = url.absoluteString
            }
        }
        return out
    }

    func downloadLesson(
        lessonId: String,
        items: [(key: String, url: String)],
        onProgress: @escaping (Int, Int) -> Void,
        completion: @escaping (Int) -> Void
    ) {
        queue.async { [weak self] in
            guard let self else { return }
            let fm = FileManager.default
            var done = 0
            let total = items.count
            for item in items {
                let dst = self.localURL(for: item.key)
                if fm.fileExists(atPath: dst.path) {
                    done += 1
                    onProgress(done, total)
                    continue
                }
                guard let remote = URL(string: item.url) else { continue }
                let sem = DispatchSemaphore(value: 0)
                URLSession.shared.dataTask(with: remote) { data, resp, _ in
                    if let http = resp as? HTTPURLResponse, http.statusCode == 200, let data {
                        try? fm.createDirectory(at: dst.deletingLastPathComponent(), withIntermediateDirectories: true)
                        try? data.write(to: dst, options: .atomic)
                    }
                    sem.signal()
                }.resume()
                sem.wait()
                done += 1
                onProgress(done, total)
            }
            DispatchQueue.main.async { completion(done) }
        }
    }

    func stats() -> (bytes: Int, files: Int) {
        let fm = FileManager.default
        guard let en = fm.enumerator(at: rootDir, includingPropertiesForKeys: [.fileSizeKey, .isRegularFileKey]) else {
            return (0, 0)
        }
        var bytes = 0
        var files = 0
        for case let url as URL in en {
            let vals = try? url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
            if vals?.isRegularFile == true {
                bytes += vals?.fileSize ?? 0
                files += 1
            }
        }
        return (bytes, files)
    }

    func clear() {
        let fm = FileManager.default
        try? fm.removeItem(at: rootDir)
        try? fm.createDirectory(at: rootDir, withIntermediateDirectories: true)
    }
}
