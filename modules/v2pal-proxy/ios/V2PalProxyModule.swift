import ExpoModulesCore
import Foundation

public final class V2PalProxyModule: Module {
  private let lock = NSLock()
  private let store = ProxyConfigStore()
  private var session: ProxySession?

  private func resetSessionLocked() {
    session?.invalidate()
    session = nil
  }

  private func activeSessionLocked() throws -> ProxySession {
    guard store.isEnabled() else {
      throw ProxyError.unavailable
    }
    let config = store.loadConfig()
    if let current = session, current.config == config {
      return current
    }
    resetSessionLocked()
    let created = try ProxySession(config: config)
    session = created
    return created
  }

  public func definition() -> ModuleDefinition {
    Name("V2PalProxy")

    Function("enabled") { () -> Bool in
      self.lock.withLock { self.store.isEnabled() }
    }

    Function("supportsHttpsProxy") { () -> Bool in
      if #available(iOS 17.0, *) {
        return true
      }
      return false
    }

    Function("getConfig") { () -> [String: Any] in
      self.lock.withLock { self.store.loadConfig().toPublicDictionary() }
    }

    Function("setEnabled") { (enabled: Bool) in
      self.lock.withLock {
        if enabled {
          let config = self.store.loadConfig()
          if !config.isValid {
            return
          }
        }
        self.store.setEnabled(enabled)
        if !enabled {
          self.resetSessionLocked()
        }
      }
    }

    Function("setConfig") {
      (scheme: String, host: String, port: Int, username: String, password: String?, passwordMode: String) -> [String: Any] in
      self.lock.withLock {
        let parsedScheme = ProxyScheme(rawValue: scheme.lowercased()) ?? .http
        let parsedMode = PasswordMode(rawValue: passwordMode.lowercased()) ?? .keep
        let saved = self.store.saveConfig(
          scheme: parsedScheme,
          host: host,
          port: port,
          username: username,
          password: password,
          passwordMode: parsedMode
        )
        self.resetSessionLocked()
        if !saved.isValid && self.store.isEnabled() {
          self.store.setEnabled(false)
        }
        return saved.toPublicDictionary()
      }
    }

    AsyncFunction("cancel") { (id: String) in
      let current = self.lock.withLock { self.session }
      current?.cancel(id: id)
    }

    AsyncFunction("request") {
      (
        id: String,
        url: String,
        method: String,
        headers: [String: String],
        body: String?,
        credentials: Bool,
        binary: Bool,
        promise: Promise
      ) in
      let current: ProxySession
      do {
        current = try self.lock.withLock { try self.activeSessionLocked() }
      } catch {
        promise.reject("ERR_PROXY", error.localizedDescription)
        return
      }
      current.send(
        id: id,
        url: url,
        method: method,
        headers: headers,
        body: body,
        credentials: credentials,
        binary: binary
      ) { result in
        switch result {
        case .success(let value):
          promise.resolve(value)
        case .failure(let error):
          promise.reject("ERR_PROXY", error.localizedDescription)
        }
      }
    }

    AsyncFunction("testConnection") {
      (
        scheme: String,
        host: String,
        port: Int,
        username: String,
        password: String?,
        passwordMode: String,
        promise: Promise
      ) in
      let parsedScheme = ProxyScheme(rawValue: scheme.lowercased()) ?? .http
      let parsedMode = PasswordMode(rawValue: passwordMode.lowercased()) ?? .keep
      let draft = self.lock.withLock {
        self.store.resolveDraftConfig(
          scheme: parsedScheme,
          host: host,
          port: port,
          username: username,
          password: password,
          passwordMode: parsedMode
        )
      }
      let startedAt = Date()
      let probeSession: ProxySession
      do {
        probeSession = try ProxySession(config: draft, timeoutSeconds: 10)
      } catch {
        promise.resolve([
          "ok": false,
          "latencyMs": 0,
          "status": 0,
          "error": error.localizedDescription,
        ])
        return
      }
      probeSession.send(
        id: "probe-\(UUID().uuidString)",
        url: "https://www.v2ex.com/api/site/info.json",
        method: "GET",
        headers: [
          "Accept": "application/json",
          "Cache-Control": "no-cache",
        ],
        body: nil,
        credentials: false,
        binary: false
      ) { result in
        let latencyMs = max(1, Int(Date().timeIntervalSince(startedAt) * 1000))
        probeSession.invalidate()
        switch result {
        case .success(let value):
          let status = value["status"] as? Int ?? 0
          let ok = (200..<400).contains(status)
          promise.resolve([
            "ok": ok,
            "latencyMs": latencyMs,
            "status": status,
            "error": ok ? "" : "目标返回 HTTP \(status)",
          ])
        case .failure(let error):
          promise.resolve([
            "ok": false,
            "latencyMs": latencyMs,
            "status": 0,
            "error": error.localizedDescription,
          ])
        }
      }
    }

    OnDestroy {
      self.lock.withLock { self.resetSessionLocked() }
    }
  }
}
