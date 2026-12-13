import ExpoModulesCore
import Foundation

public final class V2PalHtmlParserModule: Module {
  public func definition() -> ModuleDefinition {
    Name("V2PalHtmlParser")

    AsyncFunction("parseTopicPageJson") { (html: String, topicId: Int, page: Int) async throws -> String in
      try await Task.detached(priority: .userInitiated) {
        try TopicPageParser.parseToJson(html: html, topicId: topicId, page: page)
      }.value
    }

    AsyncFunction("parseWebTopicsJson") {
      (html: String, page: Int, defaultNodeName: String?, defaultNodeTitle: String?) async throws -> String in
      try await Task.detached(priority: .userInitiated) {
        try WebTopicsParser.parseToJson(
          html: html,
          page: page,
          defaultNodeName: defaultNodeName,
          defaultNodeTitle: defaultNodeTitle
        )
      }.value
    }
  }
}
