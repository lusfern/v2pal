import ExpoModulesCore
import Foundation
import UIKit
import WebKit
#if canImport(SDWebImage)
import SDWebImage
#endif

public final class V2PalProxyModule: Module {
  private let lock = NSLock()
  private let store = ProxyConfigStore()
  private var session: ProxySession?
  private var webViewProxyApplied = false
  private var foregroundObserver: NSObjectProtocol?
  #if canImport(SDWebImage)
  private var imageLoader: ProxyImageLoader?
  private var imageLoaderRegistered = false
  #endif

  private func resetSessionLocked() {
    session?.invalidate()
    session = nil
  }

  private func activeSessionLocked() throws -> ProxySession {
    guard store.isEnabled() else {
      throw ProxyError.unavailable
    }
    let config = store.loadConfig()
    if let current = session,
       current.config == config,
       current.isTunnelHealthy {
      return current
    }
    resetSessionLocked()
    let created = try ProxySession(config: config)
    session = created
    return created
  }

  private func syncGlobalIntegrationsLocked() {
    let shouldEnableGlobal = store.isEnabled()
    if shouldEnableGlobal {
      #if canImport(SDWebImage)
      if !imageLoaderRegistered {
        let loader = imageLoader ?? ProxyImageLoader(
          isGlobalEnabled: { [weak self] in
            guard let self else { return false }
            return self.lock.withLock { self.store.isEnabled() }
          },
          sessionProvider: { [weak self] in
            guard let self else { throw ProxyError.unavailable }
            return try self.lock.withLock { try self.activeSessionLocked() }
          }
        )
        imageLoader = loader
        imageLoaderRegistered = true
        DispatchQueue.main.async {
          SDImageLoadersManager.shared.addLoader(loader)
        }
      }
      #endif

      if #available(iOS 17.0, *) {
        if let active = try? activeSessionLocked(),
           let webProxy = try? active.makeWebViewProxyConfiguration() {
          webViewProxyApplied = true
          DispatchQueue.main.async {
            WKWebsiteDataStore.default().proxyConfigurations = [webProxy]
          }
        }
      }
    } else {
      #if canImport(SDWebImage)
      if imageLoaderRegistered, let loader = imageLoader {
        imageLoaderRegistered = false
        DispatchQueue.main.async {
          SDImageLoadersManager.shared.removeLoader(loader)
        }
      }
      #endif

      if #available(iOS 17.0, *), webViewProxyApplied {
        webViewProxyApplied = false
        DispatchQueue.main.async {
          WKWebsiteDataStore.default().proxyConfigurations = []
        }
      }
    }
  }

  private func handleWillEnterForeground() {
    lock.withLock {
      guard store.isEnabled() else { return }
      if session?.isTunnelHealthy == false {
        resetSessionLocked()
      }
      syncGlobalIntegrationsLocked()
    }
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
        self.syncGlobalIntegrationsLocked()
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
        self.syncGlobalIntegrationsLocked()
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

    OnCreate {
      let observer = NotificationCenter.default.addObserver(
        forName: UIApplication.willEnterForegroundNotification,
        object: nil,
        queue: nil
      ) { [weak self] _ in
        self?.handleWillEnterForeground()
      }
      self.lock.withLock {
        self.foregroundObserver = observer
        if self.store.isEnabled() {
          self.syncGlobalIntegrationsLocked()
        }
      }
    }

    OnDestroy {
      let observer: NSObjectProtocol? = self.lock.withLock {
        self.resetSessionLocked()
        if #available(iOS 17.0, *), self.webViewProxyApplied {
          self.webViewProxyApplied = false
          DispatchQueue.main.async {
            WKWebsiteDataStore.default().proxyConfigurations = []
          }
        }
        #if canImport(SDWebImage)
        if self.imageLoaderRegistered, let loader = self.imageLoader {
          self.imageLoaderRegistered = false
          DispatchQueue.main.async {
            SDImageLoadersManager.shared.removeLoader(loader)
          }
        }
        #endif
        let obs = self.foregroundObserver
        self.foregroundObserver = nil
        return obs
      }
      if let observer {
        NotificationCenter.default.removeObserver(observer)
      }
    }
  }
}
