import Foundation

@main
struct Runner {
  static func main() throws {
    let args = CommandLine.arguments
    guard args.count >= 3 else {
      fputs("Usage: runner <topic|topics> <file> [topicId] [page] [nodeName] [nodeTitle] [benchIters]\n", stderr)
      exit(2)
    }

    let mode = args[1]
    let filePath = args[2]
    let html = try String(contentsOfFile: filePath, encoding: .utf8)

    if mode == "topic" {
      let topicId = args.count > 3 ? (Int(args[3]) ?? 1) : 1
      let page = args.count > 4 ? (Int(args[4]) ?? 1) : 1
      let iters = args.count > 5 ? (Int(args[5]) ?? 1) : 1

      var output = ""
      let start = DispatchTime.now().uptimeNanoseconds
      for _ in 0..<iters {
        output = try TopicPageParser.parseToJson(html: html, topicId: topicId, page: page)
      }
      let elapsedMs = Double(DispatchTime.now().uptimeNanoseconds - start) / 1_000_000.0
      if iters > 1 {
        fputs(String(format: "BENCH_SWIFT_MS=%.3f\n", elapsedMs / Double(iters)), stderr)
      }
      print(output)
    } else if mode == "topics" {
      let page = args.count > 3 ? (Int(args[3]) ?? 1) : 1
      let nodeName: String? = args.count > 4 && !args[4].isEmpty ? args[4] : nil
      let nodeTitle: String? = args.count > 5 && !args[5].isEmpty ? args[5] : nil
      let iters = args.count > 6 ? (Int(args[6]) ?? 1) : 1

      var output = ""
      let start = DispatchTime.now().uptimeNanoseconds
      for _ in 0..<iters {
        output = try WebTopicsParser.parseToJson(
          html: html,
          page: page,
          defaultNodeName: nodeName,
          defaultNodeTitle: nodeTitle
        )
      }
      let elapsedMs = Double(DispatchTime.now().uptimeNanoseconds - start) / 1_000_000.0
      if iters > 1 {
        fputs(String(format: "BENCH_SWIFT_MS=%.3f\n", elapsedMs / Double(iters)), stderr)
      }
      print(output)
    } else {
      fputs("Unknown mode: \(mode)\n", stderr)
      exit(2)
    }
  }
}
