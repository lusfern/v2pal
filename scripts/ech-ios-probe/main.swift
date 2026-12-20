import Foundation

// Exercise the app's real core without opening the user's cookie store.
guard let session = v2ech_open(), let task = v2ech_task() else { exit(1) }
defer {
  v2ech_release(task)
  v2ech_close(session)
}
func call(_ input: [String: Any]) throws -> [String: Any] {
  let data = try JSONSerialization.data(withJSONObject: input)
  guard let ptr = String(decoding: data, as: UTF8.self).withCString({ v2ech_run(session, task, $0) })
  else { throw URLError(.cannotConnectToHost) }
  defer { v2ech_free(ptr) }
  return try JSONSerialization.jsonObject(with: Data(bytes: ptr, count: strlen(ptr))) as! [String: Any]
}

do {
  let empty = try call(["action": "read", "network": 1])
  guard empty.isEmpty else { exit(2) }
  let selected = try call(["action": "refresh", "network": 1])
  print("TLS latency", selected["latency"] ?? "?")
  guard let nodes = selected["nodes"] as? [[String: Any]], let ip = nodes.last?["ip"] as? String else { exit(5) }
  let pinned = try call(["action": "select", "network": 1, "ip": ip])
  guard pinned["ip"] as? String == ip, pinned["manual"] as? Bool == true else { exit(6) }
  do {
    _ = try call(["action": "select", "network": 1, "ip": "127.0.0.1"])
    exit(7)
  } catch { print("unknown node rejected") }
  for host in ["www.v2ex.com", "edge.v2ex.com", "cdn.v2ex.com", "i.v2ex.co", "i.v2ex.com"] {
    let result = try call(["action": "request", "network": 1, "url": "https://\(host)/cdn-cgi/trace",
                           "method": "GET", "headers": ["User-Agent": "V2Pal/1.0"]])
    let encrypted = (result["data"] as? String)?.split(whereSeparator: \.isNewline).contains("sni=encrypted") == true
    print(host, result["status"] ?? "?", encrypted ? "encrypted" : "unconfirmed")
    guard encrypted else { exit(3) }
  }
  let automatic = try call(["action": "select", "network": 1, "ip": ""])
  guard automatic["manual"] as? Bool == false, automatic["ip"] as? String == selected["ip"] as? String else { exit(8) }
  print("automatic selection restored")
  v2ech_cancel(task)
  do {
    _ = try call(["action": "read", "network": 1])
    exit(4)
  } catch { print("cancelled") }
} catch {
  print("ECH probe failed", error)
  exit(1)
}
