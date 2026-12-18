import ExpoModulesCore
import Foundation

private let defaultPersistentDays: TimeInterval = 30 * 24 * 60 * 60

public final class V2PalCookieStoreModule: Module {
  public func definition() -> ModuleDefinition {
    Name("V2PalCookieStore")

    AsyncFunction("getV2exAuthCookieSnapshot") { () -> [String: Any] in
      let storage = HTTPCookieStorage.shared
      let now = Date()
      var candidates: [HTTPCookie] = []
      var seenKeys = Set<String>()

      let appendUnique: ([HTTPCookie]?) -> Void = { list in
        guard let list else { return }
        for cookie in list {
          let key = "\(cookie.domain)|\(cookie.path)|\(cookie.name)"
          if !seenKeys.contains(key) {
            seenKeys.insert(key)
            candidates.append(cookie)
          }
        }
      }

      if let allCookies = storage.cookies {
        let matching = allCookies.filter { cookie in
          let domain = cookie.domain.lowercased()
          return domain == "v2ex.com" || domain == ".v2ex.com" || domain.hasSuffix(".v2ex.com")
        }
        appendUnique(matching)
      }

      if let wwwUrl = URL(string: "https://www.v2ex.com/") {
        appendUnique(storage.cookies(for: wwwUrl))
      }
      if let edgeUrl = URL(string: "https://edge.v2ex.com/") {
        appendUnique(storage.cookies(for: edgeUrl))
      }

      let cookieNames = Array(Set(candidates.map(\.name))).sorted()

      let validA2Cookies = candidates.filter { cookie in
        guard cookie.name == "A2" else { return false }
        let trimmed = cookie.value.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty || trimmed == "\"\"" || trimmed.lowercased() == "deleted" || trimmed.lowercased() == "\"deleted\"" {
          return false
        }
        if let expires = cookie.expiresDate, expires <= now {
          return false
        }
        return true
      }

      let rankCookie: (HTTPCookie) -> Int = { cookie in
        let domain = cookie.domain.lowercased()
        if domain == ".v2ex.com" { return 3 }
        if domain == "www.v2ex.com" || domain == "v2ex.com" { return 2 }
        return 1
      }

      let bestA2 = validA2Cookies.max { lhs, rhs in
        let lhsRank = rankCookie(lhs)
        let rhsRank = rankCookie(rhs)
        if lhsRank != rhsRank {
          return lhsRank < rhsRank
        }
        return (lhs.expiresDate?.timeIntervalSince1970 ?? 0) < (rhs.expiresDate?.timeIntervalSince1970 ?? 0)
      }

      var result: [String: Any] = [
        "hasA2": bestA2 != nil,
        "cookieNames": cookieNames,
      ]

      if let bestA2 {
        result["a2Cookie"] = "A2=\(bestA2.value)"
        result["domain"] = bestA2.domain
        result["path"] = bestA2.path
        result["isSessionOnly"] = bestA2.isSessionOnly
        result["isSecure"] = bestA2.isSecure
        result["isHttpOnly"] = bestA2.isHTTPOnly
        if let expiresDate = bestA2.expiresDate {
          result["expiresAtMs"] = expiresDate.timeIntervalSince1970 * 1000.0
        }
      }

      return result
    }

    AsyncFunction("setV2exAuthCookie") { (a2Cookie: String, expiresAtMs: Double?) -> Bool in
      guard let rawValue = Self.extractA2Value(from: a2Cookie) else {
        return false
      }

      let now = Date()
      let targetExpiry: Date
      if let expiresAtMs, expiresAtMs > now.timeIntervalSince1970 * 1000.0 {
        targetExpiry = Date(timeIntervalSince1970: expiresAtMs / 1000.0)
      } else {
        targetExpiry = now.addingTimeInterval(defaultPersistentDays)
      }

      let properties: [HTTPCookiePropertyKey: Any] = [
        .name: "A2",
        .value: rawValue,
        .domain: ".v2ex.com",
        .path: "/",
        .secure: "TRUE",
        HTTPCookiePropertyKey(rawValue: "HttpOnly"): "TRUE",
        .expires: targetExpiry,
      ]

      guard let newCookie = HTTPCookie(properties: properties) else {
        return false
      }

      let storage = HTTPCookieStorage.shared
      let targetDomains = Set(["v2ex.com", ".v2ex.com", "www.v2ex.com", "edge.v2ex.com"])
      if let existing = storage.cookies {
        for cookie in existing {
          if cookie.name == "A2" && targetDomains.contains(cookie.domain.lowercased()) {
            storage.deleteCookie(cookie)
          }
        }
      }

      storage.setCookie(newCookie)
      return true
    }
  }

  private static func extractA2Value(from rawCookie: String) -> String? {
    let trimmedInput = rawCookie.trimmingCharacters(in: .whitespacesAndNewlines)
    let rawValue: String
    if trimmedInput.hasPrefix("A2=") {
      rawValue = String(trimmedInput.dropFirst(3))
    } else {
      return nil
    }

    let cleaned = rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
    if cleaned.isEmpty || cleaned == "\"\"" {
      return nil
    }
    let lowered = cleaned.lowercased()
    if lowered == "deleted" || lowered == "\"deleted\"" {
      return nil
    }
    if cleaned.contains(";") || cleaned.contains("\r") || cleaned.contains("\n") {
      return nil
    }
    return cleaned
  }
}
