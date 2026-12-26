import Foundation
import Network
import Security
#if canImport(SDWebImage)
import SDWebImage
import UIKit
#endif

enum ProxyError: LocalizedError {
  case unavailable
  case invalidConfig(String)
  case invalidUrl
  case unsupportedScheme(String)
  case authFailed
  case redirectBlocked
  case cancelled
  case network(String)

  var errorDescription: String? {
    switch self {
    case .unavailable:
      return "代理未开启"
    case .invalidConfig(let msg):
      return msg
    case .invalidUrl:
      return "请求地址不在代理白名单内"
    case .unsupportedScheme(let msg):
      return msg
    case .authFailed:
      return "代理认证失败，请检查用户名和密码"
    case .redirectBlocked:
      return "重定向目标不在允许范围内"
    case .cancelled:
      return "请求已取消"
    case .network(let msg):
      return msg
    }
  }
}

private let allowedProxyHosts: Set<String> = [
  "www.v2ex.com",
  "edge.v2ex.com",
  "cdn.v2ex.com",
  "i.v2ex.co",
  "i.v2ex.com",
]

private func isLoopbackHost(_ host: String) -> Bool {
  let clean = normalizeHostForEndpoint(host).lowercased()
  return clean.isEmpty || clean == "localhost" || clean == "127.0.0.1" || clean == "::1" || clean == "0.0.0.0"
}

private func isAllowedGlobalProxyUrl(_ url: URL) -> Bool {
  guard let scheme = url.scheme?.lowercased(),
        scheme == "https" || scheme == "http",
        url.user == nil,
        url.password == nil,
        let host = url.host
  else {
    return false
  }
  return !isLoopbackHost(host)
}

private func isAllowedProxyUrl(_ url: URL) -> Bool {
  guard url.scheme?.lowercased() == "https",
        url.user == nil,
        url.password == nil,
        url.port == nil || url.port == 443,
        let host = url.host?.lowercased()
  else {
    return false
  }
  return allowedProxyHosts.contains(host)
}

private func normalizeHostForEndpoint(_ host: String) -> String {
  if host.hasPrefix("[") && host.hasSuffix("]") && host.count > 2 {
    return String(host.dropFirst().dropLast())
  }
  return host
}

private func extractSetCookies(from response: HTTPURLResponse) -> [String] {
  var cookies: [String] = []
  for (rawKey, rawValue) in response.allHeaderFields {
    guard let key = rawKey as? String, key.lowercased() == "set-cookie" else { continue }
    if let str = rawValue as? String, !str.isEmpty {
      cookies.append(str)
    } else if let arr = rawValue as? [String] {
      cookies.append(contentsOf: arr.filter { !$0.isEmpty })
    }
  }
  return cookies
}

private let maxProxyResponseBytes = 16 * 1024 * 1024

private final class ProxyTaskState {
  let id: String
  let credentials: Bool
  let binary: Bool
  var originalHeaders: [String: String]
  var redirectCount = 0
  var collectedSetCookies: [String] = []
  var authFailed = false
  var responseTooLarge = false
  var data = Data()
  var lastResponse: HTTPURLResponse?
  var completion: ((Result<[String: Any], Error>) -> Void)?

  init(
    id: String,
    credentials: Bool,
    binary: Bool,
    originalHeaders: [String: String],
    completion: @escaping (Result<[String: Any], Error>) -> Void
  ) {
    self.id = id
    self.credentials = credentials
    self.binary = binary
    self.originalHeaders = originalHeaders
    self.completion = completion
  }
}

final class ProxySession: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  let config: ProxyConfig
  private let lock = NSLock()
  private var session: URLSession!
  private var localTunnel: ProxyConnectTunnel?
  private var statesByTaskId: [Int: ProxyTaskState] = [:]
  private var tasksByRequestId: [String: URLSessionDataTask] = [:]

  init(config: ProxyConfig, timeoutSeconds: TimeInterval = 30) throws {
    guard config.isValid else {
      throw ProxyError.invalidConfig("代理主机或端口配置无效")
    }
    self.config = config
    super.init()

    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = timeoutSeconds
    configuration.timeoutIntervalForResource = max(timeoutSeconds * 2, 45)
    configuration.httpCookieStorage = HTTPCookieStorage.shared
    configuration.httpCookieAcceptPolicy = .always
    configuration.httpShouldSetCookies = true
    configuration.urlCache = nil
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData

    let needsPreemptiveAuthTunnel =
      (config.scheme == .http || config.scheme == .https) && !config.username.isEmpty
    if needsPreemptiveAuthTunnel {
      if config.scheme == .https {
        guard #available(iOS 17.0, *) else {
          throw ProxyError.unsupportedScheme("HTTPS 代理需要 iOS 17 及以上版本，请改用 HTTP 或 SOCKS5 代理")
        }
      }
      let tunnel = try ProxyConnectTunnel(
        config: config,
        timeoutSeconds: timeoutSeconds
      )
      self.localTunnel = tunnel
      try Self.applyLocalHttpProxy(port: tunnel.port, to: configuration)
    } else {
      try Self.applyProxy(config, to: configuration)
    }

    let delegateQueue = OperationQueue()
    delegateQueue.maxConcurrentOperationCount = 1
    delegateQueue.qualityOfService = .userInitiated
    self.session = URLSession(configuration: configuration, delegate: self, delegateQueue: delegateQueue)
  }

  var isTunnelHealthy: Bool {
    let tunnel = lock.withLock { localTunnel }
    return tunnel?.isAlive ?? true
  }

  @available(iOS 17.0, *)
  func makeWebViewProxyConfiguration() throws -> ProxyConfiguration {
    if let tunnel = lock.withLock({ localTunnel }) {
      guard let nwPort = NWEndpoint.Port(rawValue: tunnel.port) else {
        throw ProxyError.invalidConfig("代理端口无效")
      }
      let endpoint = NWEndpoint.hostPort(host: .ipv4(.loopback), port: nwPort)
      return ProxyConfiguration(httpCONNECTProxy: endpoint)
    }
    let cleanHost = normalizeHostForEndpoint(config.host)
    guard let port = NWEndpoint.Port(rawValue: UInt16(config.port)) else {
      throw ProxyError.invalidConfig("代理端口无效")
    }
    let endpoint = NWEndpoint.hostPort(host: NWEndpoint.Host(cleanHost), port: port)
    let proxyConfig: ProxyConfiguration
    switch config.scheme {
    case .http:
      proxyConfig = ProxyConfiguration(httpCONNECTProxy: endpoint)
    case .https:
      proxyConfig = ProxyConfiguration(
        httpCONNECTProxy: endpoint,
        tlsOptions: NWProtocolTLS.Options()
      )
    case .socks5:
      proxyConfig = ProxyConfiguration(socksv5Proxy: endpoint)
    }
    if !config.username.isEmpty {
      proxyConfig.applyCredential(username: config.username, password: config.password)
    }
    return proxyConfig
  }

  private static func applyLocalHttpProxy(
    port: UInt16,
    to configuration: URLSessionConfiguration
  ) throws {
    if #available(iOS 17.0, *) {
      guard let nwPort = NWEndpoint.Port(rawValue: port) else {
        throw ProxyError.invalidConfig("代理端口无效")
      }
      let endpoint = NWEndpoint.hostPort(host: .ipv4(.loopback), port: nwPort)
      let proxyConfig = ProxyConfiguration(httpCONNECTProxy: endpoint)
      configuration.proxyConfigurations = [proxyConfig]
    } else {
      configuration.connectionProxyDictionary = [
        "HTTPEnable": 1,
        "HTTPProxy": "127.0.0.1",
        "HTTPPort": Int(port),
        "HTTPSEnable": 1,
        "HTTPSProxy": "127.0.0.1",
        "HTTPSPort": Int(port),
      ]
    }
  }

  private static func applyProxy(
    _ config: ProxyConfig,
    to configuration: URLSessionConfiguration
  ) throws {
    let cleanHost = normalizeHostForEndpoint(config.host)
    if #available(iOS 17.0, *) {
      guard let port = NWEndpoint.Port(rawValue: UInt16(config.port)) else {
        throw ProxyError.invalidConfig("代理端口无效")
      }
      let endpoint = NWEndpoint.hostPort(host: NWEndpoint.Host(cleanHost), port: port)
      var proxyConfig: ProxyConfiguration
      switch config.scheme {
      case .http:
        proxyConfig = ProxyConfiguration(httpCONNECTProxy: endpoint)
      case .https:
        proxyConfig = ProxyConfiguration(
          httpCONNECTProxy: endpoint,
          tlsOptions: NWProtocolTLS.Options()
        )
      case .socks5:
        proxyConfig = ProxyConfiguration(socksv5Proxy: endpoint)
      }
      if !config.username.isEmpty {
        proxyConfig.applyCredential(username: config.username, password: config.password)
      }
      configuration.proxyConfigurations = [proxyConfig]
    } else {
      var dict: [AnyHashable: Any] = [:]
      switch config.scheme {
      case .http:
        dict["HTTPEnable"] = 1
        dict["HTTPProxy"] = cleanHost
        dict["HTTPPort"] = config.port
        dict["HTTPSEnable"] = 1
        dict["HTTPSProxy"] = cleanHost
        dict["HTTPSPort"] = config.port
      case .socks5:
        dict["SOCKSEnable"] = 1
        dict["SOCKSProxy"] = cleanHost
        dict["SOCKSPort"] = config.port
        if !config.username.isEmpty {
          dict["SOCKSUser"] = config.username
          dict["SOCKSPass"] = config.password
        }
      case .https:
        throw ProxyError.unsupportedScheme("HTTPS 代理需要 iOS 17 及以上版本，请改用 HTTP 或 SOCKS5 代理")
      }
      configuration.connectionProxyDictionary = dict
    }
  }

  func invalidate() {
    let (pendingCompletions, tunnel): ([(Result<[String: Any], Error>) -> Void], ProxyConnectTunnel?) = lock.withLock {
      let completions = statesByTaskId.values.compactMap { state -> ((Result<[String: Any], Error>) -> Void)? in
        let cb = state.completion
        state.completion = nil
        return cb
      }
      statesByTaskId.removeAll()
      tasksByRequestId.removeAll()
      let t = localTunnel
      localTunnel = nil
      return (completions, t)
    }
    session.invalidateAndCancel()
    tunnel?.stop()
    for cb in pendingCompletions {
      cb(.failure(ProxyError.cancelled))
    }
  }

  func cancel(id: String) {
    let task: URLSessionDataTask? = lock.withLock {
      tasksByRequestId[id]
    }
    task?.cancel()
  }

  private func isUrlAllowed(_ url: URL) -> Bool {
    isAllowedGlobalProxyUrl(url)
  }

  func send(
    id: String,
    url rawUrl: String,
    method: String,
    headers: [String: String],
    body: String?,
    credentials: Bool,
    binary: Bool,
    completion: @escaping (Result<[String: Any], Error>) -> Void
  ) {
    guard let url = URL(string: rawUrl), isUrlAllowed(url) else {
      completion(.failure(ProxyError.invalidUrl))
      return
    }

    var request = URLRequest(url: url)
    request.httpMethod = method
    request.httpShouldHandleCookies = credentials

    var effectiveHeaders = headers
    if !effectiveHeaders.keys.contains(where: { $0.lowercased() == "user-agent" }) {
      let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1"
      effectiveHeaders["User-Agent"] = "V2Pal/\(version) (iOS)"
    }

    for (key, value) in effectiveHeaders {
      if credentials && key.lowercased() == "cookie" {
        continue
      }
      request.setValue(value, forHTTPHeaderField: key)
    }

    if let body = body {
      request.httpBody = body.data(using: .utf8)
    }

    let task = session.dataTask(with: request)
    let state = ProxyTaskState(
      id: id,
      credentials: credentials,
      binary: binary,
      originalHeaders: effectiveHeaders,
      completion: completion
    )

    lock.withLock {
      statesByTaskId[task.taskIdentifier] = state
      tasksByRequestId[id] = task
    }
    task.resume()
  }

  // MARK: - URLSessionTaskDelegate & URLSessionDataDelegate

  func urlSession(
    _ session: URLSession,
    task: URLSessionTask,
    didReceive challenge: URLAuthenticationChallenge,
    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    if challenge.protectionSpace.isProxy() {
      let usingTunnel = lock.withLock { localTunnel != nil }
      if usingTunnel {
        lock.withLock {
          statesByTaskId[task.taskIdentifier]?.authFailed = true
        }
        completionHandler(.cancelAuthenticationChallenge, nil)
        return
      }
      guard !config.username.isEmpty, challenge.previousFailureCount == 0 else {
        lock.withLock {
          statesByTaskId[task.taskIdentifier]?.authFailed = true
        }
        completionHandler(.cancelAuthenticationChallenge, nil)
        return
      }
      let credential = URLCredential(
        user: config.username,
        password: config.password,
        persistence: .none
      )
      completionHandler(.useCredential, credential)
      return
    }
    completionHandler(.performDefaultHandling, nil)
  }

  func urlSession(
    _ session: URLSession,
    task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) {
    guard let nextUrl = request.url, isUrlAllowed(nextUrl) else {
      completionHandler(nil)
      task.cancel()
      return
    }

    let state: ProxyTaskState? = lock.withLock {
      statesByTaskId[task.taskIdentifier]
    }
    guard let state else {
      completionHandler(nil)
      return
    }

    state.redirectCount += 1
    if state.redirectCount > 8 {
      completionHandler(nil)
      task.cancel()
      return
    }

    let cookies = extractSetCookies(from: response)
    if !cookies.isEmpty {
      state.collectedSetCookies.append(contentsOf: cookies)
      if state.credentials, let currentUrl = response.url {
        for line in cookies {
          let parsed = HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": line], for: currentUrl)
          HTTPCookieStorage.shared.setCookies(parsed, for: currentUrl, mainDocumentURL: currentUrl)
        }
      }
    }

    var mutated = request
    mutated.httpShouldHandleCookies = state.credentials

    let status = response.statusCode
    let prevMethod = task.currentRequest?.httpMethod ?? "GET"
    if status == 303 || (prevMethod == "POST" && (status == 301 || status == 302)) {
      mutated.httpMethod = "GET"
      mutated.httpBody = nil
      mutated.setValue(nil, forHTTPHeaderField: "Content-Type")
      mutated.setValue(nil, forHTTPHeaderField: "Origin")
    }

    let prevHost = response.url?.host?.lowercased()
    let nextHost = nextUrl.host?.lowercased()
    if prevHost != nextHost {
      if (mutated.httpMethod ?? "GET") != "GET" {
        completionHandler(nil)
        task.cancel()
        return
      }
      mutated.setValue(nil, forHTTPHeaderField: "Authorization")
      mutated.setValue(nil, forHTTPHeaderField: "Referer")
      mutated.setValue(nil, forHTTPHeaderField: "Cookie")
    }

    completionHandler(mutated)
  }

  func urlSession(
    _ session: URLSession,
    dataTask: URLSessionDataTask,
    didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    if let http = response as? HTTPURLResponse {
      lock.withLock {
        statesByTaskId[dataTask.taskIdentifier]?.lastResponse = http
      }
    }
    completionHandler(.allow)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    let exceededLimit: Bool = lock.withLock {
      guard let state = statesByTaskId[dataTask.taskIdentifier] else { return false }
      if state.data.count + data.count > maxProxyResponseBytes {
        state.responseTooLarge = true
        return true
      }
      state.data.append(data)
      return false
    }
    if exceededLimit {
      dataTask.cancel()
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    let extracted: (ProxyTaskState, (Result<[String: Any], Error>) -> Void)? = lock.withLock {
      let s = statesByTaskId.removeValue(forKey: task.taskIdentifier)
      if let id = s?.id, tasksByRequestId[id]?.taskIdentifier == task.taskIdentifier {
        tasksByRequestId.removeValue(forKey: id)
      }
      guard let s, let cb = s.completion else { return nil }
      s.completion = nil
      return (s, cb)
    }
    guard let (state, completion) = extracted else { return }

    if let error = error {
      if state.responseTooLarge {
        completion(.failure(ProxyError.network("响应体积超过 16MB 上限")))
        return
      }
      if state.authFailed {
        completion(.failure(ProxyError.authFailed))
        return
      }
      let nsErr = error as NSError
      if nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled {
        completion(.failure(ProxyError.cancelled))
        return
      }
      let tunnel = lock.withLock { localTunnel }
      if let tunnelError = tunnel?.consumeFailure() {
        completion(.failure(tunnelError))
        return
      }
      completion(.failure(ProxyError.network(error.localizedDescription)))
      return
    }

    guard let http = state.lastResponse ?? (task.response as? HTTPURLResponse) else {
      completion(.failure(ProxyError.network("代理响应无效")))
      return
    }

    if http.statusCode == 407 {
      completion(.failure(ProxyError.authFailed))
      return
    }

    var normalizedHeaders: [String: String] = [:]
    for (rawKey, rawValue) in http.allHeaderFields {
      guard let key = rawKey as? String else { continue }
      let lowerKey = key.lowercased()
      if lowerKey == "set-cookie" {
        continue
      }
      if let str = rawValue as? String {
        normalizedHeaders[lowerKey] = str
      } else {
        normalizedHeaders[lowerKey] = String(describing: rawValue)
      }
    }

    let finalCookies = extractSetCookies(from: http)
    if !finalCookies.isEmpty {
      state.collectedSetCookies.append(contentsOf: finalCookies)
      if state.credentials, let finalUrl = http.url {
        for line in finalCookies {
          let parsed = HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": line], for: finalUrl)
          HTTPCookieStorage.shared.setCookies(parsed, for: finalUrl, mainDocumentURL: finalUrl)
        }
      }
    }
    if !state.collectedSetCookies.isEmpty {
      normalizedHeaders["set-cookie"] = state.collectedSetCookies.joined(separator: ", ")
    }

    let payload: String
    if state.binary {
      payload = state.data.base64EncodedString()
    } else {
      payload = String(data: state.data, encoding: .utf8)
        ?? String(data: state.data, encoding: .isoLatin1)
        ?? ""
    }

    let finalUrl = http.url?.absoluteString ?? task.currentRequest?.url?.absoluteString ?? ""
    completion(.success([
      "status": http.statusCode,
      "url": finalUrl,
      "headers": normalizedHeaders,
      "data": payload,
    ]))
  }
}

/// Lightweight in-process loopback HTTP CONNECT forwarder used on iOS when an HTTP or HTTPS
/// proxy requires username/password authentication.
///
/// Apple's `Network.ProxyConfiguration(httpCONNECTProxy:)` does not send `Proxy-Authorization`
/// preemptively on the initial `CONNECT` request (it waits for a `407` challenge). Stealth/anti-probe
/// proxies such as OpenResty/restytunnel immediately reject unauthenticated `CONNECT` requests with
/// `502` instead of `407`. This forwarder binds strictly to `127.0.0.1:<ephemeral>` and sends
/// preemptive `Proxy-Authorization: Basic ...` on the first upstream `CONNECT` while letting
/// `URLSession` continue handling end-to-end TLS, HTTP/2, cookies, and redirects to V2EX.
private final class ProxyConnectTunnel: @unchecked Sendable {
  private(set) var port: UInt16 = 0

  private let config: ProxyConfig
  private let timeoutSeconds: TimeInterval
  private let queue = DispatchQueue(label: "com.v2pal.proxy.tunnel", qos: .userInitiated)
  private let lock = NSLock()
  private var listener: NWListener?
  private var relays: [ObjectIdentifier: ConnectRelay] = [:]
  private var stopped = false
  private var lastRejectStatus: Int?
  private var lastFailureMessage: String?

  var isAlive: Bool {
    lock.withLock { !stopped && listener != nil }
  }

  init(config: ProxyConfig, timeoutSeconds: TimeInterval) throws {
    self.config = config
    self.timeoutSeconds = timeoutSeconds

    let params = NWParameters.tcp
    params.allowLocalEndpointReuse = true
    params.requiredLocalEndpoint = NWEndpoint.hostPort(host: .ipv4(.loopback), port: .any)

    let listener = try NWListener(using: params)
    self.listener = listener

    let readySem = DispatchSemaphore(value: 0)
    var readyPort: UInt16?
    var startError: Error?
    var signaled = false

    listener.stateUpdateHandler = { [weak self] state in
      switch state {
      case .ready:
        if !signaled {
          signaled = true
          readyPort = listener.port?.rawValue
          readySem.signal()
        }
      case .failed(let err):
        if !signaled {
          signaled = true
          startError = err
          readySem.signal()
        } else {
          self?.stop()
        }
      case .cancelled:
        if !signaled {
          signaled = true
          readySem.signal()
        }
      default:
        break
      }
    }

    listener.newConnectionHandler = { [weak self] connection in
      self?.handleIncoming(connection)
    }

    listener.start(queue: queue)

    if readySem.wait(timeout: .now() + 3.0) == .timedOut {
      listener.cancel()
      self.listener = nil
      throw ProxyError.network("本地代理转发启动超时")
    }

    if let err = startError {
      listener.cancel()
      self.listener = nil
      throw ProxyError.network("本地代理转发启动失败：\(err.localizedDescription)")
    }

    guard let boundPort = readyPort, boundPort > 0 else {
      listener.cancel()
      self.listener = nil
      throw ProxyError.network("无法分配本地代理转发端口")
    }

    self.port = boundPort
  }

  deinit {
    stop()
  }

  func consumeFailure() -> ProxyError? {
    lock.withLock {
      let status = lastRejectStatus
      let msg = lastFailureMessage
      lastRejectStatus = nil
      lastFailureMessage = nil
      if status == 407 {
        return .authFailed
      }
      if let status {
        return .network("代理服务器拒绝连接（HTTP \(status)），请检查代理配置或认证信息")
      }
      if let msg, !msg.isEmpty {
        return .network(msg)
      }
      return nil
    }
  }

  func stop() {
    let (currentListener, activeRelays): (NWListener?, [ConnectRelay]) = lock.withLock {
      if stopped {
        return (nil, [])
      }
      stopped = true
      let l = listener
      listener = nil
      let r = Array(relays.values)
      relays.removeAll()
      return (l, r)
    }
    currentListener?.stateUpdateHandler = nil
    currentListener?.newConnectionHandler = nil
    currentListener?.cancel()
    for relay in activeRelays {
      relay.close()
    }
  }

  private func recordReject(status: Int) {
    lock.withLock {
      lastRejectStatus = status
    }
  }

  private func recordFailure(message: String) {
    lock.withLock {
      if lastRejectStatus == nil {
        lastFailureMessage = message
      }
    }
  }

  private func handleIncoming(_ client: NWConnection) {
    let relay = ConnectRelay(
      client: client,
      config: config,
      timeoutSeconds: timeoutSeconds,
      queue: queue,
      onReject: { [weak self] status in
        self?.recordReject(status: status)
      },
      onFailure: { [weak self] msg in
        self?.recordFailure(message: msg)
      },
      onClose: { [weak self] closedRelay in
        guard let self else { return }
        self.lock.withLock {
          _ = self.relays.removeValue(forKey: ObjectIdentifier(closedRelay))
        }
      }
    )

    let accepted: Bool = lock.withLock {
      guard !stopped else { return false }
      relays[ObjectIdentifier(relay)] = relay
      return true
    }

    if accepted {
      relay.start()
    } else {
      client.cancel()
    }
  }
}

private final class ConnectRelay: @unchecked Sendable {
  private static let headerDelimiter = Data("\r\n\r\n".utf8)
  private static let maxHeaderBytes = 16 * 1024

  private let client: NWConnection
  private let config: ProxyConfig
  private let timeoutSeconds: TimeInterval
  private let queue: DispatchQueue
  private let onReject: (Int) -> Void
  private let onFailure: (String) -> Void
  private let onClose: (ConnectRelay) -> Void

  private let lock = NSLock()
  private var upstream: NWConnection?
  private var closed = false
  private var handshakeDone = false
  private var clientBuffer = Data()
  private var upstreamBuffer = Data()
  private var clientLeftover = Data()
  private var handshakeTimer: DispatchWorkItem?

  init(
    client: NWConnection,
    config: ProxyConfig,
    timeoutSeconds: TimeInterval,
    queue: DispatchQueue,
    onReject: @escaping (Int) -> Void,
    onFailure: @escaping (String) -> Void,
    onClose: @escaping (ConnectRelay) -> Void
  ) {
    self.client = client
    self.config = config
    self.timeoutSeconds = timeoutSeconds
    self.queue = queue
    self.onReject = onReject
    self.onFailure = onFailure
    self.onClose = onClose
  }

  func start() {
    let timer = DispatchWorkItem { [weak self] in
      guard let self else { return }
      let shouldTimeout = self.lock.withLock { !self.closed && !self.handshakeDone }
      if shouldTimeout {
        self.onFailure("连接代理服务器超时")
        self.sendClientErrorAndClose(status: 504, reason: "Gateway Timeout")
      }
    }
    lock.withLock {
      handshakeTimer = timer
    }
    queue.asyncAfter(deadline: .now() + max(timeoutSeconds, 5), execute: timer)

    client.stateUpdateHandler = { [weak self] state in
      guard let self else { return }
      switch state {
      case .ready:
        self.readClientConnectRequest()
      case .failed, .cancelled:
        self.close()
      default:
        break
      }
    }
    client.start(queue: queue)
  }

  func close() {
    let (up, timer, shouldNotify): (NWConnection?, DispatchWorkItem?, Bool) = lock.withLock {
      if closed {
        return (nil, nil, false)
      }
      closed = true
      let u = upstream
      upstream = nil
      let t = handshakeTimer
      handshakeTimer = nil
      return (u, t, true)
    }
    guard shouldNotify else { return }
    timer?.cancel()
    client.stateUpdateHandler = nil
    client.cancel()
    up?.stateUpdateHandler = nil
    up?.cancel()
    onClose(self)
  }

  private func isClosed() -> Bool {
    lock.withLock { closed }
  }

  private func readClientConnectRequest() {
    guard !isClosed() else { return }
    client.receive(minimumIncompleteLength: 1, maximumLength: 4096) { [weak self] data, _, isComplete, error in
      guard let self, !self.isClosed() else { return }
      if error != nil {
        self.close()
        return
      }
      if let data, !data.isEmpty {
        self.clientBuffer.append(data)
      }
      if let range = self.clientBuffer.range(of: Self.headerDelimiter) {
        let headerData = self.clientBuffer.subdata(in: 0..<range.lowerBound)
        self.clientLeftover = self.clientBuffer.subdata(in: range.upperBound..<self.clientBuffer.count)
        self.clientBuffer.removeAll(keepingCapacity: false)
        self.handleClientConnectHeaders(headerData)
        return
      }
      if self.clientBuffer.count > Self.maxHeaderBytes || isComplete {
        self.sendClientErrorAndClose(status: 400, reason: "Bad Request")
        return
      }
      self.readClientConnectRequest()
    }
  }

  private func handleClientConnectHeaders(_ headerData: Data) {
    guard let headerStr = String(data: headerData, encoding: .utf8) ?? String(data: headerData, encoding: .isoLatin1),
          let firstLine = headerStr.components(separatedBy: "\r\n").first
    else {
      sendClientErrorAndClose(status: 400, reason: "Bad Request")
      return
    }

    let parts = firstLine.split(separator: " ")
    guard parts.count >= 2, parts[0].uppercased() == "CONNECT" else {
      sendClientErrorAndClose(status: 405, reason: "Method Not Allowed")
      return
    }

    let authority = String(parts[1])
    guard let (targetHost, targetPort) = parseConnectAuthority(authority),
          !isLoopbackHost(targetHost)
    else {
      sendClientErrorAndClose(status: 403, reason: "Forbidden")
      return
    }

    connectUpstream(targetHost: targetHost, targetPort: targetPort)
  }

  private func parseConnectAuthority(_ authority: String) -> (String, Int)? {
    guard let colonIdx = authority.lastIndex(of: ":") else { return nil }
    let host = String(authority[..<colonIdx])
    let portStr = String(authority[authority.index(after: colonIdx)...])
    guard !host.isEmpty, let port = Int(portStr), (1...65535).contains(port) else {
      return nil
    }
    return (host, port)
  }

  private func connectUpstream(targetHost: String, targetPort: Int) {
    let cleanProxyHost = normalizeHostForEndpoint(config.host)
    guard let proxyPort = NWEndpoint.Port(rawValue: UInt16(config.port)) else {
      onFailure("代理端口无效")
      sendClientErrorAndClose(status: 502, reason: "Bad Gateway")
      return
    }

    let params: NWParameters
    if config.scheme == .https {
      let tlsOptions = NWProtocolTLS.Options()
      sec_protocol_options_add_tls_application_protocol(tlsOptions.securityProtocolOptions, "http/1.1")
      params = NWParameters(tls: tlsOptions, tcp: NWProtocolTCP.Options())
    } else {
      params = NWParameters.tcp
    }

    let up = NWConnection(
      host: NWEndpoint.Host(cleanProxyHost),
      port: proxyPort,
      using: params
    )
    let attached: Bool = lock.withLock {
      guard !closed else { return false }
      upstream = up
      return true
    }
    guard attached else {
      up.cancel()
      return
    }

    up.stateUpdateHandler = { [weak self] state in
      guard let self, !self.isClosed() else { return }
      switch state {
      case .ready:
        self.sendUpstreamConnect(upstream: up, targetHost: targetHost, targetPort: targetPort)
      case .waiting(let err):
        let shouldFailFast: Bool
        switch err {
        case .tls:
          shouldFailFast = true
        case .posix(let code):
          shouldFailFast = (code == .ECONNREFUSED || code == .EHOSTUNREACH || code == .ENETUNREACH)
        default:
          shouldFailFast = false
        }
        if shouldFailFast {
          self.onFailure("无法连接代理服务器：\(err.localizedDescription)")
          self.sendClientErrorAndClose(status: 502, reason: "Bad Gateway")
        }
      case .failed(let err):
        let beforeHandshake = self.lock.withLock { !self.handshakeDone }
        if beforeHandshake {
          self.onFailure("无法连接代理服务器：\(err.localizedDescription)")
          self.sendClientErrorAndClose(status: 502, reason: "Bad Gateway")
        } else {
          self.close()
        }
      case .cancelled:
        self.close()
      default:
        break
      }
    }

    up.start(queue: queue)
  }

  private func sendUpstreamConnect(upstream: NWConnection, targetHost: String, targetPort: Int) {
    let authority = "\(targetHost):\(targetPort)"
    let rawCred = "\(config.username):\(config.password)"
    let encodedCred = Data(rawCred.utf8).base64EncodedString()
    let requestStr =
      "CONNECT \(authority) HTTP/1.1\r\n" +
      "Host: \(authority)\r\n" +
      "Proxy-Authorization: Basic \(encodedCred)\r\n" +
      "Proxy-Connection: Keep-Alive\r\n" +
      "\r\n"

    upstream.send(content: Data(requestStr.utf8), completion: .contentProcessed { [weak self] error in
      guard let self, !self.isClosed() else { return }
      if let error {
        self.onFailure("发送代理握手失败：\(error.localizedDescription)")
        self.sendClientErrorAndClose(status: 502, reason: "Bad Gateway")
        return
      }
      self.readUpstreamConnectResponse(upstream: upstream)
    })
  }

  private func readUpstreamConnectResponse(upstream: NWConnection) {
    guard !isClosed() else { return }
    upstream.receive(minimumIncompleteLength: 1, maximumLength: 4096) { [weak self] data, _, isComplete, error in
      guard let self, !self.isClosed() else { return }
      if let error {
        self.onFailure("读取代理响应失败：\(error.localizedDescription)")
        self.sendClientErrorAndClose(status: 502, reason: "Bad Gateway")
        return
      }
      if let data, !data.isEmpty {
        self.upstreamBuffer.append(data)
      }
      if let range = self.upstreamBuffer.range(of: Self.headerDelimiter) {
        let headerData = self.upstreamBuffer.subdata(in: 0..<range.lowerBound)
        let upstreamLeftover = self.upstreamBuffer.subdata(in: range.upperBound..<self.upstreamBuffer.count)
        self.upstreamBuffer.removeAll(keepingCapacity: false)
        self.handleUpstreamConnectResponse(
          headerData: headerData,
          upstream: upstream,
          upstreamLeftover: upstreamLeftover
        )
        return
      }
      if self.upstreamBuffer.count > Self.maxHeaderBytes || isComplete {
        self.onFailure("代理服务器响应无效")
        self.sendClientErrorAndClose(status: 502, reason: "Bad Gateway")
        return
      }
      self.readUpstreamConnectResponse(upstream: upstream)
    }
  }

  private func handleUpstreamConnectResponse(
    headerData: Data,
    upstream: NWConnection,
    upstreamLeftover: Data
  ) {
    guard let headerStr = String(data: headerData, encoding: .utf8) ?? String(data: headerData, encoding: .isoLatin1),
          let statusLine = headerStr.components(separatedBy: "\r\n").first
    else {
      onFailure("代理服务器响应无效")
      sendClientErrorAndClose(status: 502, reason: "Bad Gateway")
      return
    }

    let parts = statusLine.split(separator: " ", maxSplits: 2)
    guard parts.count >= 2, let statusCode = Int(parts[1]) else {
      onFailure("代理服务器响应无效")
      sendClientErrorAndClose(status: 502, reason: "Bad Gateway")
      return
    }

    guard (200..<300).contains(statusCode) else {
      onReject(statusCode)
      if statusCode == 407 {
        let resp =
          "HTTP/1.1 407 Proxy Authentication Required\r\n" +
          "Proxy-Authenticate: Basic realm=\"Proxy\"\r\n" +
          "Connection: close\r\n" +
          "Content-Length: 0\r\n\r\n"
        sendClientFinalAndClose(Data(resp.utf8))
      } else {
        sendClientErrorAndClose(status: statusCode, reason: "Proxy Error")
      }
      return
    }

    let timer: DispatchWorkItem? = lock.withLock {
      handshakeDone = true
      let t = handshakeTimer
      handshakeTimer = nil
      return t
    }
    timer?.cancel()

    let okResp = Data("HTTP/1.1 200 Connection Established\r\n\r\n".utf8)
    client.send(content: okResp, completion: .contentProcessed { [weak self] error in
      guard let self, !self.isClosed() else { return }
      if error != nil {
        self.close()
        return
      }
      if !self.clientLeftover.isEmpty {
        let pending = self.clientLeftover
        self.clientLeftover.removeAll(keepingCapacity: false)
        upstream.send(content: pending, completion: .contentProcessed { [weak self] err in
          if err != nil { self?.close() }
        })
      }
      if !upstreamLeftover.isEmpty {
        self.client.send(content: upstreamLeftover, completion: .contentProcessed { [weak self] err in
          if err != nil { self?.close() }
        })
      }
      self.pump(from: self.client, to: upstream)
      self.pump(from: upstream, to: self.client)
    })
  }

  private func pump(from source: NWConnection, to destination: NWConnection) {
    guard !isClosed() else { return }
    source.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, isComplete, error in
      guard let self, !self.isClosed() else { return }
      if let data, !data.isEmpty {
        destination.send(content: data, completion: .contentProcessed { [weak self] sendError in
          guard let self, !self.isClosed() else { return }
          if sendError != nil || isComplete || error != nil {
            self.close()
            return
          }
          self.pump(from: source, to: destination)
        })
        return
      }
      if isComplete || error != nil {
        self.close()
        return
      }
      self.pump(from: source, to: destination)
    }
  }

  private func sendClientErrorAndClose(status: Int, reason: String) {
    let resp =
      "HTTP/1.1 \(status) \(reason)\r\n" +
      "Connection: close\r\n" +
      "Content-Length: 0\r\n\r\n"
    sendClientFinalAndClose(Data(resp.utf8))
  }

  private func sendClientFinalAndClose(_ data: Data) {
    client.send(
      content: data,
      contentContext: .finalMessage,
      isComplete: true,
      completion: .contentProcessed { [weak self] _ in
        self?.close()
      }
    )
  }
}

#if canImport(SDWebImage)
private final class ProxyImageOperation: NSObject, SDWebImageOperation, @unchecked Sendable {
  private let lock = NSLock()
  private var _cancelled = false
  private var cancelHandler: (() -> Void)?

  var isCancelled: Bool {
    lock.withLock { _cancelled }
  }

  func setCancelHandler(_ handler: @escaping () -> Void) {
    let alreadyCancelled: Bool = lock.withLock {
      if _cancelled { return true }
      cancelHandler = handler
      return false
    }
    if alreadyCancelled {
      handler()
    }
  }

  func cancel() {
    let handler: (() -> Void)? = lock.withLock {
      if _cancelled { return nil }
      _cancelled = true
      let current = cancelHandler
      cancelHandler = nil
      return current
    }
    handler?()
  }
}

private struct ProxyImageSubscriber: @unchecked Sendable {
  let operation: ProxyImageOperation
  let options: SDWebImageOptions
  let context: [SDWebImageContextOption: Any]?
  let completed: SDImageLoaderCompletedBlock?
}

private final class ProxyInFlightImage: @unchecked Sendable {
  var subscribers: [UUID: ProxyImageSubscriber] = [:]
  var cancelNetwork: (() -> Void)?
  var cancelledBeforeStart = false
}

final class ProxyImageLoader: NSObject, SDImageLoader, @unchecked Sendable {
  private let isGlobalEnabled: () -> Bool
  private let sessionProvider: () throws -> ProxySession
  private let lock = NSLock()
  private var inFlight: [String: ProxyInFlightImage] = [:]

  init(isGlobalEnabled: @escaping () -> Bool, sessionProvider: @escaping () throws -> ProxySession) {
    self.isGlobalEnabled = isGlobalEnabled
    self.sessionProvider = sessionProvider
    super.init()
  }

  private func shouldHandle(_ url: URL?) -> Bool {
    guard isGlobalEnabled(), let url else { return false }
    return isAllowedGlobalProxyUrl(url)
  }

  func canRequestImage(for url: URL?) -> Bool {
    shouldHandle(url)
  }

  func canRequestImage(
    for url: URL?,
    options: SDWebImageOptions,
    context: [SDWebImageContextOption: Any]?
  ) -> Bool {
    shouldHandle(url)
  }

  private func cancelSubscriber(key: String, subscriberId: UUID) {
    let cancelNetwork: (() -> Void)? = lock.withLock {
      guard let entry = inFlight[key] else { return nil }
      entry.subscribers.removeValue(forKey: subscriberId)
      guard entry.subscribers.isEmpty else { return nil }
      inFlight.removeValue(forKey: key)
      if let cancel = entry.cancelNetwork {
        entry.cancelNetwork = nil
        return cancel
      }
      entry.cancelledBeforeStart = true
      return nil
    }
    cancelNetwork?()
  }

  func requestImage(
    with url: URL?,
    options: SDWebImageOptions,
    context: [SDWebImageContextOption: Any]?,
    progress progressBlock: SDImageLoaderProgressBlock?,
    completed completedBlock: SDImageLoaderCompletedBlock?
  ) -> SDWebImageOperation? {
    guard let url, shouldHandle(url) else {
      let error = NSError(
        domain: "V2PalProxyImageLoader",
        code: NSURLErrorUnsupportedURL,
        userInfo: [NSLocalizedDescriptionKey: "URL is not eligible for proxy image loading"]
      )
      completedBlock?(nil, nil, error, true)
      return nil
    }

    let key = url.absoluteString
    let subscriberId = UUID()
    let operation = ProxyImageOperation()
    let subscriber = ProxyImageSubscriber(
      operation: operation,
      options: options,
      context: context,
      completed: completedBlock
    )

    let (entry, shouldStartNetwork): (ProxyInFlightImage, Bool) = lock.withLock {
      if let existing = inFlight[key] {
        existing.subscribers[subscriberId] = subscriber
        return (existing, false)
      }
      let created = ProxyInFlightImage()
      created.subscribers[subscriberId] = subscriber
      inFlight[key] = created
      return (created, true)
    }

    operation.setCancelHandler { [weak self] in
      self?.cancelSubscriber(key: key, subscriberId: subscriberId)
    }

    guard shouldStartNetwork else {
      return operation
    }

    let session: ProxySession
    do {
      session = try sessionProvider()
    } catch {
      let pending = removeAllSubscribers(key: key, expected: entry)
      for sub in pending where !sub.operation.isCancelled {
        sub.completed?(nil, nil, error, true)
      }
      return operation
    }

    let reqId = "img-\(UUID().uuidString)"
    let cancelTask: () -> Void = {
      session.cancel(id: reqId)
    }

    let shouldCancelImmediately: Bool = lock.withLock {
      if entry.cancelledBeforeStart || inFlight[key] !== entry {
        return true
      }
      entry.cancelNetwork = cancelTask
      return false
    }
    if shouldCancelImmediately {
      return operation
    }

    session.send(
      id: reqId,
      url: key,
      method: "GET",
      headers: ["Accept": "image/*,*/*;q=0.8"],
      body: nil,
      credentials: false,
      binary: true
    ) { [weak self] result in
      guard let self else { return }
      let pending = self.removeAllSubscribers(key: key, expected: entry)
      let active = pending.filter { !$0.operation.isCancelled }
      if active.isEmpty { return }

      switch result {
      case .failure(let error):
        for sub in active where !sub.operation.isCancelled {
          sub.completed?(nil, nil, error, true)
        }
      case .success(let response):
        guard let status = response["status"] as? Int, (200..<300).contains(status) else {
          let code = (response["status"] as? Int) ?? NSURLErrorBadServerResponse
          let error = NSError(
            domain: "V2PalProxyImageLoader",
            code: code,
            userInfo: [NSLocalizedDescriptionKey: "Proxy image request failed with HTTP \(code)"]
          )
          for sub in active where !sub.operation.isCancelled {
            sub.completed?(nil, nil, error, true)
          }
          return
        }
        guard let encoded = response["data"] as? String,
              let imageData = Data(base64Encoded: encoded),
              !imageData.isEmpty
        else {
          let error = NSError(
            domain: "V2PalProxyImageLoader",
            code: NSURLErrorCannotDecodeRawData,
            userInfo: [NSLocalizedDescriptionKey: "Proxy image response body is empty or invalid"]
          )
          for sub in active where !sub.operation.isCancelled {
            sub.completed?(nil, nil, error, true)
          }
          return
        }
        for sub in active where !sub.operation.isCancelled {
          let decoded = SDImageLoaderDecodeImageData(imageData, url, sub.options, sub.context)
          if sub.operation.isCancelled { continue }
          if let decoded {
            sub.completed?(decoded, imageData, nil, true)
          } else {
            let error = NSError(
              domain: "V2PalProxyImageLoader",
              code: NSURLErrorCannotDecodeContentData,
              userInfo: [NSLocalizedDescriptionKey: "Failed to decode proxy image data"]
            )
            sub.completed?(nil, nil, error, true)
          }
        }
      }
    }

    return operation
  }

  private func removeAllSubscribers(
    key: String,
    expected: ProxyInFlightImage
  ) -> [ProxyImageSubscriber] {
    lock.withLock {
      guard inFlight[key] === expected else { return [] }
      inFlight.removeValue(forKey: key)
      let subs = Array(expected.subscribers.values)
      expected.subscribers.removeAll()
      expected.cancelNetwork = nil
      return subs
    }
  }

  func shouldBlockFailedURL(with url: URL, error: Error) -> Bool {
    false
  }

  func shouldBlockFailedURL(
    with url: URL,
    error: Error,
    options: SDWebImageOptions,
    context: [SDWebImageContextOption: Any]?
  ) -> Bool {
    false
  }
}
#endif
