import Foundation

@main
struct EchCookieChecks {
  static func main() throws {
    let store = URLSessionConfiguration.ephemeral.httpCookieStorage!
    let url = "https://www.v2ex.com/signin"
    let headers = [
      "Authorization": "Bearer fake",
      "content-type": "application/x-www-form-urlencoded",
      "origin": "https://www.v2ex.com",
      "cookie": "stale=1",
    ]
    var hops = 0
    let result = try EchHTTP.request(url: url, method: "POST", headers: headers,
        body: "test=1", credentials: true, binary: false, storage: store) { input in
      let outgoing = input["headers"] as! [String: String]
      precondition(outgoing["User-Agent"]?.hasPrefix("V2Pal/") == true)
      hops += 1
      if hops == 1 {
        precondition(outgoing["cookie"] == nil && outgoing["Cookie"] == nil)
        precondition(input["body"] as? String == "test=1")
        return ["status": 302, "headers": ["location": "https://edge.v2ex.com/"],
                "cookies": ["A2=first; Domain=.v2ex.com; Path=/; Secure; HttpOnly",
                            "session=local; Path=/; Secure"]]
      }
      precondition(input["method"] as? String == "GET" && input["body"] == nil)
      precondition(outgoing["Authorization"] == nil)
      precondition(!outgoing.keys.contains(where: { ["content-type", "origin"].contains($0.lowercased()) }))
      precondition(outgoing["Cookie"] == "A2=first")
      return ["status": 200, "headers": [String: String](),
              "cookies": ["A2=next; Domain=.v2ex.com; Path=/; Secure; HttpOnly"]]
    }
    precondition(hops == 2 && result["url"] as? String == "https://edge.v2ex.com/")
    _ = try EchHTTP.request(url: url, method: "GET", headers: ["Cookie": "A2=explicit", "User-Agent": "web"],
        body: nil, credentials: false, binary: true, storage: store) { input in
      precondition((input["headers"] as? [String: String])?["Cookie"] == "A2=explicit")
      precondition((input["headers"] as? [String: String])?["User-Agent"] == "web")
      return ["status": 200, "headers": [String: String](), "cookies": ["A2=ignored; Domain=.v2ex.com; Path=/"]]
    }
    precondition(store.cookies?.first(where: { $0.name == "A2" })?.value == "next")
    for redirect in ["http://www.v2ex.com", "https://edge.v2ex.com/"] {
      do {
        _ = try EchHTTP.request(url: url, method: "POST", headers: headers,
            body: "secret", credentials: true, binary: false, storage: store) { _ in
          ["status": 307, "headers": ["location": redirect], "cookies": [String]()]
        }
        fatalError("unsafe redirect")
      } catch EchError.redirect {}
    }
  }
}
