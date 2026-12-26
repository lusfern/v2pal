import Foundation
import Security

enum ProxyScheme: String {
  case http
  case https
  case socks5
}

enum PasswordMode: String {
  case keep
  case set
  case clear
}

struct ProxyConfig: Equatable {
  let scheme: ProxyScheme
  let host: String
  let port: Int
  let username: String
  let password: String

  var isValid: Bool {
    !host.isEmpty && (1...65535).contains(port)
  }

  var hasPassword: Bool {
    !password.isEmpty
  }

  func toPublicDictionary() -> [String: Any] {
    [
      "scheme": scheme.rawValue,
      "host": host,
      "port": port,
      "username": username,
      "hasPassword": hasPassword,
    ]
  }
}

final class ProxyConfigStore {
  private let enabledKey = "v2pal.proxy.enabled"
  private let schemeKey = "v2pal.proxy.scheme"
  private let hostKey = "v2pal.proxy.host"
  private let portKey = "v2pal.proxy.port"
  private let usernameKey = "v2pal.proxy.username"

  private let keychainService = "com.lusitong.v2pal.proxy"
  private let keychainAccount = "proxy_password"

  private let defaults = UserDefaults.standard
  private let cacheLock = NSLock()
  private var cachedConfig: ProxyConfig?

  func isEnabled() -> Bool {
    defaults.bool(forKey: enabledKey)
  }

  func setEnabled(_ enabled: Bool) {
    defaults.set(enabled, forKey: enabledKey)
  }

  func loadConfig() -> ProxyConfig {
    if let cached = cacheLock.withLock({ cachedConfig }) {
      return cached
    }
    let rawScheme = defaults.string(forKey: schemeKey) ?? ProxyScheme.http.rawValue
    let scheme = ProxyScheme(rawValue: rawScheme) ?? .http
    let host = (defaults.string(forKey: hostKey) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let port = defaults.integer(forKey: portKey)
    let username = defaults.string(forKey: usernameKey) ?? ""
    let password = readKeychainPassword() ?? ""
    let loaded = ProxyConfig(
      scheme: scheme,
      host: host,
      port: port,
      username: username,
      password: password
    )
    cacheLock.withLock {
      cachedConfig = loaded
    }
    return loaded
  }

  func saveConfig(
    scheme: ProxyScheme,
    host: String,
    port: Int,
    username: String,
    password: String?,
    passwordMode: PasswordMode
  ) -> ProxyConfig {
    let trimmedHost = host.trimmingCharacters(in: .whitespacesAndNewlines)
    let trimmedUser = username.trimmingCharacters(in: .whitespacesAndNewlines)
    defaults.set(scheme.rawValue, forKey: schemeKey)
    defaults.set(trimmedHost, forKey: hostKey)
    defaults.set(port, forKey: portKey)
    defaults.set(trimmedUser, forKey: usernameKey)

    let nextPassword: String
    switch passwordMode {
    case .keep:
      nextPassword = cacheLock.withLock({ cachedConfig?.password }) ?? readKeychainPassword() ?? ""
    case .clear:
      deleteKeychainPassword()
      nextPassword = ""
    case .set:
      let value = password ?? ""
      if value.isEmpty {
        deleteKeychainPassword()
      } else {
        writeKeychainPassword(value)
      }
      nextPassword = value
    }

    let nextConfig = ProxyConfig(
      scheme: scheme,
      host: trimmedHost,
      port: port,
      username: trimmedUser,
      password: nextPassword
    )
    cacheLock.withLock {
      cachedConfig = nextConfig
    }
    return nextConfig
  }

  func resolveDraftConfig(
    scheme: ProxyScheme,
    host: String,
    port: Int,
    username: String,
    password: String?,
    passwordMode: PasswordMode
  ) -> ProxyConfig {
    let resolvedPassword: String
    switch passwordMode {
    case .keep:
      resolvedPassword = cacheLock.withLock({ cachedConfig?.password }) ?? readKeychainPassword() ?? ""
    case .clear:
      resolvedPassword = ""
    case .set:
      resolvedPassword = password ?? ""
    }
    return ProxyConfig(
      scheme: scheme,
      host: host.trimmingCharacters(in: .whitespacesAndNewlines),
      port: port,
      username: username.trimmingCharacters(in: .whitespacesAndNewlines),
      password: resolvedPassword
    )
  }

  private func readKeychainPassword() -> String? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: keychainService,
      kSecAttrAccount as String: keychainAccount,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    guard status == errSecSuccess, let data = item as? Data else {
      return nil
    }
    return String(data: data, encoding: .utf8)
  }

  private func writeKeychainPassword(_ password: String) {
    guard let data = password.data(using: .utf8) else { return }
    deleteKeychainPassword()
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: keychainService,
      kSecAttrAccount as String: keychainAccount,
      kSecValueData as String: data,
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    ]
    SecItemAdd(query as CFDictionary, nil)
  }

  private func deleteKeychainPassword() {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: keychainService,
      kSecAttrAccount as String: keychainAccount,
    ]
    SecItemDelete(query as CFDictionary)
  }
}
