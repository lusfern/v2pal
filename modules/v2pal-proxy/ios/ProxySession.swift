import Foundation
import Network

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

private final class ProxyTaskState {
  let id: String
  let credentials: Bool
  let binary: Bool
  var originalHeaders: [String: String]
  var redirectCount = 0
  var collectedSetCookies: [String] = []
  var authFailed = false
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

    try Self.applyProxy(config, to: configuration)

    let delegateQueue = OperationQueue()
    delegateQueue.maxConcurrentOperationCount = 4
    delegateQueue.qualityOfService = .userInitiated
    self.session = URLSession(configuration: configuration, delegate: self, delegateQueue: delegateQueue)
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
    let pendingCompletions: [(Result<[String: Any], Error>) -> Void] = lock.withLock {
      let completions = statesByTaskId.values.compactMap { state -> ((Result<[String: Any], Error>) -> Void)? in
        let cb = state.completion
        state.completion = nil
        return cb
      }
      statesByTaskId.removeAll()
      tasksByRequestId.removeAll()
      return completions
    }
    session.invalidateAndCancel()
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
    guard let url = URL(string: rawUrl), isAllowedProxyUrl(url) else {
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
    guard let nextUrl = request.url, isAllowedProxyUrl(nextUrl) else {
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
    lock.withLock {
      statesByTaskId[dataTask.taskIdentifier]?.data.append(data)
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    let state: ProxyTaskState? = lock.withLock {
      let s = statesByTaskId.removeValue(forKey: task.taskIdentifier)
      if let id = s?.id, tasksByRequestId[id]?.taskIdentifier == task.taskIdentifier {
        tasksByRequestId.removeValue(forKey: id)
      }
      return s
    }
    guard let state, let completion = state.completion else { return }
    state.completion = nil

    if let error = error {
      if state.authFailed {
        completion(.failure(ProxyError.authFailed))
        return
      }
      let nsErr = error as NSError
      if nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled {
        completion(.failure(ProxyError.cancelled))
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
