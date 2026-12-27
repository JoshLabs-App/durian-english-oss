import SwiftUI
import UIKit
import WebKit

final class DurianSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "durian"

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        let path = urlSchemeTask.request.url?.path ?? "/index.html"
        if let (data, mime) = PackStore.shared.resolveResource(for: path) {
            let response = HTTPURLResponse(
                url: urlSchemeTask.request.url!,
                statusCode: 200,
                httpVersion: "HTTP/1.1",
                headerFields: [
                    "Content-Type": mime,
                    "Content-Length": String(data.count),
                    "Cache-Control": "no-store, no-cache",
                ]
            )!
            urlSchemeTask.didReceive(response)
            urlSchemeTask.didReceive(data)
            urlSchemeTask.didFinish()
        } else {
            let response = HTTPURLResponse(
                url: urlSchemeTask.request.url!,
                statusCode: 404,
                httpVersion: "HTTP/1.1",
                headerFields: ["Cache-Control": "no-store"]
            )!
            urlSchemeTask.didReceive(response)
            urlSchemeTask.didFinish()
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}
}

struct DurianWebShell: UIViewRepresentable {
    static let startURL = URL(string: "\(DurianSchemeHandler.scheme)://app/")!

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(DurianSchemeHandler(), forURLScheme: DurianSchemeHandler.scheme)
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []

        let ucc = WKUserContentController()
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "2.0.0"
        let bootstrap = """
        window.__DURIAN_SHELL__ = 'ios';
        window.__DURIAN_NATIVE_VERSION__ = '\(version)';
        """
        ucc.addUserScript(WKUserScript(source: bootstrap, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        ucc.add(context.coordinator, name: "durianNative")
        config.userContentController = ucc

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.allowsBackForwardNavigationGestures = true
        webView.isOpaque = true
        webView.backgroundColor = UIColor(red: 1.0, green: 249.0 / 255.0, blue: 230.0 / 255.0, alpha: 1.0)
        webView.scrollView.backgroundColor = webView.backgroundColor
        webView.navigationDelegate = context.coordinator
        context.coordinator.attach(webView: webView)
        #if DEBUG
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        #endif
        webView.load(URLRequest(url: Self.startURL))
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
        weak var web: WKWebView?
        private let player = DurianPlayer()
        private var fgObserver: NSObjectProtocol?
        private var bgObserver: NSObjectProtocol?
        private var packTimer: Timer?
        private var pendingReload = false

        override init() {
            super.init()
            player.emit = { [weak self] event, payload in
                self?.pushEvent(name: "audio.\(event)", payload: payload)
            }
        }

        deinit {
            if let fgObserver { NotificationCenter.default.removeObserver(fgObserver) }
            if let bgObserver { NotificationCenter.default.removeObserver(bgObserver) }
            packTimer?.invalidate()
        }

        func attach(webView: WKWebView) {
            self.web = webView
            let poll: () -> Void = { [weak self] in
                PackStore.shared.checkInBackground(manual: false) { _ in
                    DispatchQueue.main.async { self?.pendingReload = true }
                }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5, execute: poll)
            fgObserver = NotificationCenter.default.addObserver(
                forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main
            ) { [weak self] _ in
                poll()
                self?.pushEvent(name: "app.lifecycle", payload: ["state": "foreground"])
            }
            bgObserver = NotificationCenter.default.addObserver(
                forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
            ) { [weak self] _ in
                DurianRecorder.shared.stopSilently()
                self?.pushEvent(name: "app.lifecycle", payload: ["state": "background"])
                guard let self, self.pendingReload else { return }
                self.pendingReload = false
                self.web?.reload()
            }
            packTimer = Timer.scheduledTimer(withTimeInterval: 30 * 60, repeats: true) { _ in poll() }
        }

        private func sendCallback(id: String, ok: Bool, payload: Any) {
            guard let data = try? JSONSerialization.data(withJSONObject: ["p": payload]),
                  let str = String(data: data, encoding: .utf8) else { return }
            let js = "window.__durianNativeCallback && window.__durianNativeCallback('\(id)', \(ok ? "true" : "false"), (\(str)).p);"
            DispatchQueue.main.async { self.web?.evaluateJavaScript(js, completionHandler: nil) }
        }

        private func pushEvent(name: String, payload: [String: Any]) {
            guard let data = try? JSONSerialization.data(withJSONObject: payload),
                  let str = String(data: data, encoding: .utf8) else { return }
            let js = "window.__durianNativeEvent && window.__durianNativeEvent('\(name)', \(str));"
            DispatchQueue.main.async { self.web?.evaluateJavaScript(js, completionHandler: nil) }
        }

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let body = message.body as? [String: Any],
                  let id = body["id"] as? String,
                  let method = body["method"] as? String else { return }
            let params = body["params"] as? [String: Any] ?? [:]

            switch method {
            case "audio.load":
                let owner = params["owner"] as? String ?? "lesson"
                let rawItems = params["items"] as? [[String: Any]] ?? []
                let items = rawItems.map {
                    QItem(
                        id: $0["id"] as? String ?? "",
                        uri: $0["uri"] as? String ?? "",
                        localPath: $0["localPath"] as? String,
                        title: $0["title"] as? String,
                        artist: $0["artist"] as? String
                    )
                }
                player.load(
                    owner: owner,
                    items: items,
                    index: params["index"] as? Int ?? 0,
                    position: params["position"] as? Double ?? 0,
                    rate: params["rate"] as? Double ?? 1,
                    repeatOne: params["repeatOne"] as? Bool ?? false,
                    stopAfter: params["stopAfter"] as? Int,
                    autoplay: params["autoplay"] as? Bool ?? true,
                    group: params["group"] as? Int ?? 1
                )
                sendCallback(id: id, ok: true, payload: ["ok": true])
            case "audio.play":
                player.play()
                sendCallback(id: id, ok: true, payload: ["ok": true])
            case "audio.pause":
                player.pause()
                sendCallback(id: id, ok: true, payload: ["ok": true])
            case "audio.stop":
                player.stop()
                sendCallback(id: id, ok: true, payload: ["ok": true])
            case "audio.seek":
                player.seek(params["position"] as? Double ?? 0)
                sendCallback(id: id, ok: true, payload: ["ok": true])
            case "audio.skipTo":
                player.skipTo(params["index"] as? Int ?? 0)
                sendCallback(id: id, ok: true, payload: ["ok": true])
            case "audio.next":
                player.next()
                sendCallback(id: id, ok: true, payload: ["ok": true])
            case "audio.prev":
                player.prev()
                sendCallback(id: id, ok: true, payload: ["ok": true])
            case "audio.setRate":
                player.setRate(params["rate"] as? Double ?? 1)
                sendCallback(id: id, ok: true, payload: ["ok": true])
            case "audio.setRepeat":
                player.setRepeat(params["repeatOne"] as? Bool ?? false)
                sendCallback(id: id, ok: true, payload: ["ok": true])
            case "audio.setStopAfter":
                player.setStopAfter(params["index"] as? Int)
                sendCallback(id: id, ok: true, payload: ["ok": true])
            case "audio.setStopAt":
                player.setStopAt(params["position"] as? Double)
                sendCallback(id: id, ok: true, payload: ["ok": true])
            case "audio.setSleepTimer":
                player.setSleepTimer(params["seconds"] as? Double)
                sendCallback(id: id, ok: true, payload: ["ok": true])
            case "audio.setNowPlaying":
                if let m = params["meta"] as? [String: Any] {
                    player.setNowPlaying(NowMeta(
                        title: m["title"] as? String,
                        artist: m["artist"] as? String,
                        album: m["album"] as? String,
                        artwork: m["artwork"] as? String,
                        skip: m["skip"] as? Bool ?? false,
                        seek: m["seek"] as? Bool ?? true
                    ))
                } else {
                    player.setNowPlaying(nil)
                }
                sendCallback(id: id, ok: true, payload: ["ok": true])
            case "audio.getStatus":
                sendCallback(id: id, ok: true, payload: player.status())
            case "recorder.requestPermission":
                DurianRecorder.shared.requestPermission { granted in
                    self.sendCallback(id: id, ok: true, payload: ["granted": granted])
                }
            case "recorder.start":
                player.pause()
                do {
                    try DurianRecorder.shared.start(
                        lessonId: params["lessonId"] as? String ?? "",
                        sentenceId: params["sentenceId"] as? String ?? ""
                    )
                    sendCallback(id: id, ok: true, payload: ["ok": true])
                } catch {
                    sendCallback(id: id, ok: false, payload: error.localizedDescription)
                }
            case "recorder.stop":
                sendCallback(id: id, ok: true, payload: DurianRecorder.shared.stop())
            case "recorder.list":
                sendCallback(id: id, ok: true, payload: DurianRecorder.shared.list())
            case "recorder.delete":
                DurianRecorder.shared.delete(
                    lessonId: params["lessonId"] as? String ?? "",
                    sentenceId: params["sentenceId"] as? String
                )
                sendCallback(id: id, ok: true, payload: ["ok": true])
            case "recorder.getUri":
                let uri = DurianRecorder.shared.getUri(
                    lessonId: params["lessonId"] as? String ?? "",
                    sentenceId: params["sentenceId"] as? String ?? ""
                )
                sendCallback(id: id, ok: true, payload: ["uri": uri as Any])
            case "cache.downloadLesson":
                let lessonId = params["lessonId"] as? String ?? ""
                let urls = (params["urls"] as? [[String: Any]] ?? []).compactMap { dict -> (String, String)? in
                    guard let k = dict["key"] as? String, let u = dict["url"] as? String else { return nil }
                    return (k, u)
                }
                DurianCache.shared.downloadLesson(
                    lessonId: lessonId,
                    items: urls,
                    onProgress: { done, total in
                        self.pushEvent(name: "cache.progress", payload: ["lessonId": lessonId, "done": done, "total": total])
                    },
                    completion: { count in
                        self.sendCallback(id: id, ok: true, payload: ["ok": true, "downloaded": count])
                    }
                )
            case "cache.hasKeys":
                let keys = params["keys"] as? [String] ?? []
                sendCallback(id: id, ok: true, payload: ["cached": DurianCache.shared.hasKeys(keys)])
            case "cache.stats":
                let st = DurianCache.shared.stats()
                sendCallback(id: id, ok: true, payload: ["bytes": st.bytes, "files": st.files])
            case "cache.clear":
                DurianCache.shared.clear()
                sendCallback(id: id, ok: true, payload: ["ok": true])
            case "system.openExternal":
                if let urlStr = params["url"] as? String, let url = URL(string: urlStr) {
                    UIApplication.shared.open(url, options: [:], completionHandler: nil)
                }
                sendCallback(id: id, ok: true, payload: ["ok": true])
            case "system.haptic":
                let style = params["style"] as? String ?? "light"
                if style == "selection" {
                    UISelectionFeedbackGenerator().selectionChanged()
                } else {
                    UIImpactFeedbackGenerator(style: style == "medium" ? .medium : .light).impactOccurred()
                }
                sendCallback(id: id, ok: true, payload: ["ok": true])
            case "system.checkUpdate":
                PackStore.shared.checkInBackground(manual: true) { _ in
                    DispatchQueue.main.async { self.pendingReload = true }
                }
                let ver = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "2.0.0"
                sendCallback(id: id, ok: true, payload: ["bundleId": PackStore.shared.currentBundleId, "nativeVersion": ver])
            default:
                sendCallback(id: id, ok: false, payload: "unknown_method:\(method)")
            }
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            guard let url = navigationAction.request.url else {
                decisionHandler(.allow)
                return
            }
            let scheme = (url.scheme ?? "").lowercased()
            if scheme == DurianSchemeHandler.scheme || scheme == "about" {
                decisionHandler(.allow)
                return
            }
            if scheme == "https" || scheme == "http" || scheme == "mailto" {
                UIApplication.shared.open(url, options: [:], completionHandler: nil)
            }
            decisionHandler(.cancel)
        }
    }
}
