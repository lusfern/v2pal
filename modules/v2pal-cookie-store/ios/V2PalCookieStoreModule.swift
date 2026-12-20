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
        let matching = allCookies.filter { Self.isV2exDomain($0.domain) }
        appendUnique(matching)
      }

      if let wwwUrl = URL(string: "https://www.v2ex.com/") {
        appendUnique(storage.cookies(for: wwwUrl))
      }
      if let edgeUrl = URL(string: "https://edge.v2ex.com/") {
        appendUnique(storage.cookies(for: edgeUrl))
      }

      let cookieNames = Array(Set(candidates.map(\.name))).sorted()
      let (bestA2, a2Count) = Self.pickBestCookie(named: "A2", from: candidates, now: now)
      let (bestA2O, a2oCount) = Self.pickBestCookie(named: "A2O", from: candidates, now: now)

      var result: [String: Any] = [
        "hasA2": bestA2 != nil,
        "a2Count": a2Count,
        "hasA2O": bestA2O != nil,
        "a2oCount": a2oCount,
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

      if let bestA2O {
        result["a2oCookie"] = "A2O=\(bestA2O.value)"
        result["a2oDomain"] = bestA2O.domain
        result["a2oIsSessionOnly"] = bestA2O.isSessionOnly
        if let expiresDate = bestA2O.expiresDate {
          result["a2oExpiresAtMs"] = expiresDate.timeIntervalSince1970 * 1000.0
        }
      }

      return result
    }

    AsyncFunction("setV2exAuthCookie") { (a2Cookie: String, expiresAtMs: Double?) -> Bool in
      guard let rawValue = Self.extractCookieValue(named: "A2", from: a2Cookie) else {
        return false
      }
      return Self.writePersistentCookie(name: "A2", rawValue: rawValue, expiresAtMs: expiresAtMs)
    }

    AsyncFunction("setV2exAuthCookies") { (cookieHeader: String, a2ExpiresAtMs: Double?, a2oExpiresAtMs: Double?) -> Bool in
      let a2Value = Self.extractCookieValue(named: "A2", from: cookieHeader)
      let a2oValue = Self.extractCookieValue(named: "A2O", from: cookieHeader)
      if a2Value == nil && a2oValue == nil {
        return false
      }

      var wroteAny = false
      if let a2Value {
        if Self.writePersistentCookie(name: "A2", rawValue: a2Value, expiresAtMs: a2ExpiresAtMs) {
          wroteAny = true
        }
      }
      if let a2oValue {
        if Self.writePersistentCookie(name: "A2O", rawValue: a2oValue, expiresAtMs: a2oExpiresAtMs) {
          wroteAny = true
        }
      }
      return wroteAny
    }
  }

  private static func isV2exDomain(_ rawDomain: String) -> Bool {
    let domain = rawDomain.lowercased()
    return domain == "v2ex.com" || domain == ".v2ex.com" || domain.hasSuffix(".v2ex.com")
  }

  private static func pickBestCookie(
    named name: String,
    from candidates: [HTTPCookie],
    now: Date
  ) -> (HTTPCookie?, Int) {
    let valid = candidates.filter { cookie in
      guard cookie.name == name else { return false }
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
      if domain == "www.v2ex.com" || domain == "v2ex.com" { return 3 }
      if domain == "edge.v2ex.com" { return 2 }
      return 1
    }

    let best = valid.max { lhs, rhs in
      if let lhsExpiry = lhs.expiresDate?.timeIntervalSince1970,
         let rhsExpiry = rhs.expiresDate?.timeIntervalSince1970,
         abs(lhsExpiry - rhsExpiry) > 1.0 {
        return lhsExpiry < rhsExpiry
      }
      let lhsRank = rankCookie(lhs)
      let rhsRank = rankCookie(rhs)
      if lhsRank != rhsRank {
        return lhsRank < rhsRank
      }
      let lhsExpiry = lhs.expiresDate?.timeIntervalSince1970 ?? 0
      let rhsExpiry = rhs.expiresDate?.timeIntervalSince1970 ?? 0
      return lhsExpiry < rhsExpiry
    }

    return (best, valid.count)
  }

  private static func writePersistentCookie(
    name: String,
    rawValue: String,
    expiresAtMs: Double?
  ) -> Bool {
    let now = Date()
    let targetExpiry: Date
    if let expiresAtMs, expiresAtMs > now.timeIntervalSince1970 * 1000.0 {
      targetExpiry = Date(timeIntervalSince1970: expiresAtMs / 1000.0)
    } else {
      targetExpiry = now.addingTimeInterval(defaultPersistentDays)
    }

    let properties: [HTTPCookiePropertyKey: Any] = [
      .name: name,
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
    if let existing = storage.cookies {
      for cookie in existing {
        if cookie.name == name && isV2exDomain(cookie.domain) {
          storage.deleteCookie(cookie)
        }
      }
    }

    storage.setCookie(newCookie)
    return true
  }

  private static func extractCookieValue(named name: String, from rawCookie: String) -> String? {
    let prefix = "\(name)="
    for segment in rawCookie.split(separator: ";") {
      let trimmed = segment.trimmingCharacters(in: .whitespacesAndNewlines)
      guard trimmed.hasPrefix(prefix) else { continue }
      let cleaned = String(trimmed.dropFirst(prefix.count)).trimmingCharacters(in: .whitespacesAndNewlines)
      if cleaned.isEmpty || cleaned == "\"\"" {
        continue
      }
      let lowered = cleaned.lowercased()
      if lowered == "deleted" || lowered == "\"deleted\"" {
        continue
      }
      if cleaned.contains("\r") || cleaned.contains("\n") {
        continue
      }
      return cleaned
    }
    return nil
  }
}
