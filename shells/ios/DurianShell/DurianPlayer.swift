// 全 App 唯一的播放器（docs/DECISIONS.md「原生音频模块方案」）。
//
// - 随身听、课文整课、逐句、「我的录音」都用它，load() 时带 owner；换 owner 发 ownerChanged，旧的那边自己收场。
// - AVQueuePlayer 只放「当前 + 下一项」两项，当前项一开播就把下一项排上，一课接一课不经 JS。
// - 每一项排队时才决定放本地还是远程：localPath 有文件就放本地（中途预下载好的也能用上）。
// - 锁屏 / 控制中心的按钮在这里直接执行，再发 remote 事件给 JS 同步界面；JS 被挂起也不影响。
// - 音频会话：平时 .playback；录音器 arm 时是 .playAndRecord，这里不去改回来。
import AVFoundation
import MediaPlayer
import UIKit

struct QItem {
  let id: String
  let uri: String
  let localPath: String?
  let title: String?
  let artist: String?
}

struct NowMeta {
  let title: String?
  let artist: String?
  let album: String?
  let artwork: String?
  let skip: Bool
  let seek: Bool
}

final class DurianPlayer: NSObject {
  var emit: (String, [String: Any]) -> Void = { _, _ in }

  private let player = AVQueuePlayer()
  private(set) var owner: String?
  private var items: [QItem] = []
  private var index = 0
  private var itemIndex: [ObjectIdentifier: Int] = [:]
  private var itemObs: [ObjectIdentifier: NSKeyValueObservation] = [:]
  private var obs: [NSKeyValueObservation] = []
  private var repeatOne = false
  private var stopAfter: Int?
  private var group = 1
  private var rate: Float = 1
  private var wantPlaying = false
  private var resumeAfterInterruption = false
  private var boundaryToken: Any?
  private var periodicToken: Any?
  private var sleepTimer: Timer?
  private var meta: NowMeta?
  private var artwork: MPMediaItemArtwork?
  private var artworkKey: String?
  private var remoteTargets: [(MPRemoteCommand, Any)] = []

  override init() {
    super.init()
    player.automaticallyWaitsToMinimizeStalling = true
    periodicToken = player.addPeriodicTimeObserver(
      forInterval: CMTime(seconds: 0.5, preferredTimescale: 600), queue: .main
    ) { [weak self] _ in self?.sendStatus() }
    obs.append(player.observe(\.currentItem, options: [.new]) { [weak self] _, _ in
      DispatchQueue.main.async { self?.currentChanged() }
    })
    obs.append(player.observe(\.timeControlStatus, options: [.new]) { [weak self] _, _ in
      DispatchQueue.main.async {
        self?.sendStatus()
        self?.updateNowPlayingTime()
      }
    })
    let nc = NotificationCenter.default
    nc.addObserver(self, selector: #selector(didEnd(_:)), name: .AVPlayerItemDidPlayToEndTime, object: nil)
    nc.addObserver(self, selector: #selector(failedEnd(_:)), name: .AVPlayerItemFailedToPlayToEndTime, object: nil)
    let s = AVAudioSession.sharedInstance()
    nc.addObserver(self, selector: #selector(interruption(_:)), name: AVAudioSession.interruptionNotification, object: s)
    nc.addObserver(self, selector: #selector(routeChange(_:)), name: AVAudioSession.routeChangeNotification, object: s)
  }

  deinit {
    NotificationCenter.default.removeObserver(self)
    if let t = periodicToken { player.removeTimeObserver(t) }
  }

  // MARK: - 指令

  func load(owner: String, items: [QItem], index: Int, position: Double, rate: Double,
            repeatOne: Bool, stopAfter: Int?, autoplay: Bool, group: Int = 1) {
    if let prev = self.owner, prev != owner {
      emit("ownerChanged", ["previous": prev, "owner": owner])
    }
    self.owner = owner
    self.items = items
    self.rate = Float(rate)
    self.repeatOne = repeatOne
    self.stopAfter = stopAfter
    self.group = max(1, group)
    clearStopAt()
    player.defaultRate = self.rate
    build(from: index, position: position)
    if autoplay { play() } else { wantPlaying = false; sendStatus() }
  }

  func play() {
    guard owner != nil, !items.isEmpty else { return }
    activateSession()
    if player.currentItem == nil { build(from: index, position: 0) }
    wantPlaying = true
    player.playImmediately(atRate: rate)
    updateNowPlayingTime()
  }

  func pause() {
    wantPlaying = false
    player.pause()
    updateNowPlayingTime()
    sendStatus()
  }

  /** 放弃这个 owner：清队列、清锁屏 */
  func stop() {
    wantPlaying = false
    player.pause()
    clearStopAt()
    clearQueue()
    owner = nil
    items = []
    setNowPlaying(nil)
    sendStatus()
  }

  func seek(_ sec: Double) {
    let t = CMTime(seconds: max(0, sec), preferredTimescale: 1000)
    player.seek(to: t, toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
      DispatchQueue.main.async {
        self?.updateNowPlayingTime()
        self?.sendStatus()
      }
    }
  }

  func skipTo(_ i: Int) {
    guard i >= 0, i < items.count else { return }
    let playing = wantPlaying
    build(from: i, position: 0)
    if playing { play() } else { sendStatus() }
  }

  /** 下一首：跳到下一组的第一项（group = 1 时就是下一项） */
  func next() { skipTo(index - index % group + group) }

  /**
   * 上一首：组里不在第一项 → 回到本组第一项；已在第一项且放了 5 秒以上 → 回开头（和系统音乐一样）；
   * 否则 → 上一组第一项。group = 1 时和原来一样。
   */
  func prev() {
    let start = index - index % group
    if index > start { skipTo(start) }
    else if currentTime() > 5 || start == 0 { seek(0) }
    else { skipTo(start - group) }
  }

  func setRate(_ r: Double) {
    rate = Float(r)
    player.defaultRate = rate
    if wantPlaying { player.rate = rate }
    updateNowPlayingTime()
  }

  func setRepeat(_ one: Bool) {
    repeatOne = one
    player.actionAtItemEnd = one ? .none : .advance
    syncNext()
  }

  func setStopAfter(_ i: Int?) {
    stopAfter = i
    syncNext()
  }

  /** 放到当前项的第 sec 秒自动暂停（整课路径「只放这一句」）。原生边界回调，精确到毫秒级 */
  func setStopAt(_ sec: Double?) {
    clearStopAt()
    guard let sec = sec else { return }
    let t = NSValue(time: CMTime(seconds: sec, preferredTimescale: 1000))
    boundaryToken = player.addBoundaryTimeObserver(forTimes: [t], queue: .main) { [weak self] in
      guard let self = self else { return }
      self.clearStopAt()
      self.pause()
      self.emit("stopAt", ["owner": self.owner ?? "", "index": self.index, "position": self.currentTime()])
    }
  }

  /** 定时关闭（按分钟）：到点暂停，发 sleep 事件。nil 取消 */
  func setSleepTimer(_ sec: Double?) {
    sleepTimer?.invalidate()
    sleepTimer = nil
    guard let sec = sec, sec > 0 else { return }
    let t = Timer(timeInterval: sec, repeats: false) { [weak self] _ in
      guard let self = self else { return }
      self.sleepTimer = nil
      self.pause()
      self.emit("sleep", ["owner": self.owner ?? ""])
    }
    RunLoop.main.add(t, forMode: .common)
    sleepTimer = t
  }

  func setNowPlaying(_ m: NowMeta?) {
    meta = m
    if m == nil {
      removeRemoteTargets()
      MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
      return
    }
    installRemoteTargets()
    loadArtwork(m?.artwork)
    updateNowPlaying()
  }

  func status() -> [String: Any] {
    let dur = player.currentItem?.duration.seconds ?? 0
    return [
      "owner": owner ?? "",
      "index": index,
      "id": index < items.count ? items[index].id : "",
      "position": currentTime(),
      "duration": dur.isFinite ? dur : 0,
      "playing": player.timeControlStatus == .playing,
      "buffering": wantPlaying && player.timeControlStatus == .waitingToPlayAtSpecifiedRate,
      "wantPlaying": wantPlaying,
    ]
  }

  // MARK: - 队列

  private func build(from i: Int, position: Double) {
    clearQueue()
    guard !items.isEmpty else { return }
    index = max(0, min(i, items.count - 1))
    player.actionAtItemEnd = repeatOne ? .none : .advance
    enqueue(index)
    syncNext()
    if position > 0 { seek(position) }
    updateNowPlaying()
  }

  private func clearQueue() {
    player.removeAllItems()
    itemIndex.removeAll()
    itemObs.removeAll()
  }

  private func shouldHaveNext(after i: Int) -> Bool {
    !repeatOne && stopAfter != i && i + 1 < items.count
  }

  /** 让队列里「当前后面那一项」和规则一致：该有就排上，不该有就拿掉 */
  private func syncNext() {
    let queued = player.items()
    if shouldHaveNext(after: index) {
      if queued.count < 2 { enqueue(index + 1) }
    } else {
      for it in queued.dropFirst() { forget(it); player.remove(it) }
    }
  }

  private func enqueue(_ i: Int) {
    guard i >= 0, i < items.count else { return }
    let q = items[i]
    var url: URL?
    if let lp = q.localPath, let p = Self.filePath(lp), Self.hasFile(p) {
      url = URL(fileURLWithPath: p)
    } else if let p = Self.filePath(q.uri), q.uri.hasPrefix("/") || q.uri.hasPrefix("file:") {
      url = URL(fileURLWithPath: p)
    } else {
      url = URL(string: q.uri)
    }
    guard let u = url else { return }
    let item = AVPlayerItem(asset: AVURLAsset(url: u))
    item.audioTimePitchAlgorithm = .timeDomain
    let key = ObjectIdentifier(item)
    itemIndex[key] = i
    itemObs[key] = item.observe(\.status, options: [.new]) { [weak self] it, _ in
      if it.status == .failed { DispatchQueue.main.async { self?.fail(it, remote: !u.isFileURL) } }
    }
    player.insert(item, after: player.items().last)
  }

  private func forget(_ it: AVPlayerItem) {
    let key = ObjectIdentifier(it)
    itemIndex.removeValue(forKey: key)
    itemObs.removeValue(forKey: key)
  }

  private func currentChanged() {
    guard let it = player.currentItem, let i = itemIndex[ObjectIdentifier(it)] else { return }
    // 已经放完被队列移走的项，从表里清掉
    let live = Set(player.items().map { ObjectIdentifier($0) })
    for k in itemIndex.keys where !live.contains(k) { itemIndex.removeValue(forKey: k); itemObs.removeValue(forKey: k) }
    let advanced = i != index
    index = i
    syncNext()
    if advanced {
      if wantPlaying { player.rate = rate }
      updateNowPlaying()
    }
    sendStatus()
  }

  @objc private func didEnd(_ note: Notification) {
    guard let it = note.object as? AVPlayerItem else { return }
    DispatchQueue.main.async { [weak self] in
      guard let self = self, let i = self.itemIndex[ObjectIdentifier(it)] else { return }
      let owner = self.owner ?? ""
      self.emit("itemEnd", ["owner": owner, "index": i])
      if self.repeatOne {
        self.player.seek(to: .zero, toleranceBefore: .zero, toleranceAfter: .zero)
        if self.wantPlaying { self.player.playImmediately(atRate: self.rate) }
        return
      }
      if i + 1 >= self.items.count || self.stopAfter == i {
        let reason = i + 1 >= self.items.count ? "end" : "stopAfter"
        self.wantPlaying = false
        self.stopAfter = nil
        // 停在下一项开头，再点播放就接着放；全部放完就停在最后一项开头
        self.build(from: reason == "end" ? i : i + 1, position: 0)
        self.player.pause()
        self.emit("queueEnd", ["owner": owner, "index": i, "reason": reason])
        self.sendStatus()
      }
    }
  }

  @objc private func failedEnd(_ note: Notification) {
    guard let it = note.object as? AVPlayerItem else { return }
    DispatchQueue.main.async { [weak self] in
      guard let self = self, self.itemIndex[ObjectIdentifier(it)] != nil else { return }
      self.fail(it, remote: !((it.asset as? AVURLAsset)?.url.isFileURL ?? false))
    }
  }

  private func fail(_ it: AVPlayerItem, remote: Bool) {
    guard let i = itemIndex[ObjectIdentifier(it)] else { return }
    // 本地文件坏了（下了一半、被系统清了一半）：删掉，下次改走远程
    if !remote, let url = (it.asset as? AVURLAsset)?.url { try? FileManager.default.removeItem(at: url) }
    wantPlaying = false
    player.pause()
    emit("error", [
      "owner": owner ?? "", "index": i, "remote": remote,
      "message": it.error?.localizedDescription ?? "unknown",
      "code": (it.error as NSError?)?.code ?? 0,
    ])
    sendStatus()
  }

  // MARK: - 会话、中断

  private func activateSession() {
    let s = AVAudioSession.sharedInstance()
    // 录音器 arm 着的时候是 .playAndRecord，别改掉它
    if s.category != .playAndRecord && s.category != .playback {
      try? s.setCategory(.playback, mode: .default, options: [])
    }
    try? s.setActive(true)
  }

  @objc private func interruption(_ note: Notification) {
    guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
          let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
    DispatchQueue.main.async { [weak self] in
      guard let self = self, self.owner != nil else { return }
      if type == .began {
        self.resumeAfterInterruption = self.wantPlaying
        self.wantPlaying = false
        self.emit("interrupted", ["owner": self.owner ?? "", "kind": "began"])
      } else {
        let optRaw = note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
        let should = AVAudioSession.InterruptionOptions(rawValue: optRaw).contains(.shouldResume)
        self.emit("interrupted", ["owner": self.owner ?? "", "kind": "ended"])
        if should && self.resumeAfterInterruption { self.play() }
        self.resumeAfterInterruption = false
      }
      self.sendStatus()
    }
  }

  @objc private func routeChange(_ note: Notification) {
    guard let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
          AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable else { return }
    DispatchQueue.main.async { [weak self] in
      guard let self = self, self.owner != nil, self.wantPlaying else { return }
      self.pause()
      self.emit("interrupted", ["owner": self.owner ?? "", "kind": "route"])
    }
  }

  // MARK: - 锁屏

  private func installRemoteTargets() {
    let c = MPRemoteCommandCenter.shared()
    // 别的播放器（过渡期的 expo-audio）留下的 target 一起清掉，否则锁屏一按两边都响应
    for cmd in [c.playCommand, c.pauseCommand, c.togglePlayPauseCommand, c.nextTrackCommand,
                c.previousTrackCommand, c.changePlaybackPositionCommand, c.skipForwardCommand, c.skipBackwardCommand] {
      cmd.removeTarget(nil)
    }
    remoteTargets.removeAll()
    func add(_ cmd: MPRemoteCommand, _ name: String, _ fn: @escaping (MPRemoteCommandEvent) -> Void) {
      let t = cmd.addTarget { [weak self] e in
        guard let self = self, self.owner != nil else { return .noActionableNowPlayingItem }
        fn(e)
        self.emit("remote", ["owner": self.owner ?? "", "command": name])
        return .success
      }
      remoteTargets.append((cmd, t))
    }
    add(c.playCommand, "play") { [weak self] _ in self?.play() }
    add(c.pauseCommand, "pause") { [weak self] _ in self?.pause() }
    add(c.togglePlayPauseCommand, "toggle") { [weak self] _ in
      guard let self = self else { return }
      self.wantPlaying ? self.pause() : self.play()
    }
    add(c.nextTrackCommand, "next") { [weak self] _ in self?.next() }
    add(c.previousTrackCommand, "previous") { [weak self] _ in self?.prev() }
    add(c.changePlaybackPositionCommand, "seek") { [weak self] e in
      if let p = e as? MPChangePlaybackPositionCommandEvent { self?.seek(p.positionTime) }
    }
    let skip = meta?.skip ?? false
    c.nextTrackCommand.isEnabled = skip
    c.previousTrackCommand.isEnabled = skip
    c.changePlaybackPositionCommand.isEnabled = meta?.seek ?? true
    c.skipForwardCommand.isEnabled = false
    c.skipBackwardCommand.isEnabled = false
    c.playCommand.isEnabled = true
    c.pauseCommand.isEnabled = true
    c.togglePlayPauseCommand.isEnabled = true
  }

  private func removeRemoteTargets() {
    for (cmd, t) in remoteTargets { cmd.removeTarget(t) }
    remoteTargets.removeAll()
  }

  private func loadArtwork(_ src: String?) {
    guard let src = src, src != artworkKey else { return }
    artworkKey = src
    artwork = nil
    let make: (UIImage) -> Void = { [weak self] img in
      DispatchQueue.main.async {
        guard let self = self, self.artworkKey == src else { return }
        self.artwork = MPMediaItemArtwork(boundsSize: img.size) { _ in img }
        self.updateNowPlaying()
      }
    }
    if let p = Self.filePath(src), src.hasPrefix("/") || src.hasPrefix("file:") {
      if let img = UIImage(contentsOfFile: p) { make(img) }
    } else if let u = URL(string: src) {
      URLSession.shared.dataTask(with: u) { data, _, _ in
        if let d = data, let img = UIImage(data: d) { make(img) }
      }.resume()
    }
  }

  private func updateNowPlaying() {
    guard let m = meta, owner != nil, index < items.count else { return }
    let q = items[index]
    var info: [String: Any] = [:]
    info[MPMediaItemPropertyTitle] = q.title ?? m.title ?? ""
    info[MPMediaItemPropertyArtist] = q.artist ?? m.artist ?? ""
    if let a = m.album { info[MPMediaItemPropertyAlbumTitle] = a }
    if let art = artwork { info[MPMediaItemPropertyArtwork] = art }
    MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    updateNowPlayingTime()
  }

  private func updateNowPlayingTime() {
    guard meta != nil, var info = MPNowPlayingInfoCenter.default().nowPlayingInfo else { return }
    let dur = player.currentItem?.duration.seconds ?? 0
    if dur.isFinite && dur > 0 { info[MPMediaItemPropertyPlaybackDuration] = dur }
    info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = currentTime()
    info[MPNowPlayingInfoPropertyPlaybackRate] = player.timeControlStatus == .playing ? Double(rate) : 0.0
    info[MPNowPlayingInfoPropertyDefaultPlaybackRate] = Double(rate)
    MPNowPlayingInfoCenter.default().nowPlayingInfo = info
  }

  // MARK: - 杂项

  private func currentTime() -> Double {
    let t = player.currentTime().seconds
    return t.isFinite ? max(0, t) : 0
  }

  private func clearStopAt() {
    if let t = boundaryToken { player.removeTimeObserver(t) }
    boundaryToken = nil
  }

  func sendStatus() {
    guard owner != nil else { return }
    emit("status", status())
  }

  static func filePath(_ s: String) -> String? {
    if s.hasPrefix("file://") { return URL(string: s)?.path }
    return s
  }

  static func hasFile(_ p: String) -> Bool {
    let size = (try? FileManager.default.attributesOfItem(atPath: p)[.size] as? NSNumber)?.intValue ?? 0
    return size > 0
  }
}
