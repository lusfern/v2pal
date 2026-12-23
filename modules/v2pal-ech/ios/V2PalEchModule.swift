import ExpoModulesCore
import Foundation
import Network
import SDWebImage


final class EchTask: @unchecked Sendable {
  let handle = v2ech_task()!

  func cancel() { v2ech_cancel(handle) }
  deinit { v2ech_release(handle) }
}

private struct NetworkFingerprint: Equatable {
  let status: NWPath.Status
  let interfaces: [String]
  let isExpensive: Bool

  init(_ path: NWPath) {
    status = path.status
    interfaces = path.availableInterfaces
      .filter { path.usesInterfaceType($0.type) }
      .map { "\($0.type):\($0.name)" }
      .sorted()
    isExpensive = path.isExpensive
  }
}

// Each queued operation retains its session and task until the Rust call has returned.
final class EchSession: @unchecked Sendable {
  private let handle: OpaquePointer
  private let path = NWPathMonitor()
  private let lock = NSLock()
  private var network = 0
  private var lastPath: NetworkFingerprint?
  private var tasks: [String: EchTask] = [:]
  private let queue = OperationQueue()
  private let imageQueue = OperationQueue()

  init() throws {
    guard let handle = v2ech_open() else { throw EchError.unavailable }
    self.handle = handle
    queue.maxConcurrentOperationCount = 5
    queue.qualityOfService = .userInitiated
    imageQueue.maxConcurrentOperationCount = 6
    imageQueue.qualityOfService = .utility
    path.pathUpdateHandler = { [weak self] current in
      guard let self else { return }
      let fingerprint = NetworkFingerprint(current)
      self.lock.withLock {
        // The first callback describes the existing connection. Only real interface/status changes
        // should invalidate ranked nodes, avoiding spurious NWPath churn on wake or route tweaks.
        if let previous = self.lastPath, previous != fingerprint { self.network += 1 }
        self.lastPath = fingerprint
      }
    }
    path.start(queue: DispatchQueue(label: "com.v2pal.ech.path"))
  }

  deinit { v2ech_close(handle) }

  func stop() {
    path.cancel()
    lock.withLock { tasks.values.forEach { $0.cancel() } }
  }

  func cancel(_ id: String) {
    lock.withLock { tasks[id]?.cancel() }
  }

  func submit(_ id: String, _ promise: Promise, _ work: @escaping @Sendable (EchTask) throws -> [String: Any]) {
    let task = EchTask()
    lock.withLock { tasks[id] = task }
    queue.addOperation { [self] in
      defer { _ = lock.withLock { tasks.removeValue(forKey: id) } }
      do {
        promise.resolve(try work(task))
      } catch {
        promise.reject("ERR_ECH", "ECH 请求失败，请检查网络或更新配置")
      }
    }
  }

  func submitImage(
    url: String,
    headers: [String: String],
    completion: @escaping @Sendable (Result<[String: Any], Error>) -> Void
  ) -> () -> Void {
    let id = "img-\(UUID().uuidString)"
    let task = EchTask()
    lock.withLock { tasks[id] = task }
    imageQueue.addOperation { [self] in
      defer { _ = lock.withLock { tasks.removeValue(forKey: id) } }
      do {
        let response = try request(
          task,
          url: url,
          method: "GET",
          headers: headers,
          body: nil,
          credentials: false,
          binary: true
        )
        completion(.success(response))
      } catch {
        completion(.failure(error))
      }
    }
    return { [weak self] in
      self?.cancel(id)
    }
  }

  func run(_ task: EchTask, _ params: [String: Any]) throws -> [String: Any] {
    var input = params
    input["cachePath"] = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)
      .first?.appendingPathComponent("v2pal-ech-v1.json").path
    input["feedUrl"] = UserDefaults.standard.string(forKey: "v2pal.ech.feedUrl") ?? ""
    input["network"] = lock.withLock { network }
    let data = try JSONSerialization.data(withJSONObject: input)
    guard let result = String(decoding: data, as: UTF8.self).withCString({
      v2ech_run(handle, task.handle, $0)
    }) else { throw EchError.unavailable }
    defer { v2ech_free(result) }
    guard let output = try JSONSerialization.jsonObject(with: Data(bytes: result, count: strlen(result))) as? [String: Any]
    else { throw EchError.invalidResponse }
    return output
  }

  func request(_ task: EchTask, url: String, method: String, headers: [String: String],
               body: String?, credentials: Bool, binary: Bool) throws -> [String: Any] {
    try EchHTTP.request(url: url, method: method, headers: headers, body: body,
                        credentials: credentials, binary: binary) { try run(task, $0) }
  }
}

public final class V2PalEchModule: Module {
  private let lock = NSLock()
  private var session: EchSession?
  private var imageLoader: EchImageLoader?
  private let key = "v2pal.ech.enabled"
  private let feedUrlKey = "v2pal.ech.feedUrl"

  private func stop() {
    session?.stop()
    session = nil
  }

  private func activeSession() throws -> EchSession {
    try lock.withLock {
      guard UserDefaults.standard.bool(forKey: key) else { throw EchError.unavailable }
      let current = try session ?? EchSession()
      session = current
      return current
    }
  }

  private func syncImageLoader(enabled: Bool) {
    let loaderToRegister: EchImageLoader?
    let loaderToRemove: EchImageLoader?
    (loaderToRegister, loaderToRemove) = lock.withLock {
      if enabled {
        if imageLoader != nil {
          return (nil, nil)
        }
        let loader = EchImageLoader(
          isEnabled: { [weak self] in
            guard let self else { return false }
            return UserDefaults.standard.bool(forKey: self.key)
          },
          sessionProvider: { [weak self] in
            guard let self else { throw EchError.unavailable }
            return try self.activeSession()
          }
        )
        imageLoader = loader
        return (loader, nil)
      } else {
        let existing = imageLoader
        imageLoader = nil
        return (nil, existing)
      }
    }
    if let loaderToRegister {
      SDImageLoadersManager.shared.addLoader(loaderToRegister)
    }
    if let loaderToRemove {
      SDImageLoadersManager.shared.removeLoader(loaderToRemove)
    }
  }

  private func submit(_ id: String, _ promise: Promise,
                      _ work: @escaping @Sendable (EchSession, EchTask) throws -> [String: Any]) throws {
    let current = try activeSession()
    current.submit(id, promise) { task in try work(current, task) }
  }

  public func definition() -> ModuleDefinition {
    Name("V2PalEch")

    OnCreate {
      if UserDefaults.standard.bool(forKey: self.key) {
        self.syncImageLoader(enabled: true)
      }
    }

    Function("enabled") { UserDefaults.standard.bool(forKey: self.key) }
    Function("setEnabled") { (enabled: Bool) in
      self.lock.withLock {
        UserDefaults.standard.set(enabled, forKey: self.key)
        if !enabled { self.stop() }
      }
      self.syncImageLoader(enabled: enabled)
    }
    Function("getFeedUrl") { UserDefaults.standard.string(forKey: self.feedUrlKey) ?? "" }
    Function("setFeedUrl") { (raw: String) in
      let normalized = raw.trimmingCharacters(in: .whitespacesAndNewlines)
      self.lock.withLock {
        let previous = UserDefaults.standard.string(forKey: self.feedUrlKey) ?? ""
        if normalized.isEmpty {
          UserDefaults.standard.removeObject(forKey: self.feedUrlKey)
        } else {
          UserDefaults.standard.set(normalized, forKey: self.feedUrlKey)
        }
        if previous != normalized {
          self.stop()
          if let cacheUrl = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)
            .first?.appendingPathComponent("v2pal-ech-v1.json") {
            try? FileManager.default.removeItem(at: cacheUrl)
          }
        }
      }
    }
    AsyncFunction("cancel") { (id: String) in
      self.lock.withLock { self.session?.cancel(id) }
    }
    AsyncFunction("clearCache") { (promise: Promise) in
      try self.submit(UUID().uuidString, promise) { session, task in
        try session.run(task, ["action": "clear"])
      }
    }
    AsyncFunction("selectNode") { (ip: String, promise: Promise) in
      try self.submit(UUID().uuidString, promise) { session, task in
        try session.run(task, ["action": "select", "ip": ip])
      }
    }
    AsyncFunction("status") { (refresh: Bool, reselect: Bool, promise: Promise) in
      try self.submit(UUID().uuidString, promise) { session, task in
        try session.run(task, ["action": refresh ? "refresh" : reselect ? "reselect" : "read"])
      }
    }
    AsyncFunction("request") { (id: String, url: String, method: String, headers: [String: String],
                                body: String?, credentials: Bool, binary: Bool, promise: Promise) in
      try self.submit(id, promise) { session, task in
        try session.request(task, url: url, method: method, headers: headers,
                            body: body, credentials: credentials, binary: binary)
      }
    }
    OnDestroy {
      self.syncImageLoader(enabled: false)
      self.lock.withLock { self.stop() }
    }
  }
}
