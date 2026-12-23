import Foundation

enum EchError: Error { case unavailable, invalidResponse, redirect }

enum EchHTTP {
  static let allowedHosts: Set<String> = [
    "www.v2ex.com",
    "edge.v2ex.com",
    "cdn.v2ex.com",
    "i.v2ex.co",
    "i.v2ex.com",
  ]

  static func isAllowedURL(_ url: URL) -> Bool {
    guard url.scheme?.lowercased() == "https",
          url.user == nil,
          url.password == nil,
          url.port == nil || url.port == 443,
          let host = url.host?.lowercased()
    else {
      return false
    }
    return allowedHosts.contains(host)
  }

  static func request(url: String, method: String, headers: [String: String],
                      body: String?, credentials: Bool, binary: Bool,
                      storage: HTTPCookieStorage = .shared,
                      send: ([String: Any]) throws -> [String: Any]) throws -> [String: Any] {
    guard var current = URL(string: url) else { throw EchError.invalidResponse }
    var method = method
    var body = body
    var headers = headers
    // URLSession normally supplies this for API requests. The standalone TLS client does not.
    if !headers.keys.contains(where: { $0.lowercased() == "user-agent" }) {
      let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1"
      headers["User-Agent"] = "V2Pal/\(version) (iOS)"
    }
    for _ in 0...8 {
      var outgoing = headers
      if credentials {
        outgoing = outgoing.filter { $0.key.lowercased() != "cookie" }
        if let cookies = storage.cookies(for: current), !cookies.isEmpty {
          outgoing["Cookie"] = HTTPCookie.requestHeaderFields(with: cookies)["Cookie"]
        }
      }
      var params: [String: Any] = ["action": "request", "url": current.absoluteString,
        "method": method, "headers": outgoing, "binary": binary]
      params["body"] = body
      var response = try send(params)
      guard let status = response["status"] as? Int,
            var fields = response["headers"] as? [String: String],
            let cookies = response.removeValue(forKey: "cookies") as? [String]
      else { throw EchError.invalidResponse }
      if !cookies.isEmpty {
        fields["set-cookie"] = cookies.joined(separator: ", ")
        response["headers"] = fields
        if credentials {
          for line in cookies {
            let parsed = HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": line], for: current)
            storage.setCookies(parsed, for: current, mainDocumentURL: current)
          }
        }
      }
      guard [301, 302, 303, 307, 308].contains(status), let location = fields["location"] else {
        response["url"] = current.absoluteString
        return response
      }
      guard let next = URL(string: location, relativeTo: current)?.absoluteURL,
            next.scheme == "https", next.user == nil, next.password == nil,
            next.port == nil || next.port == 443 else { throw EchError.redirect }
      if status == 303 || (method == "POST" && [301, 302].contains(status)) {
        method = "GET"
        body = nil
        headers = headers.filter { !["content-type", "origin"].contains($0.key.lowercased()) }
      }
      if next.host != current.host {
        guard method == "GET" else { throw EchError.redirect }
        headers = headers.filter { !["authorization", "cookie", "referer"].contains($0.key.lowercased()) }
      }
      // Rust validates the exact allowlist again on every hop before sending any bytes.
      current = next
    }
    throw EchError.redirect
  }
}
